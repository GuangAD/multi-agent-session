// 历史会话导入(接缝 runImport / dedupeKey):扫描候选 → cwd 归属过滤 → (agentId, externalSessionId) 去重
// → 追加进 store.sessions。只改传入的 Store,不碰文件——落盘由命令层在文件锁内兜住(与 updateStore 同保证);
// 扫描函数由调用方注入(T3 依赖反转,组合点在 commands/import.ts),编排不查 agent 注册表。
// 不变量:同一 (agentId, externalSessionId) 在同一项目内最多一条;孤儿记录(projectId 不在 projects 里)
// 不参与去重;不写任何忽略清单(ADR-0005:删掉的会话再次导入直接回来)。
import type { CliAgent, ImportCandidate } from '../agents/agent-registry.js'
import { matchProjectDir } from '../agents/path-match.js'
import { codedError } from '../store/load.js'
import type { Store } from '../store/load.js'
import { sessionRecords } from '../store/records.js'

export interface ImportResult {
  imported: number
  skipped: number
}

// 纯函数,不抛:键里带 agentId —— 不同 agent 的会话 id 空间互不相干,同一个 id 字符串可以是两条会话
export function dedupeKey(p: { agentId: string; externalSessionId: string }): string {
  return `${p.agentId}\u0000${p.externalSessionId}`
}

// 已有记录里带 externalSessionId 的(导入来的 + 回填过的自建会话)都算「已存在」:
// 同一段对话不因「自建/导入」两种来历而入库两条;孤儿记录(projectId 不在 projects 里,永不可见)
// 不参与去重,否则删项目再加回后旧记录占着键,同会话永远导不回来(旧实现同款口径)。
function existingSessionKeys(store: Store): Set<string> {
  const liveProjects = new Set(store.projects.map((project) => project.id))
  const keys = new Set<string>()
  for (const session of store.sessions) {
    if (
      session.agentId !== null &&
      session.externalSessionId !== undefined &&
      liveProjects.has(session.projectId)
    ) {
      keys.add(dedupeKey({ agentId: session.agentId, externalSessionId: session.externalSessionId }))
    }
  }
  return keys
}

export async function runImport(
  store: Store,
  p: {
    projectId: string
    agentId: string
    agentName: string // 无标题候选的兜底标题
    projectPath: string
    scan?: CliAgent['scan']
    homeDir?: string
  }
): Promise<ImportResult> {
  if (!store.projects.some((project) => project.id === p.projectId)) {
    throw codedError('PROJECT_NOT_FOUND', `项目不存在:${p.projectId}`)
  }
  const scan = p.scan
  // 未知 agent / 未挂扫描器:按 0/0 返回,不报错(完成标准 3)
  if (scan === undefined) {
    return { imported: 0, skipped: 0 }
  }

  let candidates: ImportCandidate[]
  try {
    // exactOptionalPropertyTypes:homeDir 缺席时不造 { homeDir: undefined } 键(与 scan-candidates 同口径)
    candidates = await scan(
      p.projectPath,
      p.homeDir === undefined ? undefined : { homeDir: p.homeDir }
    )
  } catch (error) {
    // 插件 scan 抛错(整体不可读,非「没扫描器」):描成 IMPORT_FAILED,原文进 message、堆栈进 detail
    const message = error instanceof Error ? error.message : String(error)
    const stack = error instanceof Error ? error.stack : undefined
    throw codedError('IMPORT_FAILED', `扫描 ${p.agentId} 候选失败:${message}`, stack)
  }

  const existingKeys = existingSessionKeys(store)
  let imported = 0
  let skipped = 0
  for (const candidate of candidates) {
    // 先比 cwd:子目录/别的目录的候选不属于本项目,不入库也不计 skipped
    if (!matchProjectDir(candidate.cwd, p.projectPath)) {
      continue
    }
    const key = dedupeKey({ agentId: p.agentId, externalSessionId: candidate.externalSessionId })
    if (existingKeys.has(key)) {
      skipped += 1
      continue
    }
    existingKeys.add(key) // 同批候选内部去重:同一会话在一次扫描里出现两次也只入一条
    // 走 sessionRecords.create 拿合法记录骨架(projectId 校验、id/时间戳),再回填导入字段
    // (开发记录结论:改名/覆盖标题用 create 后按需回填)
    const session = sessionRecords.create(store, { projectId: p.projectId, agentId: p.agentId })
    session.origin = 'imported'
    // Why 显式改 exited:导入的是历史会话,天然属于「已结束」集合(spec「会话结束 → 记录标 exited,不删」,
    // brief 第 5 节第 36 条);create 骨架默认 live,不覆盖就成了无依据的口径(T4 评审 M1)
    session.state = 'exited'
    session.externalSessionId = candidate.externalSessionId
    session.title = candidate.externalTitle ?? p.agentName
    if (candidate.externalTitle) {
      session.externalTitle = candidate.externalTitle
    }
    if (candidate.activityAt) {
      session.activityAt = candidate.activityAt
    }
    imported += 1
  }
  return { imported, skipped }
}
