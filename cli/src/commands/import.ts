// import 组:历史会话全量导入(单命令组,调用串 `import --project <项目id> --agent <id>`,spec 命令面原文)。
// --project 的值是 store 里的项目 id(与 scan --project <绝对路径> 有意不同),项目路径先从 store 读。
// 组装(2026-12-05 裁决,替代契约原文「在 updateStore 的 mutate 内调用」):updateStore 的 mutate 必须同步,
// 而 runImport 要 await 异步扫描——按字面放进 mutate 会把追加推迟到 saveStore 之后,静默丢写入。
// 故手动走锁:acquireLock → loadStore → await runImport(锁内扫描)→ saveStore → release,
// 锁内重读 / 原子写 / 失败原文件不变三保证与 updateStore 一致;代价是锁跨住扫描(大历史秒级),
// 期间其他写者在 LOCK_WAIT_MS 上限内等锁。异常带 code 抛出,由 runCli 统一出失败封套。
import { agentById } from '../agents/agent-registry.js'
// 装载真实插件清单:agentById 只查内表,注册表不自带清单(唯一登记点 plugins/index)
import '../agents/plugins/index.js'
import { runImport } from '../import/run-import.js'
import { codedError, loadStore } from '../store/load.js'
import { acquireLock } from '../store/lock.js'
import { storePaths } from '../store/paths.js'
import { saveStore } from '../store/save.js'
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
    const release = await acquireLock(paths.lock)
    try {
      const store = loadStore(paths.store)
      const project = store.projects.find((entry) => entry.id === projectId)
      if (project === undefined) {
        throw codedError('PROJECT_NOT_FOUND', `项目不存在:${projectId}`)
      }
      const agent = agentById(agentId)
      if (agent === undefined || agent.scan === undefined) {
        // 未知 agent / 未挂扫描器:按 {0,0} 返回不报错(完成标准 3);无改动不落盘
        return { imported: 0, skipped: 0 }
      }
      const result = await runImport(store, {
        projectId,
        // Why 用解析后的 agent.id 不用别名原串:agentId 落进 Session.agentId 与去重键,
        // 按 kimi-code 与 kimi 两种拼写会算出两个键,同一段对话被导两次(T4 评审 I1)
        agentId: agent.id,
        agentName: agent.name,
        projectPath: project.path,
        scan: agent.scan
      })
      await saveStore(paths.store, store)
      return result
    } finally {
      release()
    }
  }
})
