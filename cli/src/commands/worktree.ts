// worktree 组:建、删、列、判仓库根 + overview 复合只读聚合(spec 命令面:worktree create --project --name [--base]
// | remove --project --name [--force] | list --project | is-root --project | overview --project | branches --project)。
// worktree 组有六个 action,不能省略 action(与 scan/import 的单命令组省略规则无关)。
// --project 的值是 store 里的项目 id(与 import 同口径;与 scan --project <绝对路径> 有意不同),
// 项目路径从 store 记录里读。worktree 命令只管目录与排除条目,不登记会话记录(brief 第 5 节第 11
// 条),也不删终端 —— 调用方先关终端再调 remove(brief 第 5 节第 12 条)。只读 store 不写,不需要文件锁。
import { parseArgs } from 'node:util'
import type { ParseArgsOptionsConfig } from 'node:util'

import type { Project } from '../store/load.js'
import { codedError, loadStore } from '../store/load.js'
import { storePaths } from '../store/paths.js'
import { gitRunner } from '../worktree/git-runner.js'
import { createWorktreeService } from '../worktree/service.js'
import type { WorktreeListItem, WorktreeService } from '../worktree/service.js'
import { defineCommand, parseCommandArgs, requireFlag, usageError } from './index.js'

// 服务无状态,模块级一个实例;git 全部走生产执行器(零第三方依赖,execFile 直调)
const service = createWorktreeService(gitRunner)

function projectRecordOf(projectId: string): Project {
  const project = loadStore(storePaths().store).projects.find((entry) => entry.id === projectId)
  if (project === undefined) {
    throw codedError('PROJECT_NOT_FOUND', `项目不存在:${projectId}`)
  }
  return project
}

function projectPathOf(projectId: string): string {
  return projectRecordOf(projectId).path
}

// overview 出参(spec 模块契约 worktree overview 行,四段一次返回,形状不得改)
export interface WorktreeOverviewResult {
  project: Project
  isRoot: boolean
  worktrees: WorktreeListItem[]
  branches: string[]
}

// 打开链 3 查并 1(T6;消费方 worktree-dialog/confirm-dialogs):一次 loadStore 取项目记录,
// 再串行跑 service 三只读查询(is-root / list / branches,均为 git 子进程)。
// svc 经参数传入(默认模块级生产实例)只为单测注入假 service——生产注册路径与其余命令同形。
// 出错时:项目不存在 PROJECT_NOT_FOUND;git 失败与组内单查同码透出(GIT_MISSING / WORKTREE_*)。
export async function worktreeOverview(
  projectId: string,
  svc: WorktreeService = service
): Promise<WorktreeOverviewResult> {
  const project = projectRecordOf(projectId)
  const query = { projectPath: project.path }
  const isRoot = await svc.isRepoRoot(query)
  const worktrees = await svc.list(query)
  const branches = (await svc.branches(query)).branches
  return { project, isRoot, worktrees, branches }
}

// remove 的 --force 是布尔 flag,commands/index.ts 的 parseCommandArgs 只收字符串 flag
// (T1 语义不动),这里用 node:util 的 parseArgs 局部解析;用法错误同样归 USAGE
interface RemoveFlagValues {
  project?: string
  name?: string
  force?: boolean
}

function parseRemoveArgs(args: string[]): { project: string; name: string; force: boolean } {
  // --force 只收裸 flag:带值形式(--force=true/false)按 USAGE 拒绝是有意的失败闭合 ——
  // Node 的 parseArgs(strict) 对布尔长选项带值抛 ERR_PARSE_ARGS_INVALID_OPTION_VALUE,
  // 经下方 catch 归一 USAGE 退 2(宁拒不错:带值的强删请求不生效),不另立带值解析分支
  const options: ParseArgsOptionsConfig = {
    project: { type: 'string' },
    name: { type: 'string' },
    force: { type: 'boolean', default: false }
  }
  let values: RemoveFlagValues
  try {
    const parsed = parseArgs({ args: [...args], options, strict: true, allowPositionals: false })
    values = parsed.values as RemoveFlagValues
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw usageError(`参数不合法:${detail}`, detail)
  }
  const project = values['project']
  const name = values['name']
  if (typeof project !== 'string' || project === '') {
    throw usageError('缺少 --project')
  }
  if (typeof name !== 'string' || name === '') {
    throw usageError('缺少 --name')
  }
  return { project, name, force: values['force'] === true }
}

defineCommand({
  group: 'worktree',
  action: 'create',
  about:
    '在 <项目>/.worktree/<名称> 建工作副本与新分支(--project 项目id --name 名称 [--base 起点])',
  run: async (args) => {
    const values = parseCommandArgs(args, ['project', 'name', 'base'])
    const project = requireFlag(values, 'project')
    const name = requireFlag(values, 'name')
    const base = values['base']
    // 出参即服务契约的原样结果 {path, branch}(brief 第 5 节第 11 条:不登记会话记录,调用方自己写)
    return await service.create({
      projectPath: projectPathOf(project),
      name,
      ...(typeof base === 'string' && base !== '' ? { base } : {})
    })
  }
})

defineCommand({
  group: 'worktree',
  action: 'remove',
  about: '删工作副本,分支保留;脏改动要 --force(--project 项目id --name 名称 [--force])',
  run: async (args) => {
    const { project, name, force } = parseRemoveArgs(args)
    return await service.remove({ projectPath: projectPathOf(project), name, force })
  }
})

defineCommand({
  group: 'worktree',
  action: 'list',
  about: '列项目 .worktree/ 下的登记与目录实况(含孤儿目录)(--project 项目id)',
  run: async (args) => {
    const values = parseCommandArgs(args, ['project'])
    const project = requireFlag(values, 'project')
    return { worktrees: await service.list({ projectPath: projectPathOf(project) }) }
  }
})

defineCommand({
  group: 'worktree',
  action: 'branches',
  about: '列项目仓库的本地分支,当前分支在前(建 worktree 会话的起点分支下拉)',
  run: async (args) => {
    const values = parseCommandArgs(args, ['project'])
    const project = requireFlag(values, 'project')
    return { branches: (await service.branches({ projectPath: projectPathOf(project) })).branches }
  }
})

defineCommand({
  group: 'worktree',
  action: 'is-root',
  about: '项目目录是否就是仓库根(建 worktree 入口的判据)(--project 项目id)',
  run: async (args) => {
    const values = parseCommandArgs(args, ['project'])
    const project = requireFlag(values, 'project')
    return { isRoot: await service.isRepoRoot({ projectPath: projectPathOf(project) }) }
  }
})

defineCommand({
  group: 'worktree',
  action: 'overview',
  about: '项目记录 + 根判定 + 副本列表 + 分支候选一次返回(打开链 3 查并 1)(--project 项目id)',
  run: async (args) => {
    const values = parseCommandArgs(args, ['project'])
    const project = requireFlag(values, 'project')
    return await worktreeOverview(project)
  }
})
