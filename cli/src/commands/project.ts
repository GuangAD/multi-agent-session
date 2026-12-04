// project 组:列出、添加、改名、删除、绑定 space。写命令一律在锁内重读再写回。

import { loadStore } from '../store/load.js'
import { storePaths } from '../store/paths.js'
import { sessionRecords } from '../store/records.js'
import { updateStore } from '../store/save.js'
import { defineCommand, parseCommandArgs, requireFlag, usageError } from './index.js'

defineCommand({
  group: 'project',
  action: 'list',
  about: '列出全部项目(按添加顺序)',
  run: async () => ({ projects: sessionRecords.listProjects(loadStore(storePaths().store)) })
})

defineCommand({
  group: 'project',
  action: 'add',
  about: '添加项目:路径归一化后去重',
  run: async (args) => {
    const values = parseCommandArgs(args, ['path'])
    const path = requireFlag(values, 'path')
    const project = await updateStore(storePaths(), (store) =>
      sessionRecords.addProject(store, { path })
    )
    return { project }
  }
})

defineCommand({
  group: 'project',
  action: 'rename',
  about: '改项目显示名(不动磁盘目录)',
  run: async (args) => {
    const values = parseCommandArgs(args, ['id', 'name'])
    const id = requireFlag(values, 'id')
    const name = requireFlag(values, 'name')
    const project = await updateStore(storePaths(), (store) =>
      sessionRecords.renameProject(store, { id, name })
    )
    return { project }
  }
})

defineCommand({
  group: 'project',
  action: 'remove',
  about: '移除项目,连带移除其下会话记录(不动磁盘)',
  run: async (args) => {
    const values = parseCommandArgs(args, ['id'])
    const id = requireFlag(values, 'id')
    return updateStore(storePaths(), (store) => sessionRecords.removeProject(store, id))
  }
})

defineCommand({
  group: 'project',
  action: 'set-space',
  about: '绑定/清空项目的 herdr space 指针(--space "" 清空)',
  run: async (args) => {
    const values = parseCommandArgs(args, ['id', 'space'])
    const id = requireFlag(values, 'id')
    const space = values['space']
    if (typeof space !== 'string') {
      throw usageError('缺少 --space(空串表示清空)')
    }
    const project = await updateStore(storePaths(), (store) =>
      sessionRecords.setSpace(store, { id, spaceId: space === '' ? null : space })
    )
    return { project }
  }
})
