// 记录文件与锁文件的绝对路径。默认落在系统用户数据目录的产品子目录,环境变量可覆盖(测试与冒烟用)。

import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export const STORE_ENV = 'SOLOPORT_STORE'

// J-017:与旧 Electron 版的 %APPDATA%/soloport 隔离,products 记录从空开始(非目标第 2 条)
const PRODUCT_DIR = 'soloport-cli'
const STORE_FILE = 'store.json'

export interface StorePaths {
  store: string
  lock: string
}

// 用户数据目录:Windows 取 %APPDATA%,其余平台退回 ~/.config(与 XDG 习惯一致)
function userDataDir(): string {
  const appData = process.env['APPDATA']
  if (appData !== undefined && appData.trim() !== '') {
    return appData
  }
  return join(homedir(), '.config')
}

// 纯读环境,不建目录;同一进程内可重复调用
export function storePaths(): StorePaths {
  const override = process.env[STORE_ENV]
  const store =
    override !== undefined && override.trim() !== ''
      ? resolve(override)
      : join(userDataDir(), PRODUCT_DIR, STORE_FILE)
  return { store, lock: `${store}.lock` }
}
