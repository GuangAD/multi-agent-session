// 记录操作的内存语义(不碰 fs):项目与会话的增删改查、space 指针、写回字段。

import { describe, expect, it } from 'vitest'

import type { Project, Store } from './load.js'
import { sessionRecords } from './records.js'

function project(id: string): Project {
  return { id, path: `D:/${id}`, name: id }
}

function emptyStore(...projects: Project[]): Store {
  return { version: 1, projects, sessions: [], settings: {} }
}

function catchError(run: () => void): { code?: string } | undefined {
  try {
    run()
  } catch (error) {
    return error as { code?: string }
  }
  return undefined
}

describe('sessionRecords · 建与读', () => {
  it('create({agentId: null}):生成 shell 记录,agentId 为 null、state 为 live、origin 为 created;项目不存在时抛 PROJECT_NOT_FOUND', () => {
    const store = emptyStore(project('p1'))

    // 期望值来源:测试规格 #11 + brief 第 7 节 I1 第 13 条
    const session = sessionRecords.create(store, { projectId: 'p1', agentId: null })

    expect(session.agentId).toBeNull()
    expect(session.state).toBe('live')
    expect(session.origin).toBe('created')
    expect(session.projectId).toBe('p1')
    expect(typeof session.id).toBe('string')
    expect(session.id.length).toBeGreaterThan(0)
    expect(Number.isNaN(Date.parse(session.createdAt))).toBe(false)
    expect(store.sessions).toEqual([session])

    // 期望值来源:契约 create「projectId 不存在时抛 PROJECT_NOT_FOUND」
    const caught = catchError(() =>
      sessionRecords.create(store, { projectId: 'nope', agentId: null })
    )
    expect(caught?.code).toBe('PROJECT_NOT_FOUND')
    expect(store.sessions).toHaveLength(1)
  })

  it('get:未知 id 返回 undefined 不抛;已知 id 返回同一条记录', () => {
    const store = emptyStore(project('p1'))
    const session = sessionRecords.create(store, { projectId: 'p1', agentId: null })

    // 期望值来源:测试规格 #16 + 契约 get 注释
    expect(sessionRecords.get(store, 'no-such-session')).toBeUndefined()
    expect(sessionRecords.get(store, session.id)).toBe(session)
  })
})

describe('sessionRecords · 改名与回填', () => {
  it('rename 后回填 agent 标题:标题保持用户改名,titleNamed 为真,agent 原标题落在 externalTitle', () => {
    const store = emptyStore(project('p1'))
    const session = sessionRecords.create(store, { projectId: 'p1', agentId: 'claude' })

    // 期望值来源:测试规格 #12 + brief 第 5 节第 10 条「用户改过标题的标记」
    sessionRecords.rename(store, { id: session.id, title: '我的会话' })

    expect(session.title).toBe('我的会话')
    expect(session.titleNamed).toBe(true)

    sessionRecords.setExternal(store, { id: session.id, external: 'ext-1', title: 'Agent Title' })

    expect(session.title).toBe('我的会话')
    expect(session.externalTitle).toBe('Agent Title')
    expect(session.externalSessionId).toBe('ext-1')
  })
})

describe('sessionRecords · 删除与归属', () => {
  it('removeByProject:返回 3 个 id,sessions 少 3 条,别的项目的记录不动', () => {
    const store = emptyStore(project('p1'), project('p2'))
    const removedIds = [0, 1, 2].map(
      () => sessionRecords.create(store, { projectId: 'p1', agentId: null }).id
    )
    const survivor = sessionRecords.create(store, { projectId: 'p2', agentId: null })

    // 期望值来源:测试规格 #13 + brief 第 4 节第 11 条「移除项目连带移除会话记录」
    const removed = sessionRecords.removeByProject(store, 'p1')

    expect(removed).toHaveLength(3)
    expect(new Set(removed)).toEqual(new Set(removedIds))
    expect(store.sessions).toEqual([survivor])
  })

  it('move 到不存在的项目:抛 PROJECT_NOT_FOUND,归属不变;未知会话抛 SESSION_NOT_FOUND', () => {
    const store = emptyStore(project('p1'))
    const session = sessionRecords.create(store, { projectId: 'p1', agentId: null })

    // 期望值来源:测试规格 #14 + 契约 move 注释
    const caught = catchError(() =>
      sessionRecords.move(store, { id: session.id, projectId: 'no-such-project' })
    )

    expect(caught?.code).toBe('PROJECT_NOT_FOUND')
    expect(session.projectId).toBe('p1')
    expect(
      catchError(() => sessionRecords.move(store, { id: 'nope', projectId: 'p1' }))?.code
    ).toBe('SESSION_NOT_FOUND')
  })
})

describe('sessionRecords · 项目 space 指针', () => {
  it('set-space 写 id 再清空:写回后读得该 id,清空后字段缺省、读作 null', () => {
    const store = emptyStore(project('p1'))

    // 期望值来源:测试规格 #15 + brief 第 7 节 I1 第 16 条
    sessionRecords.setSpace(store, { id: 'p1', spaceId: 'space-7' })
    expect(store.projects[0]?.spaceId).toBe('space-7')

    sessionRecords.setSpace(store, { id: 'p1', spaceId: null })
    expect(store.projects[0]?.spaceId ?? null).toBeNull()
    expect(Object.hasOwn(store.projects[0] ?? {}, 'spaceId')).toBe(false)

    const caught = catchError(() => sessionRecords.setSpace(store, { id: 'nope', spaceId: 'x' }))
    expect(caught?.code).toBe('PROJECT_NOT_FOUND')
  })
})
