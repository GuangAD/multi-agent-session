// scan 组:只读扫描(单命令组,调用串 `scan --project <路径> --agent <id>`,spec 命令面原文)
// --project 的值是项目目录绝对路径,不是 store 里的项目 id——T11 续接回填手上就是 projectPath,
// 本命令只读、不碰 store(2026-12-04 裁决口径,与 `import --project <id>` 的语义有意不同)。
import { agentById, listAgents } from '../agents/agent-registry.js'
import { scanCandidates } from '../agents/scan-candidates.js'
import { defineCommand, parseCommandArgs, requireFlag } from './index.js'
import type { ErrorCode } from '../output.js'

// 带码失败载体:code 落在封闭集合,exitCode 1(非用法类)由 runCli 统一映射
function codedError(code: ErrorCode, message: string, detail?: string): Error {
  const carrier: { code: ErrorCode; exitCode: number; detail?: string } = {
    code,
    exitCode: 1
  }
  if (detail !== undefined) {
    carrier.detail = detail
  }
  return Object.assign(new Error(message), carrier)
}

defineCommand({
  group: 'scan',
  action: 'list',
  about: '只读:列某 agent 在某项目目录下的历史会话候选(--project 目录路径 --agent id)',
  run: async (args) => {
    const values = parseCommandArgs(args, ['project', 'agent'])
    const projectPath = requireFlag(values, 'project')
    const agentId = requireFlag(values, 'agent')

    const agent = agentById(agentId)
    if (agent === undefined) {
      throw codedError(
        'AGENT_UNKNOWN',
        `未知 agent:${agentId}`,
        `已登记:${listAgents()
          .map((entry) => entry.id)
          .join(' / ')}`
      )
    }
    if (agent.scan === undefined) {
      throw codedError('AGENT_NO_SCAN', `agent ${agent.id} 未挂扫描器,无从扫描候选`)
    }
    try {
      const candidates = await scanCandidates({ agentId, projectPath })
      return { candidates }
    } catch (error) {
      // 插件 scan 抛错(整体不可读,非「没扫描器」):契约口径描成 IMPORT_FAILED,原文进 detail
      const message = error instanceof Error ? error.message : String(error)
      const stack = error instanceof Error ? error.stack : undefined
      throw codedError('IMPORT_FAILED', `扫描 ${agentId} 候选失败:${message}`, stack)
    }
  }
})
