// 记录库与设置文件的绝对路径。默认落在系统用户数据目录的产品子目录,环境变量可覆盖(测试与冒烟用)。

import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { SETTINGS_FILE } from './settings-file.js'

export const STORE_ENV = 'SOLOPORT_STORE'

// J-017:与旧 Electron 版的 %APPDATA%/soloport 隔离,products 记录从空开始(非目标第 2 条)
const PRODUCT_DIR = 'soloport-cli'
const STORE_DB_FILE = 'store.sqlite'

// lock 字段随文件锁一起退役(spec 模块契约 storePaths 行:返回 {store, settings} 两路径)
export interface StorePaths {
  store: string
  settings: string
}

// 用户数据目录:Windows 取 %APPDATA%,其余平台退回 ~/.config(与 XDG 习惯一致)
function userDataDir(): string {
  const appData = process.env['APPDATA']
  if (appData !== undefined && appData.trim() !== '') {
    return appData
  }
  return join(homedir(), '.config')
}

// 纯读环境,不建目录不建库;同一进程内可重复调用。settings 与库同目录(J-021,设置不入库)
export function storePaths(): StorePaths {
  const override = process.env[STORE_ENV]
  const store =
    override !== undefined && override.trim() !== ''
      ? resolve(override)
      : join(userDataDir(), PRODUCT_DIR, STORE_DB_FILE)
  return { store, settings: join(dirname(store), SETTINGS_FILE) }
}
