// 记录文件写侧:临时文件 + rename 原子落盘,以及锁内「重读 → 改 → 写回」。

import { randomUUID } from 'node:crypto'
import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  renameSync,
  unlinkSync,
  writeSync
} from 'node:fs'
import { dirname } from 'node:path'

import type { Store } from './load.js'
import { codedError, loadStore } from './load.js'
import { acquireLock } from './lock.js'
import type { StorePaths } from './paths.js'

// Windows 上 rename 覆盖目标文件时,只要别的进程还持有该文件的读句柄就报 EPERM / EACCES / EBUSY。
// 读命令按契约不持锁(store.loadStore 可与写命令自由交错),所以这是正常并发而不是写失败:
// 有界重试把它吸收掉。预算 2s 的依据是评审实测的长句柄(读者持 1.2s 期间写命令必失败),
// 远大于 readFileSync 的毫秒级窗口,也扛得住杀软/索引器扫文件时的长句柄;
// 超出预算(真正的权限问题)才按 STORE_IO 失败,此时原文件还没被动过。
const RENAME_RETRY_MS = 20
const RENAME_RETRY_BUDGET_MS = 2000

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isRetryableRenameError(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined
  return code === 'EPERM' || code === 'EACCES' || code === 'EBUSY'
}

async function renameWithRetry(tempPath: string, storePath: string): Promise<void> {
  const deadline = Date.now() + RENAME_RETRY_BUDGET_MS
  for (;;) {
    try {
      renameSync(tempPath, storePath)
      return
    } catch (error) {
      if (!isRetryableRenameError(error) || Date.now() >= deadline) {
        throw error
      }
      await sleep(RENAME_RETRY_MS)
    }
  }
}

// 先写同目录临时文件再 rename:目标文件要么是旧内容,要么是新内容,不会有半截
export async function saveStore(storePath: string, store: Store): Promise<void> {
  const tempPath = `${storePath}.tmp-${process.pid}-${randomUUID()}`
  try {
    mkdirSync(dirname(storePath), { recursive: true })
    const text = `${JSON.stringify(store, null, 2)}\n`
    const fd = openSync(tempPath, 'w')
    try {
      writeSync(fd, text)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    await renameWithRetry(tempPath, storePath)
  } catch (error) {
    try {
      unlinkSync(tempPath)
    } catch {
      // 临时文件可能压根没建成,或已被清理
    }
    throw codedError('STORE_IO', `写入记录文件失败:${storePath}`, messageOf(error))
  }
}

// 进程内单例队列:同进程的多次 update 顺序执行,跨进程靠文件锁。
// mutate 必须同步且不得再调 updateStore(会自锁)
let queue: Promise<unknown> = Promise.resolve()

export function updateStore<T>(paths: StorePaths, mutate: (store: Store) => T): Promise<T> {
  const run = async (): Promise<T> => {
    const release = await acquireLock(paths.lock)
    try {
      const store = loadStore(paths.store)
      const result = mutate(store)
      await saveStore(paths.store, store)
      return result
    } finally {
      release()
    }
  }

  const result = queue.then(run, run)
  queue = result.then(
    () => undefined,
    () => undefined
  )
  return result
}
