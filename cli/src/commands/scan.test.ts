// scan 命令的契约用例(T3 契约测试规格第 5 条 + 完成标准 4 的两种失败码)
// 期望值来源:claude fixture 字面(同 plugins/claude/claude.test.ts 的回放口径)+ spec「JSON 封套」
// (成功 {ok:true,data:{candidates:[...]}} 写 stdout)。
// agent home 经 SOLOPORT_AGENT_HOME 指到临时目录(该环境变量的存在目的),不读本机 ~/.claude。
// 走真实 runCli:单命令组省略 action 的调用串与 spec/T11 逐字一致(`scan --project <路径> --agent <id>`)。
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerAgents } from '../agents/agent-registry.js'
import { runCli } from './index.js'
import './scan.js'

const FIXTURE_DIR = join(import.meta.dirname, '../agents/plugins/claude/__fixtures__')
const FIXTURE_NAME = '4b0c9d2e-7a55-4c31-9a4f-2f1f5f4a8d10.jsonl'
const FIXTURE_CWD = 'D:\\我的项目\\my app.v2'
// 手算编码目录名(非字母数字逐字符换 '-')
const FIXTURE_BUCKET = 'D-------my-app-v2'

interface CliResult {
  code: number
  stdout: string
  stderr: string
}

let tempHome: string
let savedHomeEnv: string | undefined

beforeEach(async () => {
  tempHome = await mkdtemp(join(tmpdir(), 'soloport-scan-cmd-'))
  savedHomeEnv = process.env['SOLOPORT_AGENT_HOME']
  process.env['SOLOPORT_AGENT_HOME'] = tempHome
})

afterEach(async () => {
  if (savedHomeEnv === undefined) {
    delete process.env['SOLOPORT_AGENT_HOME']
  } else {
    process.env['SOLOPORT_AGENT_HOME'] = savedHomeEnv
  }
  vi.restoreAllMocks()
  await rm(tempHome, { recursive: true, force: true })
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
  return { code, stdout, stderr }
}

describe('scan 命令(只读,经 AGENT_HOME_ENV 指向临时存储)', () => {
  it('claude fixture → {candidates:[...]} 与回放逐字一致;未知 agent 与无扫描器各报对应失败码', async () => {
    // 1) 候选输出:fixture 回放(期望字面 = fixture 实际内容,与模块级回放用例同源)
    const bucketDir = join(tempHome, '.claude', 'projects', FIXTURE_BUCKET)
    await mkdir(bucketDir, { recursive: true })
    const filePath = join(bucketDir, FIXTURE_NAME)
    await writeFile(filePath, await readFile(join(FIXTURE_DIR, FIXTURE_NAME), 'utf8'), 'utf8')

    const listed = await run(['scan', '--project', FIXTURE_CWD, '--agent', 'claude'])
    expect(listed.code, listed.stderr).toBe(0)
    expect(JSON.parse(listed.stdout)).toEqual({
      ok: true,
      data: {
        candidates: [
          {
            externalSessionId: '4b0c9d2e-7a55-4c31-9a4f-2f1f5f4a8d10',
            externalTitle: '终端渲染字体度量校准',
            filePath,
            cwd: FIXTURE_CWD,
            activityAt: '2026-11-19T09:00:30.000Z'
          }
        ]
      }
    })

    // 2) 未知 agent:AGENT_UNKNOWN,退出码 1(非用法类不退 2),stderr 一行失败封套
    const unknown = await run(['scan', '--project', FIXTURE_CWD, '--agent', 'nope'])
    expect(unknown.code).toBe(1)
    expect(unknown.stdout).toBe('')
    expect(JSON.parse(unknown.stderr).error.code).toBe('AGENT_UNKNOWN')

    // 3) 已登记但没有扫描器的 agent:AGENT_NO_SCAN(临时注册一条无 scan 的定义探针)
    registerAgents([{ id: 'noscan-probe', name: 'NoScan Probe', command: 'noscan-probe' }])
    const noscan = await run(['scan', '--project', FIXTURE_CWD, '--agent', 'noscan-probe'])
    expect(noscan.code).toBe(1)
    expect(noscan.stdout).toBe('')
    expect(JSON.parse(noscan.stderr).error.code).toBe('AGENT_NO_SCAN')
  })
})
