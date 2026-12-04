// git 执行器(T6):CLI 运行期零第三方依赖,git 一律经 execFile('git', args) 调用,同时收
// stdout 与 stderr(spec「技术选型 · 记录并发/git 执行」),只用 node:child_process 标准库。
// GitRunner 同时是 service 的注入 seam:单测用假执行器钉死调用序列(纪律 4),生产实现是本文件的
// gitRunner,由命令层传入 createWorktreeService。
import { execFile } from 'node:child_process'

export type GitRunner = (
  cwd: string,
  args: string[]
) => Promise<{ code: number; stdout: string; stderr: string }>

// git 正常输出(porcelain 列表、错误提示)都在 KB 量级,给足余量防意外大输出被截断
const MAX_BUFFER_BYTES = 16 * 1024 * 1024

// 生产执行器:退出非零是「结果」不是异常(脏检查、分支占用都靠退出码原文分派),原样交上层;
// 进程没起来(git 不在 PATH、无执行权限)才是失败,按 GIT_MISSING 抛带码错误由 runCli 出封套。
// windowsHide:CLI 是无终端的后台进程调用,不需要弹控制台窗口。
export const gitRunner: GitRunner = (cwd, args) =>
  new Promise((resolveRun, rejectRun) => {
    execFile(
      'git',
      args,
      { cwd, encoding: 'utf8', windowsHide: true, maxBuffer: MAX_BUFFER_BYTES },
      (error, stdout, stderr) => {
        if (error === null) {
          resolveRun({ code: 0, stdout, stderr })
          return
        }
        if (typeof error.code === 'number') {
          resolveRun({ code: error.code, stdout: stdout ?? '', stderr: stderr ?? '' })
          return
        }
        const reason = (error as NodeJS.ErrnoException).code ?? 'UNKNOWN'
        rejectRun(
          Object.assign(new Error(`无法执行 git(${reason}):${error.message}`), {
            code: 'GIT_MISSING',
            exitCode: 1,
            detail: error.message
          })
        )
      }
    )
  })
