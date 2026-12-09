// serve 端到端集成(T3 契约「模块间集成 · serve 端到端」三行):真实 serve 进程 + Node TCP 客户端。
// 期望值来源:spec.md serve 协议字面量(hello/version、ASCII 转义)与覆盖标准三行——
// 「应答与一次性进程出参一致」「杀 serve 后回退一次性、结果正确」「busy_timeout 内串行完成,库不损坏」。
// 每个用例独立临时目录(SOLOPORT_STORE)+ 独立回环端口(SOLOPORT_SERVE_PORT),互不相扰;
// 一次性侧统一挂 SOLOPORT_NO_SERVE=1(拉起有专门单测,这里不拉真进程)。

import { execSync, spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import type { AddressInfo, Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { SERVE_HOST, SERVE_VERSION } from './server.js'

// serve.int.test.ts 位于 cli/src/serve/ 下:上两级即 cli 包根
const CLI_ROOT = join(import.meta.dirname, '..', '..')
const MAIN_JS = join(CLI_ROOT, 'dist', 'main.js')

beforeAll(() => {
  // 真进程吃 dist:先构建,保证 dist 含本任务的 serve 代码(与 e2e/flow 同一构建命令)
  execSync('corepack pnpm build', { cwd: CLI_ROOT, stdio: ['ignore', 'pipe', 'pipe'] })
}, 180_000)

interface CliRun {
  code: number
  stdout: string
  stderr: string
}

// 一次性 CLI 子进程:收原始三件,30s 守卫超时按失败处理不挂死用例
function runOneShot(args: string[], env: Record<string, string>): Promise<CliRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MAIN_JS, ...args], {
      env: { ...process.env, ...env },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error(`一次性进程 30s 未退出:${args.join(' ')}`))
    }, 30_000)
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code: code ?? -1, stdout, stderr })
    })
  })
}

function envFor(storePath: string, port: number): Record<string, string> {
  return {
    SOLOPORT_STORE: storePath,
    SOLOPORT_SERVE_PORT: String(port),
    // 一次性侧不拉起:本文件自己管 serve 进程的生死
    SOLOPORT_NO_SERVE: '1'
  }
}

// 预留一个确定空闲的回环端口:listen(0) 由内核分配,随即释放给 serve 再绑
async function freeTcpPort(): Promise<number> {
  const holder = createServer()
  await new Promise<void>((resolve) => holder.listen(0, SERVE_HOST, resolve))
  const port = (holder.address() as AddressInfo).port
  await new Promise<void>((resolve) => holder.close(() => resolve()))
  return port
}

const serveProcesses = new Set<ChildProcess>()

function spawnServe(storePath: string, port: number): ChildProcess {
  const child = spawn(process.execPath, [MAIN_JS, 'serve', 'start'], {
    env: { ...process.env, SOLOPORT_STORE: storePath, SOLOPORT_SERVE_PORT: String(port) },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  })
  serveProcesses.add(child)
  return child
}

function onceExit(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve()
      return
    }
    child.once('close', () => resolve())
    child.kill()
  })
}

// 收尾:杀掉全部 serve 子进程再清目录——serve 持着 store 句柄,不杀干净 Windows 上目录删不掉
afterEach(async () => {
  const pending = [...serveProcesses].map((child) => onceExit(child))
  serveProcesses.clear()
  await Promise.all(pending)
})

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'soloport-serve-int-'))
  tempDirs.push(dir)
  return dir
}

afterAll(async () => {
  for (const dir of tempDirs.splice(0)) {
    // Windows 上子进程刚死句柄释放有毫秒级尾巴,rmSync 立即删会 EPERM;有界重试吸收,
    // 耗尽就地放弃(临时目录留给系统清,不影响用例判定)
    for (let attempt = 0; attempt < 10; attempt += 1) {
      try {
        rmSync(dir, { recursive: true, force: true })
        break
      } catch {
        if (attempt === 9) {
          break
        }
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
    }
  }
})

// 等 serve 监听:连接成功即就绪(serve 的库打开钩子在监听前完成,连上即可直接读写)
async function waitForServe(port: number, guardMs = 10_000): Promise<Socket> {
  const deadline = Date.now() + guardMs
  for (;;) {
    const socket = connect({ host: SERVE_HOST, port })
    const linked = await new Promise<Socket | null>((resolve) => {
      socket.once('connect', () => resolve(socket))
      socket.once('error', () => resolve(null))
    })
    if (linked !== null) {
      return linked
    }
    socket.destroy()
    if (Date.now() > deadline) {
      throw new Error('serve 10s 内未开始监听')
    }
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

// 单帧收发:发一帧,收一帧,返回原文与解析结果(原文供 ASCII/字节断言)
function sendFrame(socket: Socket, frame: Record<string, unknown>): void {
  socket.write(`${JSON.stringify(frame)}\n`)
}

function readFrameRaw(socket: Socket, guardMs = 5_000): Promise<string> {
  return new Promise((resolve, reject) => {
    let buffer = ''
    const guard = setTimeout(() => {
      socket.removeListener('data', onData)
      reject(new Error('serve 5s 内未回帧'))
    }, guardMs)
    const onData = (chunk: Buffer): void => {
      buffer += chunk.toString('utf8')
      const at = buffer.indexOf('\n')
      if (at === -1) {
        return
      }
      clearTimeout(guard)
      socket.removeListener('data', onData)
      resolve(buffer.slice(0, at))
    }
    socket.on('data', onData)
  })
}

async function request(
  socket: Socket,
  frame: Record<string, unknown>
): Promise<{ raw: string; parsed: Record<string, unknown> }> {
  sendFrame(socket, frame)
  const raw = await readFrameRaw(socket)
  return { raw, parsed: JSON.parse(raw) as Record<string, unknown> }
}

// T4 callCli 的测试侧替身(spec 整体实现第 2 条的三层):先试 serve(hello + 请求),
// 连接失败退一次性子进程;「via」记录走了哪层,回退正确性以终值断言
async function callCliWithFallback(
  args: string[],
  env: Record<string, string>,
  port: number
): Promise<{ via: 'serve' | 'oneshot'; envelope: Record<string, unknown> }> {
  try {
    const socket = await waitForServe(port, 2_000)
    try {
      const hello = await request(socket, { id: 1, method: 'hello', args: [SERVE_VERSION] })
      if (hello.parsed.ok !== true) {
        throw new Error('版本握手失败')
      }
      const reply = await request(socket, {
        id: 2,
        method: `${args[0]} ${args[1]}`,
        args: args.slice(2)
      })
      return { via: 'serve', envelope: reply.parsed }
    } finally {
      socket.destroy()
    }
  } catch {
    const run = await runOneShot(args, env)
    if (run.code !== 0) {
      throw new Error(`一次性回退也失败:${run.stderr}`)
    }
    return { via: 'oneshot', envelope: JSON.parse(run.stdout) as Record<string, unknown> }
  }
}

describe('serve 端到端', () => {
  it('真实 serve + TCP 客户端:hello 握手,session list 应答与一次性进程出参一致', async () => {
    const root = makeTempDir()
    const storePath = join(root, 'store.sqlite')
    const port = await freeTcpPort()
    const env = envFor(storePath, port)

    // 一次性进程造数据(此阶段全 ASCII)并取同查询的一次性出参
    const added = await runOneShot(['project', 'add', '--path', root], env)
    expect(added.code).toBe(0)
    const projectId = (JSON.parse(added.stdout) as { data: { project: { id: string } } }).data.project
      .id
    const created = await runOneShot(['session', 'create', '--project', projectId], env)
    expect(created.code).toBe(0)
    const sessionId = (
      JSON.parse(created.stdout) as { data: { session: { id: string } } }
    ).data.session.id
    const oneShotList = await runOneShot(['session', 'list', '--project', projectId], env)
    expect(oneShotList.code).toBe(0)

    const serve = spawnServe(storePath, port)
    const socket = await waitForServe(port)

    // 握手:spec 协议字面 {id, ok:true, data:{version}}
    const hello = await request(socket, { id: 1, method: 'hello', args: [SERVE_VERSION] })
    expect(hello.parsed).toEqual({ id: 1, ok: true, data: { version: SERVE_VERSION } })

    // 期望值来源:spec「serve 端到端:应答与一次性进程出参一致」——同查询应答帧刨去 id 后
    // 与一次性 stdout 逐字节一致(两端封套由同一执行核产出,键序一致)
    const list = await request(socket, { id: 2, method: 'session list', args: ['--project', projectId] })
    expect(list.parsed.ok).toBe(true)
    const expectedFrame = `{"id":2,${oneShotList.stdout.replace(/\n$/, '').slice(1)}`
    expect(list.raw).toBe(expectedFrame)

    // ASCII 转义(spec 协议规则):中文标题经 serve 出帧,帧内字节全 ASCII;
    // 解析后与同查询的一次性出参 data 逐字段一致
    const renamed = await runOneShot(
      ['session', 'rename', '--id', sessionId, '--title', '中文标题'],
      env
    )
    expect(renamed.code).toBe(0)
    const oneShotGet = await runOneShot(['session', 'get', '--id', sessionId], env)
    expect(oneShotGet.code).toBe(0)
    const got = await request(socket, { id: 3, method: 'session get', args: ['--id', sessionId] })
    expect(got.parsed.ok).toBe(true)
    // eslint-disable-next-line no-control-regex -- 断言本意就是「字节全落在 ASCII 区」
    expect(/^[\x00-\x7F]*$/.test(got.raw)).toBe(true)
    expect((JSON.parse(got.raw) as Record<string, unknown>).data).toEqual(
      (JSON.parse(oneShotGet.stdout) as Record<string, unknown>).data
    )
    socket.destroy()
    await onceExit(serve)
  }, 30_000)

  it('杀 serve 后客户端再调:连接失败 → 回退一次性进程,结果正确', async () => {
    const root = makeTempDir()
    const port = await freeTcpPort()
    const env = envFor(join(root, 'store.sqlite'), port)

    // 先经 serve 写入一条项目
    const serve = spawnServe(join(root, 'store.sqlite'), port)
    const socket = await waitForServe(port)
    const added = await request(socket, { id: 1, method: 'project add', args: ['--path', root] })
    expect(added.parsed.ok).toBe(true)
    const projectId = (added.parsed.data as { project: { id: string } }).project.id

    // 杀进程:回环端口不再接受新连接(下一笔调用必须能失败)
    await onceExit(serve)
    socket.destroy()
    let refused = false
    for (let attempt = 0; attempt < 50 && !refused; attempt += 1) {
      const probe = connect({ host: SERVE_HOST, port })
      refused =
        (await new Promise<'open' | 'refused'>((resolve) => {
          probe.once('connect', () => resolve('open'))
          probe.once('error', () => resolve('refused'))
        })) === 'refused'
      probe.destroy()
      if (!refused) {
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
    }
    expect(refused).toBe(true)

    // 客户端再调:连接失败 → 回退一次性 → 结果正确(serve 写入的项目可见)
    const fallback = await callCliWithFallback(['project', 'list'], env, port)
    expect(fallback.via).toBe('oneshot')
    expect(fallback.envelope.ok).toBe(true)
    const projects = (fallback.envelope.data as { projects: Array<{ id: string }> }).projects
    expect(projects.map((project) => project.id)).toContain(projectId)
  }, 30_000)

  it('serve 与一次性进程同时写:busy_timeout 内串行完成,库不损坏', async () => {
    const root = makeTempDir()
    const storePath = join(root, 'store.sqlite')
    const port = await freeTcpPort()
    const env = envFor(storePath, port)

    const serve = spawnServe(storePath, port)
    const socket = await waitForServe(port)

    // 测试进程持写锁 1s:两个写方都得在 busy_timeout(5000ms)内等到锁并成功,谁也不得误失败。
    // 持锁走独立计时——COMMIT 若等写方、写方又在等锁,就是双等死锁
    const lock = new DatabaseSync(storePath)
    lock.exec('PRAGMA busy_timeout = 5000')
    lock.exec('BEGIN IMMEDIATE')

    const writers = Promise.all([
      request(socket, { id: 1, method: 'project add', args: ['--path', join(root, 'a')] }),
      runOneShot(['project', 'add', '--path', join(root, 'b')], env)
    ])
    await new Promise((resolve) => setTimeout(resolve, 1_000))
    lock.exec('COMMIT')
    lock.close()

    const [viaServe, viaOneShot] = await writers
    expect(viaServe.parsed.ok).toBe(true)
    expect(viaOneShot.code).toBe(0)
    expect(JSON.parse(viaOneShot.stdout)).toMatchObject({ ok: true })

    // 串行完成后的最终态:两条项目都在;库完好(integrity_check ok)
    const list = await runOneShot(['project', 'list'], env)
    expect(list.code).toBe(0)
    const projects = (JSON.parse(list.stdout) as { data: { projects: Array<{ path: string }> } })
      .data.projects
    // 期望值按 store 的既有归一口径(反斜杠转正斜杠,records.normalizeProjectPath)对齐
    const posix = (value: string): string => value.replace(/\\/g, '/')
    expect(projects.map((project) => project.path).sort()).toEqual(
      [join(root, 'a'), join(root, 'b')].map(posix).sort()
    )
    const checker = new DatabaseSync(storePath)
    const integrity = checker.prepare('PRAGMA integrity_check').get() as {
      integrity_check: string
    }
    checker.close()
    expect(integrity.integrity_check).toBe('ok')
    socket.destroy()
    await onceExit(serve)
  }, 30_000)
})
