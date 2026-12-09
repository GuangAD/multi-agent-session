// session 组的守卫用例(评审守卫,不计入契约 23 条):--branch / --base 只能与 --worktree 一起用;
// T6 复合命令 --terminal(建记录并在同一事务认领终端,替代 create+claim 两连调)。
// 全部在临时目录上跑真实命令;落盘实况用手写 SQL 直查第二个连接,不经过 loadStore。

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

interface CliResult {
  code: number
  stdout: string
  stderr: string
  data?: { project?: { id: string }; session?: { id: string; terminalId?: string } }
  error?: { code: string; message: string }
}

let tempDir: string
let storePath: string
let savedStoreEnv: string | undefined

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'soloport-session-'))
  storePath = join(tempDir, 'store.sqlite')
  savedStoreEnv = process.env['SOLOPORT_STORE']
  process.env['SOLOPORT_STORE'] = storePath
  // 进程入口钩子(main.ts)在测试里的等价物:进命令分发前先开库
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

// 磁盘实况直查:开第二个连接数会话行(不走进程内缓存连接)
function sessionCountOnDisk(): number {
  const db = new DatabaseSync(storePath)
  try {
    const row = db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }
    return row.n
  } finally {
    db.close()
  }
}

// 磁盘实况直查:唯一一条会话行的 terminal_id(NULL = 未认领)
function terminalIdOnDisk(): string | null {
  const db = new DatabaseSync(storePath)
  try {
    const row = db.prepare('SELECT terminal_id FROM sessions LIMIT 1').get() as {
      terminal_id: string | null
    }
    return row.terminal_id
  } finally {
    db.close()
  }
}

// 落一个项目记录,返回 id(走真实命令路径)
async function seedProject(): Promise<string> {
  const project = await run(['project', 'add', '--path', join(tempDir, 'proj')])
  expect(project.code, project.stderr).toBe(0)
  const projectId = project.data?.project?.id
  if (projectId === undefined) {
    throw new Error('project add 没有返回项目')
  }
  return projectId
}

describe('session create 的 worktree 参数组', () => {
  it('给 --branch 却没给 --worktree:USAGE,退出码 2,message 指出该 flag', async () => {
    const projectId = await seedProject()

    const result = await run(['session', 'create', '--project', projectId, '--branch', 'feature/x'])

    // 期望值来源:T2 完成标准 2(坏参数 USAGE 退 2)+ 评审 Minor 10①(静默忽略改成退 2)
    expect(result.code).toBe(2)
    expect(result.stdout).toBe('')
    expect(result.error?.code).toBe('USAGE')
    expect(result.error?.message).toContain('--branch')
    expect(result.error?.message).toContain('--worktree')

    // 失败的命令不该留下记录
    expect(sessionCountOnDisk()).toBe(0)
  })
})

describe('session create --terminal 复合命令(T6,spec 覆盖标准「模块内单测 · 复合命令」)', () => {
  it('--terminal 建记录并在同一事务认领:响应与磁盘实况都带 terminalId,全程只此一笔写', async () => {
    const projectId = await seedProject()

    const result = await run(['session', 'create', '--project', projectId, '--terminal', 'term-7'])

    // 期望值来源:T6 测试规格第 2 行(手算):create 响应即带认领,mod 不需要第二笔 claim
    expect(result.code, result.stderr).toBe(0)
    expect(result.data?.session?.terminalId).toBe('term-7')
    // 磁盘实况:一条记录、terminal_id 已落 —— 同一事务写回,不是 create 后的第二笔
    expect(sessionCountOnDisk()).toBe(1)
    expect(terminalIdOnDisk()).toBe('term-7')

    // --terminal 给了空串:USAGE(缺 --terminal,与 requireFlag 同口径),也不留新记录
    const bad = await run(['session', 'create', '--project', projectId, '--terminal', ''])
    expect(bad.code).toBe(2)
    expect(bad.error?.code).toBe('USAGE')
    expect(bad.error?.message).toContain('--terminal')
    expect(sessionCountOnDisk()).toBe(1)
  })

  it('与 create+claim 两连调终态逐字段一致(除随机 id/createdAt)', async () => {
    const projectId = await seedProject()

    const viaTerminal = await run([
      'session',
      'create',
      '--project',
      projectId,
      '--terminal',
      'term-a'
    ])
    expect(viaTerminal.code, viaTerminal.stderr).toBe(0)

    const created = await run(['session', 'create', '--project', projectId])
    expect(created.code, created.stderr).toBe(0)
    const sessionId = created.data?.session?.id
    if (sessionId === undefined) {
      throw new Error('session create 没有返回会话 id')
    }
    const claimed = await run(['record', 'claim', '--id', sessionId, '--terminal', 'term-b'])
    expect(claimed.code, claimed.stderr).toBe(0)

    const single = viaTerminal.data?.session
    const twoStep = claimed.data?.session
    if (single === undefined || twoStep === undefined) {
      throw new Error('两条路径都没拿到会话记录')
    }
    // 期望值来源:T6 测试规格第 3 行(手算):shell 会话缺省字段 + 认领位,终态逐字段一致
    const stable = (session: Record<string, unknown>): Record<string, unknown> => {
      // 随机两位(id/createdAt)剔除后逐字段比;拷贝后 delete,不走解构余值(免 no-unused-vars 误报)
      const rest = { ...session }
      delete rest['id']
      delete rest['createdAt']
      return rest
    }
    expect(stable(single)).toEqual({
      projectId,
      agentId: null,
      title: 'shell',
      origin: 'created',
      state: 'live',
      terminalId: 'term-a'
    })
    expect(stable(twoStep)).toEqual({
      projectId,
      agentId: null,
      title: 'shell',
      origin: 'created',
      state: 'live',
      terminalId: 'term-b'
    })
  })
})
