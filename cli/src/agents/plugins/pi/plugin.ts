// Pi 插件包:身份 + 会话扫描/续接参数挂接(spec「CLI 侧 agent 定义」)
import type { CliAgent } from '../../agent-registry.js'
import { scanPi } from './scan.js'

export const piPlugin: CliAgent = {
  id: 'pi',
  name: 'Pi',
  command: 'pi',
  // T6 移植:<home>/.pi/agent/sessions 下的编码桶 + graph 转录解析(Ported from Orca graph-parsers)
  scan: scanPi,
  // T5:续接参数(2026-11-23 用户裁决:pi 1.6.0 的 --session 接受完整/部分 id,pi 退出时自打印
  // 「To resume this session: pi --session <id>」即官方推荐形态,命令行不携带转录路径);
  // 无 id → null,调用方原样拉起。
  resumeArgv: (ref) => (ref.id ? ['--session', ref.id] : null)
}
