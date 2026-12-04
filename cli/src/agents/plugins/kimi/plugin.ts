// Kimi Code 插件包:身份 + 会话扫描挂接(spec「CLI 侧 agent 定义」;别名 kimi-code 沿用 Orca catalog;
// 续接参数 resumeArgv 由 T5 补)
import type { CliAgent } from '../../agent-registry.js'
import { scanKimi } from './scan.js'

export const kimiPlugin: CliAgent = {
  id: 'kimi',
  name: 'Kimi Code',
  command: 'kimi',
  aliases: ['kimi-code'],
  // T6 移植:<home>/.kimi-code 的 state.json + session_index.jsonl 双源(Ported from Orca scanners/kimi)
  scan: scanKimi
}
