// Claude Code 插件包:身份 + 会话扫描挂接(spec「CLI 侧 agent 定义」;续接参数 resumeArgv 由 T5 补)
import type { CliAgent } from '../../agent-registry.js'
import { scanClaude } from './scan.js'

export const claudePlugin: CliAgent = {
  id: 'claude',
  name: 'Claude Code',
  command: 'claude',
  // T6 移植:~/.claude/projects 下的编码目录 + jsonl 解析(Ported from Orca scanners/claude)
  scan: scanClaude
}
