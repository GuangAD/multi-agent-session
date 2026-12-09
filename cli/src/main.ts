// 进程入口:argv 不含 node 与脚本路径;runCli 不抛,退出码即返回值。
// 命令模块在这里副作用导入完成注册:注册表在 commands/index.ts,不能反过来由它 import 命令模块
// (ESM 循环依赖下 registry 还在 TDZ,defineCommand 会直接抛 ReferenceError)。
// 库打开钩子(契约 openDb / migrateIfNeeded 行):一次性命令进分发前先 await openDb 并跑一次性
// 迁移(loadStore 是同步契约,连接必须先在;serve(T3)启动时走同一对调用)。--help 与用法层
// 拒绝不碰磁盘(store 文件不得因查询用法而诞生);sqlite 不可用按 SQLITE_UNAVAILABLE 中文码
// 出失败封套退 1,进程不崩(spec 技术选型第 1 条,动态 import 捕获在 db.ts)。

import './commands/project.js'
import './commands/record.js'
import './commands/scan.js'
import './commands/import.js'
import './commands/resume.js'
import './commands/session.js'
import './commands/settings.js'
import './commands/worktree.js'
import { runCli } from './commands/index.js'
import { EXIT_FAIL, isErrorCode, writeFailure } from './output.js'
import { openDb } from './store/db.js'
import { migrateIfNeeded } from './store/migration.js'
import { storePaths } from './store/paths.js'
import { isKnownCommandGroup } from './usage.js'

const argv = process.argv.slice(2)
const [group] = argv
let dbReady = false
if (group !== undefined && group !== '--help' && isKnownCommandGroup(group)) {
  try {
    const paths = storePaths()
    await openDb(paths.store)
    await migrateIfNeeded(paths)
    dbReady = true
  } catch (error) {
    const carrier = error as { code?: unknown; detail?: unknown }
    writeFailure(
      isErrorCode(carrier.code) ? carrier.code : 'STORE_IO',
      error instanceof Error ? error.message : String(error),
      typeof carrier.detail === 'string' ? carrier.detail : undefined
    )
    process.exitCode = EXIT_FAIL
  }
}
if (dbReady) {
  process.exitCode = await runCli(argv)
}
