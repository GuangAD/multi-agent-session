// CLI 端到端验收(T7 契约「模块间集成 · 命令层」):对 cli/dist/main.js 起真子进程的黑盒测试。
// 只断言 stdout/stderr/退出码与磁盘结果,不 import 被测模块的任何内部函数;
// 期望值来源:spec.md 覆盖标准「模块间集成 · 命令层」6 行 + brief.md 第 7 节 I1 第 9、10、15 条。
// 每个用例独立临时目录:SOLOPORT_STORE 指向独立 store 文件,SOLOPORT_AGENT_HOME 指向伪造的
// agent 存储根(本机不装任何 agent CLI 也能跑完整链路)。
import { execSync, spawn, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'

// flow.test.ts 位于 cli/src/e2e/ 下:上两级即 cli 包根
const CLI_ROOT = join(import.meta.dirname, '..', '..')
const MAIN_JS = join(CLI_ROOT, 'dist', 'main.js')

beforeAll(() => {
  // 一次性构建再 spawn dist/main.js:仓库刚检出时 cli/dist 不存在(gitignore 的构建产物),
  // 这里补一次。cwd 钉在 cli 包根,等价 corepack pnpm -C cli build,不依赖 vitest 的启动目录
  execSync('corepack pnpm build', { cwd: CLI_ROOT, stdio: ['ignore', 'pipe', 'pipe'] })
}, 180_000)

interface CliRun {
  code: number
  stdout: string
  stderr: string
}

interface CliRunParsed extends CliRun {
  json: unknown
}

// 契约函数节的低层半边:起一个 CLI 子进程收原始三件;CLI 超时按失败处理不挂死用例
function spawnCli(args: string[], env: Record<string, string>): Promise<CliRun> {
  if (!existsSync(MAIN_JS)) {
    // 红因即契约口径:脚本未构建(cli/dist 不存在)。报可操作的错误,不 skip
    return Promise.reject(new Error(`CLI 未构建:找不到 ${MAIN_JS},先跑 corepack pnpm -C cli build`))
  }
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MAIN_JS, ...args], {
      env: { ...process.env, ...env },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(`CLI 30s 未退出:${args.join(' ')}`))
    }, 30_000)
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code: code ?? -1, stdout, stderr })
    })
  })
}

// 契约函数节:起一个 CLI 子进程并解析结果;json 解析失败即抛,由用例断言成红
async function runCliProcess(args: string[], env: Record<string, string>): Promise<CliRunParsed> {
  const run = await spawnCli(args, env)
  return { ...run, json: JSON.parse(run.stdout) as unknown }
}

// 成功封套的 data 必须是对象;形状不符当场红
function dataOf(json: unknown): Record<string, unknown> {
  expect(json).toMatchObject({ ok: true })
  return (json as { ok: true; data: Record<string, unknown> }).data
}

interface FailureEnvelope {
  ok: false
  error: { code: string; message: string; detail?: string }
}

// 失败封套:stderr 必须恰为一行可解析 JSON(spec「JSON 封套」),解析失败即抛转红
function failureOf(stderr: string): FailureEnvelope {
  const lines = stderr.trimEnd().split('\n')
  expect(lines).toHaveLength(1)
  return JSON.parse(lines[0] ?? '') as FailureEnvelope
}

function envFor(storePath: string, agentHome?: string): Record<string, string> {
  return {
    SOLOPORT_STORE: storePath,
    // T3 起 CLI 收尾会按需拉起 serve:黑盒用例只验一次性路径,禁拉(否则 detached serve
    // 占着 store 文件,临时目录清不掉,还会互抢 47813 端口)
    SOLOPORT_NO_SERVE: '1',
    ...(agentHome === undefined ? {} : { SOLOPORT_AGENT_HOME: agentHome })
  }
}

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

// git 可用性探针:契约「失败与退出」不允许 skip——git 缺失的机器上 worktree 步骤改按
// GIT_MISSING 断言,其余五步照常跑
const GIT_USABLE = spawnSync('git', ['--version'], { windowsHide: true }).status === 0

function git(cwd: string, args: string[]): void {
  spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true, stdio: 'pipe' })
}

// 造真实 git 仓库当项目目录(worktree create 有仓库根闸门,且无提交的仓库没有 HEAD 可起分支)
function initRepo(dir: string): void {
  mkdirSync(dir, { recursive: true })
  if (!GIT_USABLE) {
    return
  }
  git(dir, ['init'])
  git(dir, ['config', 'user.name', 'soloport-e2e'])
  git(dir, ['config', 'user.email', 'e2e@soloport.local'])
  writeFileSync(join(dir, 'a.txt'), 'a\n')
  git(dir, ['add', '.'])
  git(dir, ['commit', '-m', 'init'])
}

// 伪造 claude 存储:~/.claude/projects/<编码桶名>/<会话 id>.jsonl。桶名规则是 agent 侧的
// 存储布局约定(非字母数字逐字符换 '-'),这里造夹具,不消费被测实现的编码函数
const E2E_SESSION_ID = '7e2e0000-aaaa-4bbb-8ccc-dddd00001111'
const E2E_TITLE = '端到端验收会话'

function claudeBucketName(projectPath: string): string {
  return projectPath.replace(/[^a-zA-Z0-9]/g, '-')
}

function writeClaudeTranscript(agentHome: string, projectPath: string): void {
  const bucket = join(agentHome, '.claude', 'projects', claudeBucketName(projectPath))
  mkdirSync(bucket, { recursive: true })
  const lines = [
    JSON.stringify({
      type: 'user',
      sessionId: E2E_SESSION_ID,
      cwd: projectPath,
      timestamp: '2026-12-05T10:00:00.000Z',
      message: { role: 'user', content: '把端到端链路验收一遍' }
    }),
    JSON.stringify({ type: 'custom-title', sessionId: E2E_SESSION_ID, customTitle: E2E_TITLE })
  ]
  writeFileSync(join(bucket, `${E2E_SESSION_ID}.jsonl`), `${lines.join('\n')}\n`, 'utf8')
}

interface ProjectView {
  id: string
  path: string
}

interface SessionView {
  id: string
  projectId: string
  agentId: string | null
}

// 磁盘实况直查(存储格式现已是公开契约 SQLite):开独立连接读会话行,用完即关,
// 不依赖任何子进程的进程内状态
function sessionsOnDisk(storePath: string): { id: string; origin: string; external_session_id: string | null }[] {
  const db = new DatabaseSync(storePath)
  try {
    return db
      .prepare('SELECT id, origin, external_session_id FROM sessions ORDER BY rowid')
      .all() as { id: string; origin: string; external_session_id: string | null }[]
  } finally {
    db.close()
  }
}


describe('CLI 端到端(真子进程黑盒,T7)', () => {
  // spec 覆盖标准「模块间集成 · 命令层」第 1 行;T7 完成标准 1
  it('全链路六步:project add → session create → import → resume → worktree create → remove,每步退 0 且 stdout 可 JSON.parse', async () => {
    const root = makeTempDir('soloport-e2e-flow-')
    const storePath = join(root, 'store.sqlite')
    const agentHome = join(root, 'agent-home')
    const repo = join(root, 'repo')
    initRepo(repo)
    // store 里的项目路径经 addProject 归一(正斜杠),transcript cwd 写同一形状,归一化比较必然相等
    writeClaudeTranscript(agentHome, repo.replace(/\\/g, '/'))
    const env = envFor(storePath, agentHome)

    // ① 加项目
    const added = await runCliProcess(['project', 'add', '--path', repo], env)
    expect(added.code).toBe(0)
    expect(added.stderr).toBe('')
    const project = dataOf(added.json)['project'] as ProjectView
    expect(project.id).not.toBe('')
    expect(project.path.replace(/\\/g, '/')).toBe(repo.replace(/\\/g, '/'))

    // ② 建会话
    const created = await runCliProcess(
      ['session', 'create', '--project', project.id, '--agent', 'claude'],
      env
    )
    expect(created.code).toBe(0)
    expect(created.stderr).toBe('')
    const session = dataOf(created.json)['session'] as SessionView
    expect(session.projectId).toBe(project.id)
    expect(session.agentId).toBe('claude')

    // ③ 导入(期望值来源:spec 集成表第 1 行,import 返回 {imported:1})
    const imported = await runCliProcess(['import', '--project', project.id, '--agent', 'claude'], env)
    expect(imported.code).toBe(0)
    expect(imported.stderr).toBe('')
    expect(dataOf(imported.json)).toMatchObject({ imported: 1, skipped: 0 })

    // ④ 出续接参数(claude 续接 argv 同源 Orca agent-resume-argv:['claude','--resume',id])
    const resumed = await runCliProcess(
      ['resume', '--agent', 'claude', '--external', E2E_SESSION_ID],
      env
    )
    expect(resumed.code).toBe(0)
    expect(resumed.stderr).toBe('')
    expect(dataOf(resumed.json)).toEqual({
      program: 'claude',
      args: ['--resume', E2E_SESSION_ID],
      unsupportedResume: false
    })

    // ⑤ 建 worktree(目录固定 <项目>/.worktree/<名称>,brief 第 5 节第 8 条)
    const worktreeName = 'feat-e2e'
    const worktreePath = join(repo, '.worktree', worktreeName)
    const wt = await spawnCli(
      ['worktree', 'create', '--project', project.id, '--name', worktreeName],
      env
    )
    if (!GIT_USABLE) {
      // 契约「失败与退出」:git 缺失用 GIT_MISSING 断言而非 skip
      expect(wt.code).toBe(1)
      expect(failureOf(wt.stderr).error.code).toBe('GIT_MISSING')
    } else {
      expect(wt.code).toBe(0)
      expect(wt.stderr).toBe('')
      expect(JSON.parse(wt.stdout)).toMatchObject({
        ok: true,
        data: { path: worktreePath, branch: worktreeName }
      })
      expect(existsSync(worktreePath)).toBe(true)
    }

    // ⑥ 删 worktree
    const removed = await spawnCli(
      ['worktree', 'remove', '--project', project.id, '--name', worktreeName],
      env
    )
    if (!GIT_USABLE) {
      expect(removed.code).toBe(1)
      expect(failureOf(removed.stderr).error.code).toBe('GIT_MISSING')
    } else {
      expect(removed.code).toBe(0)
      expect(removed.stderr).toBe('')
      expect(JSON.parse(removed.stdout)).toMatchObject({
        ok: true,
        data: { removed: true, forced: false }
      })
      expect(existsSync(worktreePath)).toBe(false)
    }

    // 磁盘实况:库可解析(没写坏),自建记录与导入记录都在
    const rows = sessionsOnDisk(storePath)
    expect(rows).toHaveLength(2)
    expect(rows.some((row) => row.id === session.id && row.origin === 'created')).toBe(true)
    expect(
      rows.some(
        (row) => row.external_session_id === E2E_SESSION_ID && row.origin === 'imported'
      )
    ).toBe(true)
  }, 30_000) // 六步真子进程链(含 git 与 import 扫描),机器负载下 5s 默认超时会假红

  // spec 集成表第 2 行 + brief 第 7 节 I1 第 10 条:未知 id 退 1,结构化错误,stdout 为空
  it('失败封套(未知 id):session get --id nope 退 1、code SESSION_NOT_FOUND、stdout 空', async () => {
    const root = makeTempDir('soloport-e2e-fail-id-')
    const run = await spawnCli(['session', 'get', '--id', 'nope'], envFor(join(root, 'store.sqlite')))

    expect(run.code).toBe(1)
    // stdout 在失败时必须为空:人类日志与数据不得混进 stdout(brief I1 第 10 条)
    expect(run.stdout).toBe('')
    const failure = failureOf(run.stderr)
    expect(failure.ok).toBe(false)
    expect(failure.error.code).toBe('SESSION_NOT_FOUND')
    expect(failure.error.message).not.toBe('')
  })

  // spec 集成表第 3 行 + brief I1 第 10 条:坏参数退 2
  it('失败封套(坏参数):project frobnicate 退 2、code USAGE、stdout 空', async () => {
    const root = makeTempDir('soloport-e2e-fail-usage-')
    const run = await spawnCli(['project', 'frobnicate'], envFor(join(root, 'store.sqlite')))

    expect(run.code).toBe(2)
    expect(run.stdout).toBe('')
    expect(failureOf(run.stderr).error.code).toBe('USAGE')
  })

  // spec 集成表第 3 行 + brief I1 第 10 条:成功时 stdout 只有一个 JSON 对象
  it('stdout 纯净:project list 成功时 trim 后以 { 开头以 } 结尾、JSON.parse 成功、stderr 为空', async () => {
    const root = makeTempDir('soloport-e2e-stdout-')
    const run = await spawnCli(['project', 'list'], envFor(join(root, 'store.sqlite')))

    expect(run.code).toBe(0)
    expect(run.stderr).toBe('')
    const trimmed = run.stdout.trim()
    expect(trimmed.startsWith('{')).toBe(true)
    expect(trimmed.endsWith('}')).toBe(true)
    expect(() => JSON.parse(trimmed)).not.toThrow()
    // 只有一个 JSON 对象:整段 stdout 就是一行内容加一个收尾换行
    expect(run.stdout).toBe(`${trimmed}\n`)
  })

  // spec 集成表第 4 行 + brief I1 第 15 条:两个子进程同时写,无丢更新、文件没写坏。
  // 刻意不用 import 当并发者:它是唯一跨扫描持锁的写命令(T2 结论),并发用例要避开这条路径
  it('并发两条写命令:两个子进程各 session create,两条记录都在且文件可解析', { timeout: 15_000 }, async () => {
    const root = makeTempDir('soloport-e2e-concurrent-')
    const storePath = join(root, 'store.sqlite')
    const env = envFor(storePath)
    const added = await runCliProcess(['project', 'add', '--path', root], env)
    const projectId = (dataOf(added.json)['project'] as ProjectView).id

    const [first, second] = await Promise.all([
      spawnCli(['session', 'create', '--project', projectId], env),
      spawnCli(['session', 'create', '--project', projectId], env)
    ])
    expect(first.code).toBe(0)
    expect(second.code).toBe(0)
    const idFirst = (dataOf(JSON.parse(first.stdout))['session'] as SessionView).id
    const idSecond = (dataOf(JSON.parse(second.stdout))['session'] as SessionView).id
    expect(idFirst).not.toBe(idSecond)

    // 磁盘实况:库可解析(没写坏),两条记录都在(没丢更新)
    const ids = sessionsOnDisk(storePath).map((row) => row.id)
    expect(ids).toContain(idFirst)
    expect(ids).toContain(idSecond)
  })

  // spec 集成表第 5 行 + brief 第二期 3:坏文件留档备查,从空库继续服务,不拦命令。
  // 存储换 SQLite 后损坏面只剩 legacy JSON 一侧:塞坏 store.json,首次命令触发迁移走 quarantine
  it('损坏恢复:塞坏 legacy store.json 再 project add,出现 *.corrupt-* 留档且新库含该项目', async () => {
    const root = makeTempDir('soloport-e2e-corrupt-')
    const storePath = join(root, 'store.sqlite')
    const legacyPath = join(root, 'store.json')
    const garbage = '{"version":1,"projects":['
    writeFileSync(legacyPath, garbage, 'utf8')

    const run = await runCliProcess(['project', 'add', '--path', root], envFor(storePath))
    expect(run.code).toBe(0)
    expect(run.stderr).toBe('')
    const projectId = (dataOf(run.json)['project'] as ProjectView).id

    // 坏文件改名留档,内容原样备查
    const quarantined = readdirSync(root).filter((name) => name.startsWith('store.json.corrupt-'))
    expect(quarantined).toHaveLength(1)
    expect(readFileSync(join(root, quarantined[0] ?? ''), 'utf8')).toBe(garbage)

    // 新库从干净状态重建,含刚加的项目
    const db = new DatabaseSync(storePath)
    try {
      const rows = db.prepare('SELECT id FROM projects ORDER BY rowid').all() as { id: string }[]
      expect(rows.map((row) => row.id)).toContain(projectId)
    } finally {
      db.close()
    }
  })
})
