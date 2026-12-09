// 记录库读侧:行 ↔ 对象 round-trip(全字段 / 最小 / 可选缺省)。期望值全部手算:
// NULL 不出字段、worktree 三项同有同无、title_named 0/1 → boolean/缺省、保存储序(rowid 序)。
// 播种用手写 SQL 字面量直插行,读出断言对象形状;不经过写侧(save.test.ts 另行覆盖)。
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { closeDb, openDb } from './db.js'
import { loadStore } from './load.js'
import { storePaths } from './paths.js'

const ENV_KEYS = ['SOLOPORT_STORE', 'APPDATA'] as const

let tempDir: string
let dbPath: string
let envBackup: Record<string, string | undefined>

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'soloport-load-'))
  dbPath = join(tempDir, 'store.sqlite')
  envBackup = {}
  for (const key of ENV_KEYS) {
    envBackup[key] = process.env[key]
  }
  process.env.SOLOPORT_STORE = dbPath
})

afterEach(async () => {
  closeDb(dbPath)
  for (const key of ENV_KEYS) {
    const saved = envBackup[key]
    if (saved === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = saved
    }
  }
  rmSync(tempDir, { recursive: true, force: true })
})

// 手写 SQL 字面量播种:期望值来源是这些字面量本身,不是任何实现
async function seedDb(statements: string[]): Promise<void> {
  const db = await openDb(dbPath)
  for (const statement of statements) {
    db.exec(statement)
  }
}

const FULL_SESSION_SQL = `INSERT INTO sessions (
  id, project_id, agent_id, title, title_named, external_title, created_at,
  last_opened_at, activity_at, origin, external_session_id, state, terminal_id,
  worktree_path, worktree_branch, worktree_base_branch
) VALUES (
  's-full', 'p1', 'claude', '手动改的名', 1, 'Agent 标题', '2026-12-01T10:00:00.000Z',
  '2026-12-05T09:30:00.000Z', '2026-12-04T18:00:00.000Z', 'created', 'ext-1', 'live', 'term-a',
  'D:/demo/app/.worktree/feat', 'feat', 'main'
)`

describe('行 ↔ 对象 round-trip', () => {
  it('全字段会话行读出全字段对象(titleNamed 1 → true),多行保存储序', async () => {
    await seedDb([
      `INSERT INTO projects (id, path, name) VALUES ('p1', 'D:/demo/app', 'app')`,
      FULL_SESSION_SQL,
      `INSERT INTO sessions (id, project_id, agent_id, title, created_at) VALUES ('s-2', 'p1', NULL, 'shell', '2026-12-02T10:00:00.000Z')`
    ])

    // 期望值来源:手算——每个列值与 load.ts 旧 JSON 归一的键一一对应
    expect(loadStore(dbPath).sessions).toEqual([
      {
        id: 's-full',
        projectId: 'p1',
        agentId: 'claude',
        title: '手动改的名',
        titleNamed: true,
        externalTitle: 'Agent 标题',
        createdAt: '2026-12-01T10:00:00.000Z',
        lastOpenedAt: '2026-12-05T09:30:00.000Z',
        activityAt: '2026-12-04T18:00:00.000Z',
        origin: 'created',
        externalSessionId: 'ext-1',
        state: 'live',
        terminalId: 'term-a',
        worktree: { path: 'D:/demo/app/.worktree/feat', branch: 'feat', baseBranch: 'main' }
      },
      {
        id: 's-2',
        projectId: 'p1',
        agentId: null,
        title: 'shell',
        createdAt: '2026-12-02T10:00:00.000Z',
        origin: 'created',
        state: 'live'
      }
    ])
  })

  it('最小会话行(只给必填列):可选字段全部不出现,origin/state 落列默认', async () => {
    await seedDb([
      `INSERT INTO projects (id, path, name) VALUES ('p1', 'D:/demo/app', 'app')`,
      `INSERT INTO sessions (id, project_id, agent_id, title, created_at) VALUES ('s-min', 'p1', NULL, 'shell', '2026-12-02T10:00:00.000Z')`
    ])

    const sessions = loadStore(dbPath).sessions
    expect(sessions).toHaveLength(1)
    const session = sessions[0]
    if (session === undefined) {
      throw new Error('最小会话行没读出来')
    }
    // 期望值来源:测试规格 #1「可选字段缺省不出现」+ DDL 列默认 created/live
    expect(session).toEqual({
      id: 's-min',
      projectId: 'p1',
      agentId: null,
      title: 'shell',
      createdAt: '2026-12-02T10:00:00.000Z',
      origin: 'created',
      state: 'live'
    })
    expect('titleNamed' in session).toBe(false)
    expect('externalSessionId' in session).toBe(false)
    expect('worktree' in session).toBe(false)
  })

  it('title_named:1 → true;0 与 NULL → 字段不出现(契约:0 也不出字段)', async () => {
    await seedDb([
      `INSERT INTO projects (id, path, name) VALUES ('p1', 'D:/demo/app', 'app')`,
      `INSERT INTO sessions (id, project_id, agent_id, title, title_named, created_at) VALUES ('s-1', 'p1', NULL, 'a', 1, '2026-12-01T10:00:00.000Z')`,
      `INSERT INTO sessions (id, project_id, agent_id, title, title_named, created_at) VALUES ('s-0', 'p1', NULL, 'b', 0, '2026-12-02T10:00:00.000Z')`,
      `INSERT INTO sessions (id, project_id, agent_id, title, title_named, created_at) VALUES ('s-n', 'p1', NULL, 'c', NULL, '2026-12-03T10:00:00.000Z')`
    ])

    const sessions = loadStore(dbPath).sessions
    expect(sessions).toHaveLength(3)
    const [, zeroRow, nullRow] = sessions
    // 期望值来源:契约 loadStore「title_named 0/1 → boolean/缺省;为 0 时也不出字段」
    expect(sessions[0]?.titleNamed).toBe(true)
    expect(zeroRow !== undefined && 'titleNamed' in zeroRow).toBe(false)
    expect(nullRow !== undefined && 'titleNamed' in nullRow).toBe(false)
  })

  it('worktree 三项同有同无:全 NULL 与部分 NULL 都不出字段,全有才出对象', async () => {
    await seedDb([
      `INSERT INTO projects (id, path, name) VALUES ('p1', 'D:/demo/app', 'app')`,
      `INSERT INTO sessions (id, project_id, agent_id, title, created_at, worktree_path, worktree_branch, worktree_base_branch) VALUES ('s-wt', 'p1', NULL, 'a', '2026-12-01T10:00:00.000Z', 'D:/w', 'feat', 'main')`,
      `INSERT INTO sessions (id, project_id, agent_id, title, created_at, worktree_path, worktree_branch, worktree_base_branch) VALUES ('s-none', 'p1', NULL, 'b', '2026-12-02T10:00:00.000Z', NULL, NULL, NULL)`,
      `INSERT INTO sessions (id, project_id, agent_id, title, created_at, worktree_path, worktree_branch, worktree_base_branch) VALUES ('s-half', 'p1', NULL, 'c', '2026-12-03T10:00:00.000Z', 'D:/w', 'feat', NULL)`
    ])

    const sessions = loadStore(dbPath).sessions
    expect(sessions).toHaveLength(3)
    const [, noneRow, halfRow] = sessions
    // 期望值来源:数据结构不变量「worktree 三项同有同无」+ 测试规格 #1
    expect(sessions[0]?.worktree).toEqual({ path: 'D:/w', branch: 'feat', baseBranch: 'main' })
    expect(noneRow !== undefined && 'worktree' in noneRow).toBe(false)
    expect(halfRow !== undefined && 'worktree' in halfRow).toBe(false)
  })

  it('项目行:space_id NULL 不出字段、字符串照出;行序即存储序', async () => {
    await seedDb([
      `INSERT INTO projects (id, path, name, space_id) VALUES ('p-b', 'D:/b', 'b', NULL)`,
      `INSERT INTO projects (id, path, name, space_id) VALUES ('p-a', 'D:/a', 'a', 'space-9')`
    ])

    // 期望值来源:测试规格 #1「可选字段缺省不出现」+ 契约 loadStore「projects 保插入序」
    expect(loadStore(dbPath).projects).toEqual([
      { id: 'p-b', path: 'D:/b', name: 'b' },
      { id: 'p-a', path: 'D:/a', name: 'a', spaceId: 'space-9' }
    ])
  })

  it('storePaths 返回 {store, settings} 同目录两路径(lock 退役);空库读出空 Store 且不新建 settings 文件', async () => {
    // 期望值来源:契约 storePaths「返回 {store, settings} 两路径;lock 退役」+ spec J-021 settings 与库同目录
    expect(storePaths()).toEqual({
      store: resolve(dbPath),
      settings: join(tempDir, 'settings.json')
    })

    await openDb(dbPath)

    // 期望值来源:测试规格 #1 + Store 类型;settings 文件缺席按全缺省,读侧不落盘
    expect(loadStore(dbPath)).toEqual({ version: 1, projects: [], sessions: [], settings: {} })
    expect(readdirSync(tempDir)).not.toContain('settings.json')
  })
})
