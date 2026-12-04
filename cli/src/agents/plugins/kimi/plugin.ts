// Kimi Code 插件包:身份 + 会话扫描/续接参数挂接(spec「CLI 侧 agent 定义」;别名 kimi-code 沿用 Orca catalog)
import type { CliAgent } from '../../agent-registry.js'
import { scanKimi } from './scan.js'

export const kimiPlugin: CliAgent = {
  id: 'kimi',
  name: 'Kimi Code',
  command: 'kimi',
  aliases: ['kimi-code'],
  // T6 移植:<home>/.kimi-code 的 state.json + session_index.jsonl 双源(Ported from Orca scanners/kimi)
  scan: scanKimi,
  // T5:续接参数。外部参照 Orca agent-resume-argv.ts case 'kimi' 原文 ['kimi', '--session', id]
  // Why: Kimi resumes by id with --session; sessions are work-dir-scoped (enforced by callers).
  // 此处按裁决返回参数部分,无 id → null
  resumeArgv: (ref) => (ref.id ? ['--session', ref.id] : null)
}
