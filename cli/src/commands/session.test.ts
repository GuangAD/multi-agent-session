// session 组的守卫用例(评审守卫,不计入契约 23 条):--branch / --base 只能与 --worktree 一起用。
// 全部在临时目录上跑真实命令,读盘用原生 JSON.parse。

import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { runCli } from '../commands/index.js'
import '../commands/project.js'
import '../commands/session.js'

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

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'soloport-session-'))
  storePath = join(tempDir, 'store.json')
  savedStoreEnv = process.env['SOLOPORT_STORE']
  process.env['SOLOPORT_STORE'] = storePath
})

afterEach(() => {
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
    const stored = JSON.parse(readFileSync(storePath, 'utf8')) as { sessions?: unknown[] }
    expect(stored.sessions ?? []).toHaveLength(0)
  })
})
