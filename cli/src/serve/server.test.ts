// serve 服务端单测(T3 契约「模块内单测 · serve」:帧/握手/执行核/空闲/并发/端口)。
// 期望值来源:spec.md「数据结构」serve 协议字面量(id/ok/data/error 形状、ASCII 转义、
// 空闲 5 分钟)与构造反例;执行核一致性以同 argv 的 runCli 出参为对拍锚。
// 探针命令只在本文件注册(测试文件间 registry 隔离),不碰真实记录命令与用户磁盘。
// 假定时器覆盖全部用例:空闲计时按节拍检查,advanceTimersByTime 即可驱动自退;socket I/O 不走定时器不受影响。

import { connect, createServer } from 'node:net'
import type { AddressInfo, Socket } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { defineCommand, runCli } from '../commands/index.js'
import '../commands/serve.js'
import { SERVE_HOST, SERVE_IDLE_MS, SERVE_PORT_ENV, SERVE_VERSION, startServe } from './server.js'

// 假定时器安装前的真实定时器句柄:读帧守卫与重试等待不能用假时钟(会被 advance 冻结)
const realSetTimeout = globalThis.setTimeout.bind(globalThis)

interface CaptureStreams {
  stdout: string
  stderr: string
}

function captureStreams(): CaptureStreams {
  const captured: CaptureStreams = { stdout: '', stderr: '' }
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array): boolean => {
    captured.stdout += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString()
    return true
  })
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array): boolean => {
    captured.stderr += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString()
    return true
  })
  return captured
}

// 抛错探针:并发用例的失败路径应答(意外异常 → 执行核 STORE_IO 封套)
defineCommand({
  group: 'session',
  action: 'boom',
  about: '抛错探针(仅测试用)',
  run: async () => {
    throw new Error('x')
  }
})

// 成功探针:应答形状断言用,返回值即执行核包封套的数据
defineCommand({
  group: 'project',
  action: 'list',
  about: '成功探针(仅测试用)',
  run: async () => ({ projects: [] })
})

// 回显探针:原样返回 argv 尾(跨 chunk 多字节守卫用例用它观测中文参数是否被腐蚀)
defineCommand({
  group: 'project',
  action: 'echo',
  about: '回显探针(仅测试用)',
  run: async (args) => ({ args })
})

// 在途探针:run 挂起直到测试放行,制造「在途请求」(releaseHang 放行后照常出应答)
let hangStartResolve: (() => void) | null = null
const hangStarted = new Promise<void>((resolve) => {
  hangStartResolve = resolve
})
let releaseHang: (() => void) | null = null

defineCommand({
  group: 'session',
  action: 'hang',
  about: '在途探针(仅测试用):挂起直到放行',
  run: async () => {
    hangStartResolve?.()
    await new Promise<void>((resolve) => {
      releaseHang = resolve
    })
    return { done: true }
  }
})

// 预留一个确定空闲的回环端口:listen(0) 由内核分配,随即释放给 startServe 再绑
async function freeTcpPort(): Promise<number> {
  const holder = createServer()
  await new Promise<void>((resolve) => holder.listen(0, SERVE_HOST, resolve))
  const port = (holder.address() as AddressInfo).port
  await new Promise<void>((resolve) => holder.close(() => resolve()))
  return port
}

// 连接 serve:listen 就绪有窗口期,连接被拒时真实小睡后重试,5s 守卫内失败即红
async function linkServe(port: number): Promise<Socket> {
  for (let attempt = 0; attempt < 250; attempt += 1) {
    const socket = connect({ host: SERVE_HOST, port })
    const linked = await new Promise<Socket | null>((resolve) => {
      socket.once('connect', () => resolve(socket))
      socket.once('error', () => resolve(null))
    })
    if (linked !== null) {
      return linked
    }
    socket.destroy()
    await new Promise((resolve) => realSetTimeout(resolve, 20))
  }
  throw new Error('serve 5s 内未开始监听')
}

// 逐帧读队列:一个 socket 挂一个切帧监听,交错应答按到达序出队,谁先 next 谁拿到谁的那帧
function frameReader(socket: Socket): { next(): Promise<unknown> } {
  let buffer = ''
  const queue: unknown[] = []
  let waiter: ((frame: unknown) => void) | null = null
  socket.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('utf8')
    for (;;) {
      const newlineAt = buffer.indexOf('\n')
      if (newlineAt === -1) {
        return
      }
      const line = buffer.slice(0, newlineAt)
      buffer = buffer.slice(newlineAt + 1)
      let frame: unknown
      try {
        frame = JSON.parse(line)
      } catch (error) {
        frame = { parseError: String(error) }
      }
      if (waiter !== null) {
        const settle = waiter
        waiter = null
        settle(frame)
      } else {
        queue.push(frame)
      }
    }
  })
  return {
    next: () =>
      new Promise((resolve) => {
        const queued = queue.shift()
        if (queued !== undefined) {
          resolve(queued)
          return
        }
        waiter = resolve
      })
  }
}

// 真实时钟哨兵:与 startServe 的退出 promise 竞速,「alive」先出 = serve 还活着
function aliveSentinel(): Promise<string> {
  return new Promise((resolve) => realSetTimeout(() => resolve('alive'), 30))
}

// 进程退出 = 端口不再接受连接;连接成功视为未退出(构造反例口径),小睡重试吸收 close 的收尾窗口
async function expectPortClosed(port: number): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const socket = connect({ host: SERVE_HOST, port })
    const outcome = await new Promise<'open' | 'closed'>((resolve) => {
      socket.once('connect', () => resolve('open'))
      socket.once('error', () => resolve('closed'))
    })
    socket.destroy()
    if (outcome === 'closed') {
      return
    }
    await new Promise((resolve) => realSetTimeout(resolve, 20))
  }
  throw new Error('serve 退出后端口仍可连接')
}

// 全量用例跑在假定时器下:serve 的空闲间隔由此可驱动;退出统一走契约内的「空闲自退」路径收尾,
// 不留悬挂监听(vi.restoreAllMocks 在 dispatch.test 同款纪律)
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
})

let activeServe: Promise<void> | null = null

function startTestServe(port: number): void {
  activeServe = startServe({ host: SERVE_HOST, port })
}

afterEach(async () => {
  if (activeServe !== null) {
    // 推进超过 5 分钟空闲 + 两个节拍,serve 按自身生命周期退场
    vi.advanceTimersByTime(SERVE_IDLE_MS + 60_000)
    await activeServe.catch(() => {})
    activeServe = null
  }
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('serve 帧协议', () => {


  // 守卫用例(评审 Important):多字节 UTF-8 字符跨 TCP chunk 边界——按字节攒帧后整行解码,
  // 参数里的中文不被腐蚀。反向验证:改回逐 chunk toString('utf8') 本用例转红(args 成 U+FFFD)。
  it('多字节字符跨 chunk 边界:半帧慢发不腐蚀,回显探针原样返回中文参数', async () => {
    const port = await freeTcpPort()
    startTestServe(port)
    const socket = await linkServe(port)
    const reader = frameReader(socket)

    const frame = Buffer.from(
      `${JSON.stringify({ id: 9, method: 'project echo', args: ['--path', 'D:/测试/目录'] })}\n`,
      'utf8'
    )
    // 半帧两段发:第 54 字节(0 起)落在「测」的 3 字节序列内部(chunk 边界切开多字节字符)
    socket.write(frame.subarray(0, 54))
    await new Promise((resolve) => realSetTimeout(resolve, 0))
    socket.write(frame.subarray(54))
    const reply = (await reader.next()) as { id: number; ok: boolean; data?: unknown }

    // 期望值来源:构造反例 + 手算——回显的 args 与请求逐字节同文,不是 U+FFFD
    expect(reply).toEqual({
      id: 9,
      ok: true,
      data: { args: ['--path', 'D:/测试/目录'] }
    })
    socket.destroy()
  })
  it('合法请求帧:回对应封套应答帧(id 回显,成功形状)', async () => {
    const port = await freeTcpPort()
    startTestServe(port)
    const socket = await linkServe(port)
    const reader = frameReader(socket)

    socket.write(`${JSON.stringify({ id: 7, method: 'project list', args: [] })}\n`)
    const reply = await reader.next()

    // 期望值来源:spec serve 协议应答帧 {id, ok:true, data};data = 探针返回值包 ok(...) 封套
    expect(reply).toEqual({ id: 7, ok: true, data: { projects: [] } })
    socket.destroy()
  })

  it('非法 JSON 行:回错误帧,连接不断(随后的合法帧照常应答)', async () => {
    const port = await freeTcpPort()
    startTestServe(port)
    const socket = await linkServe(port)
    const reader = frameReader(socket)

    socket.write('这不是 JSON\n')
    const bad = await reader.next()

    // 期望值来源:构造反例——坏帧回错误帧不崩;id 不可知归一成 null
    expect(bad).toMatchObject({ id: null, ok: false, error: { code: 'USAGE' } })

    socket.write(`${JSON.stringify({ id: 8, method: 'project list' })}\n`)
    const good = await reader.next()

    // 同一连接继续可用 = 「连接不断」的直接证据
    expect(good).toEqual({ id: 8, ok: true, data: { projects: [] } })
    socket.destroy()
  })
})

describe('serve 握手', () => {
  it('hello 版本一致:ok:true + data.version', async () => {
    const port = await freeTcpPort()
    startTestServe(port)
    const socket = await linkServe(port)
    const reader = frameReader(socket)

    socket.write(`${JSON.stringify({ id: 1, method: 'hello', args: [SERVE_VERSION] })}\n`)
    const reply = await reader.next()

    // 期望值来源:spec serve 协议握手字面 {id, ok:true, data:{version}}
    expect(reply).toEqual({ id: 1, ok: true, data: { version: SERVE_VERSION } })
    socket.destroy()
  })

  it('hello 版本不一致:回 VERSION_MISMATCH 后服务进程退出(新连接被拒)', async () => {
    const port = await freeTcpPort()
    startTestServe(port)
    const socket = await linkServe(port)
    const reader = frameReader(socket)

    socket.write(`${JSON.stringify({ id: 2, method: 'hello', args: ['9.9.9'] })}\n`)
    const reply = await reader.next()

    // 期望值来源:spec 握手行「版本不一致:回 ok:false(code VERSION_MISMATCH)后服务进程退出」
    expect(reply).toMatchObject({ id: 2, ok: false, error: { code: 'VERSION_MISMATCH' } })
    await expect(activeServe).resolves.toBeUndefined()
    await expectPortClosed(port)
  })
})

describe('serve 执行核', () => {
  it('USAGE 错 / 成功命令:与一次性进程(runCli)出参封套同形', async () => {
    const port = await freeTcpPort()
    startTestServe(port)
    const socket = await linkServe(port)
    const reader = frameReader(socket)

    // 一次性侧:同 argv 走 runCli,截获 stdout/stderr 出参(命令回显探针,不碰磁盘)
    const captured = captureStreams()
    await expect(runCli(['project', 'list'])).resolves.toBe(0)
    const usageCaptured = captureStreams()
    await expect(runCli(['project', 'nope'])).resolves.toBe(2)

    // serve 侧:同 method 帧
    socket.write(`${JSON.stringify({ id: 11, method: 'project list' })}\n`)
    const okReply = await reader.next()
    socket.write(`${JSON.stringify({ id: 12, method: 'project nope' })}\n`)
    const usageReply = await reader.next()

    // 期望值来源:spec 模块契约 dispatchEnvelope 行——serve 与一次性共用执行核,封套一致性的锚;
    // id 是协议回显字段,刨去后应与一次性出参逐字段一致
    const okOnce = JSON.parse(captured.stdout) as Record<string, unknown>
    const usageOnce = JSON.parse(usageCaptured.stderr) as Record<string, unknown>
    const { id: okId, ...okRest } = okReply as Record<string, unknown>
    const { id: usageId, ...usageRest } = usageReply as Record<string, unknown>
    expect(okId).toBe(11)
    expect(usageId).toBe(12)
    expect(okRest).toEqual(okOnce)
    expect(usageRest).toEqual(usageOnce)
    socket.destroy()
  })
})

describe('serve 空闲自退', () => {
  it('假定时器:5 分钟无请求自退;在途请求不退(放行后照常应答,随后才自退)', async () => {
    const port = await freeTcpPort()
    startTestServe(port)
    const socket = await linkServe(port)
    const reader = frameReader(socket)

    // 制造在途:请求已受理(run 已开始)但未完成
    socket.write(`${JSON.stringify({ id: 21, method: 'session hang' })}\n`)
    await hangStarted

    // 期望值来源:brief 第 7 节第三期 5(空闲 5 分钟自退)+ spec「空闲自退:自退;进行中请求不退」;
    // 在途期间把假时钟推过空闲线,serve 必须还活着
    vi.advanceTimersByTime(SERVE_IDLE_MS + 60_000)
    expect(
      await Promise.race([activeServe?.then(() => 'exited'), aliveSentinel()])
    ).toBe('alive')

    // 放行在途:应答照常送达,在途清除
    releaseHang?.()
    expect(await reader.next()).toEqual({ id: 21, ok: true, data: { done: true } })

    // 此后无在途,空闲线一过即自退(= 本文件其余用例 afterEach 的同一收尾路径)
    vi.advanceTimersByTime(SERVE_IDLE_MS + 60_000)
    await expect(activeServe).resolves.toBeUndefined()
    socket.destroy()
  })
})

describe('serve 并发', () => {
  it('双连接交错请求:各 id 正确应答,互不串', async () => {
    const port = await freeTcpPort()
    startTestServe(port)
    const a = await linkServe(port)
    const b = await linkServe(port)
    const readerA = frameReader(a)
    const readerB = frameReader(b)

    a.write(`${JSON.stringify({ id: 1, method: 'project list' })}\n`)
    b.write(`${JSON.stringify({ id: 2, method: 'session boom' })}\n`)
    a.write(`${JSON.stringify({ id: 3, method: 'project nope' })}\n`)

    // 期望值来源:spec「并发:双连接交错请求,各 id 正确应答,互不串」。
    // 两个请求的应答写回顺序不分先后(TCP 合包后到达序也不保证),按 id 各归各位断言
    const firstA = (await readerA.next()) as { id: number } & Record<string, unknown>
    const secondA = (await readerA.next()) as { id: number } & Record<string, unknown>
    const replyB = (await readerB.next()) as { id: number } & Record<string, unknown>
    expect([firstA.id, secondA.id].sort()).toEqual([1, 3])
    const successA = firstA.id === 1 ? firstA : secondA
    const usageA = firstA.id === 1 ? secondA : firstA
    expect(successA).toEqual({ id: 1, ok: true, data: { projects: [] } })
    expect(usageA).toMatchObject({ id: 3, ok: false, error: { code: 'USAGE' } })
    expect(replyB).toMatchObject({ id: 2, ok: false, error: { code: 'STORE_IO' } })
    a.destroy()
    b.destroy()
  })
})

describe('serve 端口被占', () => {
  it('预占端口再启动:非零退出路径(stdout 零输出由执行核保证),已监听的 serve 不受影响', async () => {
    const port = await freeTcpPort()
    startTestServe(port)
    const socket = await linkServe(port)
    const reader = frameReader(socket)

    // 期望值来源:spec「端口被占:预占端口再启动,非零退出,stdout 无输出」——
    // 启动失败按 STORE_IO 上抛,serve start 命令经执行核出失败封套退 1
    await expect(startServe({ host: SERVE_HOST, port })).rejects.toMatchObject({ code: 'STORE_IO' })

    // runCli 接线(生产命令 serve start,SOLOPORT_SERVE_PORT 指向被占端口):
    // 退出码 1、stdout 零输出、stderr 恰一行 STORE_IO 失败封套
    const previousPort = process.env[SERVE_PORT_ENV]
    process.env[SERVE_PORT_ENV] = String(port)
    try {
      const captured = captureStreams()
      await expect(runCli(['serve', 'start'])).resolves.toBe(1)
      expect(captured.stdout).toBe('')
      expect(JSON.parse(captured.stderr)).toMatchObject({ ok: false, error: { code: 'STORE_IO' } })
    } finally {
      if (previousPort === undefined) {
        delete process.env[SERVE_PORT_ENV]
      } else {
        process.env[SERVE_PORT_ENV] = previousPort
      }
    }

    // 既有 serve 不受影响,继续应答
    socket.write(`${JSON.stringify({ id: 31, method: 'project list' })}\n`)
    expect(await reader.next()).toEqual({ id: 31, ok: true, data: { projects: [] } })
    socket.destroy()
  })
})
