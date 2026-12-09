// session 组的守卫用例(评审守卫,不计入契约 23 条):--branch / --base 只能与 --worktree 一起用。
// 全部在临时目录上跑真实命令;落盘实况用手写 SQL 直查第二个连接,不经过 loadStore。

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { runCli } from '../commands/index.js'
import '../commands/project.js'
import '../commands/session.js'
import { closeDb, openDb } from '../store/db.js'

interface CliResult {
  code: number
  stdout: string
  stderr: string
  data?: { project?: { id: string }; session?: { id: string } }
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

describe('session create 的 worktree 参数组', () => {
  it('给 --branch 却没给 --worktree:USAGE,退出码 2,message 指出该 flag', async () => {
    const project = await run(['project', 'add', '--path', join(tempDir, 'proj')])
    expect(project.code, project.stderr).toBe(0)
    const projectId = project.data?.project?.id
    if (projectId === undefined) {
      throw new Error('project add 没有返回项目')
    }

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
