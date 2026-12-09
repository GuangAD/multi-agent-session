// SQLite 连接层(spec 模块契约 openDb 行):动态 import 检测 → pragma → 建表,按路径缓存单连接。
// sqlite 模块缺失或需实验旗标(22.5-22.12)统一抛 SQLITE_UNAVAILABLE;不用静态导入——
// 静态导入在缺模块环境会直接崩进程,连中文提示都出不来(spec 技术选型第 1 条)。
// 循环依赖纪律:本文件与 load.ts 互相引用,双方都只在函数体内使用对方绑定(ESM 活绑定,初始化期不取值)。

import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

import { codedError } from './load.js'

// busy_timeout 与退役文件锁的 LOCK_WAIT_MS 对齐(5000ms):import 持写锁跨扫描是秒级,
// 并发写命令在这段窗口内等待而不是误失败(spec.md 数据结构节 DDL 定稿修订 2000 → 5000)
export const BUSY_TIMEOUT_MS = 5000

// DDL 以 spec.md「数据结构」节定稿为准逐字照抄(两表 + 五索引 + user_version=1,不在此改动)
const DDL = `
CREATE TABLE projects (
  id        TEXT PRIMARY KEY,
  path      TEXT NOT NULL,
  name      TEXT NOT NULL DEFAULT '',
  space_id  TEXT
);
CREATE UNIQUE INDEX idx_projects_path ON projects(path);

CREATE TABLE sessions (
  id                   TEXT PRIMARY KEY,
  project_id           TEXT NOT NULL REFERENCES projects(id),
  agent_id             TEXT,
  title                TEXT NOT NULL DEFAULT '',
  title_named          INTEGER,
  external_title       TEXT,
  created_at           TEXT NOT NULL,
  last_opened_at       TEXT,
  activity_at          TEXT,
  origin               TEXT NOT NULL DEFAULT 'created'
                       CHECK (origin IN ('created', 'imported', 'adopted')),
  external_session_id  TEXT,
  state                TEXT NOT NULL DEFAULT 'live' CHECK (state IN ('live', 'exited')),
  terminal_id          TEXT,
  worktree_path        TEXT,
  worktree_branch      TEXT,
  worktree_base_branch TEXT
);
CREATE INDEX idx_sessions_created ON sessions(created_at DESC, id);
CREATE INDEX idx_sessions_project_created ON sessions(project_id, created_at DESC, id);
CREATE INDEX idx_sessions_terminal ON sessions(terminal_id) WHERE terminal_id IS NOT NULL;
CREATE INDEX idx_sessions_external ON sessions(external_session_id) WHERE external_session_id IS NOT NULL;
CREATE INDEX idx_sessions_worktree ON sessions(project_id, worktree_path) WHERE worktree_path IS NOT NULL;

PRAGMA user_version = 1;
`

// 进程内单连接缓存:键即调用方传来的路径串(storePaths() 与测试传同一串);
// serve(T3)与一次性命令共用,进程生命周期内复用
const connections = new Map<string, DatabaseSync>()

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// node:sqlite 至今标 experimental(spec 技术选型第 1 条):首次 import 时 Node 会往 stderr 打一条
// ExperimentalWarning。封套契约要求 stderr 失败时恰一行 JSON、成功时必须为空——mod 的 callCli
// 按「stderr 整段可解析」定位结构化错误,警告前缀会把失败封套顶成 CLI_IO。这条警告走 C++ 侧
// 直打(本机实测:process.on('warning') 挂了监听器它照打,--disable-warning 又要启动旗标,
// mod 拉起 CLI 加不了旗标),只能在 stderr 写入口窄滤:进程内装一次,只丢这一条警告,
// 其余字节(含失败封套、其他警告)原样透传,不改进程其余 stderr 行为。
let stderrFilterInstalled = false
function installSqliteWarningFilter(): void {
  if (stderrFilterInstalled) {
    return
  }
  stderrFilterInstalled = true
  const originalWrite = process.stderr.write
  process.stderr.write = function patchedWrite(
    this: unknown,
    chunk: string | Uint8Array,
    ...rest: unknown[]
  ): boolean {
    const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString()
    if (text.includes('ExperimentalWarning') && text.includes('SQLite')) {
      return true
    }
    return (originalWrite as (this: unknown, ...args: unknown[]) => boolean).call(
      this,
      chunk,
      ...rest
    )
  } as typeof process.stderr.write
}

export async function openDb(dbPath: string): Promise<DatabaseSync> {
  const cached = connections.get(dbPath)
  if (cached !== undefined) {
    return cached
  }

  let sqlite: typeof import('node:sqlite')
  try {
    installSqliteWarningFilter()
    sqlite = await import('node:sqlite')
  } catch (error) {
    throw codedError(
      'SQLITE_UNAVAILABLE',
      '记录库不可用:需要 Node ≥ 22.13,或本机 Node 的 sqlite 模块不可用',
      messageOf(error)
    )
  }

  mkdirSync(dirname(dbPath), { recursive: true })
  const db = new sqlite.DatabaseSync(dbPath)
  db.exec('PRAGMA journal_mode = WAL;')
  db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};`)
  db.exec('PRAGMA foreign_keys = ON;')
  // 已建过表的库直接复用;user_version 是 SQLite 的库级版本槽,0 = 新库 → 建表并落版本 1。
  // Why 不用 IF NOT EXISTS:保持 DDL 与 spec 定稿逐字一致,建表幂等由版本槽保证
  const version = db.prepare('PRAGMA user_version').get() as { user_version: unknown } | undefined
  if ((version?.user_version ?? 0) === 0) {
    // 建表失败按契约原样上抛(非 coded),由 runCli 归一成 STORE_IO + 堆栈
    db.exec(DDL)
  }
  connections.set(dbPath, db)
  return db
}

// 同步取用:loadStore 契约签名是同步的,只能在 openDb 完成后取缓存连接。
// 次序由进程入口保证(main.ts / T3 serve 启动钩子先 await openDb 再进命令分发)
export function getOpenedDb(dbPath: string): DatabaseSync {
  const db = connections.get(dbPath)
  if (db === undefined) {
    throw codedError('STORE_IO', `记录库连接未打开:${dbPath}(进程入口未先 await openDb)`)
  }
  return db
}

// 关闭并驱逐缓存连接。测试 teardown 必经(Windows 上句柄不关,临时目录删不掉),serve 退场也可用
export function closeDb(dbPath: string): void {
  const db = connections.get(dbPath)
  if (db === undefined) {
    return
  }
  connections.delete(dbPath)
  db.close()
}
