// 记录文件写侧:文件锁、僵尸锁、等锁超时、跨进程并发写、rename 重试与原子写(写入中进程被杀)。全部在临时目录上跑真实 fs。

import { execSync, spawn } from 'node:child_process'
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { LOCK_STALE_MS, LOCK_WAIT_MS, acquireLock } from './lock.js'
import { codedError, loadStore } from './load.js'
import { updateStore } from './save.js'

const CLI_DIR = fileURLToPath(new URL('../..', import.meta.url))
const CLI_MAIN = join(CLI_DIR, 'dist', 'main.js')
const SAVE_MODULE_URL = pathToFileURL(join(CLI_DIR, 'dist', 'store', 'save.js')).href

// 原子写用例的载荷:足够大,JIT/字符串化/落盘加起来有几百毫秒,能稳定抓到「临时文件已建、rename 未发生」
const BIG_PROJECT_COUNT = 200000

let tempDir: string

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'soloport-lock-'))
})

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true })
})

function storePathsIn(dir: string): { store: string; lock: string } {
  const store = join(dir, 'store.json')
  return { store, lock: `${store}.lock` }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitFor(predicate: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error('等待条件超时')
    }
    await sleep(20)
  }
}

interface ChildResult {
  code: number | null
  stderr: string
}

function runCliChild(args: string[], env: NodeJS.ProcessEnv): Promise<ChildResult> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI_MAIN, ...args], {
      env,
      stdio: ['ignore', 'ignore', 'pipe']
    })
    let stderr = ''
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString()
    })
    child.on('close', (code) => resolve({ code, stderr }))
    child.on('error', () => resolve({ code: -1, stderr }))
  })
}

// 并发写用例要真命令行进程。Node 原生类型擦除不解析 `./x.js` → `x.ts`(实测 ERR_MODULE_NOT_FOUND),
// 子进程只能跑构建产物,故先构建一次(tsconfig.build.json 排除测试文件)
beforeAll(() => {
  // cwd 已是 cli/,等价于 `corepack pnpm -C cli build`
  execSync('corepack pnpm build', { cwd: CLI_DIR, stdio: 'pipe' })
}, 180000)

describe('updateStore', () => {
  it('顺序两次 update:两次改动都在,锁文件用完即删', async () => {
    const paths = storePathsIn(tempDir)

    // 期望值来源:测试规格 #7 + brief I1 第 15 条「不丢更新」
    await updateStore(paths, (store) => {
      store.projects.push({ id: 'p-a', path: 'D:/a', name: 'a' })
    })
    await updateStore(paths, (store) => {
      store.projects.push({ id: 'p-b', path: 'D:/b', name: 'b' })
    })

    expect(loadStore(paths.store).projects.map((project) => project.id)).toEqual(['p-a', 'p-b'])
    expect(existsSync(paths.lock)).toBe(false)
  })

  it('锁文件残留且 mtime 超过 LOCK_STALE_MS:清锁后写入成功', async () => {
    const paths = storePathsIn(tempDir)
    writeFileSync(paths.lock, JSON.stringify({ pid: 999999, at: 0 }), 'utf8')
    const staleSeconds = (Date.now() - LOCK_STALE_MS - 1000) / 1000
    utimesSync(paths.lock, staleSeconds, staleSeconds)

    // 期望值来源:测试规格 #8 + 契约常量 LOCK_STALE_MS
    await updateStore(paths, (store) => {
      store.projects.push({ id: 'p-after-stale', path: 'D:/a', name: 'a' })
    })

    expect(loadStore(paths.store).projects).toHaveLength(1)
    expect(existsSync(paths.lock)).toBe(false)
  })

  it('锁被另一进程持有至超时:抛 STORE_LOCKED,目标文件字节不变', async () => {
    const paths = storePathsIn(tempDir)
    const seeded = JSON.stringify({
      version: 1,
      projects: [{ id: 'p1', path: 'D:/a', name: 'a' }],
      sessions: [],
      settings: {}
    })
    writeFileSync(paths.store, seeded, 'utf8')
    const before = readFileSync(paths.store)

    // 持锁的子进程:写入 pid + 时间戳后存活 LOCK_WAIT_MS 以上,且不超过僵尸阈值
    const holdMs = LOCK_WAIT_MS + 4000
    const holder = spawn(
      process.execPath,
      [
        '-e',
        `const fs = require('fs');
fs.writeFileSync(process.env.HOLD_LOCK, JSON.stringify({ pid: process.pid, at: Date.now() }));
setTimeout(() => process.exit(0), ${holdMs});`
      ],
      { env: { ...process.env, HOLD_LOCK: paths.lock }, stdio: 'ignore' }
    )

    try {
      await waitFor(() => existsSync(paths.lock), 5000)
      // 锁文件内容格式:pid + 时间戳,供排障与僵尸判定
      const lockContent = JSON.parse(readFileSync(paths.lock, 'utf8')) as {
        pid?: unknown
        at?: unknown
      }
      expect(typeof lockContent.pid).toBe('number')
      expect(typeof lockContent.at).toBe('number')

      let caught: { code?: string } | undefined
      try {
        await updateStore(paths, (store) => {
          store.projects.push({ id: 'p2', path: 'D:/b', name: 'b' })
        })
      } catch (error) {
        caught = error as { code?: string }
      }

      // 期望值来源:测试规格 #9 + brief I1 第 15 条「没有丢更新,文件也没写坏」
      expect(caught?.code).toBe('STORE_LOCKED')
      expect(readFileSync(paths.store).equals(before)).toBe(true)
    } finally {
      holder.kill()
    }
  }, 20000)

  it('两个子进程各 project add 一次:记录里两个项目,JSON.parse 成功', async () => {
    const paths = storePathsIn(tempDir)
    const pathA = join(tempDir, 'proj-a')
    const pathB = join(tempDir, 'proj-b')
    mkdirSync(pathA)
    mkdirSync(pathB)
    const env = { ...process.env, SOLOPORT_STORE: paths.store }

    const first = runCliChild(['project', 'add', '--path', pathA], env)
    const second = runCliChild(['project', 'add', '--path', pathB], env)
    const [resultA, resultB] = await Promise.all([first, second])

    expect(resultA.stderr).toBe('')
    expect(resultB.stderr).toBe('')
    expect([resultA.code, resultB.code]).toEqual([0, 0])

    // 期望值来源:测试规格 #10 + brief I1 第 15 条「两处改动都在,文件也没写坏」
    const parsed = JSON.parse(readFileSync(paths.store, 'utf8')) as {
      projects: { path: string }[]
    }
    expect(parsed.projects).toHaveLength(2)
    const expected = [pathA.replace(/\\/g, '/'), pathB.replace(/\\/g, '/')].sort()
    expect(parsed.projects.map((project) => project.path).sort()).toEqual(expected)
  }, 60000)
})

describe('原子写与失败路径', () => {
  it('mutate 抛错:原文件字节与 mtime 不变,锁已释放,紧接着的写立刻成功', async () => {
    const paths = storePathsIn(tempDir)
    // 刻意用紧凑格式播种:若实现把「先写回再 mutate」的次序搞反,字节断言才看得见差异
    const seeded = JSON.stringify({
      version: 1,
      projects: [{ id: 'p1', path: 'D:/a', name: 'a' }],
      sessions: [],
      settings: {}
    })
    writeFileSync(paths.store, seeded, 'utf8')
    const beforeBytes = readFileSync(paths.store)
    const beforeMtime = statSync(paths.store).mtimeMs

    let caught: { code?: string } | undefined
    try {
      await updateStore(paths, () => {
        throw codedError('PROJECT_NOT_FOUND', '项目不存在:p-x')
      })
    } catch (error) {
      caught = error as { code?: string }
    }

    // 期望值来源:契约 updateStore「写失败抛 STORE_IO,原文件保持不变」+ 评审 I3 的 mutate 失败路径
    expect(caught?.code).toBe('PROJECT_NOT_FOUND')
    expect(readFileSync(paths.store).equals(beforeBytes)).toBe(true)
    expect(statSync(paths.store).mtimeMs).toBe(beforeMtime)
    expect(existsSync(paths.lock)).toBe(false)

    // 锁已释放:紧接着的写不该等满 LOCK_WAIT_MS
    const started = Date.now()
    await updateStore(paths, (store) => {
      store.projects.push({ id: 'p2', path: 'D:/b', name: 'b' })
    })
    expect(Date.now() - started).toBeLessThan(1000)
    expect(loadStore(paths.store).projects.map((project) => project.id)).toEqual(['p1', 'p2'])
  }, 20000)

  it('写入过程中进程被 SIGKILL:目标文件要么旧内容要么完整新内容,不留半截', async () => {
    const paths = storePathsIn(tempDir)
    const seeded = `${JSON.stringify(
      { version: 1, projects: [], sessions: [], settings: {} },
      null,
      2
    )}\n`
    writeFileSync(paths.store, seeded, 'utf8')

    const childScript = `
import { saveStore } from ${JSON.stringify(SAVE_MODULE_URL)}
const projects = []
for (let index = 0; index < ${BIG_PROJECT_COUNT}; index += 1) {
  projects.push({ id: 'p-' + index, path: 'D:/big/' + index, name: 'n' + index })
}
await saveStore(process.env.KILL_STORE, { version: 1, projects, sessions: [], settings: {} })
`
    const child = spawn(process.execPath, ['--input-type=module', '-e', childScript], {
      env: { ...process.env, KILL_STORE: paths.store },
      stdio: 'ignore'
    })
    const closed = new Promise<void>((resolve) => {
      child.on('close', () => resolve())
      child.on('error', () => resolve())
    })

    try {
      // 抓到「临时文件已建、rename 还没发生」的那一刻再杀
      const deadline = Date.now() + 20000
      for (;;) {
        if (readdirSync(tempDir).some((name) => name.includes('.tmp-'))) {
          break
        }
        if (Date.now() > deadline) {
          throw new Error('等不到临时文件,原子写窗口没抓到')
        }
        await sleep(5)
      }
      child.kill('SIGKILL')
      await closed
    } finally {
      if (child.exitCode === null) {
        child.kill('SIGKILL')
        await closed
      }
    }

    // 期望值来源:spec 覆盖标准「原子写 | 写入后杀进程 | 目标文件不会半截」
    const after = readFileSync(paths.store, 'utf8')
    const parsedOld = after === seeded
    const parsedNew = (() => {
      try {
        const value = JSON.parse(after) as { projects?: unknown[] }
        return value.projects?.length === BIG_PROJECT_COUNT
      } catch {
        return false
      }
    })()
    expect(parsedOld || parsedNew).toBe(true)

    // SIGKILL 无法清理临时文件,但残留只能是 .tmp-* 命名(绝不会被 loadStore 当成记录文件)
    const leftovers = readdirSync(tempDir).filter(
      (name) => name !== 'store.json' && name !== 'store.json.lock'
    )
    expect(leftovers.every((name) => name.includes('.tmp-'))).toBe(true)

    // 孤儿临时文件不影响后续写
    await updateStore(paths, (store) => {
      store.projects.push({ id: 'p-after-kill', path: 'D:/c', name: 'c' })
    })
    expect(() => JSON.parse(readFileSync(paths.store, 'utf8'))).not.toThrow()
  }, 90000)
})

describe('rename 重试', () => {
  it('别的读者持目标文件句柄 1.2s 期间,updateStore 仍成功落盘', async () => {
    const paths = storePathsIn(tempDir)
    const seeded = `${JSON.stringify(
      { version: 1, projects: [{ id: 'p1', path: 'D:/a', name: 'a' }], sessions: [], settings: {} },
      null,
      2
    )}\n`
    writeFileSync(paths.store, seeded, 'utf8')

    // 同进程持读句柄:Windows 上 rename 覆盖它必报 EPERM(本机实测)。定时器在重试预算内松手,
    // 用例要证明的是「重试等到了读者,而不是把这段并发交错的窗口当写失败」
    const fd = openSync(paths.store, 'r')
    let closed = false
    const closer = setTimeout(() => {
      closed = true
      closeSync(fd)
    }, 1200)

    try {
      // 期望值来源:spec「记录并发」+ 评审 I1(读者持 1.2s 期间 project add 原先 exit 1)
      await updateStore(paths, (store) => {
        store.projects.push({ id: 'p2', path: 'D:/b', name: 'b' })
      })
    } finally {
      clearTimeout(closer)
      if (!closed) {
        closeSync(fd)
      }
    }

    expect(loadStore(paths.store).projects.map((project) => project.id)).toEqual(['p1', 'p2'])
    expect(existsSync(paths.lock)).toBe(false)
    expect(readdirSync(tempDir).filter((name) => name.includes('.tmp-'))).toEqual([])
  }, 30000)
})

describe('僵尸锁清理', () => {
  it('两个并发 acquireLock 同时遇到僵尸锁:任何时刻只有一个持有者,另一方按等待语义拿到', async () => {
    const paths = storePathsIn(tempDir)
    writeFileSync(paths.lock, JSON.stringify({ pid: 999999, at: 0 }), 'utf8')
    const staleSeconds = (Date.now() - LOCK_STALE_MS - 1000) / 1000
    utimesSync(paths.lock, staleSeconds, staleSeconds)

    let active = 0
    let maxActive = 0
    const takes = [0, 1].map(() =>
      acquireLock(paths.lock).then((release) => {
        active += 1
        maxActive = Math.max(maxActive, active)
        return () => {
          active -= 1
          release()
        }
      })
    )

    // 期望值来源:文件锁的不变量「同一时刻最多一个持有者」+ 评审 Minor 1(僵尸锁清理不得误删新锁)
    await waitFor(() => active === 1, 3000)
    await sleep(150)
    expect(active).toBe(1)
    expect(maxActive).toBe(1)

    const firstRelease = await Promise.race(takes)
    firstRelease()
    const releases = await Promise.all(takes)
    expect(active).toBe(1)

    const secondRelease = releases.find((release) => release !== firstRelease)
    secondRelease?.()
    expect(active).toBe(0)
    expect(existsSync(paths.lock)).toBe(false)
    expect(readdirSync(tempDir).filter((name) => name.includes('.stale-'))).toEqual([])
  }, 20000)
})
