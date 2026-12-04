// Claude Code 插件包:身份 + 会话扫描/续接参数挂接(spec「CLI 侧 agent 定义」)
import type { CliAgent } from '../../agent-registry.js'
import { scanClaude } from './scan.js'

export const claudePlugin: CliAgent = {
  id: 'claude',
  name: 'Claude Code',
  command: 'claude',
  // T6 移植:~/.claude/projects 下的编码目录 + jsonl 解析(Ported from Orca scanners/claude)
  scan: scanClaude,
  // T5:续接参数。外部参照 Orca agent-resume-argv.ts case 'claude' 原文
  // ['claude', '--resume', id](可选 effort 不做);此处按裁决返回参数部分,无 id → null
  resumeArgv: (ref) => (ref.id ? ['--resume', ref.id] : null)
}
