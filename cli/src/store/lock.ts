// 记录文件的文件锁:<store>.lock 独占创建,内容为持有者 pid + 时间戳。
// 等待上限与僵尸阈值是契约常量:一次 CLI 调用只是读改写几十 KB 的小文件,等待超过几秒只能是上一个进程死了。

import { randomUUID } from 'node:crypto'
import {
  closeSync,
  mkdirSync,
  openSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync
} from 'node:fs'
import { dirname } from 'node:path'

import { codedError } from './load.js'

export const LOCK_WAIT_MS = 5000
export const LOCK_RETRY_MS = 25
export const LOCK_STALE_MS = 15000

interface LockContent {
  pid: number
  at: number
}

function isErrno(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === code
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// 超过 LOCK_STALE_MS 没被碰过就当僵尸锁;锁文件已消失也算可抢
function isStale(lockPath: string): boolean {
  try {
    return Date.now() - statSync(lockPath).mtimeMs > LOCK_STALE_MS
  } catch (error) {
    return isErrno(error, 'ENOENT')
  }
}

function removeQuietly(target: string): void {
  try {
    unlinkSync(target)
  } catch {
    // 已被别人清掉或没有权限:交给下一轮重试
  }
}

// 清僵尸锁不能按路径直接 unlink:判完僵尸到 unlink 之间,别的写者可能已经删掉旧锁、建好新锁,
// 这次 unlink 就按路径删掉了别人的新锁 → 两个进程同时持锁、后写覆盖前写。
// 改成抢占式改名——rename 只有一方能赢,输的一方拿 ENOENT 回到正常重抢;
// 赢家只删自己改名出来的那个文件,新锁永远不会被按路径误删。
// 残余风险:若输家整整落后一轮(赢家已建好新锁),它的 rename 仍会搬走那把新锁;
// 窗口比 unlink 版窄一个数量级,彻底消除需要在改名后比对 stat 身份,属后续可加固项。
function claimStaleLock(lockPath: string): void {
  const stalePath = `${lockPath}.stale-${process.pid}-${randomUUID()}`
  try {
    renameSync(lockPath, stalePath)
  } catch {
    // 别人先清掉了(ENOENT)或没有权限:交给下一轮重试
    return
  }
  removeQuietly(stalePath)
}

// 抢到锁返回释放函数;等锁超时抛 STORE_LOCKED,目录/权限问题抛 STORE_IO
export async function acquireLock(lockPath: string): Promise<() => void> {
  mkdirSync(dirname(lockPath), { recursive: true })
  const deadline = Date.now() + LOCK_WAIT_MS

  for (;;) {
    try {
      const fd = openSync(lockPath, 'wx')
      try {
        const content: LockContent = { pid: process.pid, at: Date.now() }
        writeSync(fd, JSON.stringify(content))
      } finally {
        closeSync(fd)
      }
      return () => removeQuietly(lockPath)
    } catch (error) {
      if (!isErrno(error, 'EEXIST')) {
        throw codedError('STORE_IO', `创建锁文件失败:${lockPath}`, messageOf(error))
      }
      if (isStale(lockPath)) {
        claimStaleLock(lockPath)
      }
      if (Date.now() >= deadline) {
        throw codedError(
          'STORE_LOCKED',
          `记录文件被占用:等待 ${LOCK_WAIT_MS}ms 仍未拿到锁`,
          lockPath
        )
      }
      await sleep(LOCK_RETRY_MS)
    }
  }
}
