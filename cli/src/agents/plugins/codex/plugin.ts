// Codex CLI 插件包:身份 + 会话扫描/续接参数挂接(spec「CLI 侧 agent 定义」)
import type { CliAgent } from '../../agent-registry.js'
import { scanCodex } from './scan.js'

export const codexPlugin: CliAgent = {
  id: 'codex',
  name: 'Codex CLI',
  command: 'codex',
  // T6 移植:~/.codex/sessions 下的 rollout(含 .zst 变体,双形态取舍见 codex-rollout-files.ts)
  scan: scanCodex,
  // T5:续接参数。外部参照 Orca agent-resume-argv.ts case 'codex' 原文
  // ['codex', 'resume', id](resume 子命令,非 --flag);此处按裁决返回参数部分,无 id → null
  resumeArgv: (ref) => (ref.id ? ['resume', ref.id] : null)
}
