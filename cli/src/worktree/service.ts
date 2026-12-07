// worktree 执行层(T6):建 / 删 / 列 / 判仓库根四个动作,git 命令全部经注入的 GitRunner。
// Why 注入:单测用真实仓库 + 假执行器钉死调用序列(纪律 4),生产在 commands/worktree.ts 传
// gitRunner。本模块无内部状态,可重复创建;同一项目并发调用由调用方保证不重叠(spec 模块契约)。
//
// 删除采用「推事实 → 选动作 → 执行 → 失败重推事实」的有界重试循环:Windows 下终端刚释放目录时
// `git worktree remove` 会先摘登记再删目录失败(实测),盲目重试同一条命令只会拿到
// "is not a working tree";重推事实后落到孤儿清理(prune + 自删目录)才能自愈。重试上限
// REMOVE_RETRY_MS × REMOVE_RETRIES ≈ 1.2 秒(spec Review Focus:有界重试 + 孤儿判定合一)。
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  rmdirSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'

import { EXIT_FAIL } from '../output.js'
import type { ErrorCode } from '../output.js'
import type { GitRunner } from './git-runner.js'
import {
  buildExcludeContent,
  decideCreateConflict,
  describeGitFailure,
  dirKey,
  EXCLUDE_ENTRIES,
  parseWorktreeList,
  pickRemovalAction,
  validateWorktreeName,
  WORKTREE_DIR,
  type WorktreeRef
} from './rules.js'

// 终端刚释放目录时的有界重试:合计约 1.2 秒,超过即按孤儿判定继续再失败则报错
export const REMOVE_RETRY_MS = 150
export const REMOVE_RETRIES = 8

// 与 commands/index.ts / store/load.ts 的约定一致:带 code 的错由 runCli 原样出封套,exitCode 1
function codedError(code: ErrorCode, message: string, detail?: string): Error {
  const carrier: { code: ErrorCode; exitCode: number; detail?: string } = {
    code,
    exitCode: EXIT_FAIL
  }
  if (detail !== undefined) {
    carrier.detail = detail
  }
  return Object.assign(new Error(message), carrier)
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// runner 只在「进程没起来」时拒绝(git-runner 的 GIT_MISSING 已带码):原样上抛,其余包成 WORKTREE_GIT
function isCodedError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { code?: unknown }).code === 'string'
  )
}

interface GitResult {
  code: number
  stdout: string
  stderr: string
}

async function callGit(runner: GitRunner, cwd: string, args: string[]): Promise<GitResult> {
  try {
    return await runner(cwd, args)
  } catch (error) {
    if (isCodedError(error)) {
      throw error
    }
    const raw = messageOf(error)
    throw codedError('WORKTREE_GIT', `git 执行失败:${raw}`, raw)
  }
}

// git / fs 报错原文,调用方要把原文透给用户(纪律 3):stderr 在前( fatal 都在这),stdout 兜底
function rawText(result: GitResult): string {
  const text = `${result.stderr.trimEnd()}\n${result.stdout.trimEnd()}`.trim()
  return text === '' ? `git 以退出码 ${result.code} 结束且无输出` : text
}

// 退出非零即抛 WORKTREE_GIT,原文进 message 与 detail;成功回 stdout
async function expectGit(
  runner: GitRunner,
  cwd: string,
  args: string[],
  name: string
): Promise<string> {
  const result = await callGit(runner, cwd, args)
  if (result.code !== 0) {
    const raw = rawText(result)
    throw codedError('WORKTREE_GIT', describeGitFailure(name, raw), raw)
  }
  return result.stdout
}

// 不变量:worktree 目录固定 <项目>/.worktree/<名称>(brief 第 5 节第 8 条)。name 经
// validateWorktreeName 已挡掉 .. / 绝对路径 / 首尾分隔符,正常调用构造不出路径外目标;这道守卫把
// 「只在项目 .worktree/ 下才允许应用自删」钉成代码(完成标准 3),越界一律 WORKTREE_PATH_OUTSIDE。
export function resolveWorktreePath(projectPath: string, name: string): string {
  const target = join(projectPath, WORKTREE_DIR, name)
  if (!dirKey(target).startsWith(`${dirKey(projectPath)}/${WORKTREE_DIR}/`)) {
    throw codedError('WORKTREE_PATH_OUTSIDE', `worktree 路径越出项目 .worktree 目录:${target}`)
  }
  return target
}

// 最后一个 worktree 删掉后尝试清掉空的 .worktree 父目录(brief 第 7 节 I1 第 8 条)。
// 还有别的 worktree 时 rmdir 因非空失败、目录已不在时 ENOENT —— 两类失败都按「失败忽略」处理。
function pruneEmptyParent(projectPath: string): void {
  try {
    rmdirSync(join(projectPath, WORKTREE_DIR))
  } catch {
    // 失败忽略:非空或已不存在都不影响本次删除结果
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => {
    setTimeout(resolveSleep, ms)
  })
}

// git 对「有未提交改动」的原文标记(git 2.49 实测:fatal: '<路径>' contains modified or
// untracked files, use --force to delete it)。认这句话决定 WORKTREE_DIRTY,其余原文一字不改透传。
const DIRTY_MARKER = 'contains modified or untracked files'

export interface WorktreeCreateResult {
  path: string
  branch: string
}

export interface WorktreeRemoveResult {
  removed: boolean
  forced: boolean
}

// list 的合并视图:git 登记(仅项目 .worktree/ 管辖内的)+ 目录实况(登记里没有的孤儿目录)
export interface WorktreeListItem {
  path: string
  branch: string
  registered: boolean
  dirExists: boolean
}

export interface WorktreeService {
  create(p: { projectPath: string; name: string; base?: string }): Promise<WorktreeCreateResult>
  remove(p: {
    projectPath: string
    name: string
    force: boolean
  }): Promise<WorktreeRemoveResult>
  list(p: { projectPath: string }): Promise<WorktreeListItem[]>
  isRepoRoot(p: { projectPath: string }): Promise<boolean>
  /** 本地分支全列表,当前 HEAD 在前(建 worktree 会话的起点分支下拉,T22 2026-12-07)。 */
  branches(p: { projectPath: string }): Promise<{ branches: string[] }>
}

// worktree 的全部动作,git 命令经注入执行器;抛带 code 的错误(见各动作内注释),调用方翻成封套
export function createWorktreeService(runner: GitRunner): WorktreeService {
  return {
    // 建 worktree:名称非法 → WORKTREE_NAME_INVALID;目录已存在 → WORKTREE_EXISTS;
    // 分支占用 → WORKTREE_BRANCH_TAKEN(带可执行提示);git 失败 → WORKTREE_GIT(原文透传)。
    // 全部拒绝发生在写盘与 git add 之前,不留半成品目录(完成标准 1)
    async create(p) {
      const reason = validateWorktreeName(p.name)
      if (reason !== null) {
        throw codedError('WORKTREE_NAME_INVALID', reason)
      }
      const target = resolveWorktreePath(p.projectPath, p.name)
      const root = p.projectPath
      // 仓库根闸门:排除条目固定写 <项目>/.git/info/exclude,也避免在非仓库目录留下半成品。
      // mod 侧建 worktree 入口本就只在仓库根出现(brief 第 7 节 I2 第 19 条),这里兜底同口径
      const topLevel = await callGit(runner, root, ['rev-parse', '--show-toplevel'])
      if (topLevel.code !== 0 || dirKey(topLevel.stdout.trim()) !== dirKey(root)) {
        const raw = topLevel.code === 0 ? '' : rawText(topLevel)
        throw codedError(
          'WORKTREE_GIT',
          `项目目录不是 git 仓库根,无法创建 worktree:${root}`,
          raw === '' ? undefined : raw
        )
      }
      // 建前冲突一次判掉:分支是否存在问 git(rev-parse --verify --quiet,存在退 0),目录问 fs
      const branchVerify = await callGit(runner, root, [
        'rev-parse',
        '--verify',
        '--quiet',
        `refs/heads/${p.name}`
      ])
      const conflict = decideCreateConflict({
        branchExists: branchVerify.code === 0,
        dirExists: existsSync(target)
      })
      if (conflict === 'exists') {
        throw codedError('WORKTREE_EXISTS', `目标已存在:${target}`)
      }
      if (conflict === 'branch-taken') {
        throw codedError(
          'WORKTREE_BRANCH_TAKEN',
          `分支 ${p.name} 已存在,换个名称,或先执行 git branch -D ${p.name} 再试`
        )
      }
      // 排除条目幂等写进 <项目>/.git/info/exclude(brief 第 5 节第 9 条:只 .worktree/ 一条);
      // 已含则不动文件,可重复建不重复写
      const excludePath = join(root, '.git', 'info', 'exclude')
      const existing = existsSync(excludePath) ? readFileSync(excludePath, 'utf8') : ''
      const next = buildExcludeContent(existing, EXCLUDE_ENTRIES)
      if (next !== existing) {
        mkdirSync(join(root, '.git', 'info'), { recursive: true })
        writeFileSync(excludePath, next)
      }
      // 参数顺序按 git 文档:worktree add [-b <新分支>] <路径> [<起点>];不给 --base 从 HEAD 起
      const args =
        p.base === undefined
          ? ['worktree', 'add', '-b', p.name, target]
          : ['worktree', 'add', '-b', p.name, target, p.base]
      await expectGit(runner, root, args, p.name)
      return { path: target, branch: p.name }
    },

    // 删 worktree:脏改动无 force → WORKTREE_DIRTY(git 原文进 detail);重试耗尽仍失败 →
    // WORKTREE_GIT。git 失败原文只在确实无路可走时抛,目录被占的失败交有界重试自愈。
    // 不关终端:调用方先关终端再调用(brief 第 5 节第 12 条)。
    async remove(p) {
      const target = resolveWorktreePath(p.projectPath, p.name)
      let lastRaw = ''
      // 首次尝试 + REMOVE_RETRIES 次重推;等待只发生在重推前,合计约 REMOVE_RETRY_MS × REMOVE_RETRIES
      for (let attempt = 0; attempt <= REMOVE_RETRIES; attempt += 1) {
        if (attempt > 0) {
          await sleep(REMOVE_RETRY_MS)
        }
        const dirExists = existsSync(target)
        const targetKey = dirKey(target)
        // 登记事实只能问 git。list 失败时无法判断该不该动手:目录也不在就没有孤儿可留,
        // 按 skip 收场让调用方能继续(幂等);目录还在则不动手,回原文
        let refs: WorktreeRef[]
        try {
          refs = parseWorktreeList((await callGit(runner, p.projectPath, ['worktree', 'list', '--porcelain'])).stdout)
        } catch (error) {
          if (!dirExists) {
            return { removed: false, forced: p.force }
          }
          throw error
        }
        const action = pickRemovalAction({
          dirExists,
          registered: refs.some((ref) => dirKey(ref.path) === targetKey)
        })
        if (action === 'skip') {
          return { removed: false, forced: p.force }
        }
        if (action === 'prune') {
          await expectGit(runner, p.projectPath, ['worktree', 'prune'], p.name)
          if (!dirExists) {
            // 孤儿登记(目录没了、git 还记着):prune 清掉即完成
            return { removed: true, forced: p.force }
          }
          // 孤儿目录(目录在、git 已不认):没有 git 的脏检查兜底,rm 也不是原子的 ——
          // 只在用户已确认丢弃(force)时自删;失败交下一轮重试(锁可能还没释放)
          if (!p.force) {
            throw codedError(
              'WORKTREE_GIT',
              '目录存在但 git 已不认这条 worktree,需确认丢弃目录内容后加 --force 再删'
            )
          }
          try {
            rmSync(target, { recursive: true, force: true })
          } catch (error) {
            lastRaw = `删除目录失败:${messageOf(error)}`
            continue
          }
          pruneEmptyParent(p.projectPath)
          return { removed: true, forced: p.force }
        }
        // action === 'remove':参数顺序按 git 文档,worktree remove [--force] <路径>;
        // force 才丢弃未提交改动,分支始终保留
        const result = await callGit(
          runner,
          p.projectPath,
          p.force ? ['worktree', 'remove', '--force', target] : ['worktree', 'remove', target]
        )
        if (result.code !== 0) {
          const raw = rawText(result)
          if (!p.force && raw.includes(DIRTY_MARKER)) {
            throw codedError(
              'WORKTREE_DIRTY',
              'worktree 有未提交改动,已拒绝删除;确认丢弃后加 --force 重试',
              raw
            )
          }
          // 其余失败(典型:目录被占,git 已摘登记)重推事实,下一轮落到对应动作
          lastRaw = raw
          continue
        }
        pruneEmptyParent(p.projectPath)
        return { removed: true, forced: p.force }
      }
      throw codedError(
        'WORKTREE_GIT',
        describeGitFailure(p.name, lastRaw === '' ? `删除 ${target} 失败` : lastRaw),
        lastRaw === '' ? undefined : lastRaw
      )
    },

    // 列 worktree:git 登记与目录实况合并给出。只呈现项目 .worktree/ 管辖内的条目 ——
    // 主仓与用户手建在外的 worktree 不是本命令的管理对象(manual smoke 口径:remove 后 list 为空)
    async list(p) {
      const stdout = await expectGit(runner, p.projectPath, ['worktree', 'list', '--porcelain'], '')
      const refs = parseWorktreeList(stdout)
      const managedPrefix = `${dirKey(join(p.projectPath, WORKTREE_DIR))}/`
      const items: WorktreeListItem[] = []
      const registeredKeys = new Set<string>()
      for (const ref of refs) {
        const key = dirKey(ref.path)
        if (!key.startsWith(managedPrefix)) {
          continue
        }
        registeredKeys.add(key)
        items.push({
          path: ref.path,
          branch: ref.branch,
          registered: true,
          dirExists: existsSync(ref.path)
        })
      }
      // 目录实况:登记里没有、但 .worktree/ 下实际存在的目录 = 孤儿目录,branch 未知留空。
      // 路径拼写与登记条目一致(git 形状正斜杠):同一份出参一种拼写,调用方按字符串比对不会错位
      const worktreeDir = join(p.projectPath, WORKTREE_DIR)
      if (existsSync(worktreeDir)) {
        for (const entry of readdirSync(worktreeDir, { withFileTypes: true })) {
          if (!entry.isDirectory()) {
            continue
          }
          const childPath = join(worktreeDir, entry.name)
          if (registeredKeys.has(dirKey(childPath))) {
            continue
          }
          items.push({ path: childPath.replace(/\\/g, '/'), branch: '', registered: false, dirExists: true })
        }
      }
      return items
    },

    // 入口只在「仓库根 == 本项目目录」时提供(brief 第 7 节 I2 第 19 条的判据口径:
    // rev-parse --show-toplevel 与项目路径比较,不用 .git 是否存在判断)。
    // 探测失败(不是仓库/不可访问/git 缺失)= false,不抛
    async isRepoRoot(p) {
      try {
        const topLevel = await callGit(runner, p.projectPath, ['rev-parse', '--show-toplevel'])
        return topLevel.code === 0 && dirKey(topLevel.stdout.trim()) === dirKey(p.projectPath)
      } catch {
        return false
      }
    },
    // 建工作副本的起点分支候选(2026-12-07 用户裁决:下拉选,不再手填):本地分支全列表,
    // 当前分支(HEAD)排最前 —— 与旧「默认当前分支名」行为一致。git 失败抛 WORKTREE_GIT,调用方给中文。
    async branches(p) {
      const [current, list] = await Promise.all([
        callGit(runner, p.projectPath, ['rev-parse', '--abbrev-ref', 'HEAD']),
        callGit(runner, p.projectPath, ['branch', '--format=%(refname:short)'])
      ])
      const head = current.stdout.trim()
      const names = list.stdout.split('\n').map((b) => b.trim()).filter(Boolean)
      return { branches: head === '' ? names : [head, ...names.filter((b) => b !== head)] }
    }
  }
}
