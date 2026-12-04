// Pi 插件包:身份 + 会话扫描挂接(spec「CLI 侧 agent 定义」;续接参数 resumeArgv 由 T5 补)
import type { CliAgent } from '../../agent-registry.js'
import { scanPi } from './scan.js'

export const piPlugin: CliAgent = {
  id: 'pi',
  name: 'Pi',
  command: 'pi',
  // T6 移植:<home>/.pi/agent/sessions 下的编码桶 + graph 转录解析(Ported from Orca graph-parsers)
  scan: scanPi
}
