// pullup 按需拉起单测(T3 契约「模块内单测 · serve」拉起两行):冷却戳新/旧/无 × SOLOPORT_NO_SERVE。
// 期望值来源:spec 数据结构节冷却戳字面(<记录目录>/serve-cooldown,mtime 即时间戳)、
// SERVE_COOLDOWN_MS=10s、模块契约 ensureServe 行(探测 → 冷却戳 → spawn detached)与构造反例。
// net 与 child_process 全 mock:探测固定走「连接被拒」分支,不真拨号、不真起进程,用例全确定。

import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SERVE_COOLDOWN_MS } from './server.js'
import { ensureServe } from './pullup.js'

const { spawnCalls, connectCalls } = vi.hoisted(() => ({
  spawnCalls: [] as Array<{ command: string; args: string[]; options: unknown }>,
  connectCalls: [] as Array<{ host: unknown; port: unknown }>
}))

vi.mock('node:net', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    createServer: () => ({ listen: () => {}, close: () => {} }),
    // 假 socket:记录探测目标后立刻报「连接被拒」,探测判定为不在位
    connect: (options: { host?: unknown; port?: unknown }) => {
      connectCalls.push({ host: options.host, port: options.port })
      const socket = new EventEmitter() as EventEmitter & { destroy: () => void }
      socket.destroy = () => {}
      queueMicrotask(() => {
        socket.emit('error', Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }))
      })
      return socket
    }
  }
})

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  return {
    ...actual,
    spawn: (command: string, args: string[], options?: unknown) => {
      spawnCalls.push({ command, args, options })
      return { on: () => {}, unref: () => {} }
    }
  }
})

// 冷却戳路径:spec 字面「<记录目录>/serve-cooldown」——记录目录 = SOLOPORT_STORE 所在目录
function cooldownPath(): string {
  return join(dirname(process.env['SOLOPORT_STORE'] ?? ''), 'serve-cooldown')
}

function stampCooldown(mtimeMs: number): void {
  const path = cooldownPath()
  writeFileSync(path, '')
  const at = new Date(mtimeMs)
  utimesSync(path, at, at)
}

const savedEnv: Array<[string, string | undefined]> = []

function setEnv(name: string, value: string | undefined): void {
  savedEnv.push([name, process.env[name]])
  if (value === undefined) {
    delete process.env[name]
  } else {
    process.env[name] = value
  }
}

let tempDir: string

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'soloport-pullup-'))
  mkdirSync(tempDir, { recursive: true })
  setEnv('SOLOPORT_STORE', join(tempDir, 'store.sqlite'))
  setEnv('SOLOPORT_SERVE_PORT', '47991')
  setEnv('SOLOPORT_NO_SERVE', undefined)
})

afterEach(() => {
  for (const [name, value] of savedEnv.splice(0).reverse()) {
    if (value === undefined) {
      delete process.env[name]
    } else {
      process.env[name] = value
    }
  }
  rmSync(tempDir, { recursive: true, force: true })
  spawnCalls.length = 0
  connectCalls.length = 0
})

describe('ensureServe 按需拉起', () => {
  it('SOLOPORT_NO_SERVE=1:禁用全跳,不探测不拉起不盖戳', async () => {
    setEnv('SOLOPORT_NO_SERVE', '1')

    await ensureServe('cli/dist/main.js')

    // 期望值来源:spec「拉起禁用:SOLOPORT_NO_SERVE=1,不探测不拉起」
    expect(connectCalls).toHaveLength(0)
    expect(spawnCalls).toHaveLength(0)
    expect(existsSync(cooldownPath())).toBe(false)
  })

  it('冷却戳新鲜(≤10s):不 spawn', async () => {
    const before = Date.now()
    stampCooldown(before)

    await ensureServe('cli/dist/main.js')

    // 期望值来源:spec「拉起冷却:冷却戳新,新不 spawn」
    expect(connectCalls).toHaveLength(1)
    expect(spawnCalls).toHaveLength(0)
    // 盖戳不发生:mtime 保持用例预置值
    expect(statSync(cooldownPath()).mtimeMs).toBe(before)
  })

  it('冷却戳缺失:spawn detached serve start,并盖新戳', async () => {
    await ensureServe('cli/dist/main.js')

    // 期望值来源:spec「冷却戳无 → spawn 且盖戳」+ 契约「spawn detached + stdio ignore + unref」
    expect(spawnCalls).toHaveLength(1)
    const call = spawnCalls[0]
    expect(call?.command).toBe(process.execPath)
    expect(call?.args).toEqual(['cli/dist/main.js', 'serve', 'start'])
    expect(call?.options).toMatchObject({ detached: true, stdio: 'ignore' })
    expect(existsSync(cooldownPath())).toBe(true)
    expect(statSync(cooldownPath()).mtimeMs).toBeGreaterThan(Date.now() - SERVE_COOLDOWN_MS)
  })

  it('冷却戳过期(>10s):spawn 且盖新戳', async () => {
    stampCooldown(Date.now() - SERVE_COOLDOWN_MS - 5_000)

    await ensureServe('cli/dist/main.js')

    expect(spawnCalls).toHaveLength(1)
    expect(existsSync(cooldownPath())).toBe(true)
    expect(statSync(cooldownPath()).mtimeMs).toBeGreaterThan(Date.now() - SERVE_COOLDOWN_MS)
  })
})
