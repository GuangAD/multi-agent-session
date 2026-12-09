// --help 的单一来源:命令组与各组一行说明。组名与顺序沿 spec.md「命令面」八组,T3 追加 serve 组。
// 子命令的一行说明不在这里,一律由 CommandSpec.about 提供,随 T2~T6 注册命令时补齐。

import type { CommandSpec } from './commands/index.js'

export interface CommandGroup {
  group: string
  about: string
}

export const COMMAND_GROUPS: readonly CommandGroup[] = [
  { group: 'project', about: '项目:列出、添加、改名、删除、绑定 space' },
  { group: 'session', about: '会话:列出、查看、新建、改名、删除' },
  { group: 'record', about: '记录写回:认领终端、绑定终端、写外部 id、改状态、改归属、刷新时间' },
  { group: 'scan', about: '只读扫描:某 agent 在项目目录下的历史会话候选' },
  { group: 'import', about: '历史会话导入:按项目与 agent 全量导入并去重' },
  { group: 'resume', about: '续接:由 agent 与外部会话 id 出 program 与 args' },
  { group: 'worktree', about: '工作副本:建、删、列、判仓库根' },
  { group: 'settings', about: '设置:读、写' },
  { group: 'serve', about: '常驻服务:启动 serve(按需拉起、空闲 5 分钟自退)' }
]

export function isKnownCommandGroup(group: string): boolean {
  return COMMAND_GROUPS.some((entry) => entry.group === group)
}

export function renderUsage(commands: readonly CommandSpec[]): string {
  const lines = [
    'soloport CLI:一次调用一个进程。成功把一行 JSON 写 stdout,失败把一行 JSON 写 stderr。',
    '',
    `用法: node cli/dist/main.js <group> <action> [参数...]`,
    ''
  ]
  for (const { group, about } of COMMAND_GROUPS) {
    lines.push(`  ${group.padEnd(11)}${about}`)
    for (const command of commands) {
      if (command.group === group) {
        lines.push(`    ${command.action.padEnd(13)}${command.about}`)
      }
    }
  }
  return `${lines.join('\n')}\n`
}
