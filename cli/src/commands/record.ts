// record 组:观测器与续接路径的写回。每个命令只改自己那几个字段,写回后返回最新记录。

import type { Session } from '../store/load.js'
import { codedError } from '../store/load.js'
import { storePaths } from '../store/paths.js'
import { sessionRecords } from '../store/records.js'
import { updateStore } from '../store/save.js'
import { defineCommand, parseCommandArgs, requireFlag, usageError } from './index.js'

function present(session: Session | undefined, id: string): Session {
  if (session === undefined) {
    throw codedError('SESSION_NOT_FOUND', `会话记录不存在:${id}`)
  }
  return session
}

defineCommand({
  group: 'record',
  action: 'claim',
  about: '续接认领:写 terminalId,不改 state',
  run: async (args) => {
    const values = parseCommandArgs(args, ['id', 'terminal'])
    const id = requireFlag(values, 'id')
    const terminal = requireFlag(values, 'terminal')
    const session = await updateStore(storePaths(), (store) => {
      sessionRecords.claim(store, { id, terminal })
      return sessionRecords.get(store, id)
    })
    return { session: present(session, id) }
  }
})

defineCommand({
  group: 'record',
  action: 'bind-terminal',
  about: '观测器绑定终端:写 terminalId',
  run: async (args) => {
    const values = parseCommandArgs(args, ['id', 'terminal'])
    const id = requireFlag(values, 'id')
    const terminal = requireFlag(values, 'terminal')
    const session = await updateStore(storePaths(), (store) => {
      sessionRecords.bindTerminal(store, { id, terminal })
      return sessionRecords.get(store, id)
    })
    return { session: present(session, id) }
  }
})

defineCommand({
  group: 'record',
  action: 'set-external',
  about: '写回 agent 侧对话 id 与原标题(用户改过名时不覆盖标题)',
  run: async (args) => {
    const values = parseCommandArgs(args, ['id', 'external', 'title'])
    const id = requireFlag(values, 'id')
    const external = requireFlag(values, 'external')
    const title = values['title']
    const session = await updateStore(storePaths(), (store) => {
      if (typeof title === 'string') {
        sessionRecords.setExternal(store, { id, external, title })
      } else {
        sessionRecords.setExternal(store, { id, external })
      }
      return sessionRecords.get(store, id)
    })
    return { session: present(session, id) }
  }
})

defineCommand({
  group: 'record',
  action: 'set-state',
  about: '标记会话存活(live)或已退出(exited)',
  run: async (args) => {
    const values = parseCommandArgs(args, ['id', 'state'])
    const id = requireFlag(values, 'id')
    const state = requireFlag(values, 'state')
    if (state !== 'live' && state !== 'exited') {
      throw usageError(`--state 只接受 live / exited,收到:${state}`)
    }
    const session = await updateStore(storePaths(), (store) => {
      sessionRecords.setState(store, { id, state })
      return sessionRecords.get(store, id)
    })
    return { session: present(session, id) }
  }
})

defineCommand({
  group: 'record',
  action: 'set-project',
  about: '改会话归属(终端 cd 到另一个已登记项目)',
  run: async (args) => {
    const values = parseCommandArgs(args, ['id', 'project'])
    const id = requireFlag(values, 'id')
    const projectId = requireFlag(values, 'project')
    const session = await updateStore(storePaths(), (store) => {
      sessionRecords.move(store, { id, projectId })
      return sessionRecords.get(store, id)
    })
    return { session: present(session, id) }
  }
})

defineCommand({
  group: 'record',
  action: 'set-agent',
  about: '写会话的 agent(--agent "" 表示退回 shell 会话)',
  run: async (args) => {
    const values = parseCommandArgs(args, ['id', 'agent'])
    const id = requireFlag(values, 'id')
    const agent = values['agent']
    if (typeof agent !== 'string') {
      throw usageError('缺少 --agent(空串表示退回 shell 会话)')
    }
    const agentId = agent === '' ? null : agent
    const session = await updateStore(storePaths(), (store) => {
      sessionRecords.setAgent(store, { id, agentId })
      return sessionRecords.get(store, id)
    })
    return { session: present(session, id) }
  }
})

defineCommand({
  group: 'record',
  action: 'touch',
  about: '刷新 lastOpenedAt',
  run: async (args) => {
    const values = parseCommandArgs(args, ['id'])
    const id = requireFlag(values, 'id')
    const session = await updateStore(storePaths(), (store) => {
      sessionRecords.touch(store, id)
      return sessionRecords.get(store, id)
    })
    return { session: present(session, id) }
  }
})
