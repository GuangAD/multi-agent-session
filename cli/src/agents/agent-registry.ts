// CLI 侧 agent 注册表:按 id/别名取插件、出五家清单,供 scan 命令、导入(T4)、续接(T5)统一取用
// (spec 数据结构「CLI 侧 agent 定义」;接缝:agentById/listAgents/registerAgents)
// 注册表本体不 import 任何具体插件、不自带固定清单——唯一登记点在 ./plugins/index.ts,
// 由命令模块与需要真实注册表的测试装载;新增 agent = 新增插件包 + 清单一行,注册表零改动。
// 不变量:五家 id 唯一;command 是裸命令名(不含路径,不在 CLI 里解析 PATH)。

/** agent 存储里的一条可导入候选;filePath 只服务回填与 codex 取舍,不落进记录 */
export interface ImportCandidate {
  externalSessionId: string
  externalTitle?: string
  filePath?: string
  cwd: string
  activityAt?: string // ISO
}

/** 一个 agent CLI 的 CLI 侧接入声明(身份 + 可选扫描/续接;图标与状态规则不进 CLI) */
export interface CliAgent {
  id: string // claude / codex / antigravity / pi / kimi
  name: string // Claude Code / Codex / Antigravity / Pi / Kimi Code
  command: string // claude / codex / agy / pi / kimi
  aliases?: string[] // kimi → kimi-code
  scan?: (projectPath: string, ctx?: { homeDir?: string }) => Promise<ImportCandidate[]>
  resumeArgv?: (ref: { id?: string }) => string[] | null // T5 续接参数,本任务不挂
}

// 内表:数组保注册顺序;id 直接索引,别名经归一命中同一定义
const agents: CliAgent[] = []
const idByIdOrAlias = new Map<string, string>()

/** 副作用登记:重复 id 或别名撞车都是编码错误,直接抛 */
export function registerAgents(plugins: CliAgent[]): void {
  for (const plugin of plugins) {
    if (idByIdOrAlias.has(plugin.id)) {
      throw new Error(`agent 定义重复注册:${plugin.id}`)
    }
    agents.push(plugin)
    idByIdOrAlias.set(plugin.id, plugin.id)
    for (const alias of plugin.aliases ?? []) {
      if (idByIdOrAlias.has(alias)) {
        throw new Error(`agent 别名重复注册:${alias}`)
      }
      idByIdOrAlias.set(alias, plugin.id)
    }
  }
}

/** 按 id 或别名查插件;纯查表不缓存副作用,未知返回 undefined 由调用方决定报错还是按 0 处理 */
export function agentById(idOrAlias: string): CliAgent | undefined {
  const id = idByIdOrAlias.get(idOrAlias)
  if (id === undefined) {
    return undefined
  }
  return agents.find((agent) => agent.id === id)
}

/** 五家清单(顺序 = 注册顺序:claude / codex / antigravity / pi / kimi);返回副本,调用方改动不进内表 */
export function listAgents(): CliAgent[] {
  return [...agents]
}
