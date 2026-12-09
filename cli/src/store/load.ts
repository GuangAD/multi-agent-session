// 记录读取:SQLite 两表 → Store 内存快照(spec 模块契约 loadStore 行,签名不变内部换 db)。
// 行 → 对象先落成旧 JSON 键形,再过既有归一:可选字段语义(NULL 不出字段、worktree 三项同有同无、
// titleNamed 0/1 → boolean/缺省)与迁移前逐字段一致,这是封套零变化的锚。读侧不写库不写文件。
// 循环依赖纪律:本文件与 db.ts / settings-file.ts 互相引用,双方都只在函数体内使用对方绑定。

import { existsSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { getOpenedDb } from './db.js'
import { SETTINGS_FILE, normalizeSettings, readSettings } from './settings-file.js'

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

export function loadStore(storePath: string): Store {
  const db = getOpenedDb(storePath)
  let projectRows: Record<string, unknown>[]
  let sessionRows: Record<string, unknown>[]
  try {
    // 保序键:projects 保插入序、sessions 保存储序(spec 契约),rowid 即写入序
    projectRows = db
      .prepare('SELECT id, path, name, space_id FROM projects ORDER BY rowid')
      .all() as Record<string, unknown>[]
    sessionRows = db
      .prepare(
        `SELECT id, project_id, agent_id, title, title_named, external_title, created_at,
                last_opened_at, activity_at, origin, external_session_id, state, terminal_id,
                worktree_path, worktree_branch, worktree_base_branch
         FROM sessions ORDER BY rowid`
      )
      .all() as Record<string, unknown>[]
  } catch (error) {
    throw codedError(
      'STORE_IO',
      `读取记录库失败:${storePath}`,
      error instanceof Error ? error.message : String(error)
    )
  }

  const normalized = normalizeStore({
    version: 1,
    projects: projectRows.map(toProjectJson),
    sessions: sessionRows.map(toSessionJson),
    settings: {}
  })
  return {
    version: 1,
    projects: normalized.projects,
    sessions: normalized.sessions,
    // settings 不入库(J-021):与库同目录的 settings.json,路径从库路径派生
    settings: readSettings(join(dirname(storePath), SETTINGS_FILE))
  }
}

// 项目行 → 旧 JSON 键形。NULL = 字段未设置(数据结构不变量),不出字段
function toProjectJson(row: Record<string, unknown>): Record<string, unknown> {
  const project: Record<string, unknown> = { id: row['id'], path: row['path'], name: row['name'] }
  const spaceId = row['space_id']
  if (typeof spaceId === 'string') {
    project['spaceId'] = spaceId
  }
  return project
}

// 会话行 → 旧 JSON 键形。键序与旧 normalizeSession 建对象的顺序一致:JSON 出参逐字节对拍的前提
function toSessionJson(row: Record<string, unknown>): Record<string, unknown> {
  const session: Record<string, unknown> = {
    id: row['id'],
    projectId: row['project_id'],
    agentId: typeof row['agent_id'] === 'string' ? row['agent_id'] : null,
    title: row['title'],
    createdAt: row['created_at'],
    origin: row['origin'],
    state: row['state']
  }
  // 契约:title_named 为 0 时也不出字段,只有 1 → titleNamed: true
  if (row['title_named'] === 1) {
    session['titleNamed'] = true
  }
  const externalTitle = row['external_title']
  if (typeof externalTitle === 'string') {
    session['externalTitle'] = externalTitle
  }
  const lastOpenedAt = row['last_opened_at']
  if (typeof lastOpenedAt === 'string') {
    session['lastOpenedAt'] = lastOpenedAt
  }
  const activityAt = row['activity_at']
  if (typeof activityAt === 'string') {
    session['activityAt'] = activityAt
  }
  const externalSessionId = row['external_session_id']
  if (typeof externalSessionId === 'string') {
    session['externalSessionId'] = externalSessionId
  }
  const terminalId = row['terminal_id']
  if (typeof terminalId === 'string') {
    session['terminalId'] = terminalId
  }
  const { worktree_path, worktree_branch, worktree_base_branch } = row
  if (
    typeof worktree_path === 'string' &&
    typeof worktree_branch === 'string' &&
    typeof worktree_base_branch === 'string'
  ) {
    session['worktree'] = { path: worktree_path, branch: worktree_branch, baseBranch: worktree_base_branch }
  }
  return session
}

// 旧 JSON 形状 → Store。迁移(migration.ts)读旧 store.json 与读侧行归一共用这一份,
// 保证迁移结果与库读语义天然一致
export function normalizeStore(value: Record<string, unknown>): Store {
  return {
    version: 1,
    projects: toRecords(value['projects']).flatMap(normalizeProject),
    sessions: toRecords(value['sessions']).flatMap(normalizeSession),
    settings: normalizeSettings(value['settings'])
  }
}

// 未知字段在读取时丢弃:落盘内容与命令输出一致,记录里不出现框架不认识的东西
function toRecords(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : []
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeProject(entry: Record<string, unknown>): Project[] {
  const { id, path, name, spaceId } = entry
  if (typeof id !== 'string' || typeof path !== 'string') {
    return []
  }
  const project: Project = { id, path, name: typeof name === 'string' ? name : '' }
  if (typeof spaceId === 'string') {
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
  if (titleNamed === true) {
    session.titleNamed = true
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

// 改名而不是删除:用户的数据出问题时要留证据。改名失败不拦路,损坏本身不算致命错误。
// 供迁移(migration.ts)留档坏/半写旧 JSON 复用
export function quarantine(storePath: string): void {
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
