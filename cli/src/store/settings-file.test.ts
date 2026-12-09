// settings.json 文件层(测试规格 #8 的文件半边):读归一 / 原子写 / 并发最后写赢(含 rename 重试)。
// 期望值手算:归一语义 = 旧 store.json 里 settings 字段的语义;落盘字节 = 2 空格缩进 JSON + 换行。
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { Worker } from 'node:worker_threads'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { readSettings, writeSettings } from './settings-file.js'

let tempDir: string
let settingsPath: string

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'soloport-settings-'))
  settingsPath = join(tempDir, 'settings.json')
})

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true })
})

describe('settings.json 读与写', () => {
  it('读归一:缺文件全缺省,未知键与坏 JSON 都按缺省,只有契约两键能存活', () => {
    // 期望值来源:契约 readSettings「归一语义同今」+ 旧 normalizeSettings 语义
    expect(readSettings(settingsPath)).toEqual({})

    writeFileSync(settingsPath, '{"defaultAgentId":"claude","closePromptDismissed":true,"unknown":1}')
    expect(readSettings(settingsPath)).toEqual({
      defaultAgentId: 'claude',
      closePromptDismissed: true
    })

    writeFileSync(settingsPath, '{"defaultAgentId":42}')
    expect(readSettings(settingsPath)).toEqual({})

    writeFileSync(settingsPath, '{"defaultAgentId":')
    expect(readSettings(settingsPath)).toEqual({})

    writeFileSync(settingsPath, '42')
    expect(readSettings(settingsPath)).toEqual({})
  })

  it('原子写:落盘字节固定为缩进 JSON + 换行,不留临时文件', () => {
    // 期望值来源:契约 writeSettings「tmp + rename 原子写」+ 与旧 store.json 一致的落盘格式
    writeSettings(settingsPath, { defaultAgentId: 'claude', closePromptDismissed: true })

    expect(readFileSync(settingsPath, 'utf8')).toBe(
      '{\n  "defaultAgentId": "claude",\n  "closePromptDismissed": true\n}\n'
    )
    expect(readSettings(settingsPath)).toEqual({
      defaultAgentId: 'claude',
      closePromptDismissed: true
    })
    // 原子写成功后临时文件不残留
    expect(readdirSync(tempDir)).toEqual(['settings.json'])
  })

  it('并发最后写赢:读句柄占着目标文件时写也有界重试落盘,最后写的内容为准', async () => {
    // 期望值来源:spec 技术选型第 5 条「最后写赢」+ 契约「保留 Windows rename 重试」
    // 读句柄开在 worker 线程:writeSettings 是同步函数,重试小睡用 Atomics.wait 阻塞本线程
    // 事件循环,同线程 setTimeout 的松手回调永远轮不到执行(2s 预算必然烧完)——这正是旧
    // save.ts 异步重试(await sleep 让出事件循环)与本同步实现唯一的语义差。真并发读者
    // (另一线程/另一进程,对应生产里杀软、索引器、另一 CLI 实例持句柄)才与本实现同语义。
    writeSettings(settingsPath, { defaultAgentId: 'first' })
    const holder = new Worker(
      `const { openSync, closeSync } = require('node:fs')
       const { workerData, parentPort } = require('node:worker_threads')
       const fd = openSync(workerData.path, 'r')
       parentPort.postMessage('held')
       setTimeout(() => {
         closeSync(fd)
         parentPort.postMessage('released')
       }, 300)`,
      { eval: true, workerData: { path: settingsPath } }
    )

    try {
      // 句柄就位后再开写,保证重试窗口真的被占(否则可能变成无冲突直写,测不到重试)
      await once(holder, 'message')
      writeSettings(settingsPath, { defaultAgentId: 'second-a' })
      writeSettings(settingsPath, { defaultAgentId: 'second-b' })
      // 等读者松手再结束:afterEach 删临时目录时句柄不能还开着
      await once(holder, 'message')
    } finally {
      await holder.terminate()
    }

    // 最后写赢:second-b 在盘上,两次写都成功落盘过(first 被 second-a 覆盖、second-a 被 second-b 覆盖)
    expect(readSettings(settingsPath)).toEqual({ defaultAgentId: 'second-b' })
    expect(readdirSync(tempDir)).toEqual(['settings.json'])
  }, 15000)
})
