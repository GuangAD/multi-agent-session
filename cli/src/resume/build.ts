// 续接参数构造(接缝 buildResume):把 agent 与 external id 翻成启动程序与参数,
// 供 resume 命令(T5)与 I2/T11 的续接入口取用。纯函数:不查 PATH、不读记录,同一入参永远同一出参
// (brief 第 5 节第 23 条:程序与参数分开给,不在 CLI 里解析 PATH)。
// 处理策略(契约):先查插件 → 有 external 且有 resumeArgv 就用它 → 否则参数为空;
// 程序名永远取插件的 command,未知 agent 取调用方给的 command(不变量:args 里不出现程序名)。
// 失败与退出:未知 agent 且无 command → AGENT_UNKNOWN;其余返回退化结果不抛。
import { agentById, listAgents } from '../agents/agent-registry.js'
import { codedError } from '../store/load.js'

export interface ResumeSpec {
  program: string // 裸命令名,不在 CLI 里解析 PATH
  args: string[] // 不含程序名
  unsupportedResume: boolean // true = 该 agent 不支持自动续接,由调用方提示
}

export function buildResume(p: { agentId: string; external?: string; command?: string }): ResumeSpec {
  const agent = agentById(p.agentId)
  if (agent === undefined) {
    // brief 第 5 节第 24 条:未知 agent 的启动命令由调用方传入,CLI 原样返回(不改写);
    // 第 7 条:带「不支持自动续接」标记,由调用方提示。没给 command 才报 AGENT_UNKNOWN
    if (p.command === undefined || p.command === '') {
      throw codedError(
        'AGENT_UNKNOWN',
        `未知 agent:${p.agentId}`,
        `已登记:${listAgents()
          .map((entry) => entry.id)
          .join(' / ')}`
      )
    }
    return { program: p.command, args: [], unsupportedResume: true }
  }
  // 旧实现同义(src/main/ipc/pty.ts):null / 无 resumeArgv / 无 resume → 原样拉起不抛错,
  // 即这里退化成空参数并置 unsupportedResume:false(不是「不支持续接」的错误态)
  const argv = p.external && agent.resumeArgv ? agent.resumeArgv({ id: p.external }) : null
  return { program: agent.command, args: argv ?? [], unsupportedResume: false }
}
