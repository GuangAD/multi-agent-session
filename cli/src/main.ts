// 进程入口:argv 不含 node 与脚本路径;runCli 不抛,退出码即返回值。
// 命令模块在这里副作用导入完成注册:注册表在 commands/index.ts,不能反过来由它 import 命令模块
// (ESM 循环依赖下 registry 还在 TDZ,defineCommand 会直接抛 ReferenceError)。
// 库打开钩子(契约 openDb / migrateIfNeeded 行):一次性命令与 serve start 进分发前都先 await
// openDb 并跑一次性迁移(loadStore 是同步契约,连接必须先在)。--help 与用法层拒绝不碰磁盘
// (store 文件不得因查询用法而诞生);sqlite 不可用按 SQLITE_UNAVAILABLE 中文码出失败封套退 1,
// 进程不崩(spec 技术选型第 1 条,动态 import 捕获在 db.ts)。

import './commands/project.js'
import './commands/record.js'
import './commands/scan.js'
import './commands/import.js'
import './commands/resume.js'
import './commands/session.js'
import './commands/settings.js'
import './commands/worktree.js'
import './commands/serve.js'
import { runCli } from './commands/index.js'
import { EXIT_FAIL, isErrorCode, writeFailure } from './output.js'
import { ensureServe } from './serve/pullup.js'
import { openDb } from './store/db.js'
import { migrateIfNeeded } from './store/migration.js'
import { storePaths } from './store/paths.js'
import { isKnownCommandGroup } from './usage.js'

const argv = process.argv.slice(2)
const [group] = argv
// 记录命令(已知组且非 --help)才开库:用法层路径不碰磁盘(store 文件不得因查询用法而诞生)
const recordCommand = group !== undefined && group !== '--help' && isKnownCommandGroup(group)
let dbReady = false
if (recordCommand) {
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
if (dbReady || !recordCommand) {
  // 已知组库开好后进分发;其余(--help、未知组、无参数)是用法层路径,runCli 照常出参
  // (说明页 / USAGE 封套)。库打开失败的已知组不进分发:失败封套已写,再跑只会出第二行 stderr
  process.exitCode = await runCli(argv)
  // 收尾按需拉起(spec 模块契约 ensureServe 行):命令输出已写完才调,不 await 到 serve 就绪
  // (ensureServe 只到 spawn detached 为止)。serve 组自身不拉——空闲自退后再拉会形成永不收敛的
  // 拉起链;库没开的路径(--help、打开失败、用法层)同样不拉,ensureServe 全静默,不反噬退出码
  if (dbReady && group !== 'serve') {
    await ensureServe(process.argv[1] ?? '')
  }
}
