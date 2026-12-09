// record 组七个写回命令:写回后读出与落盘一致,未知 id 报 SESSION_NOT_FOUND。
// 播种用真实命令(project add / session create),读盘用手写 SQL 直查第二个连接,不经过 loadStore
// (佐证读与写侧解耦,同 save.test.ts 的纪律);loadStore 需要已开连接,读命令用例在 beforeEach 开库。
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { runCli } from '../commands/index.js'
import '../commands/project.js'
import '../commands/record.js'
import '../commands/session.js'
import { closeDb, openDb } from '../store/db.js'

interface SessionShape {
  id: string
  projectId: string
  agentId: string | null
  title: string
  state: string
  terminalId?: string
  externalSessionId?: string
  externalTitle?: string
  lastOpenedAt?: string
}

interface ProjectShape {
  id: string
  path: string
  spaceId?: string | null
}

interface StoredStore {
  projects: ProjectShape[]
  sessions: SessionShape[]
}

interface CliResult {
  code: number
  stdout: string
  stderr: string
  data?: { project?: ProjectShape; session?: SessionShape; sessions?: SessionShape[] }
  error?: { code: string; message: string }
}

let tempDir: string
let storePath: string
let savedStoreEnv: string | undefined

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'soloport-record-'))
  storePath = join(tempDir, 'store.sqlite')
  savedStoreEnv = process.env['SOLOPORT_STORE']
  process.env['SOLOPORT_STORE'] = storePath
  // 读命令(session list)走同步 loadStore,连接必须先开(进程入口钩子在测试里的等价物)
  await openDb(storePath)
})

afterEach(() => {
  // 库连接不关,Windows 上句柄占着目录,rmSync 删不掉(EPERM)
  closeDb(storePath)
  if (savedStoreEnv === undefined) {
    delete process.env['SOLOPORT_STORE']
  } else {
    process.env['SOLOPORT_STORE'] = savedStoreEnv
  }
  vi.restoreAllMocks()
  rmSync(tempDir, { recursive: true, force: true })
})

// 与 commands/index.ts 相同的捕获方式:成功写 stdout,失败写 stderr
async function run(args: string[]): Promise<CliResult> {
  let stdout = ''
  let stderr = ''
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array): boolean => {
    stdout += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString()
    return true
  })
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array): boolean => {
    stderr += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString()
    return true
  })
  const code = await runCli(args)
  vi.restoreAllMocks()

  const result: CliResult = { code, stdout, stderr }
  if (stdout !== '') {
    const success = JSON.parse(stdout) as { data?: CliResult['data'] }
    if (success.data !== undefined) {
      result.data = success.data
    }
  }
  if (stderr !== '') {
    const failure = JSON.parse(stderr) as { error: { code: string; message: string } }
    result.error = failure.error
  }
  return result
}

interface SessionRow {
  id: string
  project_id: string
  agent_id: string | null
  title: string
  state: string
  terminal_id: string | null
  external_session_id: string | null
  external_title: string | null
  last_opened_at: string | null
}

interface ProjectRow {
  id: string
  path: string
  space_id: string | null
}

// NULL 列 = 字段未设置(数据结构不变量):不出字段,与迁移前 JSON 形状一致
function toSessionShape(row: SessionRow): SessionShape {
  const session: SessionShape = {
    id: row.id,
    projectId: row.project_id,
    agentId: row.agent_id,
    title: row.title,
    state: row.state
  }
  if (row.terminal_id !== null) {
    session.terminalId = row.terminal_id
  }
  if (row.external_session_id !== null) {
    session.externalSessionId = row.external_session_id
  }
  if (row.external_title !== null) {
    session.externalTitle = row.external_title
  }
  if (row.last_opened_at !== null) {
    session.lastOpenedAt = row.last_opened_at
  }
  return session
}

// 磁盘实况直查:开第二个连接读两表(不走进程内缓存连接,读写彻底解耦)
function readStore(): StoredStore {
  const db = new DatabaseSync(storePath)
  try {
    const projects = db
      .prepare('SELECT id, path, space_id FROM projects ORDER BY rowid')
      .all() as unknown as ProjectRow[]
    const sessions = db
      .prepare(
        `SELECT id, project_id, agent_id, title, state, terminal_id,
                external_session_id, external_title, last_opened_at
         FROM sessions ORDER BY rowid`
      )
      .all() as unknown as SessionRow[]
    return {
      projects: projects.map((row) => {
        const project: ProjectShape = { id: row.id, path: row.path }
        if (row.space_id !== null) {
          project.spaceId = row.space_id
        }
        return project
      }),
      sessions: sessions.map(toSessionShape)
    }
  } finally {
    db.close()
  }
}

function storedSession(id: string): SessionShape {
  const session = readStore().sessions.find((entry) => entry.id === id)
  if (session === undefined) {
    throw new Error(`记录里没有会话 ${id}`)
  }
  return session
}

async function seedSession(agent?: string): Promise<{ projectId: string; sessionId: string }> {
  const project = await run(['project', 'add', '--path', join(tempDir, 'proj')])
  expect(project.code, project.stderr).toBe(0)
  const projectId = project.data?.project?.id
  if (projectId === undefined) {
    throw new Error('project add 没有返回项目')
  }

  const args = ['session', 'create', '--project', projectId]
  if (agent !== undefined) {
    args.push('--agent', agent)
  }
  const created = await run(args)
  expect(created.code, created.stderr).toBe(0)
  const sessionId = created.data?.session?.id
  if (sessionId === undefined) {
    throw new Error('session create 没有返回会话')
  }
  return { projectId, sessionId }
}

describe('record · claim 与 bind-terminal', () => {
  it('claim 写 terminalId 且不改 state;bind-terminal 同样写 terminalId', async () => {
    const { sessionId } = await seedSession('claude')
    await run(['record', 'set-state', '--id', sessionId, '--state', 'exited'])

    // 期望值来源:测试规格 #17 + brief 第 5 节第 43 条「续接时贴标签认领原记录」
    const claimed = await run(['record', 'claim', '--id', sessionId, '--terminal', 'term-1'])

    expect(claimed.code).toBe(0)
    expect(claimed.data?.session?.terminalId).toBe('term-1')
    expect(storedSession(sessionId).terminalId).toBe('term-1')
    expect(storedSession(sessionId).state).toBe('exited')

    const bound = await run(['record', 'bind-terminal', '--id', sessionId, '--terminal', 'term-2'])

    expect(bound.code).toBe(0)
    expect(storedSession(sessionId).terminalId).toBe('term-2')
  })
})

describe('record · set-external', () => {
  it('带 title 时两者都写入;用户改过名后回填不覆盖标题', async () => {
    const { sessionId } = await seedSession('claude')

    // 期望值来源:测试规格 #18 + brief 第 5 节第 10 条
    const first = await run([
      'record',
      'set-external',
      '--id',
      sessionId,
      '--external',
      'ext-9',
      '--title',
      'Agent Title'
    ])

    expect(first.code).toBe(0)
    expect(storedSession(sessionId)).toMatchObject({
      externalSessionId: 'ext-9',
      externalTitle: 'Agent Title',
      title: 'Agent Title'
    })

    await run(['session', 'rename', '--id', sessionId, '--title', '我的名字'])
    await run([
      'record',
      'set-external',
      '--id',
      sessionId,
      '--external',
      'ext-10',
      '--title',
      'Another'
    ])

    expect(storedSession(sessionId)).toMatchObject({
      externalSessionId: 'ext-10',
      externalTitle: 'Another',
      title: '我的名字'
    })
  })
})

describe('record · set-state', () => {
  it('写 exited:读回为 exited,记录仍在;非法状态给用法错误', async () => {
    const { sessionId } = await seedSession()

    // 期望值来源:测试规格 #19 + brief 第 5 节第 36 条
    const result = await run(['record', 'set-state', '--id', sessionId, '--state', 'exited'])

    expect(result.code).toBe(0)
    expect(storedSession(sessionId).state).toBe('exited')
    expect(readStore().sessions).toHaveLength(1)

    const rejected = await run(['record', 'set-state', '--id', sessionId, '--state', 'dead'])

    expect(rejected.code).toBe(2)
    expect(rejected.error?.code).toBe('USAGE')
    expect(storedSession(sessionId).state).toBe('exited')
  })
})

describe('record · set-project', () => {
  it('改到另一已有项目:归属改变,两边的 session list 随之变化', async () => {
    const { projectId: projectA, sessionId } = await seedSession()
    const second = await run(['project', 'add', '--path', join(tempDir, 'other')])
    const projectB = second.data?.project?.id
    if (projectB === undefined) {
      throw new Error('project add 没有返回项目')
    }

    // 期望值来源:测试规格 #20 + brief 第 5 节第 38 条
    const moved = await run(['record', 'set-project', '--id', sessionId, '--project', projectB])

    expect(moved.code).toBe(0)
    expect(storedSession(sessionId).projectId).toBe(projectB)

    const listB = await run(['session', 'list', '--project', projectB])
    expect(listB.data?.sessions?.map((entry) => entry.id)).toEqual([sessionId])

    const listA = await run(['session', 'list', '--project', projectA])
    expect(listA.data?.sessions).toEqual([])
  })
})

describe('record · set-agent', () => {
  it('传空表示退回 shell 会话:agentId 变成 null', async () => {
    const { sessionId } = await seedSession('claude')
    expect(storedSession(sessionId).agentId).toBe('claude')

    // 期望值来源:测试规格 #21 + brief 第 5 节第 34 条「agent 为空 = shell 会话」
    const result = await run(['record', 'set-agent', '--id', sessionId, '--agent', ''])

    expect(result.code).toBe(0)
    expect(storedSession(sessionId).agentId).toBeNull()
  })
})

describe('record · touch', () => {
  it('lastOpenedAt 更新为当前时刻', async () => {
    const { sessionId } = await seedSession()
    expect(storedSession(sessionId).lastOpenedAt).toBeUndefined()

    const before = Date.now()
    // 期望值来源:测试规格 #22 + spec 数据结构 lastOpenedAt
    const result = await run(['record', 'touch', '--id', sessionId])
    const after = Date.now()

    expect(result.code).toBe(0)
    const lastOpenedAt = storedSession(sessionId).lastOpenedAt
    expect(typeof lastOpenedAt).toBe('string')
    const timestamp = Date.parse(lastOpenedAt ?? '')
    expect(timestamp).toBeGreaterThanOrEqual(before)
    expect(timestamp).toBeLessThanOrEqual(after)
  })
})

describe('record · 未知 id', () => {
  it('七个命令各传未知 id:都以 SESSION_NOT_FOUND 退 1,stdout 空,记录不变', async () => {
    const { projectId } = await seedSession()
    const invocations: string[][] = [
      ['record', 'claim', '--id', 'missing', '--terminal', 'term-x'],
      ['record', 'bind-terminal', '--id', 'missing', '--terminal', 'term-x'],
      ['record', 'set-external', '--id', 'missing', '--external', 'ext-x'],
      ['record', 'set-state', '--id', 'missing', '--state', 'live'],
      ['record', 'set-project', '--id', 'missing', '--project', projectId],
      ['record', 'set-agent', '--id', 'missing', '--agent', 'claude'],
      ['record', 'touch', '--id', 'missing']
    ]

    // 期望值来源:测试规格 #23 + 契约完成标准 4「未知 id 报 SESSION_NOT_FOUND」
    for (const args of invocations) {
      const result = await run(args)
      expect(result.code, args.join(' ')).toBe(1)
      expect(result.error?.code, args.join(' ')).toBe('SESSION_NOT_FOUND')
      expect(result.stdout, args.join(' ')).toBe('')
    }

    expect(readStore().sessions).toHaveLength(1)
  })
})
