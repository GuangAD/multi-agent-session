// 命令注册表与分发:argv 两级解析(组 + 动作)→ 查表 → 调用 → 包成封套。
// 注册表是 --help 里子命令说明的唯一来源:defineCommand 收一个子命令,runCli 消费它。

import { parseArgs } from 'node:util'
import type { ParseArgsOptionsConfig } from 'node:util'

import {
  EXIT_FAIL,
  EXIT_OK,
  EXIT_USAGE,
  isErrorCode,
  writeFailure,
  writeSuccess
} from '../output.js'
import type { ErrorCode } from '../output.js'
import { COMMAND_GROUPS, isKnownCommandGroup, renderUsage } from '../usage.js'

export interface CommandSpec {
  group: string
  action: string
  about: string
  // 返回值即 Success.data;也可以直接返回 ok(...)/fail(...) 封套,runCli 认这两种形状
  run: (args: string[]) => Promise<unknown>
}

const MIN_NODE_MAJOR = 22

const registry = new Map<string, CommandSpec>()

function commandKey(group: string, action: string): string {
  return `${group} ${action}`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

// 模块加载期调用一次;重复注册与未知组都是编码错误,直接抛
export function defineCommand(spec: CommandSpec): void {
  if (!isKnownCommandGroup(spec.group)) {
    const known = COMMAND_GROUPS.map((entry) => entry.group).join(' / ')
    throw new Error(`未知命令组:${spec.group}(合法组:${known})`)
  }
  const key = commandKey(spec.group, spec.action)
  if (registry.has(key)) {
    throw new Error(`重复注册命令:${key}`)
  }
  registry.set(key, spec)
}

// 各命令用 node:util 的 parseArgs 自己声明 options;这里只做外壳:用法错误归一成 USAGE,
// 必填项缺失也在这一层拦,免得每个命令重复拼错误载体
export type CommandFlagValues = Record<string, string | boolean | undefined>

export function usageError(message: string, detail?: string): Error {
  const carrier: { code: ErrorCode; exitCode: number; detail?: string } = {
    code: 'USAGE',
    exitCode: EXIT_USAGE
  }
  if (detail !== undefined) {
    carrier.detail = detail
  }
  return Object.assign(new Error(message), carrier)
}

export function parseCommandArgs(args: string[], flags: readonly string[]): CommandFlagValues {
  const options: ParseArgsOptionsConfig = {}
  for (const flag of flags) {
    options[flag] = { type: 'string' }
  }
  try {
    const { values } = parseArgs({
      args: [...args],
      options,
      strict: true,
      allowPositionals: false
    })
    return values as CommandFlagValues
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw usageError(`参数不合法:${detail}`, detail)
  }
}

export function requireFlag(values: CommandFlagValues, name: string): string {
  const value = values[name]
  if (typeof value !== 'string' || value === '') {
    throw usageError(`缺少 --${name}`)
  }
  return value
}

// runCli 最前面调用;version 缺省读 process.versions.node,测试传假版本号
export function assertNodeVersion(version: string = process.versions.node): void {
  const major = Number.parseInt(version.split('.')[0] ?? '', 10)
  if (!Number.isInteger(major) || major < MIN_NODE_MAJOR) {
    throw Object.assign(new Error(`需要 Node ≥ ${MIN_NODE_MAJOR},当前 ${version}`), {
      code: 'NODE_TOO_OLD' as ErrorCode,
      exitCode: EXIT_USAGE
    })
  }
}

interface CodedFailure {
  code: ErrorCode
  exitCode: number
  detail?: string
}

function asCodedFailure(error: unknown): CodedFailure | null {
  if (!isRecord(error)) {
    return null
  }
  const { code, exitCode, detail } = error
  // 载体必须完整合法:code 落在 18 码封闭集合内、exitCode 只能是 1 或 2。
  // 缺一项就当未编码异常走 STORE_IO + 堆栈,免得漏 exitCode 静默降级、exitCode:0 出「失败封套 + 退出码 0」
  if (!isErrorCode(code)) {
    return null
  }
  if (exitCode !== EXIT_FAIL && exitCode !== EXIT_USAGE) {
    return null
  }
  const coded: CodedFailure = { code, exitCode }
  if (typeof detail === 'string') {
    coded.detail = detail
  }
  return coded
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function stackOf(error: unknown): string | undefined {
  return error instanceof Error ? error.stack : undefined
}

// 错误码到退出码的唯一映射:用法类(USAGE / NODE_TOO_OLD)退 2,其余退 1
function exitCodeForCode(code: ErrorCode): number {
  return code === 'USAGE' || code === 'NODE_TOO_OLD' ? EXIT_USAGE : EXIT_FAIL
}

function failWith(error: unknown, fallbackCode: ErrorCode, fallbackExit: number): number {
  const coded = asCodedFailure(error)
  // 带 code 的错是处理函数定的语义,detail 由它给,没给就是没有原文;不带 code 的异常是意外的,堆栈进 detail 供排查
  writeFailure(coded?.code ?? fallbackCode, messageOf(error), coded ? coded.detail : stackOf(error))
  return coded?.exitCode ?? fallbackExit
}

// 执行已解析的命令并把返回值包成封套;返回值即退出码。封套识别的边界:成功封套必须 ok:true 且带 data 字段,
// 失败封套必须 ok:false 且 error 是对象。其余形状(普通数据恰好带 ok 字段)一律当普通数据,
// 否则会吞数据、或把数据当成失败
async function runCommand(spec: CommandSpec, args: string[]): Promise<number> {
  try {
    const result = await spec.run(args)

    if (isRecord(result) && result.ok === false && isRecord(result.error)) {
      const error = result.error
      const code = isErrorCode(error.code) ? error.code : 'STORE_IO'
      writeFailure(
        code,
        typeof error.message === 'string' ? error.message : '处理函数返回了失败的封套',
        typeof error.detail === 'string' ? error.detail : undefined
      )
      // 退出码与抛出同类码的错一致:用法类退 2,运行失败退 1
      return exitCodeForCode(code)
    }

    if (isRecord(result) && result.ok === true && Object.hasOwn(result, 'data')) {
      writeSuccess(result.data)
      return EXIT_OK
    }

    writeSuccess(result)
    return EXIT_OK
  } catch (error) {
    return failWith(error, 'STORE_IO', EXIT_FAIL)
  }
}

export async function runCli(argv: string[]): Promise<number> {
  try {
    assertNodeVersion()
  } catch (error) {
    return failWith(error, 'NODE_TOO_OLD', EXIT_USAGE)
  }

  const [group, action, ...rest] = argv

  if (group === '--help') {
    // 例外:--help 不是命令,它写的是给人看的说明页。spec 的「stdout 只写 Success」约束的是命令出参,不约束它
    process.stdout.write(renderUsage([...registry.values()]))
    return EXIT_OK
  }

  if (group === undefined) {
    writeFailure('USAGE', '缺少命令,--help 查看八组命令')
    return EXIT_USAGE
  }

  if (!isKnownCommandGroup(group)) {
    writeFailure('USAGE', `未知命令组:${group}`, `argv: ${argv.join(' ')}`)
    return EXIT_USAGE
  }

  if (action === undefined) {
    writeFailure('USAGE', `缺少动作:${group} 组需要 <action>,--help 查看`)
    return EXIT_USAGE
  }

  // 单命令组可省略 action(2026-12-04 裁决):spec 命令面的 scan/import/resume 组只有一个子命令,
  // 调用串就是 `scan --project <路径> --agent <id>`(第二令牌是 flag,不是 action)。守卫三条件缺一不可:
  // 组已登记、argv[1] 以 '-' 开头、组内恰有一个注册命令;任一不满足就落回两级分发
  // (registry 查不到 '组 --xxx' 照样 USAGE)。argv[1] 缺失仍走上面的「缺少动作」,T1 守卫不破
  if (action.startsWith('-')) {
    const groupCommands = [...registry.values()].filter((entry) => entry.group === group)
    const sole = groupCommands[0]
    if (groupCommands.length === 1 && sole !== undefined) {
      return await runCommand(sole, [action, ...rest])
    }
  }

  const command = registry.get(commandKey(group, action))
  if (command === undefined) {
    writeFailure('USAGE', `未知子命令:${group} ${action}`, `argv: ${argv.join(' ')}`)
    return EXIT_USAGE
  }

  return await runCommand(command, rest)
}
