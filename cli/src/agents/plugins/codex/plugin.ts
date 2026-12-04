// Codex CLI 插件包:身份 + 会话扫描挂接(spec「CLI 侧 agent 定义」;续接参数 resumeArgv 由 T5 补)
import type { CliAgent } from '../../agent-registry.js'
import { scanCodex } from './scan.js'

export const codexPlugin: CliAgent = {
  id: 'codex',
  name: 'Codex CLI',
  command: 'codex',
  // T6 移植:~/.codex/sessions 下的 rollout(含 .zst 变体,双形态取舍见 codex-rollout-files.ts)
  scan: scanCodex
}
