// settings 组:产品设置的读出与写入。设置项集合按 spec 数据结构,追加项在这里加默认值与校验。

import { validateHome } from '../home-config/validate.js'
import { codedError, loadStore } from '../store/load.js'
import { storePaths } from '../store/paths.js'
import { updateStore } from '../store/save.js'
import { defineCommand, parseCommandArgs, requireFlag, usageError } from './index.js'

defineCommand({
  group: 'settings',
  action: 'get',
  about: '读取设置',
  run: async () => ({ settings: loadStore(storePaths().store).settings })
})

defineCommand({
  group: 'settings',
  action: 'set',
  about: '写一项设置(键:defaultAgentId / closePromptDismissed / uiFontSize)',
  run: async (args) => {
    const values = parseCommandArgs(args, ['key', 'value'])
    const key = requireFlag(values, 'key')
    const value = values['value']
    if (typeof value !== 'string') {
      throw usageError('缺少 --value')
    }

    const settings = await updateStore(storePaths(), (store) => {
      switch (key) {
        case 'defaultAgentId':
          // 空串表示清掉这项,回到「没设默认 agent」
          if (value === '') {
            delete store.settings.defaultAgentId
          } else {
            store.settings.defaultAgentId = value
          }
          break
        case 'closePromptDismissed':
          if (value !== 'true' && value !== 'false') {
            throw usageError('closePromptDismissed 只接受 true / false')
          }
          store.settings.closePromptDismissed = value === 'true'
          break
        case 'uiFontSize':
          // 界面字号(px):T22 2026-12-07 用户要求可配;写入后由设置弹窗转写 herdr 的
          // settings.json(ui_font_size),重启应用生效。10..24 是可读范围的工程约定。
          {
            const size = Number(value)
            if (!Number.isFinite(size) || size < 10 || size > 24) {
              throw usageError('uiFontSize 只接受 10..24 的数字')
            }
            store.settings.uiFontSize = size
          }
          break
        default:
          throw usageError(`未知设置项:${key}(可用:defaultAgentId / closePromptDismissed / uiFontSize)`)
      }
      return store.settings
    })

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
