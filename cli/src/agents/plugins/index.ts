// 插件清单:CLI 侧注册表的唯一登记点(接缝)
// 新增 agent = 新增 plugins/<id>/ 插件包(plugin.ts + 可选 scan.ts + fixtures + test)+ 此处一行。
// 装载方式:命令层(scan-candidates.ts)与需要真实注册表的测试 import 本模块(注册表本体不自带清单,
// 也不 import 任何具体插件——依赖方向:plugins → agent-registry,反向即违例)。
import { registerAgents } from '../agent-registry.js'
import { antigravityPlugin } from './antigravity/plugin.js'
import { claudePlugin } from './claude/plugin.js'
import { codexPlugin } from './codex/plugin.js'
import { kimiPlugin } from './kimi/plugin.js'
import { piPlugin } from './pi/plugin.js'

// 固定清单,顺序 = claude / codex / antigravity / pi / kimi(契约规定,即 listAgents 的出参顺序)
registerAgents([claudePlugin, codexPlugin, antigravityPlugin, piPlugin, kimiPlugin])
