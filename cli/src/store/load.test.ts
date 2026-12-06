// 记录文件读侧:路径解析、损坏兜底、缺字段补齐。只验读,不验写。

import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { loadStore } from './load.js'
import { storePaths } from './paths.js'

const ENV_KEYS = ['SOLOPORT_STORE', 'APPDATA'] as const

let tempDir: string
let envBackup: Record<string, string | undefined>

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'soloport-load-'))
  envBackup = {}
  for (const key of ENV_KEYS) {
    envBackup[key] = process.env[key]
  }
})

afterEach(() => {
  for (const key of ENV_KEYS) {
    const saved = envBackup[key]
    if (saved === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = saved
    }
  }
  rmSync(tempDir, { recursive: true, force: true })
})

const EMPTY_STORE = { version: 1, projects: [], sessions: [], settings: {} }

function writeStoreFile(content: string): string {
  const storePath = join(tempDir, 'store.json')
  writeFileSync(storePath, content, 'utf8')
  return storePath
}

function corruptArchives(): string[] {
  return readdirSync(tempDir).filter((name) => name.startsWith('store.json.corrupt-'))
}

describe('storePaths', () => {
  it('环境变量 SOLOPORT_STORE 优先、空值回退到用户数据目录;文件不存在时 loadStore 返回空库且不新建文件', () => {
    const storePath = join(tempDir, 'store.json')
    process.env.SOLOPORT_STORE = storePath

    // 期望值来源:契约 storePaths「支持环境变量覆盖」+ 锁路径 `<store>.lock`
    expect(storePaths()).toEqual({ store: storePath, lock: `${storePath}.lock` })

    process.env.SOLOPORT_STORE = ''
    process.env.APPDATA = join(tempDir, 'appdata')

    // 期望值来源:契约「环境变量为空时回退到系统用户数据目录」(%APPDATA%/soloport-cli/store.json,J-017:与旧 Electron 版目录隔离)
    expect(storePaths()).toEqual({
      store: join(tempDir, 'appdata', 'soloport-cli', 'store.json'),
      lock: join(tempDir, 'appdata', 'soloport-cli', 'store.json.lock')
    })

    process.env.SOLOPORT_STORE = storePath

    // 期望值来源:测试规格 #1「返回空库,目录里不出现新文件」+ 数据结构不变量
    expect(loadStore(storePath)).toEqual(EMPTY_STORE)
    expect(readdirSync(tempDir)).toEqual([])
  })
})

describe('损坏兜底', () => {
  it('截断的 JSON:原名旁留一份 *.corrupt-*,返回空库', () => {
    const storePath = writeStoreFile('{"version":1,"projects":[')

    // 期望值来源:测试规格 #2「原名旁出现 *.corrupt-*,返回空库」
    expect(loadStore(storePath)).toEqual(EMPTY_STORE)
    expect(corruptArchives()).toHaveLength(1)
    expect(readdirSync(tempDir)).not.toContain('store.json')
  })

  it('合法但非对象(null / 42):同损坏处理,每次留档一份', () => {
    const storePath = writeStoreFile('null')

    // 期望值来源:测试规格 #3「同 2 处理」(解析成功但不是对象也是损坏)
    expect(loadStore(storePath)).toEqual(EMPTY_STORE)
    expect(corruptArchives()).toHaveLength(1)

    writeStoreFile('42')
    expect(loadStore(storePath)).toEqual(EMPTY_STORE)
    expect(corruptArchives()).toHaveLength(2)
  })
})

describe('字段补齐与丢弃', () => {
  it('只有 projects 字段:sessions 补 [],settings 补默认对象,projects 原样读出', () => {
    const storePath = writeStoreFile(
      '{"version":1,"projects":[{"id":"p1","path":"D:/a","name":"a"}]}'
    )

    // 期望值来源:测试规格 #4 + 数据结构不变量「settings 缺字段读时补默认」
    expect(loadStore(storePath)).toEqual({
      version: 1,
      projects: [{ id: 'p1', path: 'D:/a', name: 'a' }],
      sessions: [],
      settings: {}
    })
  })

  it('手写的多余字段 ignoreList:读出的对象里没有它(项目、会话、设置的未知字段同样丢弃)', () => {
    const storePath = writeStoreFile(
      JSON.stringify({
        version: 1,
        ignoreList: ['y'],
        projects: [{ id: 'p1', path: 'D:/a', name: 'a', ignoreList: ['x'] }],
        sessions: [
          {
            id: 's1',
            projectId: 'p1',
            agentId: null,
            title: 't',
            createdAt: '2026-01-01T00:00:00.000Z',
            origin: 'created',
            state: 'live',
            extra: 1
          }
        ],
        settings: { defaultAgentId: 'claude', unknown: true }
      })
    )

    // 期望值来源:测试规格 #5 + brief I1 第 1 条「落盘与输出一致」
    const store = loadStore(storePath)
    expect('ignoreList' in store).toBe(false)
    expect(store.projects[0]).toEqual({ id: 'p1', path: 'D:/a', name: 'a' })
    expect(store.sessions[0]).toEqual({
      id: 's1',
      projectId: 'p1',
      agentId: null,
      title: 't',
      createdAt: '2026-01-01T00:00:00.000Z',
      origin: 'created',
      state: 'live'
    })
    expect(store.settings).toEqual({ defaultAgentId: 'claude' })
  })
})

describe('读取失败', () => {
  it('记录路径是目录(模拟不可读):抛 STORE_IO,不当作损坏、不留档', () => {
    const storePath = join(tempDir, 'store.json')
    // Windows 上 chmod 对目录无效,用「同名目录」让读取必然失败(EISDIR)
    mkdirSync(storePath)

    let caught: { code?: string } | undefined
    try {
      loadStore(storePath)
    } catch (error) {
      caught = error as { code?: string }
    }

    // 期望值来源:测试规格 #6「抛 STORE_IO,不当作损坏」
    expect(caught?.code).toBe('STORE_IO')
    expect(readdirSync(tempDir)).toEqual(['store.json'])
  })
})
