// 记录文件的形状与读取。读侧不写文件(唯一例外:损坏文件改名留档)。

import { existsSync, readFileSync, renameSync } from 'node:fs'

import { EXIT_FAIL } from '../output.js'
import type { ErrorCode } from '../output.js'

export interface Project {
  id: string
  path: string
  name: string
  spaceId?: string | null
}

export interface SessionWorktree {
  path: string
  branch: string
  baseBranch: string
}

export interface Session {
  id: string
  projectId: string
  agentId: string | null
  title: string
  titleNamed?: boolean
  externalTitle?: string
  createdAt: string
  lastOpenedAt?: string
  activityAt?: string
  origin: 'created' | 'imported' | 'adopted'
  externalSessionId?: string
  state: 'live' | 'exited'
  terminalId?: string
  worktree?: SessionWorktree
}

export interface Settings {
  defaultAgentId?: string
  closePromptDismissed?: boolean
  /** 界面字号(px):写进 herdr settings.json 的 ui_font_size,重启应用生效。缺省 = 不改(herdr 默认 13)。 */
  uiFontSize?: number
}

export interface Store {
  version: 1
  projects: Project[]
  sessions: Session[]
  settings: Settings
}

// 与 commands/index.ts 的约定一致:带 code 的错由 runCli 原样出封套,exitCode 只能是 1 或 2
export function codedError(code: ErrorCode, message: string, detail?: string): Error {
  const carrier: { code: ErrorCode; exitCode: number; detail?: string } = {
    code,
    exitCode: EXIT_FAIL
  }
  if (detail !== undefined) {
    carrier.detail = detail
  }
  return Object.assign(new Error(message), carrier)
}

function emptyStore(): Store {
  return { version: 1, projects: [], sessions: [], settings: {} }
}

function isErrno(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === code
}

export function loadStore(storePath: string): Store {
  let raw: string
  try {
    raw = readFileSync(storePath, 'utf8')
  } catch (error) {
    // 文件不存在当空库;其余(权限、路径是目录等)是 IO 错误,不当作损坏
    if (isErrno(error, 'ENOENT')) {
      return emptyStore()
    }
    throw codedError(
      'STORE_IO',
      `读取记录文件失败:${storePath}`,
      error instanceof Error ? error.message : String(error)
    )
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    parsed = undefined
  }

  if (!isRecord(parsed)) {
    // 坏文件留档备查,再从空库继续服务
    quarantine(storePath)
    return emptyStore()
  }

  return normalizeStore(parsed)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeStore(value: Record<string, unknown>): Store {
  return {
    version: 1,
    projects: toRecords(value['projects']).flatMap(normalizeProject),
    sessions: toRecords(value['sessions']).flatMap(normalizeSession),
    settings: normalizeSettings(value['settings'])
  }
}

// 未知字段在读取时丢弃:落盘内容与命令输出一致,记录文件里不出现框架不认识的东西
function toRecords(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : []
}

function normalizeProject(entry: Record<string, unknown>): Project[] {
  const { id, path, name, spaceId } = entry
  if (typeof id !== 'string' || typeof path !== 'string') {
    return []
  }
  const project: Project = { id, path, name: typeof name === 'string' ? name : '' }
  if (typeof spaceId === 'string' || spaceId === null) {
    project.spaceId = spaceId
  }
  return [project]
}

function normalizeSession(entry: Record<string, unknown>): Session[] {
  const { id, projectId, agentId, title, createdAt, origin, state } = entry
  if (typeof id !== 'string' || typeof projectId !== 'string') {
    return []
  }
  const session: Session = {
    id,
    projectId,
    agentId: typeof agentId === 'string' ? agentId : null,
    title: typeof title === 'string' ? title : '',
    createdAt: typeof createdAt === 'string' ? createdAt : '',
    origin: origin === 'imported' || origin === 'adopted' ? origin : 'created',
    state: state === 'exited' ? 'exited' : 'live'
  }
  const titleNamed = entry['titleNamed']
  if (typeof titleNamed === 'boolean') {
    session.titleNamed = titleNamed
  }
  const externalTitle = entry['externalTitle']
  if (typeof externalTitle === 'string') {
    session.externalTitle = externalTitle
  }
  const lastOpenedAt = entry['lastOpenedAt']
  if (typeof lastOpenedAt === 'string') {
    session.lastOpenedAt = lastOpenedAt
  }
  const activityAt = entry['activityAt']
  if (typeof activityAt === 'string') {
    session.activityAt = activityAt
  }
  const externalSessionId = entry['externalSessionId']
  if (typeof externalSessionId === 'string') {
    session.externalSessionId = externalSessionId
  }
  const terminalId = entry['terminalId']
  if (typeof terminalId === 'string') {
    session.terminalId = terminalId
  }
  const worktree = normalizeWorktree(entry['worktree'])
  if (worktree !== undefined) {
    session.worktree = worktree
  }
  return [session]
}

function normalizeWorktree(value: unknown): SessionWorktree | undefined {
  if (!isRecord(value)) {
    return undefined
  }
  const { path, branch, baseBranch } = value
  if (typeof path !== 'string' || typeof branch !== 'string' || typeof baseBranch !== 'string') {
    return undefined
  }
  return { path, branch, baseBranch }
}

function normalizeSettings(value: unknown): Settings {
  if (!isRecord(value)) {
    return {}
  }
  const settings: Settings = {}
  const defaultAgentId = value['defaultAgentId']
  if (typeof defaultAgentId === 'string') {
    settings.defaultAgentId = defaultAgentId
  }
  const closePromptDismissed = value['closePromptDismissed']
  if (typeof closePromptDismissed === 'boolean') {
    settings.closePromptDismissed = closePromptDismissed
  }
  const uiFontSize = value['uiFontSize']
  if (typeof uiFontSize === 'number' && Number.isFinite(uiFontSize) && uiFontSize >= 10 && uiFontSize <= 24) {
    settings.uiFontSize = uiFontSize
  }
  return settings
}

// 改名而不是删除:用户的数据出问题时要留证据。改名失败不拦路,损坏本身不算致命错误
function quarantine(storePath: string): void {
  let stamp = Date.now()
  let target = `${storePath}.corrupt-${stamp}`
  while (existsSync(target)) {
    stamp += 1
    target = `${storePath}.corrupt-${stamp}`
  }
  try {
    renameSync(storePath, target)
  } catch {
    // 留档失败时仍按空库继续
  }
}
