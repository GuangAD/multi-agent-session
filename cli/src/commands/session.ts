// session 组:列出、查看、新建、改名、删除。会话记录只存元数据,不碰 agent 存储。

import type { Session, SessionWorktree } from '../store/load.js'
import { codedError, loadStore } from '../store/load.js'
import { storePaths } from '../store/paths.js'
import { sessionRecords } from '../store/records.js'
import { updateStore } from '../store/save.js'
import { defineCommand, parseCommandArgs, requireFlag, usageError } from './index.js'

function byCreatedDesc(left: Session, right: Session): number {
  return right.createdAt.localeCompare(left.createdAt)
}

function present(session: Session | undefined, id: string): Session {
  if (session === undefined) {
    throw codedError('SESSION_NOT_FOUND', `会话记录不存在:${id}`)
  }
  return session
}

defineCommand({
  group: 'session',
  action: 'list',
  about: '列出会话(可按项目过滤,创建时间倒序)',
  run: async (args) => {
    const values = parseCommandArgs(args, ['project'])
    const store = loadStore(storePaths().store)
    const projectId = values['project']
    if (typeof projectId !== 'string') {
      return { sessions: [...store.sessions].sort(byCreatedDesc) }
    }
    if (!store.projects.some((project) => project.id === projectId)) {
      throw codedError('PROJECT_NOT_FOUND', `项目不存在:${projectId}`)
    }
    return { sessions: sessionRecords.listByProject(store, projectId) }
  }
})

defineCommand({
  group: 'session',
  action: 'get',
  about: '按 id 查一条会话记录',
  run: async (args) => {
    const values = parseCommandArgs(args, ['id'])
    const id = requireFlag(values, 'id')
    const store = loadStore(storePaths().store)
    return { session: present(sessionRecords.get(store, id), id) }
  }
})

defineCommand({
  group: 'session',
  action: 'create',
  about: '建一条会话记录(不带 --agent 即 shell 会话;--terminal 建记录并在同一事务认领终端)',
  run: async (args) => {
    const values = parseCommandArgs(args, [
      'project',
      'agent',
      'worktree',
      'branch',
      'base',
      'terminal'
    ])
    const projectId = requireFlag(values, 'project')
    const agent = values['agent']
    const agentId = typeof agent === 'string' && agent !== '' ? agent : null
    const worktreePath = values['worktree']
    const hasWorktree = typeof worktreePath === 'string' && worktreePath !== ''
    // --branch / --base 是 worktree 的分支信息,单独给没有落点;静默忽略会让调用方以为生效了
    if (!hasWorktree) {
      const stray = ['branch', 'base'].filter((flag) => typeof values[flag] === 'string')
      if (stray.length > 0) {
        throw usageError(`--${stray.join(' / --')} 只能与 --worktree 一起用`)
      }
    }
    const worktree: SessionWorktree | undefined =
      hasWorktree && typeof worktreePath === 'string'
        ? {
            path: worktreePath,
            branch: requireFlag(values, 'branch'),
            baseBranch: requireFlag(values, 'base')
          }
        : undefined
    // --terminal(T6 复合命令):建记录并在同一事务认领终端,替代调用方 create+claim 两连调。
    // 给了就必填(requireFlag:空串归 USAGE「缺少 --terminal」);hc 认领标签仍归调用方贴(宿主通道,CLI 够不到)
    const terminal = values['terminal']
    const claimTerminal = terminal !== undefined ? requireFlag(values, 'terminal') : undefined

    const session = await updateStore(storePaths(), (store) => {
      const created = sessionRecords.create(
        store,
        worktree === undefined ? { projectId, agentId } : { projectId, agentId, worktree }
      )
      // 同一事务内认领:created 还没落盘就写 terminalId,整库一次写回(无第二笔写)
      if (claimTerminal !== undefined) {
        sessionRecords.claim(store, { id: created.id, terminal: claimTerminal })
      }
      return created
    })
    return { session }
  }
})

defineCommand({
  group: 'session',
  action: 'rename',
  about: '改应用侧显示名(置 titleNamed,agent 标题不再覆盖)',
  run: async (args) => {
    const values = parseCommandArgs(args, ['id', 'title'])
    const id = requireFlag(values, 'id')
    const title = requireFlag(values, 'title')
    const session = await updateStore(storePaths(), (store) => {
      sessionRecords.rename(store, { id, title })
      return sessionRecords.get(store, id)
    })
    return { session: present(session, id) }
  }
})

defineCommand({
  group: 'session',
  action: 'remove',
  about: '删除一条会话记录(不动 agent 存储)',
  run: async (args) => {
    const values = parseCommandArgs(args, ['id'])
    const id = requireFlag(values, 'id')
    await updateStore(storePaths(), (store) => {
      if (!sessionRecords.remove(store, id)) {
        throw codedError('SESSION_NOT_FOUND', `会话记录不存在:${id}`)
      }
    })
    return { sessionId: id }
  }
})
