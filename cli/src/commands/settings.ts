// settings 组:产品设置的读出与写入。设置项集合按 spec 数据结构,追加项在这里加默认值与校验。
// 设置不入库(J-021):读写走与库同目录的独立 settings.json(spec 模块契约 readSettings/writeSettings 行),
// 并发写语义为「最后写赢」(spec 技术选型第 5 条),原子 rename 保证不半写。

import { validateHome } from '../home-config/validate.js'
import { codedError } from '../store/load.js'
import { storePaths } from '../store/paths.js'
import { readSettings, writeSettings } from '../store/settings-file.js'
import { defineCommand, parseCommandArgs, requireFlag, usageError } from './index.js'

defineCommand({
  group: 'settings',
  action: 'get',
  about: '读取设置',
  run: async () => ({ settings: readSettings(storePaths().settings) })
})

defineCommand({
  group: 'settings',
  action: 'set',
  about: '写一项设置(键:defaultAgentId / closePromptDismissed)',
  run: async (args) => {
    const values = parseCommandArgs(args, ['key', 'value'])
    const key = requireFlag(values, 'key')
    const value = values['value']
    if (typeof value !== 'string') {
      throw usageError('缺少 --value')
    }

    // 读改写三步同步完成,毫秒级窗口;写失败按 STORE_IO 出(原文件没动过,原子 rename 保证)
    const paths = storePaths()
    const settings = readSettings(paths.settings)
    switch (key) {
      case 'defaultAgentId':
        // 空串表示清掉这项,回到「没设默认 agent」
        if (value === '') {
          delete settings.defaultAgentId
        } else {
          settings.defaultAgentId = value
        }
        break
      case 'closePromptDismissed':
        if (value !== 'true' && value !== 'false') {
          throw usageError('closePromptDismissed 只接受 true / false')
        }
        settings.closePromptDismissed = value === 'true'
        break
      default:
        throw usageError(`未知设置项:${key}(可用:defaultAgentId / closePromptDismissed)`)
    }
    writeSettings(paths.settings, settings)

    return { settings }
  }
})

defineCommand({
  group: 'settings',
  action: 'validate-home',
  about: '只读校验随包 home(--dir <home>):JSON、主题字段、core、ctrl-n、pi.tint',
  run: async (args) => {
    const values = parseCommandArgs(args, ['dir'])
    const dir = requireFlag(values, 'dir')
    const report = await validateHome(dir)
    if (!report.ok) {
      const detail = report.errors
        .map((entry) => `${entry.file} ${entry.field}: ${entry.message}`)
        .join('\n')
      // 校验失败是运行失败而不是用法错误:退出码 1,detail 逐条带文件与字段
      throw codedError('STORE_IO', `home 校验失败:${report.errors.length} 项`, detail)
    }
    return report
  }
})
