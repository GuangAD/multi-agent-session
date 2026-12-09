// db 层不可用检测(测试规格 #10):node:sqlite 模块缺失或需实验旗标的环境里,
// openDb 抛 SQLITE_UNAVAILABLE 中文码错误,并且不在磁盘留下半开的库文件。
// 注入方式:vi.mock 把 node:sqlite 变成 import 即失败的假模块,等价于缺模块 / 22.5-22.12 需旗标;
// openDb 的动态 import 捕获是唯一的模块探测点,真实可用路径由其余 store 测试在真库上全覆盖。
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Why 工厂抛错而不是返回假实现:模拟「模块拿不到」——import 的 reject 本身就是被测行为
vi.mock('node:sqlite', () => {
  throw new Error('simulated missing sqlite module')
})

import { openDb } from './db.js'

let tempDir: string

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'soloport-db-'))
})

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true })
})

describe('openDb 不可用检测', () => {
  it('模块不可用:抛 SQLITE_UNAVAILABLE,中文提示,不透出底层报错', async () => {
    const dbPath = join(tempDir, 'store.sqlite')

    let caught: { code?: string; message?: string } | undefined
    try {
      await openDb(dbPath)
    } catch (error) {
      caught = error as { code?: string; message?: string }
    }

    // 期望值来源:契约 openDb「模块缺失/需旗标 → codedError('SQLITE_UNAVAILABLE', 中文提示, 原文)」
    expect(caught?.code).toBe('SQLITE_UNAVAILABLE')
    expect(caught?.message).toContain('记录库不可用')
    expect(caught?.message).toContain('22.13')
  })

  it('不可用不半写:抛错后目录里没有产生任何库文件', async () => {
    const dbPath = join(tempDir, 'store.sqlite')

    await expect(openDb(dbPath)).rejects.toMatchObject({ code: 'SQLITE_UNAVAILABLE' })

    // 期望值来源:测试规格 #10「不半写」——失败发生在连接建立之前,磁盘零痕迹
    expect(readdirSync(tempDir)).toEqual([])
  })
})
