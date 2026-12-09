// 一次性迁移(spec 模块契约 migrateIfNeeded 行):旧 store.json → SQLite,只活在启动钩子里
// (main.ts / T3 serve 启动),完成后成为死路径,便于将来整块删除。
// 判定顺序(契约 Review Focus 锚点):先查「两表均零行」(库空的唯一口径),再查旧 JSON 存在,
// 都满足才动;settings 先拆(独立文件)→ 记录在事务内导入 → 最后改名留档,改名是完成标志。
// 失败与退出:坏/半写 JSON 走 quarantine 留档;导入失败且错误指向库约束(UNIQUE/FOREIGN KEY)
// → ROLLBACK 后留档停重试,其余导入错误保持可重跑;均按契约「不拦启动」静默返回;
// settings 写失败同样整体放弃本次迁移,可重跑。

import { existsSync, readFileSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

import { openDb } from './db.js'
import { normalizeStore, quarantine } from './load.js'
import type { StorePaths } from './paths.js'
import { persistStore } from './save.js'
import { writeSettings } from './settings-file.js'

const LEGACY_JSON_FILE = 'store.json'

// 旧 JSON 与库同目录:库路径派生(SOLOPORT_STORE 覆盖库路径时,旧文件也按「同目录」约定找)
function legacyJsonPath(paths: StorePaths): string {
  return join(dirname(paths.store), LEGACY_JSON_FILE)
}

function isEmptyStore(db: DatabaseSync): boolean {
  const projects = db.prepare('SELECT COUNT(*) AS n FROM projects').get() as { n: unknown }
  const sessions = db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: unknown }
  return projects['n'] === 0 && sessions['n'] === 0
}

// 留档名重名时追加序号(与 quarantine 同法):时间戳毫秒碰撞顶多同进程连发,自增即散开
function importedArchivePath(jsonPath: string): string {
  let stamp = Date.now()
  let target = `${jsonPath}.imported-${stamp}`
  while (existsSync(target)) {
    stamp += 1
    target = `${jsonPath}.imported-${stamp}`
  }
  return target
}

export async function migrateIfNeeded(paths: StorePaths): Promise<void> {
  const db = await openDb(paths.store)
  const jsonPath = legacyJsonPath(paths)
  // 幂等闸门:库非空(已迁移或已在使用)不动;旧 JSON 不在(从未有过/已迁移/已留档)不动
  if (!isEmptyStore(db) || !existsSync(jsonPath)) {
    return
  }

  let raw: string
  try {
    raw = readFileSync(jsonPath, 'utf8')
  } catch {
    // 读不了(权限/被占):不当损坏,下次启动再试,不拦启动
    return
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    parsed = undefined
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    // 坏/半写 JSON:留档备查,按空库继续(brief 第 7 节第二期 3,与旧读侧同一兜底)
    quarantine(jsonPath)
    return
  }

  // 上方守卫已排除非对象/null/数组;TS 的 object 窄化不带索引签名,收口成 Record 交给归一
  const legacy = normalizeStore(parsed as Record<string, unknown>)

  // settings 先拆:独立文件落定后才动记录;写失败 → 本次迁移放弃(JSON 未改名,可重跑)
  try {
    writeSettings(paths.settings, legacy.settings)
  } catch {
    return
  }

  // 记录事务导入:任何一步抛错 → ROLLBACK,库零行。
  // Why 不复用 save.ts 的 inTransaction:迁移契约要求吞错不拦启动,语义与写侧「原样上抛」相反。
  // 错误分两类(评审 I2):数据本身违反库约束(孤儿会话、重复 id/path 撞 UNIQUE)属于「这份 JSON
  // 永远导不进」,留档停重试——否则每次启动静默失败一次,零证据且永不收敛;其余错误(注入、
  // 瞬时 busy 等)保持可重跑,下次启动再试
  try {
    db.exec('BEGIN IMMEDIATE')
    persistStore(db, legacy)
    db.exec('COMMIT')
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // 事务可能压根没开起来(如开局 busy):按零行处理
    }
    if (error instanceof Error && /constraint/i.test(error.message)) {
      quarantine(jsonPath)
    }
    return
  }

  // 最后一步改名留档(重名追加序号)。改名失败不回滚记录:库已导入,旧文件原地留存,
  // 下次按「库非空」跳过,不产生重复导入
  try {
    renameSync(jsonPath, importedArchivePath(jsonPath))
  } catch {
    // 不拦启动
  }
}
