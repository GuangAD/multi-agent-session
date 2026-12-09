// T6 bench 固化(brief 第 7 节第五期 2;tasks/T6.md 开发步骤 4):五项只读负载 ——
// project list / worktree branches / is-root / overview / serve 往返 —— serve 与一次性回退
// 两路各跑 5 次取中位数,输出 markdown 对比表(可直接入档 plan.md 开发记录)。
//
// 运行前置:cd cli && npm run build(本脚本测的是 cli/dist 产物,含 overview 一类新命令);
// 机器上有 git(临时仓自建)与 Node ≥ 22.13(node:sqlite)。可复跑:临时目录自建记录库与 git 仓,
// 用完即清;serve 起在 SOLOPORT_SERVE_PORT(默认 47899,可用 SOLOPORT_BENCH_PORT 换)隔离,
// 与真机 47813 的常驻 serve 和真实记录库零接触。一次性回退路按契约置 SOLOPORT_NO_SERVE=1:
// 纯 spawn 墙钟,不含 ensureServe 探测(那会混入一次 TCP connect)。
// 「serve 往返」用最轻真实命令 settings get 作载荷:每样本 = connect → hello 握手 → 请求帧 →
// 应答 → 关闭 的完整周期,即 mod callCli 每笔调用的实付地板;两路同载荷可比。
//
// 只用 node 标准库(运行期零第三方依赖)。用法:node scripts/bench-serve.mjs

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { connect } from 'node:net'
import { join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const cliMain = join(repoRoot, 'cli', 'dist', 'main.js')

const RUNS = 5 // 每项每路的计时样本数(契约:各 5 次取中位数)
const BENCH_PORT_DEFAULT = 47899
const CONNECT_DEADLINE_MS = 10_000 // 单次 serve 请求的整体兜底(正常应在几十 ms 内)

// 与 cli/src/serve/server.ts 一致的握手值(spec serve 协议;版本随 cli/package.json)
const SERVE_HOST = '127.0.0.1'
const SERVE_VERSION = '0.1.0'

function fail(message) {
  console.error(`bench 失败:${message}`)
  process.exitCode = 1
}

function runCli(args, env) {
  // 一次性子进程:墙钟即样本;stdout 解析成功封套做健康检查,失败即中止(宁断不采脏样本)
  return new Promise((resolveRun) => {
    const started = performance.now()
    const child = spawn(process.execPath, [cliMain, ...args], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    })
    let stdout = ''
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk)
    })
    let stderr = ''
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk)
    })
    child.on('close', (code) => {
      resolveRun({ code, stdout, stderr, ms: performance.now() - started })
    })
    child.on('error', (error) => {
      resolveRun({ code: -1, stdout: '', stderr: String(error), ms: performance.now() - started })
    })
  })
}

// 单次 serve 请求:connect → hello(校版本)→ 请求帧 → 应答帧 → 关闭;返回墙钟与封套
function serveCall(port, method, args) {
  return new Promise((resolveCall, rejectCall) => {
    const started = performance.now()
    const deadline = started + CONNECT_DEADLINE_MS
    const socket = connect({ host: SERVE_HOST, port })
    let pending = Buffer.alloc(0)
    let requestId = 0
    const readLine = () =>
      new Promise((resolveLine, rejectLine) => {
        const step = () => {
          const at = pending.indexOf(0x0a)
          if (at !== -1) {
            const line = pending.subarray(0, at).toString('utf8')
            pending = pending.subarray(at + 1)
            resolveLine(line)
            return
          }
          if (performance.now() > deadline) {
            rejectLine(new Error('serve 应答超时'))
            return
          }
          socket.once('data', (chunk) => {
            pending = Buffer.concat([pending, chunk])
            step()
          })
        }
        step()
      })
    ;(async () => {
      socket.on('error', (error) => rejectCall(error))
      await new Promise((onConnected) => socket.once('connect', onConnected))
      socket.write(`${JSON.stringify({ id: requestId, method: 'hello', args: [SERVE_VERSION] })}\n`)
      const hello = JSON.parse(await readLine())
      if (hello.ok !== true || hello.data?.version !== SERVE_VERSION) {
        throw new Error(`serve 握手失败:${JSON.stringify(hello).slice(0, 200)}`)
      }
      socket.write(`${JSON.stringify({ id: requestId, method, args })}\n`)
      const envelope = JSON.parse(await readLine())
      socket.destroy()
      resolveCall({ ms: performance.now() - started, envelope })
    })().catch((error) => {
      socket.destroy()
      rejectCall(error)
    })
  })
}

function median(samples) {
  const sorted = [...samples].sort((left, right) => left - right)
  return sorted[Math.floor(sorted.length / 2)]
}

function round1(value) {
  return Math.round(value * 10) / 10
}

async function waitServeUp(port) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const up = await new Promise((settle) => {
      const socket = connect({ host: SERVE_HOST, port })
      socket.once('connect', () => {
        socket.destroy()
        settle(true)
      })
      socket.once('error', () => {
        socket.destroy()
        settle(false)
      })
    })
    if (up) return
    await new Promise((sleep) => setTimeout(sleep, 100))
  }
  throw new Error(`serve ${CONNECT_DEADLINE_MS / 100}s 内未在 ${SERVE_HOST}:${port} 就位`)
}

async function main() {
  if (!existsSync(cliMain)) {
    fail(`找不到 ${cliMain}:先构建(cd cli && npm run build)再跑 bench`)
    return
  }

  const port = Number.parseInt(process.env.SOLOPORT_BENCH_PORT ?? '', 10) || BENCH_PORT_DEFAULT
  // 端口预占守卫:bench 要独占这个端口自起 serve;已被占(上次 bench 残留/别的程序)就明说换口
  const occupied = await new Promise((settle) => {
    const socket = connect({ host: SERVE_HOST, port })
    socket.once('connect', () => {
      socket.destroy()
      settle(true)
    })
    socket.once('error', () => {
      socket.destroy()
      settle(false)
    })
  })
  if (occupied) {
    fail(`端口 ${port} 已被占用,设 SOLOPORT_BENCH_PORT=<空闲端口> 后重跑`)
    return
  }

  const tempDir = mkdtempSync(join(tmpdir(), 'soloport-bench-'))
  const storePath = join(tempDir, 'store.sqlite')
  const baseEnv = {
    ...process.env,
    SOLOPORT_STORE: storePath,
    SOLOPORT_SERVE_PORT: String(port),
    SOLOPORT_NO_SERVE: '1' // 种子与一次性样本都不许拉起任何 serve
  }
  let serveProcess = null
  try {
    // 自建一次性 git 仓(与真机仓库零接触):bench 三项 worktree 负载需要真 git 应答
    const repoDir = join(tempDir, 'repo')
    const git = (args) =>
      new Promise((resolveGit, rejectGit) => {
        const child = spawn('git', args, { cwd: repoDir, windowsHide: true })
        let stderr = ''
        child.stderr.on('data', (chunk) => {
          stderr += String(chunk)
        })
        child.on('close', (code) => {
          if (code === 0) resolveGit()
          else rejectGit(new Error(`git ${args.join(' ')} 失败:${stderr.trim()}`))
        })
        child.on('error', rejectGit)
      })
    mkdirSync(repoDir, { recursive: true })
    writeFileSync(join(repoDir, 'README.md'), '# bench\n')
    await git(['init'])
    await git(['add', 'README.md'])
    await git([
      '-c',
      'user.name=bench',
      '-c',
      'user.email=bench@example.com',
      'commit',
      '-m',
      'init'
    ])

    // 种一个项目(走真实命令路径); overview / branches / is-root 全落在它身上
    const seeded = await runCli(['project', 'add', '--path', repoDir], baseEnv)
    const seededData = seeded.code === 0 ? JSON.parse(seeded.stdout) : null
    const projectId = seededData?.data?.project?.id
    if (typeof projectId !== 'string' || projectId === '') {
      fail(`project add 种子失败:${seeded.stderr.trim() || `退出码 ${seeded.code}`}`)
      return
    }

    // 起 bench 专属 serve(契约字面:serve 路 SOLOPORT_NO_SERVE 不设;detached 与生产拉起同形)
    serveProcess = spawn(process.execPath, [cliMain, 'serve', 'start'], {
      env: { ...baseEnv, SOLOPORT_NO_SERVE: undefined },
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    })
    serveProcess.unref()
    await waitServeUp(port)

    const items = [
      { key: 'project list', method: 'project list', args: [] },
      { key: 'worktree branches', method: 'worktree branches', args: ['--project', projectId] },
      { key: 'worktree is-root', method: 'worktree is-root', args: ['--project', projectId] },
      { key: 'worktree overview', method: 'worktree overview', args: ['--project', projectId] },
      { key: 'serve 往返(settings get)', method: 'settings get', args: [] }
    ]

    const rows = []
    for (const item of items) {
      const argv = [...item.method.split(' '), ...item.args]
      // 热身各 1 次(不计):serve 首请求暖 JIT/连接路径,spawn 暖文件系统缓存
      const warmServe = await serveCall(port, item.method, item.args)
      if (warmServe.envelope.ok !== true) {
        fail(
          `serve 路 ${item.method} 业务失败:${JSON.stringify(warmServe.envelope.error).slice(0, 300)}`
        )
        return
      }
      const warmShot = await runCli(argv, baseEnv)
      if (warmShot.code !== 0) {
        fail(
          `一次性路 ${item.method} 退出码 ${warmShot.code}:${warmShot.stderr.trim().slice(0, 300)}`
        )
        return
      }

      const serveSamples = []
      const shotSamples = []
      for (let run = 0; run < RUNS; run += 1) {
        const call = await serveCall(port, item.method, item.args)
        if (call.envelope.ok !== true) {
          fail(
            `serve 路 ${item.method} 业务失败:${JSON.stringify(call.envelope.error).slice(0, 300)}`
          )
          return
        }
        serveSamples.push(call.ms)
        const shot = await runCli(argv, baseEnv)
        if (shot.code !== 0) {
          fail(`一次性路 ${item.method} 退出码 ${shot.code}:${shot.stderr.trim().slice(0, 300)}`)
          return
        }
        shotSamples.push(shot.ms)
      }
      const serveMedian = median(serveSamples)
      const shotMedian = median(shotSamples)
      rows.push({ key: item.key, serveMedian, shotMedian })
    }

    const lines = [
      '# soloport bench:serve vs 一次性回退(T6 固化脚本 scripts/bench-serve.mjs)',
      '',
      `- 时间:${new Date().toISOString()};node ${process.version};${process.platform}`,
      `- 样本:每项每路 ${RUNS} 次(前有 1 次热身不计)取中位数;数据均为临时库与临时 git 仓,跑完即清`,
      '- serve 路:每样本完整周期 connect → hello 握手 → 请求 → 应答 → 关闭(= mod callCli 每笔实付成本)',
      '- 一次性回退路:SOLOPORT_NO_SERVE=1,spawn node cli/dist/main.js 全进程墙钟',
      '- 「serve 往返」以最轻真实命令 settings get 作载荷,两路同载荷对比',
      `- 端口:${port}(SOLOPORT_SERVE_PORT 隔离,与真机 47813 零接触)`,
      '',
      '| 项 | serve 路(中位 ms) | 一次性回退(中位 ms) | serve 相对一次性 |',
      '|---|---|---|---|'
    ]
    for (const row of rows) {
      const ratio = round1(row.shotMedian / row.serveMedian)
      lines.push(
        `| ${row.key} | ${round1(row.serveMedian)} | ${round1(row.shotMedian)} | 快 ${ratio}x |`
      )
    }
    console.log(lines.join('\n'))
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error))
  } finally {
    if (serveProcess !== null) {
      serveProcess.kill() // bench 专属 serve 随收尾退场,不留进程占着临时库
    }
    rmSync(tempDir, { recursive: true, force: true })
  }
}

await main()
if (process.exitCode === undefined || process.exitCode === 0) {
  process.exitCode = 0
}
