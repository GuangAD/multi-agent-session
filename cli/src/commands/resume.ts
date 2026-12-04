// resume 组:续接参数(单命令组,调用串 `resume --agent <id> [--external <id>] [--command <cmd>]`,
// spec 命令面原文)。纯翻译:查插件出 {program, args, unsupportedResume},不启动任何程序、不碰 store;
// 未知 agent 带 --command 原样返回该命令 + unsupportedResume:true,不带则 AGENT_UNKNOWN(brief 第 5 节第 7、24 条)。
import { buildResume } from '../resume/build.js'
import { defineCommand, parseCommandArgs, requireFlag } from './index.js'
import type { CommandFlagValues } from './index.js'

// parseCommandArgs 声明的都是 string 型 flag;CommandFlagValues 的宽类型收窄成 string | undefined,
// 缺席时不造键(exactOptionalPropertyTypes,与 run-import 的 homeDir 同口径)
function optionalFlag(values: CommandFlagValues, name: string): string | undefined {
  const value = values[name]
  return typeof value === 'string' ? value : undefined
}

defineCommand({
  group: 'resume',
  action: 'build',
  about: '续接:由 agent 与外部会话 id 出启动程序与参数(--agent id [--external id] [--command 命令])',
  run: async (args) => {
    const values = parseCommandArgs(args, ['agent', 'external', 'command'])
    const agentId = requireFlag(values, 'agent')
    const external = optionalFlag(values, 'external')
    const command = optionalFlag(values, 'command')
    return buildResume({
      agentId,
      ...(external !== undefined ? { external } : {}),
      ...(command !== undefined ? { command } : {})
    })
  }
})
