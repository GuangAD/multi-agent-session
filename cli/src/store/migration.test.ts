// 一次性迁移(migrateIfNeeded)的七类夹具回放(测试规格 #2~#7):
// 正常迁移 / 坏 JSON / 半写 JSON / 已有留档 / 库非空 / 打断重跑 / settings 拆分。
// 期望值全部来自夹具基线(fixture/legacy-store.json)与手写 SQL 字面量,佐证读直查,不走 loadStore。
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import legacyFixture from './fixture/legacy-store.json' with { type: 'json' }
import { runCli } from '../commands/index.js'
import '../commands/project.js'
import '../commands/record.js'
import '../commands/session.js'
import { closeDb, openDb } from './db.js'
import { migrateIfNeeded } from './migration.js'
import type { StorePaths } from './paths.js'
import { updateStore } from './save.js'
import { readSettings, writeSettings } from './settings-file.js'

let tempDir: string
let paths: StorePaths
let jsonPath: string

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'soloport-migration-'))
  paths = { store: join(tempDir, 'store.sqlite'), settings: join(tempDir, 'settings.json') }
  jsonPath = join(tempDir, 'store.json')
})

afterEach(() => {
  closeDb(paths.store)
  rmSync(tempDir, { recursive: true, force: true })
})

function fileNames(): string[] {
  return readdirSync(tempDir)
}

function importedArchives(): string[] {
  return fileNames().filter((name) => name.startsWith('store.json.imported-'))
}

function corruptArchives(): string[] {
  return fileNames().filter((name) => name.startsWith('store.json.corrupt-'))
}

// 库内行数直查(两表均零行 = 库空的唯一口径,契约 Review Focus 的判定顺序锚点)
async function rowCounts(): Promise<{ projects: number; sessions: number }> {
  const db = await openDb(paths.store)
  const projects = db.prepare('SELECT COUNT(*) AS n FROM projects').get() as { n: number }
  const sessions = db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }
  return { projects: projects.n, sessions: sessions.n }
}

describe('migrateIfNeeded 七类夹具回放', () => {
  it('正常迁移:满字段旧 JSON 逐字段入库、顺序不变,改名留档,settings 先拆', async () => {
    const legacyContent = `${JSON.stringify(legacyFixture, null, 2)}\n`
    writeFileSync(jsonPath, legacyContent, 'utf8')
    const db = await openDb(paths.store)

    await migrateIfNeeded(paths)

    // 期望值来源:夹具基线逐字段(手写 SQL 字面量比对,列名/列值一一对应)
    const projects = db.prepare('SELECT id, path, name, space_id FROM projects ORDER BY rowid').all()
    expect(projects).toEqual([
      { id: '11111111-1111-4111-8111-111111111111', path: 'D:/demo/app', name: 'app', space_id: null },
      {
        id: '22222222-2222-4222-8222-222222222222',
        path: 'D:/demo/web',
        name: 'web',
        space_id: 'space-9'
      }
    ])
    expect(db.prepare('SELECT * FROM sessions ORDER BY rowid').all()).toEqual([
      {
        id: 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaa1',
        project_id: '11111111-1111-4111-8111-111111111111',
        agent_id: 'claude',
        title: '手动改的名',
        title_named: 1,
        external_title: 'Agent 标题',
        created_at: '2026-12-01T10:00:00.000Z',
        last_opened_at: '2026-12-05T09:30:00.000Z',
        activity_at: '2026-12-04T18:00:00.000Z',
        origin: 'created',
        external_session_id: 'ext-app-1',
        state: 'live',
        terminal_id: 'term-a',
        worktree_path: 'D:/demo/app/.worktree/feat',
        worktree_branch: 'feat',
        worktree_base_branch: 'main'
      },
      {
        id: 'aaaaaaaa-2222-4222-8222-aaaaaaaaaaa2',
        project_id: '22222222-2222-4222-8222-222222222222',
        agent_id: 'kimi',
        title: '导入的会话',
        title_named: null,
        external_title: null,
        created_at: '2026-12-02T10:00:00.000Z',
        last_opened_at: null,
        activity_at: '2026-12-03T12:00:00.000Z',
        origin: 'imported',
        external_session_id: 'session_k1',
        state: 'exited',
        terminal_id: null,
        worktree_path: null,
        worktree_branch: null,
        worktree_base_branch: null
      },
      {
        id: 'aaaaaaaa-3333-4333-8333-aaaaaaaaaaa3',
        project_id: '11111111-1111-4111-8111-111111111111',
        agent_id: null,
        title: 'shell',
        title_named: null,
        external_title: null,
        created_at: '2026-12-03T10:00:00.000Z',
        last_opened_at: null,
        activity_at: null,
        origin: 'created',
        external_session_id: null,
        state: 'live',
        terminal_id: null,
        worktree_path: null,
        worktree_branch: null,
        worktree_base_branch: null
      }
    ])

    // 库即真值侧的定稿形状:user_version=1 + 五条 sessions 索引与一条 projects 唯一索引(spec DDL)
    const version = db.prepare('PRAGMA user_version').get() as { user_version: number }
    expect(version.user_version).toBe(1)
    const indexNames = (
      db.prepare(`SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name`).all() as {
        name: string
      }[]
    )
      .map((row) => row.name)
      .filter((name) => name.startsWith('idx_'))
    expect(indexNames).toEqual([
      'idx_projects_path',
      'idx_sessions_created',
      'idx_sessions_external',
      'idx_sessions_project_created',
      'idx_sessions_terminal',
      'idx_sessions_worktree'
    ])

    // 留档:改名不删除,内容原样(brief 第 2 节目标 2)
    const archives = importedArchives()
    expect(archives).toHaveLength(1)
    expect(readFileSync(join(tempDir, archives[0] ?? ''), 'utf8')).toBe(legacyContent)
    expect(existsSync(jsonPath)).toBe(false)

    // settings 先拆:独立文件两键(测试规格 #8)
    expect(readSettings(paths.settings)).toEqual({
      defaultAgentId: 'claude',
      closePromptDismissed: true
    })
  })

  it('坏 JSON:留档 *.corrupt-*,空库继续,不抛', async () => {
    writeFileSync(jsonPath, '这不是JSON{{{', 'utf8')

    await expect(migrateIfNeeded(paths)).resolves.toBeUndefined()

    expect(await rowCounts()).toEqual({ projects: 0, sessions: 0 })
    expect(corruptArchives()).toHaveLength(1)
    expect(importedArchives()).toHaveLength(0)
    expect(existsSync(jsonPath)).toBe(false)
    // 坏文件不该产生 settings
    expect(existsSync(paths.settings)).toBe(false)
  })

  it('半写 JSON(截断字节流):同坏 JSON 路径', async () => {
    writeFileSync(jsonPath, '{"version":1,"projects":[{"id":"p1"', 'utf8')

    await expect(migrateIfNeeded(paths)).resolves.toBeUndefined()

    expect(await rowCounts()).toEqual({ projects: 0, sessions: 0 })
    expect(corruptArchives()).toHaveLength(1)
    expect(importedArchives()).toHaveLength(0)
  })


  // 守卫用例(评审 I2):可解析但违反库约束的旧数据(孤儿会话,FOREIGN KEY 拦截)——
  // 留档停重试。反向验证:去掉 catch 里的约束判断后本用例转红(jsonPath 仍在、corrupt 为空)。
  it('孤儿会话(违反库约束):留档 *.corrupt-* 停重试,库零行,无 imported 留档', async () => {
    const orphan = {
      version: 1,
      projects: [],
      sessions: [
        {
          id: 's-orphan',
          projectId: 'p-missing',
          agentId: null,
          title: '孤儿',
          createdAt: '2026-12-01T10:00:00.000Z',
          origin: 'created',
          state: 'live'
        }
      ],
      settings: {}
    }
    writeFileSync(jsonPath, `${JSON.stringify(orphan, null, 2)}\n`, 'utf8')

    await expect(migrateIfNeeded(paths)).resolves.toBeUndefined()
    expect(await rowCounts()).toEqual({ projects: 0, sessions: 0 })
    expect(corruptArchives()).toHaveLength(1)
    expect(importedArchives()).toHaveLength(0)
    expect(existsSync(jsonPath)).toBe(false)

    // 二次启动:文件已留档,幂等闸门直接返回,不再产生第二份留档(停重试的证据)
    await migrateIfNeeded(paths)
    expect(corruptArchives()).toHaveLength(1)
  })
  it('仅有 imported 留档(旧 JSON 已不在):不迁移不报错,库不动', async () => {
    writeFileSync(join(tempDir, 'store.json.imported-1700000000000'), '{"version":1}', 'utf8')

    await expect(migrateIfNeeded(paths)).resolves.toBeUndefined()

    // 期望值来源:测试规格 #5 + brief 第 7 节第二期 2「已有留档不重复导入」
    expect(await rowCounts()).toEqual({ projects: 0, sessions: 0 })
    expect(importedArchives()).toHaveLength(1)
    expect(corruptArchives()).toHaveLength(0)
    expect(existsSync(paths.settings)).toBe(false)
  })

  it('库非空 + JSON 在:跳过迁移,JSON 字节原样', async () => {
    await openDb(paths.store)
    await updateStore(paths, (store) => {
      store.projects.push({ id: 'p-live', path: 'D:/live', name: 'live' })
    })
    const legacyContent = `${JSON.stringify(legacyFixture, null, 2)}\n`
    writeFileSync(jsonPath, legacyContent, 'utf8')

    await migrateIfNeeded(paths)

    // 期望值来源:测试规格 #6 + brief 第 7 节第二期 2「库已存在不重复导入」
    expect(await rowCounts()).toEqual({ projects: 1, sessions: 0 })
    expect(readFileSync(jsonPath, 'utf8')).toBe(legacyContent)
    expect(importedArchives()).toHaveLength(0)
    expect(corruptArchives()).toHaveLength(0)
  })

  it('导入事务内注入抛错:不拦启动,库零行、JSON 未改名;重跑完整导入', async () => {
    const legacyContent = `${JSON.stringify(legacyFixture, null, 2)}\n`
    writeFileSync(jsonPath, legacyContent, 'utf8')
    const db = await openDb(paths.store)

    // 注入点:命中 projects 的 INSERT 一次后恢复,后续调用走真 prepare
    const realPrepare = db.prepare.bind(db)
    const prepareSpy = vi
      .spyOn(db, 'prepare')
      .mockImplementation((sql: string): ReturnType<typeof realPrepare> => {
        if (sql.includes('INSERT INTO projects')) {
          throw new Error('注入的迁移中断')
        }
        return realPrepare(sql)
      })

    // 期望值来源:测试规格 #7 + brief 第 7 节第二期 6「打断重跑不留半份数据」
    // 契约「不拦启动」:迁移失败不抛出中断进程
    await expect(migrateIfNeeded(paths)).resolves.toBeUndefined()

    expect(await rowCounts()).toEqual({ projects: 0, sessions: 0 })
    expect(existsSync(jsonPath)).toBe(true)
    expect(importedArchives()).toHaveLength(0)

    prepareSpy.mockRestore()
    await migrateIfNeeded(paths)

    expect(await rowCounts()).toEqual({ projects: 2, sessions: 3 })
    expect(importedArchives()).toHaveLength(1)
    expect(existsSync(jsonPath)).toBe(false)
  })

  it('settings 拆分:旧 JSON 两键落到独立文件,read/writeSettings 行为不变', async () => {
    writeFileSync(jsonPath, JSON.stringify(legacyFixture), 'utf8')

    await migrateIfNeeded(paths)

    // 期望值来源:测试规格 #8「settings.json 两键;get/set 行为不变」
    expect(readSettings(paths.settings)).toEqual({
      defaultAgentId: 'claude',
      closePromptDismissed: true
    })
    writeSettings(paths.settings, { defaultAgentId: 'kimi' })
    expect(readSettings(paths.settings)).toEqual({ defaultAgentId: 'kimi' })
  })

  it('封套对拍:夹具 JSON 迁移后,project list / session list / record claim 出参与夹具基线逐字节一致', async () => {
    // 期望值来源:夹具基线(手写对象字面量,键序 = 旧 JSON 键序 = 封套逐字节形状)。
    // 基线三份手算:projects 保插入序;session list 按创建时间倒序;claim 在记录尾部追加 terminalId。
    // stdout 字节流 = JSON.stringify(封套) + '\n'(writeSuccess 唯一出口),逐字节比对即是封套零变化。
    writeFileSync(jsonPath, `${JSON.stringify(legacyFixture, null, 2)}\n`, 'utf8')

    const savedStoreEnv = process.env['SOLOPORT_STORE']
    process.env['SOLOPORT_STORE'] = paths.store
    const stdoutChunks: string[] = []
    const spy = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation((chunk: string | Uint8Array): boolean => {
        stdoutChunks.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString())
        return true
      })
    try {
      await migrateIfNeeded(paths)

      await runCli(['project', 'list'])
      await runCli(['session', 'list', '--project', '11111111-1111-4111-8111-111111111111'])
      await runCli([
        'record',
        'claim',
        '--id',
        'aaaaaaaa-2222-4222-8222-aaaaaaaaaaa2',
        '--terminal',
        'term-x'
      ])
    } finally {
      spy.mockRestore()
      if (savedStoreEnv === undefined) {
        delete process.env['SOLOPORT_STORE']
      } else {
        process.env['SOLOPORT_STORE'] = savedStoreEnv
      }
    }

    const envelopeOf = (data: unknown): string => `${JSON.stringify({ ok: true, data })}\n`
    const projectListBaseline = envelopeOf({
      projects: [
        { id: '11111111-1111-4111-8111-111111111111', path: 'D:/demo/app', name: 'app' },
        {
          id: '22222222-2222-4222-8222-222222222222',
          path: 'D:/demo/web',
          name: 'web',
          spaceId: 'space-9'
        }
      ]
    })
    const sessionListBaseline = envelopeOf({
      sessions: [
        {
          id: 'aaaaaaaa-3333-4333-8333-aaaaaaaaaaa3',
          projectId: '11111111-1111-4111-8111-111111111111',
          agentId: null,
          title: 'shell',
          createdAt: '2026-12-03T10:00:00.000Z',
          origin: 'created',
          state: 'live'
        },
        {
          // 键序 = 旧 normalizeSession 的建对象序(基础七键在前,可选按检查序追加),
          // 与迁移前出参逐字节一致(load.ts toSessionJson 同序)
          id: 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaa1',
          projectId: '11111111-1111-4111-8111-111111111111',
          agentId: 'claude',
          title: '手动改的名',
          createdAt: '2026-12-01T10:00:00.000Z',
          origin: 'created',
          state: 'live',
          titleNamed: true,
          externalTitle: 'Agent 标题',
          lastOpenedAt: '2026-12-05T09:30:00.000Z',
          activityAt: '2026-12-04T18:00:00.000Z',
          externalSessionId: 'ext-app-1',
          terminalId: 'term-a',
          worktree: { path: 'D:/demo/app/.worktree/feat', branch: 'feat', baseBranch: 'main' }
        }
      ]
    })
    const recordClaimBaseline = envelopeOf({
      session: {
        // 键序 = 旧 normalizeSession 基础七键 + activityAt + externalSessionId,
        // claim 新写的 terminalId 追加在对象尾部(旧世界同形)
        id: 'aaaaaaaa-2222-4222-8222-aaaaaaaaaaa2',
        projectId: '22222222-2222-4222-8222-222222222222',
        agentId: 'kimi',
        title: '导入的会话',
        createdAt: '2026-12-02T10:00:00.000Z',
        origin: 'imported',
        state: 'exited',
        activityAt: '2026-12-03T12:00:00.000Z',
        externalSessionId: 'session_k1',
        terminalId: 'term-x'
      }
    })

    expect(stdoutChunks).toEqual([projectListBaseline, sessionListBaseline, recordClaimBaseline])
  })
})
