// 记录库写侧:updateStore 事务 / 回滚 / 队列串行 / busy 映射。全部在临时目录上跑真库。
// 佐证读一律用手写 SQL 直查,不走 loadStore(读侧行为由 load.test.ts 覆盖)。
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { closeDb, openDb } from './db.js'
import { codedError } from './load.js'
import type { StorePaths } from './paths.js'
import { updateStore } from './save.js'

let tempDir: string
let dbPath: string
let paths: StorePaths

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'soloport-save-'))
  dbPath = join(tempDir, 'store.sqlite')
  paths = { store: dbPath, settings: join(tempDir, 'settings.json') }
})

afterEach(() => {
  closeDb(dbPath)
  rmSync(tempDir, { recursive: true, force: true })
})

// 佐证读:项目 id 按存储序(rowid)直查
async function projectIdsInDiskOrder(): Promise<string[]> {
  const db = await openDb(dbPath)
  const rows = db.prepare('SELECT id FROM projects ORDER BY rowid').all() as { id: string }[]
  return rows.map((row) => row.id)
}

async function sessionCount(): Promise<number> {
  const db = await openDb(dbPath)
  const row = db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }
  return row.n
}

describe('updateStore', () => {
  it('顺序两次 update:两次改动都在,先来后到保持存储序', async () => {
    // 期望值来源:测试规格 #9 的写侧不变量「改动不丢」+ 契约 updateStore「保序批量 INSERT」
    await updateStore(paths, (store) => {
      store.projects.push({ id: 'p-a', path: 'D:/a', name: 'a' })
    })
    await updateStore(paths, (store) => {
      store.projects.push({ id: 'p-b', path: 'D:/b', name: 'b' })
    })

    expect(await projectIdsInDiskOrder()).toEqual(['p-a', 'p-b'])
  })

  it('mutate 注入抛错:错误码原样上抛,库不变,紧接的写立即成功(队列不死)', async () => {
    await updateStore(paths, (store) => {
      store.projects.push({ id: 'p1', path: 'D:/a', name: 'a' })
    })

    let caught: { code?: string } | undefined
    const started = Date.now()
    try {
      await updateStore(paths, () => {
        throw codedError('PROJECT_NOT_FOUND', '项目不存在:p-x')
      })
    } catch (error) {
      caught = error as { code?: string }
    }

    // 期望值来源:测试规格 #9「mutate 注入抛错 → 库不变,错误码正确」+ 旧契约 mutate 失败路径
    expect(caught?.code).toBe('PROJECT_NOT_FOUND')
    expect(await projectIdsInDiskOrder()).toEqual(['p1'])
    expect(await sessionCount()).toBe(0)
    expect(Date.now() - started).toBeLessThan(1000)

    await updateStore(paths, (store) => {
      store.projects.push({ id: 'p2', path: 'D:/b', name: 'b' })
    })
    expect(await projectIdsInDiskOrder()).toEqual(['p1', 'p2'])
  })

  it('并发三个 update:队列串行完成,三个项目一个不丢', async () => {
    // 期望值来源:契约 updateStore「同进程串行队列」+ brief I1 第 15 条「没有丢更新」
    await Promise.all([
      updateStore(paths, (store) => {
        store.projects.push({ id: 'p-1', path: 'D:/1', name: '1' })
      }),
      updateStore(paths, (store) => {
        store.projects.push({ id: 'p-2', path: 'D:/2', name: '2' })
      }),
      updateStore(paths, (store) => {
        store.projects.push({ id: 'p-3', path: 'D:/3', name: '3' })
      })
    ])

    expect(await projectIdsInDiskOrder()).toHaveLength(3)
  })

  it('另一连接持写锁超 busy_timeout:STORE_LOCKED(文案兼容旧锁),库不变', async () => {
    await updateStore(paths, (store) => {
      store.projects.push({ id: 'p1', path: 'D:/a', name: 'a' })
    })
    // 真第二个连接(不走进程内缓存):持 BEGIN IMMEDIATE 挡住 updateStore 的 IMMEDIATE 开局
    const blocker = new DatabaseSync(dbPath)
    blocker.exec('BEGIN IMMEDIATE')

    try {
      let caught: { code?: string; message?: string } | undefined
      const started = Date.now()
      try {
        await updateStore(paths, (store) => {
          store.projects.push({ id: 'p2', path: 'D:/b', name: 'b' })
        })
      } catch (error) {
        caught = error as { code?: string; message?: string }
      }

      // 期望值来源:契约 updateStore「busy 超时按 STORE_LOCKED 码出,保留文案兼容」
      // + busy_timeout=5000 与旧 LOCK_WAIT_MS 同值(spec DDL 定稿修订)
      expect(caught?.code).toBe('STORE_LOCKED')
      expect(caught?.message).toBe('记录文件被占用:等待 5000ms 仍未拿到锁')
      expect(Date.now() - started).toBeGreaterThanOrEqual(4900)
      expect(await projectIdsInDiskOrder()).toEqual(['p1'])
    } finally {
      blocker.close()
    }
  }, 20000)
})
