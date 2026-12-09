// 所有命令的统一出参:成功走 stdout,失败走 stderr,各一行 JSON。形状见 spec.md「JSON 封套」。

export type ErrorCode =
  | 'USAGE'
  | 'NODE_TOO_OLD'
  | 'STORE_CORRUPT'
  | 'STORE_LOCKED'
  | 'STORE_IO'
  | 'SQLITE_UNAVAILABLE'
  | 'PROJECT_NOT_FOUND'
  | 'PROJECT_EXISTS'
  | 'SESSION_NOT_FOUND'
  | 'AGENT_UNKNOWN'
  | 'AGENT_NO_SCAN'
  | 'IMPORT_FAILED'
  | 'WORKTREE_NAME_INVALID'
  | 'WORKTREE_EXISTS'
  | 'WORKTREE_BRANCH_TAKEN'
  | 'WORKTREE_DIRTY'
  | 'WORKTREE_GIT'
  | 'WORKTREE_PATH_OUTSIDE'
  | 'GIT_MISSING'

export interface Success {
  ok: true
  data: unknown
}

export interface Failure {
  ok: false
  error: {
    code: ErrorCode
    message: string
    detail?: string
  }
}

export const EXIT_OK = 0
export const EXIT_FAIL = 1
export const EXIT_USAGE = 2

// 错误码的封闭集合:运行期校验用。satisfies 保证与 ErrorCode 同进同出(漏一个、多一个都编译不过)
const ERROR_CODE_FLAGS = {
  USAGE: true,
  NODE_TOO_OLD: true,
  STORE_CORRUPT: true,
  STORE_LOCKED: true,
  STORE_IO: true,
  SQLITE_UNAVAILABLE: true,
  PROJECT_NOT_FOUND: true,
  PROJECT_EXISTS: true,
  SESSION_NOT_FOUND: true,
  AGENT_UNKNOWN: true,
  AGENT_NO_SCAN: true,
  IMPORT_FAILED: true,
  WORKTREE_NAME_INVALID: true,
  WORKTREE_EXISTS: true,
  WORKTREE_BRANCH_TAKEN: true,
  WORKTREE_DIRTY: true,
  WORKTREE_GIT: true,
  WORKTREE_PATH_OUTSIDE: true,
  GIT_MISSING: true
} as const satisfies Record<ErrorCode, true>

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && Object.hasOwn(ERROR_CODE_FLAGS, value)
}

export function ok(data: unknown): Success {
  return { ok: true, data }
}

export function fail(code: ErrorCode, message: string, detail?: string): Failure {
  const error: Failure['error'] = { code, message }
  if (detail !== undefined) {
    error.detail = detail
  }
  return { ok: false, error }
}

// 只由 runCli 调用:一个进程只写一次 stdout。data 必现,所以 undefined 归一成 null
export function writeSuccess(data: unknown): void {
  process.stdout.write(`${JSON.stringify(ok(data ?? null))}\n`)
}

// 只由 runCli 调用:detail 放原文,message 放给人看的一句话
export function writeFailure(code: ErrorCode, message: string, detail?: string): void {
  process.stderr.write(`${JSON.stringify(fail(code, message, detail))}\n`)
}
