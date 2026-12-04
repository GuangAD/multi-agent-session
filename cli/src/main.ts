// 进程入口:argv 不含 node 与脚本路径;runCli 不抛,退出码即返回值。
// 命令模块在这里副作用导入完成注册:注册表在 commands/index.ts,不能反过来由它 import 命令模块
// (ESM 循环依赖下 registry 还在 TDZ,defineCommand 会直接抛 ReferenceError)。

import './commands/project.js'
import './commands/record.js'
import './commands/scan.js'
import './commands/import.js'
import './commands/resume.js'
import './commands/session.js'
import './commands/settings.js'
import './commands/worktree.js'
import { runCli } from './commands/index.js'

process.exitCode = await runCli(process.argv.slice(2))
