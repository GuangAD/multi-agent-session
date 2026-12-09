// serve 常驻服务端(spec 模块契约 serve.start 行):监听回环 TCP,JSONL 帧循环,空闲自退。
// 帧形状/端口/空闲时长取自 spec.md「数据结构」serve 协议节,不得改形状;应答帧一律 ASCII 转义。
// 执行核与一次性路径共用 dispatchEnvelope(commands/index.ts),封套一致性由结构保证。

import { createServer } from 'node:net'
import type { Socket } from 'node:net'

import { dispatchEnvelope } from '../commands/index.js'
import type { Envelope } from '../commands/index.js'
import { fail } from '../output.js'
import { codedError } from '../store/load.js'

// 协议常量(spec.md 数据结构节,数值钉死;CLI 与 mod 两侧同值)
export const SERVE_HOST = '127.0.0.1'
export const SERVE_PORT = 47813
export const SERVE_IDLE_MS = 5 * 60_000
export const SERVE_COOLDOWN_MS = 10_000
export const SERVE_PORT_ENV = 'SOLOPORT_SERVE_PORT'
export const NO_SERVE_ENV = 'SOLOPORT_NO_SERVE'

// 空闲检查节拍:每 30s 醒来查一次(无在途请求且空闲 ≥5 分钟才退)
const SERVE_TICK_MS = 30_000

// 握手版本:升级 CLI 时随 cli/package.json version 同步改;mod 钉同一值,不一致拒服
export const SERVE_VERSION = '0.1.0'

// SOLOPORT_SERVE_PORT 覆盖默认端口(CLI 侧,测试隔离用):serve start 与 ensureServe 探测两侧
// 都从这里取值才会在同一端口会合;非法值(非整数/越界)回默认,避免两侧覆盖劈叉
export function servePort(): number {
  const raw = process.env[SERVE_PORT_ENV]
  if (raw === undefined || raw.trim() === '') {
    return SERVE_PORT
  }
  const parsed = Number.parseInt(raw, 10)
  return Number.isInteger(parsed) && parsed > 0 && parsed <= 65535 ? parsed : SERVE_PORT
}

// 请求帧(spec serve 协议):{id, method:"<group> <action>", args:string[]} | {id, method:"hello"};
// id 客户端自定,应答原样回显
export interface ServeRequestFrame {
  id: unknown
  method: string
  args?: string[]
}

// 应答帧:{id, ok:true, data} | {id, ok:false, error:{code, message, detail?}}
export interface ServeSuccessFrame {
  id: unknown
  ok: true
  data: unknown
}

export interface ServeFailureFrame {
  id: unknown
  ok: false
  error: {
    code: string
    message: string
    detail?: string
  }
}

export type ServeResponseFrame = ServeSuccessFrame | ServeFailureFrame

// 单帧解析:坏 JSON / 形状不对(method 非串、args 非串数组)→ null,由调用方回错误帧
function parseFrame(line: string): ServeRequestFrame | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(line)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return null
  }
  const record = parsed as Record<string, unknown>
  if (typeof record.method !== 'string') {
    return null
  }
  const frame: ServeRequestFrame = { id: record.id ?? null, method: record.method }
  if (record.args !== undefined) {
    const args = record.args
    if (!Array.isArray(args) || args.some((item) => typeof item !== 'string')) {
      return null
    }
    frame.args = args as string[]
  }
  return frame
}

// 应答帧一律 ASCII 转义(spec serve 协议规则):非 ASCII 以 \uXXXX 输出,帧内字节全为 ASCII,
// mod 沙箱按字节拼串即可;JSON.stringify 只转义控制字符,这里补上 0x80 以上的码元。
// UTF-16 代理对各转各的半区,客户端 JSON 解析后仍还原原字符
function asciiEscape(text: string): string {
  return text.replace(/[\u0080-\uFFFF]/g, (char) => {
    return `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`
  })
}

function writeFrame(socket: Socket, frame: ServeResponseFrame, onFlushed?: () => void): void {
  socket.write(`${asciiEscape(JSON.stringify(frame))}\n`, onFlushed)
}

// hello 握手(spec serve 协议):args[0](可选)= 调用方期望的 CLI 版本。一致或不带 → ok:true +
// data.version;不一致 → ok:false(code VERSION_MISMATCH)后服务进程退出(拒服),
// 调用方按 brief 第 7 节第三期 4 自动回退一次性进程
function handleHello(frame: ServeRequestFrame): ServeResponseFrame {
  const expected = frame.args?.[0]
  if (expected !== undefined && expected !== SERVE_VERSION) {
    return {
      id: frame.id,
      ok: false,
      error: {
        code: 'VERSION_MISMATCH',
        message: `serve 版本不匹配:服务端 ${SERVE_VERSION},调用方期望 ${expected}`,
        detail: 'serve 进程即将退出,请回退一次性进程路径'
      }
    }
  }
  return { id: frame.id, ok: true, data: { version: SERVE_VERSION } }
}

// 执行核封套 → 应答帧:id 由请求帧回显,其余原样
function envelopeToFrame(id: unknown, envelope: Envelope): ServeResponseFrame {
  if (envelope.ok) {
    return { id, ok: true, data: envelope.data }
  }
  const error: ServeFailureFrame['error'] = {
    code: envelope.error.code,
    message: envelope.error.message
  }
  if (envelope.error.detail !== undefined) {
    error.detail = envelope.error.detail
  }
  return { id, ok: false, error }
}

// serve 主循环:监听、逐连接帧循环、空闲自退;startServe 返回即进程该退
// (空闲自退或,后续步骤里,端口占用/版本不匹配退出)。多连接并存,同一进程服务多连接
export async function startServe(opts: { host: string; port: number }): Promise<void> {
  const server = createServer()
  // 监听守卫:端口被占(EADDRINUSE 等)→ STORE_IO 上抛。serve start 命令经执行核出失败封套
  // (stderr 一行 JSON、stdout 零输出、退出码 1)——「静默退出」指 stdout 零输出,错误不吞
  await new Promise<void>((resolveListen, rejectListen) => {
    const failListen = (error: Error): void => {
      rejectListen(codedError('STORE_IO', `serve 端口被占:${opts.host}:${opts.port}`, error.message))
    }
    server.once('error', failListen)
    server.listen(opts.port, opts.host, () => {
      server.removeListener('error', failListen)
      resolveListen()
    })
  })

  return await new Promise<void>((resolveServe) => {
    const sockets = new Set<Socket>()
    const buffers = new Map<Socket, Buffer>()
    // 在途请求计数:dispatchEnvelope 受理到应答写回之间 +1;空闲自退只看它归零后的空闲时长
    let inFlight = 0
    let lastActivity = Date.now()
    let settled = false

    function teardown(): void {
      if (settled) {
        return
      }
      settled = true
      clearInterval(idleTimer)
      server.close()
      // 空闲自退后全部连接作废(spec 模块契约 serve.start 行的重用语义)
      for (const socket of sockets) {
        socket.destroy()
      }
      resolveServe()
    }

    server.on('error', () => teardown())

    const idleTimer = setInterval(() => {
      // 无在途请求且距上一帧 ≥5 分钟才退;在途请求不退(spec「空闲自退」行的判定要点),
      // 静默打开的连接不作数(空闲自退后全部作废)
      if (inFlight === 0 && Date.now() - lastActivity >= SERVE_IDLE_MS) {
        teardown()
      }
    }, SERVE_TICK_MS)

    server.on('connection', (socket) => {
      sockets.add(socket)
      buffers.set(socket, Buffer.alloc(0))
      socket.on('data', (chunk: Buffer) => {
        // 按字节攒帧(评审 Important):多字节 UTF-8 字符可能跨 TCP chunk 边界,逐 chunk 解码会把
        // 被截断的尾字节静默腐蚀成 U+FFFD。先攒 Buffer,按字节 0x0A 切完整行再整行解码——
        // 0x0A 不可能出现在多字节 UTF-8 序列内部,行边界永远安全
        let buffer = Buffer.concat([buffers.get(socket) ?? Buffer.alloc(0), chunk])
        for (;;) {
          const newlineAt = buffer.indexOf(0x0a)
          if (newlineAt === -1) {
            buffers.set(socket, buffer)
            return
          }
          const line = buffer.subarray(0, newlineAt).toString('utf8')
          buffer = buffer.subarray(newlineAt + 1)
          handleLine(socket, line)
        }
      })
      const drop = (): void => {
        sockets.delete(socket)
        buffers.delete(socket)
      }
      socket.on('close', drop)
      socket.on('error', () => socket.destroy())
    })

    function handleLine(socket: Socket, line: string): void {
      // 帧边界 \n;容忍 \r\n 客户端,纯空行不是帧,静默吞掉(防手滑双换行)
      const trimmed = line.endsWith('\r') ? line.slice(0, -1) : line
      if (trimmed === '') {
        return
      }
      lastActivity = Date.now()
      const frame = parseFrame(trimmed)
      if (frame === null) {
        writeFrame(socket, {
          id: null,
          ok: false,
          error: { code: 'USAGE', message: `请求帧不是合法 JSON:${trimmed.slice(0, 80)}` }
        })
        return
      }
      if (frame.method === 'hello') {
        const reply = handleHello(frame)
        if (!reply.ok) {
          // 拒服并退:等应答帧冲刷完成再退场,保证客户端先收到 VERSION_MISMATCH
          writeFrame(socket, reply, () => teardown())
          return
        }
        writeFrame(socket, reply)
        return
      }
      const spaceAt = frame.method.indexOf(' ')
      const group = spaceAt === -1 ? frame.method : frame.method.slice(0, spaceAt)
      const action = spaceAt === -1 ? undefined : frame.method.slice(spaceAt + 1)
      inFlight += 1
      dispatchEnvelope(group, action, frame.args ?? [])
        .catch((error: unknown) =>
          fail('STORE_IO', error instanceof Error ? error.message : String(error))
        )
        .then((envelope) => {
          inFlight -= 1
          if (!socket.destroyed) {
            writeFrame(socket, envelopeToFrame(frame.id, envelope))
          }
        })
    }
  })
}
