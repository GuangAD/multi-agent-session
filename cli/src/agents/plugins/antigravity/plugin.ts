// Antigravity 插件包:身份 + 会话扫描挂接(spec「CLI 侧 agent 定义」;命令名 agy 沿用 Orca catalog;
// 续接参数 resumeArgv 由 T5 补)
import type { CliAgent } from '../../agent-registry.js'
import { scanAntigravity } from './scan.js'

export const antigravityPlugin: CliAgent = {
  id: 'antigravity',
  name: 'Antigravity',
  command: 'agy',
  // T6 移植:brain transcript + history/WorkspaceURIs 关联 cwd(Ported from Orca scanners/antigravity)
  scan: scanAntigravity
}
