// T4 契约测试 · seam `import.runImport`(模块内单测,只验去重与归属;扫描解析由 T3 的 fixture 回放承接)
// 期望值来源:brief.md 第 7 节 I1 第 2 条(同批导入两次,第二次全部跳过)、spec.md 覆盖标准「import」表、
// T4 契约「处理策略 / 失败与退出」;扫描函数经入参注入桩,不碰磁盘上的 agent 存储。
// store 用内存对象 + sessionRecords.addProject(项目路径归一化走真逻辑),落盘不经手(由命令层兜)。
// cwd 匹配用例(#3)真经 matchProjectDir 走(runImport 内部调用),不在本文件重复断言纯函数本身。
import { describe, expect, it } from 'vitest'

import type { CliAgent, ImportCandidate } from '../agents/agent-registry.js'
import type { Store } from '../store/load.js'
import { sessionRecords } from '../store/records.js'
import { dedupeKey, runImport } from './run-import.js'

const PROJECT_PATH = 'D:/work/myapp'

function emptyStore(): Store {
  return { version: 1, projects: [], sessions: [], settings: {} }
}

function candidate(externalSessionId: string, cwd: string): ImportCandidate {
  return { externalSessionId, cwd, externalTitle: `标题 ${externalSessionId}` }
}

describe('runImport(T4 契约测试规格)', () => {
  it('#1+#2 首次导入 5 条候选全入库;同批再导一次 imported 0 / skipped 5', async () => {
    const store = emptyStore()
    const project = sessionRecords.addProject(store, { path: PROJECT_PATH })
    const candidates = [1, 2, 3, 4, 5].map((n) => candidate(`ext-${n}`, PROJECT_PATH))
    const scan: CliAgent['scan'] = async () => candidates
    const args = {
      projectId: project.id,
      agentId: 'claude',
      agentName: 'Claude Code',
      projectPath: project.path,
      scan
    }

    // 期望值来源:spec.md 覆盖标准「import」#1(5 条入库,skipped 0)← brief.md 第 7 节 I1 第 2 条
    expect(await runImport(store, args)).toEqual({ imported: 5, skipped: 0 })
    expect(store.sessions).toHaveLength(5)
    expect(
      store.sessions.every(
        (session) =>
          session.origin === 'imported' &&
          session.projectId === project.id &&
          session.agentId === 'claude' &&
          session.externalSessionId !== undefined &&
          // 期望值来源:spec「会话结束 → 记录标 exited,不删」+ brief 第 5 节第 36 条;历史导入属已结束集合(评审 M1)
          session.state === 'exited'
      )
    ).toBe(true)

    // 期望值来源:spec.md 覆盖标准「import」#2(同批再来一次,imported 0,skipped 5)
    expect(await runImport(store, args)).toEqual({ imported: 0, skipped: 5 })
    expect(store.sessions).toHaveLength(5)
  })

  it('#3 cwd 四形状:子目录不入库且不计 skipped;尾斜杠 / Windows 大小写 / 反斜杠都算命中入库', async () => {
    const store = emptyStore()
    const project = sessionRecords.addProject(store, { path: PROJECT_PATH })
    // 期望值来源:spec.md 覆盖标准「import」#3 + brief.md 第 9 节路径风险
    // (归一化后精确比较:子目录不算同一目录;尾斜杠 / Windows 大小写 / 反斜杠都算同一目录);
    // 匹配判定真经 runImport → matchProjectDir 走(T3 无独立单测,本用例即其行为覆盖)
    const result = await runImport(store, {
      projectId: project.id,
      agentId: 'claude',
      agentName: 'Claude Code',
      projectPath: project.path,
      scan: async () => [
        candidate('sub', 'D:/work/myapp/sub'), // 子目录:不属于本项目
        candidate('trail', 'D:/work/myapp/'), // 尾斜杠不同:命中
        candidate('case', 'D:/Work/MYAPP'), // Windows 大小写不同:命中
        candidate('back', 'D:\\work\\myapp') // 反斜杠写法:命中
      ]
    })
    expect(result).toEqual({ imported: 3, skipped: 0 })
    expect(store.sessions.map((session) => session.externalSessionId).sort()).toEqual([
      'back',
      'case',
      'trail'
    ])
  })

  it('#4 projectId 已删的同键孤儿记录不拦路,照样导入', async () => {
    const store = emptyStore()
    const project = sessionRecords.addProject(store, { path: PROJECT_PATH })
    // 孤儿记录手工构造(removeProject 会连带删会话,这只验去重集合的过滤):
    // 期望值来源:spec.md 覆盖标准「import」#4 ← brief.md 第 7 节 I1 第 3 条(删除项目再加回能重新导入)
    store.sessions.push({
      id: 'orphan-1',
      projectId: 'ghost-project',
      agentId: 'claude',
      title: '旧记录',
      createdAt: '2026-01-01T00:00:00.000Z',
      origin: 'imported',
      externalSessionId: 'ext-1',
      state: 'exited'
    })
    const result = await runImport(store, {
      projectId: project.id,
      agentId: 'claude',
      agentName: 'Claude Code',
      projectPath: project.path,
      scan: async () => [candidate('ext-1', PROJECT_PATH)]
    })
    expect(result).toEqual({ imported: 1, skipped: 0 })
    expect(store.sessions).toHaveLength(2)
  })

  it('#5 同 agent 同 id 两份候选、一个 cwd 匹配一个不匹配:只导匹配那条', async () => {
    const store = emptyStore()
    const project = sessionRecords.addProject(store, { path: PROJECT_PATH })
    // 期望值来源:spec.md 覆盖标准「import」#5(只按 cwd 匹配收本项目的)← T4 契约处理策略
    const result = await runImport(store, {
      projectId: project.id,
      agentId: 'claude',
      agentName: 'Claude Code',
      projectPath: project.path,
      scan: async () => [candidate('ext-1', PROJECT_PATH), candidate('ext-1', 'D:/elsewhere')]
    })
    expect(result).toEqual({ imported: 1, skipped: 0 })
    expect(store.sessions).toHaveLength(1)
    expect(store.sessions[0]?.externalSessionId).toBe('ext-1')
  })

  it('#6 claude 与 codex 各一条同 id 字符串:两条都入库(键含 agentId)', async () => {
    const store = emptyStore()
    const project = sessionRecords.addProject(store, { path: PROJECT_PATH })
    // 期望值来源:T4 契约「键含 agentId」;dedupeKey 字面 = `${agentId}\u0000${externalSessionId}`(契约逐字)
    expect(dedupeKey({ agentId: 'claude', externalSessionId: 'shared-id' })).toBe(
      'claude\u0000shared-id'
    )
    const args = {
      projectId: project.id,
      agentName: 'Claude Code',
      projectPath: project.path,
      scan: async () => [candidate('shared-id', PROJECT_PATH)]
    }
    expect(
      await runImport(store, { ...args, agentId: 'claude' })
    ).toEqual({ imported: 1, skipped: 0 })
    expect(
      await runImport(store, { ...args, agentId: 'codex' })
    ).toEqual({ imported: 1, skipped: 0 })
    expect(store.sessions).toHaveLength(2)
  })

  it('#7 scan 缺省(未知 agent / 未挂扫描器):{imported:0, skipped:0},不抛', async () => {
    const store = emptyStore()
    const project = sessionRecords.addProject(store, { path: PROJECT_PATH })
    // 期望值来源:spec.md 覆盖标准「import」#7 ← T4 契约完成标准 3(无扫描器按 0/0 返回,不报错)
    const result = await runImport(store, {
      projectId: project.id,
      agentId: 'noscan',
      agentName: 'noscan',
      projectPath: project.path
    })
    expect(result).toEqual({ imported: 0, skipped: 0 })
    expect(store.sessions).toHaveLength(0)
  })

  it('#9 无 externalTitle 候选 title 取 agentName;无 activityAt 候选该键整个缺省(不写 undefined)', async () => {
    const store = emptyStore()
    const project = sessionRecords.addProject(store, { path: PROJECT_PATH })
    // 期望值来源:契约「agentName:无标题候选的兜底标题」字面 + ImportCandidate.activityAt 可选
    // (缺省形状 = 键不出现,不写 undefined 值;评审 M2)
    const result = await runImport(store, {
      projectId: project.id,
      agentId: 'claude',
      agentName: 'Claude Code',
      projectPath: project.path,
      scan: async () => [
        // 无标题(带 activityAt):title 退回 agentName,externalTitle 键不出现
        {
          externalSessionId: 'no-title',
          cwd: PROJECT_PATH,
          activityAt: '2026-12-01T00:00:00.000Z'
        },
        // 无 activityAt(candidate() 恒带标题):activityAt 键不出现
        candidate('no-activity', PROJECT_PATH)
      ]
    })
    expect(result).toEqual({ imported: 2, skipped: 0 })
    const noTitle = store.sessions.find((s) => s.externalSessionId === 'no-title')
    const noActivity = store.sessions.find((s) => s.externalSessionId === 'no-activity')
    expect(noTitle).toBeDefined()
    expect(noActivity).toBeDefined()
    expect(noTitle?.title).toBe('Claude Code')
    expect('externalTitle' in (noTitle as object)).toBe(false)
    expect('activityAt' in (noActivity as object)).toBe(false)
  })

  it('#8 项目不存在 → PROJECT_NOT_FOUND;扫描抛错 → IMPORT_FAILED(带原文)且 store 不变', async () => {
    const store = emptyStore()
    const project = sessionRecords.addProject(store, { path: PROJECT_PATH })

    // 期望值来源:T4 契约「失败与退出」:项目不存在转 PROJECT_NOT_FOUND
    let notFound: (Error & { code?: string }) | undefined
    try {
      await runImport(store, {
        projectId: 'no-such-project',
        agentId: 'claude',
        agentName: 'Claude Code',
        projectPath: PROJECT_PATH,
        scan: async () => [candidate('ext-1', PROJECT_PATH)]
      })
    } catch (error) {
      notFound = error as Error & { code?: string }
    }
    expect(notFound?.code).toBe('PROJECT_NOT_FOUND')
    expect(store.sessions).toHaveLength(0)

    // 期望值来源:T4 契约「失败与退出」:扫描抛错转 IMPORT_FAILED(带原文),store 不变
    // (实现抛在改 store 之前,命令层因此不落盘 → 原文件不变)
    let failed: (Error & { code?: string; detail?: string }) | undefined
    try {
      await runImport(store, {
        projectId: project.id,
        agentId: 'claude',
        agentName: 'Claude Code',
        projectPath: project.path,
        scan: async () => {
          throw new Error('EACCES: permission denied, open ~/.claude/projects')
        }
      })
    } catch (error) {
      failed = error as Error & { code?: string; detail?: string }
    }
    expect(failed?.code).toBe('IMPORT_FAILED')
    expect(failed?.message).toContain('EACCES: permission denied')
    expect(store.sessions).toHaveLength(0)
  })
})
