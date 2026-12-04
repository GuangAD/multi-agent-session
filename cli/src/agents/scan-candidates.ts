// 命令层一次性扫描:按 agentId 取插件的 scan,原样转发 projectPath 与 ctx
// (scan 命令与 T11 续接回填共用;导入入口 T4 亦经由同一批插件 scan)。
// 插件缺失或没有 scan → 返回空数组(调用方按 0 候选处理);插件 scan 抛错 → 原样上抛,
// 由命令层定错误码(scan 命令与导入层各自描码,本模块不吞不描)。
import { agentById } from './agent-registry.js'
import type { ImportCandidate } from './agent-registry.js'
// 装载真实插件清单(注册表不自带清单,唯一登记点在 plugins/index;依赖方向 plugins → registry)
import './plugins/index.js'

export async function scanCandidates(p: {
  agentId: string
  projectPath: string
  homeDir?: string
}): Promise<ImportCandidate[]> {
  const scan = agentById(p.agentId)?.scan
  if (!scan) {
    return []
  }
  // exactOptionalPropertyTypes:homeDir 缺席时不造 { homeDir: undefined } 键
  return scan(p.projectPath, p.homeDir === undefined ? undefined : { homeDir: p.homeDir })
}
