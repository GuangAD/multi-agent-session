// 一次性命令收尾的按需拉起(spec 模块契约 ensureServe 行):探测 → 冷却戳 → spawn detached。
// 怎么用:main.ts 在命令输出写完后调用、不 await 到 serve 就绪;SOLOPORT_NO_SERVE=1 直接跳过。
// 出错时:探测失败且冷却戳新鲜(≤ SERVE_COOLDOWN_MS)→ 跳过;否则盖戳后 spawn
// (detached + stdio ignore + unref),spawn/绑定失败静默——拉起是顺带优化,下次命令再试,
// 任何一步失败都不得反噬命令自身的出参与退出码。

import { spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, statSync, utimesSync } from 'node:fs'
import { connect } from 'node:net'
import { dirname, join } from 'node:path'

import { storePaths } from '../store/paths.js'
import { NO_SERVE_ENV, SERVE_COOLDOWN_MS, SERVE_HOST, servePort } from './server.js'

// 冷却戳:spec 字面「<记录目录>/serve-cooldown」,记录目录 = 库文件所在目录,mtime 即时间戳
function cooldownPath(): string {
  return join(dirname(storePaths().store), 'serve-cooldown')
}

// 轻探测:回环 TCP connect 上去就是「在位」。不握手不干活——握手是调用方(mod)每笔请求的事
function probeServe(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: SERVE_HOST, port })
    const settle = (up: boolean): void => {
      socket.destroy()
      resolve(up)
    }
    socket.once('connect', () => settle(true))
    socket.once('error', () => settle(false))
  })
}

function isCooldownFresh(path: string): boolean {
  if (!existsSync(path)) {
    return false
  }
  return Date.now() - statSync(path).mtimeMs <= SERVE_COOLDOWN_MS
}

// 盖戳:文件不存在则建,存在则只刷新 mtime(内容从不读,空文件即可)
function stampCooldown(path: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const fd = openSync(path, 'a')
  closeSync(fd)
  const now = new Date()
  utimesSync(path, now, now)
}

export async function ensureServe(cliMainPath: string): Promise<void> {
  if (process.env[NO_SERVE_ENV] === '1') {
    return
  }
  try {
    const port = servePort()
    if (await probeServe(port)) {
      return
    }
    const stamp = cooldownPath()
    if (isCooldownFresh(stamp)) {
      return
    }
    stampCooldown(stamp)
    // detached + stdio ignore + unref:serve 的生死与生命周期完全自理,父进程不等不收尸
    const child = spawn(process.execPath, [cliMainPath, 'serve', 'start'], {
      detached: true,
      stdio: 'ignore',
      // windowsHide(评审 Important):缺了它 Windows 每次冷拉起都会闪一个控制台窗口
      windowsHide: true
    })
    // spawn 失败走 error 事件,静默吞掉(下次命令再试);没有这一笔会变 unhandled error 崩进程
    child.on('error', () => {})
    child.unref()
  } catch {
    // 盖戳/拉起任何一步失败都静默:失败时没有冷却戳,下次命令原样重试
  }
}
