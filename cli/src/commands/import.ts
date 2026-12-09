// import 组:历史会话全量导入(单命令组,调用串 `import --project <项目id> --agent <id>`,spec 命令面原文)。
// --project 的值是 store 里的项目 id(与 scan --project <绝对路径> 有意不同),项目路径先从 store 读。
// 组装(2026-12-05 裁决、随数据层换 updateStoreAsync 落地):扫描要 await,同步 mutate 塞不下——
// 走异步版 updateStoreAsync 让事务跨住扫描:锁内重读、失败回滚(原库不变)、队列串行三保证与旧
// 手动文件锁流程一致;扫描持写锁跨秒级,其他写者在 busy_timeout(5000ms)上限内等待。
import { agentById } from '../agents/agent-registry.js'
// 装载真实插件清单:agentById 只查内表,注册表不自带清单(唯一登记点 plugins/index)
import '../agents/plugins/index.js'
import { runImport } from '../import/run-import.js'
import { codedError } from '../store/load.js'
import { storePaths } from '../store/paths.js'
import { updateStoreAsync } from '../store/save.js'
import { defineCommand, parseCommandArgs, requireFlag } from './index.js'

defineCommand({
  group: 'import',
  action: 'run',
  about: '全量导入某 agent 在某项目下的历史会话并去重(--project 项目id --agent id)',
  run: async (args) => {
    const values = parseCommandArgs(args, ['project', 'agent'])
    const projectId = requireFlag(values, 'project')
    const agentId = requireFlag(values, 'agent')
    const paths = storePaths()
    return await updateStoreAsync(paths, async (store) => {
      const project = store.projects.find((entry) => entry.id === projectId)
      if (project === undefined) {
        throw codedError('PROJECT_NOT_FOUND', `项目不存在:${projectId}`)
      }
      const agent = agentById(agentId)
      if (agent === undefined || agent.scan === undefined) {
        // 未知 agent / 未挂扫描器:按 {0,0} 返回不报错(完成标准 3);无改动,写回是等价空转
        return { imported: 0, skipped: 0 }
      }
      return await runImport(store, {
        projectId,
        // Why 用解析后的 agent.id 不用别名原串:agentId 落进 Session.agentId 与去重键,
        // 按 kimi-code 与 kimi 两种拼写会算出两个键,同一段对话被导两次(T4 评审 I1)
        agentId: agent.id,
        agentName: agent.name,
        projectPath: project.path,
        scan: agent.scan
      })
    })
  }
})
