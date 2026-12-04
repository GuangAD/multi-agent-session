// Antigravity 插件包:身份 + 会话扫描/续接参数挂接(spec「CLI 侧 agent 定义」;命令名 agy 沿用 Orca catalog)
import type { CliAgent } from '../../agent-registry.js'
import { scanAntigravity } from './scan.js'

export const antigravityPlugin: CliAgent = {
  id: 'antigravity',
  name: 'Antigravity',
  command: 'agy',
  // T6 移植:brain transcript + history/WorkspaceURIs 关联 cwd(Ported from Orca scanners/antigravity)
  scan: scanAntigravity,
  // T5:续接参数。外部参照 Orca agent-resume-argv.ts case 'antigravity' 原文
  // ['agy', '--conversation', id](conversation_id 键;agy 即本定义 command);
  // 此处按裁决返回参数部分,无 id → null
  resumeArgv: (ref) => (ref.id ? ['--conversation', ref.id] : null)
}
