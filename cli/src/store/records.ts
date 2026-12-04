// 记录操作:项目与会话的内存增删改查。只改传入的 Store,不碰文件;落盘由 updateStore 兜住。

import { randomUUID } from 'node:crypto'
import { basename, resolve } from 'node:path'

import type { ErrorCode } from '../output.js'
import type { Project, Session, SessionWorktree, Store } from './load.js'
import { codedError } from './load.js'

function notFound(code: ErrorCode, id: string, what: string): Error {
  return codedError(code, `${what}不存在:${id}`)
}

// 项目路径不变量:绝对路径、正斜杠、去尾斜杠。Windows 下比较时折叠大小写
function normalizeProjectPath(input: string): string {
  const forward = resolve(input).replace(/\\/g, '/')
  const trimmed = forward.length > 1 ? forward.replace(/\/+$/, '') : forward
  return /^[A-Za-z]:$/.test(trimmed) ? `${trimmed}/` : trimmed
}

function pathKey(path: string): string {
  return process.platform === 'win32' ? path.toLowerCase() : path
}

function findSession(store: Store, id: string): Session {
  const session = store.sessions.find((entry) => entry.id === id)
  if (session === undefined) {
    throw notFound('SESSION_NOT_FOUND', id, '会话记录')
  }
  return session
}

function findProject(store: Store, id: string): Project {
  const project = store.projects.find((entry) => entry.id === id)
  if (project === undefined) {
    throw notFound('PROJECT_NOT_FOUND', id, '项目')
  }
  return project
}

function setTerminal(store: Store, p: { id: string; terminal: string }): void {
  findSession(store, p.id).terminalId = p.terminal
}

export const sessionRecords = {
  // 项目侧(项目与会话同属一份内存记录;契约函数节只逐条列了会话侧)
  addProject(store: Store, p: { path: string; name?: string }): Project {
    const path = normalizeProjectPath(p.path)
    const key = pathKey(path)
    const existing = store.projects.find((entry) => pathKey(entry.path) === key)
    if (existing !== undefined) {
      throw codedError('PROJECT_EXISTS', `项目已存在:${path}`, existing.id)
    }
    const project: Project = { id: randomUUID(), path, name: p.name ?? basename(path) }
    store.projects.push(project)
    return project
  },

  renameProject(store: Store, p: { id: string; name: string }): Project {
    const project = findProject(store, p.id)
    project.name = p.name
    return project
  },

  removeProject(store: Store, id: string): { projectId: string; sessionIds: string[] } {
    findProject(store, id)
    store.projects = store.projects.filter((entry) => entry.id !== id)
    return { projectId: id, sessionIds: sessionRecords.removeByProject(store, id) }
  },

  // 清空用 null(也接受空串):字段整个去掉,读取时缺失即 null
  setSpace(store: Store, p: { id: string; spaceId: string | null }): Project {
    const project = findProject(store, p.id)
    if (p.spaceId === null || p.spaceId === '') {
      delete project.spaceId
      return project
    }
    project.spaceId = p.spaceId
    return project
  },

  listProjects(store: Store): Project[] {
    return [...store.projects]
  },

  // 会话侧
  create(
    store: Store,
    p: { projectId: string; agentId: string | null; worktree?: SessionWorktree }
  ): Session {
    findProject(store, p.projectId)
    const session: Session = {
      id: randomUUID(),
      projectId: p.projectId,
      agentId: p.agentId,
      title: p.agentId ?? 'shell',
      createdAt: new Date().toISOString(),
      origin: 'created',
      state: 'live'
    }
    if (p.worktree !== undefined) {
      session.worktree = p.worktree
    }
    store.sessions.push(session)
    return session
  },

  // 改名即用户表态:titleNamed 立住,之后 agent 侧标题回填不覆盖
  rename(store: Store, p: { id: string; title: string }): void {
    const session = findSession(store, p.id)
    session.title = p.title
    session.titleNamed = true
  },

  remove(store: Store, id: string): boolean {
    const index = store.sessions.findIndex((entry) => entry.id === id)
    if (index === -1) {
      return false
    }
    store.sessions.splice(index, 1)
    return true
  },

  removeByProject(store: Store, projectId: string): string[] {
    const removed = store.sessions.filter((entry) => entry.projectId === projectId)
    store.sessions = store.sessions.filter((entry) => entry.projectId !== projectId)
    return removed.map((entry) => entry.id)
  },

  listByProject(store: Store, projectId: string): Session[] {
    return store.sessions
      .filter((entry) => entry.projectId === projectId)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  },

  get(store: Store, id: string): Session | undefined {
    return store.sessions.find((entry) => entry.id === id)
  },

  move(store: Store, p: { id: string; projectId: string }): void {
    const session = findSession(store, p.id)
    findProject(store, p.projectId)
    session.projectId = p.projectId
  },

  // 续接认领与观测器绑定都写 terminalId;claim 不改 state,退出态由 setState 单独维护
  claim(store: Store, p: { id: string; terminal: string }): void {
    setTerminal(store, p)
  },

  bindTerminal(store: Store, p: { id: string; terminal: string }): void {
    setTerminal(store, p)
  },

  // 回填 agent 侧对话 id 与原标题。用户改过名(titleNamed)时标题不动
  setExternal(store: Store, p: { id: string; external: string; title?: string }): void {
    const session = findSession(store, p.id)
    session.externalSessionId = p.external
    if (p.title === undefined) {
      return
    }
    session.externalTitle = p.title
    if (session.titleNamed !== true) {
      session.title = p.title
    }
  },

  setState(store: Store, p: { id: string; state: 'live' | 'exited' }): void {
    findSession(store, p.id).state = p.state
  },

  // agentId 为 null 表示退回 shell 会话
  setAgent(store: Store, p: { id: string; agentId: string | null }): void {
    findSession(store, p.id).agentId = p.agentId
  },

  touch(store: Store, id: string): void {
    findSession(store, id).lastOpenedAt = new Date().toISOString()
  }
}
