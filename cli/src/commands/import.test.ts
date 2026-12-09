// import 命令守卫用例(2026-12-05 裁决补入,不计入 T4 契约 7 条;契约 7 条在 import/run-import.test.ts)
// 钉住的缺陷:runImport 要 await 异步扫描,若按契约原文塞进 updateStore 的同步 mutate,
// 落盘会在追加发生前完成 → 出参报 imported 5 而库里一条没有(静默丢写入)。
// 故本用例断言「库里确有导入的会话」,不只看出参数字;走真实 runCli 与单命令组省略 action 的
// spec 调用串(`import --project <id> --agent <id>`)。扫描用注册表探针注入固定候选,不碰本机 agent 存储。
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerAgents } from '../agents/agent-registry.js'
import { AGENT_HOME_ENV } from '../agents/agent-home.js'
import { runCli } from './index.js'
import './import.js'
import './project.js'
import { closeDb, openDb } from '../store/db.js'

const PROJECT_PATH = 'D:/work/import-guard'

// 探针插件:scan 返回固定候选(cwd 即项目目录),与磁盘、本机存储零耦合
registerAgents([
  {
    id: 'import-guard-probe',
    name: 'Import Guard Probe',
    command: 'import-guard-probe',
    scan: async () => [
      {
        externalSessionId: 'guard-ext-1',
        externalTitle: '守卫会话',
        cwd: PROJECT_PATH,
        activityAt: '2026-12-01T00:00:00.000Z'
      }
    ]
  }
])

interface CliResult {
  code: number
  stdout: string
  stderr: string
}

let tempDir: string
let savedStoreEnv: string | undefined
let storePath: string

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), 'soloport-import-cmd-'))
  storePath = join(tempDir, 'store.sqlite')
  savedStoreEnv = process.env['SOLOPORT_STORE']
  process.env['SOLOPORT_STORE'] = storePath
  // 进程入口钩子(main.ts)在测试里的等价物:进命令分发前先开库
  await openDb(storePath)
})

afterEach(async () => {
  // 库连接不关,Windows 上句柄占着目录,rm 删不掉(EPERM)
  closeDb(storePath)
  if (savedStoreEnv === undefined) {
    delete process.env['SOLOPORT_STORE']
  } else {
    process.env['SOLOPORT_STORE'] = savedStoreEnv
  }
  vi.restoreAllMocks()
  await rm(tempDir, { recursive: true, force: true })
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

// 落盘实况直查:开第二个连接读会话表(不走进程内缓存连接),snake_case 列映射回
// 对象键形(语义同 load.ts 行映射),断言保持旧 JSON 键名
async function onDiskSessions(): Promise<Record<string, unknown>[]> {
  const db = new DatabaseSync(storePath)
  try {
    const rows = db
      .prepare(
        `SELECT id, project_id, agent_id, title, activity_at, origin, external_session_id, state
         FROM sessions ORDER BY rowid`
      )
      .all() as {
      id: string
      project_id: string
      agent_id: string | null
      title: string
      activity_at: string | null
      origin: string
      external_session_id: string | null
      state: string
    }[]
    return rows.map((row) => ({
      id: row.id,
      projectId: row.project_id,
      agentId: row.agent_id,
      title: row.title,
      ...(row.activity_at === null ? {} : { activityAt: row.activity_at }),
      origin: row.origin,
      ...(row.external_session_id === null ? {} : { externalSessionId: row.external_session_id }),
      state: row.state
    }))
  } finally {
    db.close()
  }
}

describe('import 命令(守卫:落盘必须真有导入会话,不只是出参数字)', () => {
  it('导入后落盘 store 含 imported 记录;同批再导 {0,1} 落盘不变;坏项目与未知 agent 各按契约出参', async () => {
    // 1) 真实 project add 拿项目 id,再按 spec 调用串(省略 action)导入
    const added = await run(['project', 'add', '--path', PROJECT_PATH])
    expect(added.code, added.stderr).toBe(0)
    const projectId = (JSON.parse(added.stdout) as { data: { project: { id: string } } }).data.project
      .id

    const first = await run(['import', '--project', projectId, '--agent', 'import-guard-probe'])
    expect(first.code, first.stderr).toBe(0)
    // 期望值来源:spec 命令出参「import → {imported, skipped}」+ T4 完成标准 1(首次全入库)
    expect(JSON.parse(first.stdout)).toEqual({ ok: true, data: { imported: 1, skipped: 0 } })
    // 关键断言(钉住静默丢写入):出参数字之外,库里必须真有这条记录
    const sessions = await onDiskSessions()
    expect(sessions).toHaveLength(1)
    expect(sessions[0]).toMatchObject({
      projectId,
      agentId: 'import-guard-probe',
      origin: 'imported',
      externalSessionId: 'guard-ext-1',
      title: '守卫会话',
      activityAt: '2026-12-01T00:00:00.000Z'
    })

    // 2) 同批再导:完成标准 1(imported 0)+ 落盘仍 1 条(去重不产生重复)
    const second = await run(['import', '--project', projectId, '--agent', 'import-guard-probe'])
    expect(second.code, second.stderr).toBe(0)
    expect(JSON.parse(second.stdout)).toEqual({ ok: true, data: { imported: 0, skipped: 1 } })
    expect(await onDiskSessions()).toHaveLength(1)

    // 3) 项目不存在:PROJECT_NOT_FOUND 失败封套,退出码 1(stderr 一行 JSON,stdout 空)
    const badProject = await run(['import', '--project', 'no-such-id', '--agent', 'claude'])
    expect(badProject.code).toBe(1)
    expect(badProject.stdout).toBe('')
    expect(JSON.parse(badProject.stderr).error.code).toBe('PROJECT_NOT_FOUND')

    // 4) 未知 agent:完成标准 3,按 {0,0} 返回不报错,落盘不动
    const unknownAgent = await run(['import', '--project', projectId, '--agent', 'nope'])
    expect(unknownAgent.code, unknownAgent.stderr).toBe(0)
    expect(JSON.parse(unknownAgent.stdout)).toEqual({ ok: true, data: { imported: 0, skipped: 0 } })
    expect(await onDiskSessions()).toHaveLength(1)
  })
})

// 评审 I1 守卫:--agent 传别名时落盘与去重必须用解析后的规范 id,不是别名原串。
// 走真实 kimi 插件(唯一带别名的 agent,aliases ['kimi-code'],plugins/kimi/plugin.ts):
// SOLOPORT_AGENT_HOME 指临时目录造 .kimi-code 双源(state.json + session_index.jsonl),
// scanKimi 从中读出同一批候选,不碰本机 ~/.kimi-code。
describe('import 命令(守卫:--agent 别名解析成规范 id,kimi 与 kimi-code 是同一个 agent)', () => {
  it('kimi 先导 1 条;再以 kimi-code 导同一批:skipped = 第一次 imported,store 只有一批、agentId 为规范 id', async () => {
    // fixture:.kimi-code/sessions/<工作区>/session_guard/state.json 给 id/标题/时间,索引给 cwd
    const agentHome = join(tempDir, 'agent-home')
    const kimiHome = join(agentHome, '.kimi-code')
    await mkdir(join(kimiHome, 'sessions', 'ws', 'session_guard'), { recursive: true })
    await writeFile(
      join(kimiHome, 'sessions', 'ws', 'session_guard', 'state.json'),
      JSON.stringify({ title: '别名守卫会话', updatedAt: '2026-12-01T00:00:00.000Z' })
    )
    await writeFile(
      join(kimiHome, 'session_index.jsonl'),
      `${JSON.stringify({ sessionId: 'session_guard', workDir: PROJECT_PATH })}\n`
    )
    const savedAgentHome = process.env[AGENT_HOME_ENV]
    process.env[AGENT_HOME_ENV] = agentHome
    try {
      const added = await run(['project', 'add', '--path', PROJECT_PATH])
      expect(added.code, added.stderr).toBe(0)
      const projectId = (JSON.parse(added.stdout) as { data: { project: { id: string } } }).data
        .project.id

      // 期望值来源:spec 覆盖标准 import #1(首次全入库)+ 评审 I1(键用规范 id,拼写不分叉)
      const byId = await run(['import', '--project', projectId, '--agent', 'kimi'])
      expect(byId.code, byId.stderr).toBe(0)
      expect(JSON.parse(byId.stdout)).toEqual({ ok: true, data: { imported: 1, skipped: 0 } })

      // 同一批候选换别名 kimi-code 再导:去重键命中(两次同一 agent 身份),不是又入库一条
      const byAlias = await run(['import', '--project', projectId, '--agent', 'kimi-code'])
      expect(byAlias.code, byAlias.stderr).toBe(0)
      expect(JSON.parse(byAlias.stdout)).toEqual({ ok: true, data: { imported: 0, skipped: 1 } })

      const sessions = await onDiskSessions()
      expect(sessions).toHaveLength(1)
      expect(sessions[0]).toMatchObject({ agentId: 'kimi', externalSessionId: 'session_guard' })
    } finally {
      if (savedAgentHome === undefined) {
        delete process.env[AGENT_HOME_ENV]
      } else {
        process.env[AGENT_HOME_ENV] = savedAgentHome
      }
    }
  })
})
