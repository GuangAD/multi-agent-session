// 进程入口:argv 不含 node 与脚本路径;runCli 不抛,退出码即返回值。

import { runCli } from './commands/index.js'

process.exitCode = await runCli(process.argv.slice(2))
