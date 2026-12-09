// settings.json(spec J-021:设置不入库,独立 JSON 文件与库同目录):读按既有归一语义,写走原子落盘。
// 归一语义同今:未知键丢弃、非对象按全缺省、只有契约里那两键。读侧不写文件。
// 循环依赖纪律:本文件与 load.ts 互相引用,双方都只在函数体内使用对方绑定(ESM 活绑定,初始化期不取值)。

import { randomUUID } from 'node:crypto'
import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync
} from 'node:fs'
import { dirname } from 'node:path'

import { codedError } from './load.js'
import type { Settings } from './load.js'

export const SETTINGS_FILE = 'settings.json'

// Windows 上 rename 覆盖目标文件时,只要别的进程还持有读句柄就报 EPERM / EACCES / EBUSY。
// settings 读写极低频、读窗口毫秒级,有界重试把它吸收掉;预算沿用旧 save.ts 的实测结论(2s)。
// writeSettings 契约签名是同步的,同步小睡用 Atomics.wait(进程内,不引第三方依赖)
const RENAME_RETRY_MS = 20
const RENAME_RETRY_BUDGET_MS = 2000

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isErrno(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === code
}

function isRetryableRenameError(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return code === 'EPERM' || code === 'EACCES' || code === 'EBUSY'
}

function renameWithRetry(tempPath: string, path: string): void {
  const deadline = Date.now() + RENAME_RETRY_BUDGET_MS
  for (;;) {
    try {
      renameSync(tempPath, path)
      return
    } catch (error) {
      if (!isRetryableRenameError(error) || Date.now() >= deadline) {
        throw error
      }
      sleepSync(RENAME_RETRY_MS)
    }
  }
}

// 设置的归一(与旧 store.json 里 settings 字段的语义逐字一致):未知键丢弃,非对象全缺省
export function normalizeSettings(value: unknown): Settings {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {}
  }
  const settings: Settings = {}
  const record = value as Record<string, unknown>
  const defaultAgentId = record['defaultAgentId']
  if (typeof defaultAgentId === 'string') {
    settings.defaultAgentId = defaultAgentId
  }
  const closePromptDismissed = record['closePromptDismissed']
  if (typeof closePromptDismissed === 'boolean') {
    settings.closePromptDismissed = closePromptDismissed
  }
  return settings
}

export function readSettings(path: string): Settings {
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch (error) {
    // 从没设过任何设置 = 文件不存在,按全缺省;其余是 IO 错误,不当作缺省
    if (isErrno(error, 'ENOENT')) {
      return {}
    }
    throw codedError('STORE_IO', `读取设置文件失败:${path}`, messageOf(error))
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    parsed = undefined
  }
  return normalizeSettings(parsed)
}

// 先写同目录临时文件再 rename:目标要么旧内容要么新内容,不会有半截(spec 技术选型第 5 条)
export function writeSettings(path: string, settings: Settings): void {
  const tempPath = `${path}.tmp-${process.pid}-${randomUUID()}`
  try {
    mkdirSync(dirname(path), { recursive: true })
    const text = `${JSON.stringify(settings, null, 2)}\n`
    const fd = openSync(tempPath, 'w')
    try {
      writeSync(fd, text)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameWithRetry(tempPath, path)
  } catch (error) {
    try {
      unlinkSync(tempPath)
    } catch {
      // 临时文件可能压根没建成,或已被清理
    }
    throw codedError('STORE_IO', `写入设置文件失败:${path}`, messageOf(error))
  }
}
