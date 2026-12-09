// 记录写侧(spec 模块契约 updateStore / updateStoreAsync 行):
// 同进程单队列串行 + BEGIN IMMEDIATE 事务内「重读 → mutate → 两表整库写回(DELETE + 保序 INSERT)」。
// 跨进程并发靠 busy_timeout(5000,与退役文件锁的等待上限对齐);busy 超时按 STORE_LOCKED 出,文案兼容旧锁。
// 同步 mutate 不得再调 updateStore(同进程队列会自等,与旧文件锁时代同一约束);
// 异步版 updateStoreAsync 事务跨 await,承接 import 的「锁内扫描」(扫描持写锁,语义与旧文件锁跨扫描一致)。
// 循环依赖纪律:本文件与 load.ts 互相引用,双方都只在函数体内使用对方绑定。

import type { DatabaseSync } from 'node:sqlite'

import { BUSY_TIMEOUT_MS, openDb } from './db.js'
import { codedError, loadStore } from './load.js'
import type { Store } from './load.js'
import type { StorePaths } from './paths.js'

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// busy 的判定面:node:sqlite 的 SqliteError.code 统一是 ERR_SQLITE_ERROR,SQLite 结果码在
// errcode 上(SQLITE_BUSY 主码 = 5,扩展码低 8 位同主码),Begin IMMEDIATE 等满 busy_timeout 抛它。
// 期望形态经本机 node 24 实测核实(契约:busy 按 STORE_LOCKED 出)
const SQLITE_BUSY_PRIMARY = 5

function isBusyError(error: unknown): boolean {
  const errcode =
    typeof error === 'object' && error !== null ? (error as { errcode?: unknown }).errcode : undefined
  return typeof errcode === 'number' && (errcode & 0xff) === SQLITE_BUSY_PRIMARY
}

// BEGIN IMMEDIATE 开局 → body → COMMIT;任何一步抛错先 ROLLBACK 再原样上抛,库不留半份改动
async function inTransaction<T>(db: DatabaseSync, body: () => Promise<T> | T): Promise<T> {
  let began = false
  try {
    db.exec('BEGIN IMMEDIATE')
    began = true
    const result = await body()
    db.exec('COMMIT')
    return result
  } catch (error) {
    if (began) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // 事务已不在(如开局就 busy):按首错上抛
      }
    }
    if (isBusyError(error)) {
      throw codedError(
        'STORE_LOCKED',
        `记录文件被占用:等待 ${BUSY_TIMEOUT_MS}ms 仍未拿到锁`,
        messageOf(error)
      )
    }
    throw error
  }
}

// Store → 两表整库写回。先删后插(FK:sessions 引用 projects,删序、插序都不能反),
// 保序 INSERT 让 rowid 序 = 数组序,读侧按 rowid 读出即列表顺序。settings 不在此(独立 JSON 文件)。
// 供 updateStore 与迁移(migration.ts 的导入事务)共用
export function persistStore(db: DatabaseSync, store: Store): void {
  db.exec('DELETE FROM sessions')
  db.exec('DELETE FROM projects')

  const insertProject = db.prepare(
    'INSERT INTO projects (id, path, name, space_id) VALUES (?, ?, ?, ?)'
  )
  for (const project of store.projects) {
    insertProject.run(project.id, project.path, project.name, project.spaceId ?? null)
  }

  const insertSession = db.prepare(
    `INSERT INTO sessions (
       id, project_id, agent_id, title, title_named, external_title, created_at,
       last_opened_at, activity_at, origin, external_session_id, state, terminal_id,
       worktree_path, worktree_branch, worktree_base_branch
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  for (const session of store.sessions) {
    insertSession.run(
      session.id,
      session.projectId,
      session.agentId,
      session.title,
      session.titleNamed === true ? 1 : null,
      session.externalTitle ?? null,
      session.createdAt,
      session.lastOpenedAt ?? null,
      session.activityAt ?? null,
      session.origin,
      session.externalSessionId ?? null,
      session.state,
      session.terminalId ?? null,
      session.worktree?.path ?? null,
      session.worktree?.branch ?? null,
      session.worktree?.baseBranch ?? null
    )
  }
}

// 进程内单例队列:同进程的多次 update 顺序执行;跨进程靠 BEGIN IMMEDIATE + busy_timeout
let queue: Promise<unknown> = Promise.resolve()

function enqueue<T>(run: () => Promise<T>): Promise<T> {
  const result = queue.then(run, run)
  queue = result.then(
    () => undefined,
    () => undefined
  )
  return result
}

export function updateStore<T>(paths: StorePaths, mutate: (store: Store) => T): Promise<T> {
  return enqueue(async () => {
    const db = await openDb(paths.store)
    return await inTransaction(db, () => {
      // 事务内重读:同一连接,读到的是本事务已提交基线 + 本次 IMMEDIATE 的最新快照
      const store = loadStore(paths.store)
      const result = mutate(store)
      persistStore(db, store)
      return result
    })
  })
}

export function updateStoreAsync<T>(
  paths: StorePaths,
  mutate: (store: Store) => Promise<T>
): Promise<T> {
  return enqueue(async () => {
    const db = await openDb(paths.store)
    return await inTransaction(db, async () => {
      const store = loadStore(paths.store)
      const result = await mutate(store)
      persistStore(db, store)
      return result
    })
  })
}
