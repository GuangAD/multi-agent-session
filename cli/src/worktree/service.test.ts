// worktree 服务测试(T6 契约「模块内单测 · seam worktree.createWorktreeService」4 条):
// 临时目录 mkdtemp + git init 造真实仓库跑真实 git;git 身份用仓库局部配置,不污染真实仓库。
// 注入 runner 的两个场景都无法在自动化里可靠复现:①「首次删除因终端刚释放目录失败」(Windows
// 实测形态:git 先摘登记、再删目录失败);②「重试耗尽」(remove 恒失败等价真锁死)。按纪律 4
// 用注入 runner 钉死调用序列,其余全走真 git。
// 期望值来源:brief 第 7 节 I1 第 6、7、8 条 + 第 9 节残留锁风险,不用实现反推。
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { gitRunner } from './git-runner.js'
import type { GitRunner } from './git-runner.js'
import {
  createWorktreeService,
  REMOVE_RETRIES,
  REMOVE_RETRY_MS,
  resolveWorktreePath
} from './service.js'

let tempDir: string

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'soloport-worktree-'))
})

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true })
})

// 造一个带一次提交的真实仓库
function initRepo(name: string): string {
  const repo = join(tempDir, name)
  mkdirSync(repo)
  git(repo, ['init'])
  git(repo, ['config', 'user.name', 'soloport-test'])
  git(repo, ['config', 'user.email', 'test@soloport.local'])
  writeFileSync(join(repo, 'a.txt'), 'a\n')
  git(repo, ['add', '.'])
  git(repo, ['commit', '-m', 'init'])
  return repo
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' })
}

// git 的 worktree list 在 Windows 上回正斜杠(本机实测),断言 list 出参时按此形状折算
function gitStyle(path: string): string {
  return path.replace(/\\/g, '/')
}

const service = createWorktreeService(gitRunner)

// 契约测试规格 7 + 8(建/占用合 1;期望值来源:brief 第 7 节 I1 第 6 条)
describe('createWorktreeService · create', () => {
  it('建目录与分支落在 <项目>/.worktree/<名称> 并写排除条目;分支/目录冲突拒绝且磁盘无新目录', async () => {
    const repo = initRepo('repo-create')
    // is-root 正反两条(评审 I1,spec 覆盖表「非仓库根 → is-root false」行):临时仓库根项目 →
    // true;仓库子目录当项目 → false。判据是 show-toplevel 与项目路径比较,不是 .git 存在性
    mkdirSync(join(repo, 'subdir'))
    expect(await service.isRepoRoot({ projectPath: repo })).toBe(true)
    expect(await service.isRepoRoot({ projectPath: join(repo, 'subdir') })).toBe(false)
    const created = await service.create({ projectPath: repo, name: 'feat-x' })

    expect(created).toEqual({ path: join(repo, '.worktree', 'feat-x'), branch: 'feat-x' })
    expect(existsSync(join(repo, '.worktree', 'feat-x'))).toBe(true)
    expect(git(repo, ['rev-parse', '--verify', '--quiet', 'refs/heads/feat-x'])).not.toBe('')
    // 期望值来源:brief 第 5 节第 9 条 —— 排除条目只 .worktree/ 一条,写进 .git/info/exclude
    const exclude = readFileSync(join(repo, '.git', 'info', 'exclude'), 'utf8')
    expect(exclude.split(/\r?\n/).filter((line) => line.trim() === '.worktree/')).toHaveLength(1)

    // 目录已存在:目标已存在拒绝
    await expect(service.create({ projectPath: repo, name: 'feat-x' })).rejects.toMatchObject({
      code: 'WORKTREE_EXISTS'
    })
    // 分支被占用(同名分支先被 git 手造):拒绝带可执行提示,且不留半成品目录
    git(repo, ['branch', 'feat-y'])
    await expect(service.create({ projectPath: repo, name: 'feat-y' })).rejects.toMatchObject({
      code: 'WORKTREE_BRANCH_TAKEN',
      message: expect.stringContaining('git branch -D feat-y')
    })
    expect(existsSync(join(repo, '.worktree', 'feat-y'))).toBe(false)
  })
})

// 契约测试规格 9(期望值来源:brief 第 7 节 I1 第 7 条)
describe('createWorktreeService · remove 脏检查', () => {
  it('有未提交改动且无 force:WORKTREE_DIRTY 带 git 原文,目录仍在', async () => {
    const repo = initRepo('repo-dirty')
    await service.create({ projectPath: repo, name: 'feat-dirty' })
    const wtPath = join(repo, '.worktree', 'feat-dirty')
    writeFileSync(join(wtPath, 'a.txt'), 'changed\n')

    await expect(
      service.remove({ projectPath: repo, name: 'feat-dirty', force: false })
    ).rejects.toMatchObject({
      code: 'WORKTREE_DIRTY',
      // 原文透传不吞:detail 含 git 的失败原句(git 2.49 实测)
      detail: expect.stringContaining('contains modified or untracked files')
    })
    expect(existsSync(wtPath)).toBe(true)
  })
})

// 契约测试规格 10(期望值来源:brief 第 7 节 I1 第 7、8 条 + 第 9 节残留锁风险)
describe('createWorktreeService · remove 强删与自愈', () => {
  it('force:目录与登记消失、分支保留、list 先登记后为空;首次删除因目录被占失败时在有界重试内自愈', async () => {
    const repo = initRepo('repo-force')
    await service.create({ projectPath: repo, name: 'feat-gone' })
    writeFileSync(join(repo, '.worktree', 'feat-gone', 'a.txt'), 'dirty\n')

    // 期望值来源:开发步骤 7 —— create 后 list 里 registered:true
    expect(await service.list({ projectPath: repo })).toEqual([
      {
        path: `${gitStyle(repo)}/.worktree/feat-gone`,
        branch: 'feat-gone',
        registered: true,
        dirExists: true
      }
    ])

    const result = await service.remove({ projectPath: repo, name: 'feat-gone', force: true })
    expect(result).toEqual({ removed: true, forced: true })
    // 目录与登记都消失,list 为空;分支保留(删 worktree 不删分支)
    expect(existsSync(join(repo, '.worktree', 'feat-gone'))).toBe(false)
    expect(await service.list({ projectPath: repo })).toEqual([])
    expect(git(repo, ['worktree', 'list', '--porcelain'])).not.toContain('feat-gone')
    expect(git(repo, ['rev-parse', '--verify', '--quiet', 'refs/heads/feat-gone'])).not.toBe('')

    // 「首次删除因终端刚释放目录失败」:按 Windows 实测形态注入 —— git 先摘登记(管理目录已删)、
    // 再删目录失败(Permission denied);service 应重推事实,落孤儿清理自愈,而不是盲目重试同一条命令
    await service.create({ projectPath: repo, name: 'feat-lock' })
    const lockPath = join(repo, '.worktree', 'feat-lock')
    let removeCalls = 0
    const runner: GitRunner = async (cwd, args) => {
      if (args[0] === 'worktree' && args[1] === 'remove') {
        removeCalls += 1
        if (removeCalls === 1) {
          rmSync(join(repo, '.git', 'worktrees', 'feat-lock'), { recursive: true, force: true })
          return {
            code: 128,
            stdout: '',
            stderr: `fatal: unable to rmdir '${lockPath}': Permission denied`
          }
        }
      }
      return gitRunner(cwd, args)
    }
    const healed = await createWorktreeService(runner).remove({
      projectPath: repo,
      name: 'feat-lock',
      force: true
    })
    expect(healed).toEqual({ removed: true, forced: true })
    expect(existsSync(lockPath)).toBe(false)
    expect(git(repo, ['worktree', 'list', '--porcelain'])).not.toContain('feat-lock')
    expect(git(repo, ['rev-parse', '--verify', '--quiet', 'refs/heads/feat-lock'])).not.toBe('')
    // 自愈走孤儿清理分支:remove 只发一次,不发第二次
    expect(removeCalls).toBe(1)
    // 最后一个删掉后空父目录被移除(feat-gone 与 feat-lock 都已不在)
    expect(existsSync(join(repo, '.worktree'))).toBe(false)

    // 「空父目录失败忽略」的另半边(评审 M1,spec 覆盖表「空父目录」行):还剩其他 worktree 时
    // 删其一,rmdir 因非空失败被忽略,.worktree 保留;删最后一个才清掉空父目录
    await service.create({ projectPath: repo, name: 'feat-mate-a' })
    await service.create({ projectPath: repo, name: 'feat-mate-b' })
    await service.remove({ projectPath: repo, name: 'feat-mate-a', force: false })
    expect(existsSync(join(repo, '.worktree', 'feat-mate-b'))).toBe(true)
    expect(existsSync(join(repo, '.worktree'))).toBe(true)
    await service.remove({ projectPath: repo, name: 'feat-mate-b', force: false })
    expect(existsSync(join(repo, '.worktree'))).toBe(false)
  })

  // 评审 M3:有界重试的「耗尽」侧 —— remove 恒失败时走满首次 + REMOVE_RETRIES 次重推后抛
  // WORKTREE_GIT,detail 带最后一次 git 原文,不静默吞错。持续失败的 remove 无法用真实 git
  // 稳定复现(等价真锁死),按纪律 4 全注入钉死调用序列;重试等待用 vi 假时钟快进,
  // 不改动生产常量 REMOVE_RETRY_MS / REMOVE_RETRIES
  it('重试耗尽:remove 恒失败走满 1+REMOVE_RETRIES 轮后抛 WORKTREE_GIT,detail 带最后一次 git 原文', async () => {
    const repo = join(tempDir, 'repo-exhaust')
    const target = join(repo, '.worktree', 'feat-stuck')
    mkdirSync(target, { recursive: true })
    const failRaw = `fatal: unable to rmdir '${gitStyle(target)}': Permission denied`
    let removeCalls = 0
    const runner: GitRunner = async (_cwd, args) => {
      if (args[0] === 'worktree' && args[1] === 'list') {
        // 登记恒在:每轮重推事实都落到 remove 动作,不会走孤儿清理自愈
        return {
          code: 0,
          stdout: `worktree ${gitStyle(target)}\nbranch refs/heads/feat-stuck\n`,
          stderr: ''
        }
      }
      if (args[0] === 'worktree' && args[1] === 'remove') {
        removeCalls += 1
        return { code: 128, stdout: '', stderr: failRaw }
      }
      throw new Error(`意外的 git 调用:${args.join(' ')}`)
    }

    vi.useFakeTimers()
    try {
      // 先挂 .catch 再快进时钟:拒绝在等待期间发生,不会落成 unhandled rejection
      let failure: { code?: string; message?: string; detail?: string } | undefined
      const removal = createWorktreeService(runner)
        .remove({ projectPath: repo, name: 'feat-stuck', force: true })
        .catch((error: { code?: string; message?: string; detail?: string }) => {
          failure = error
        })
      await vi.advanceTimersByTimeAsync(REMOVE_RETRY_MS * (REMOVE_RETRIES + 2))
      await removal
      expect(failure).toMatchObject({
        code: 'WORKTREE_GIT',
        // detail 含最后一次 git 原文(纪律 3,不吞)
        detail: expect.stringContaining('fatal: unable to rmdir'),
        message: expect.stringContaining(failRaw)
      })
    } finally {
      vi.useRealTimers()
    }
    // 调用次数钉死契约:首次尝试 + REMOVE_RETRIES 次重推,每轮恰好一次 remove
    expect(removeCalls).toBe(1 + REMOVE_RETRIES)
  })
})

// 契约覆盖表「目录不在登记」「项目外路径」「空父目录」(期望值来源:brief 第 7 节 I1 第 8 条)
describe('createWorktreeService · 孤儿目录与路径守卫', () => {
  it('孤儿目录无 force 拒绝、force 只清项目 .worktree/ 下并清空父目录;路径越出 .worktree 即拒', async () => {
    const repo = initRepo('repo-orphan')
    await service.create({ projectPath: repo, name: 'feat-orphan' })
    const orphanPath = join(repo, '.worktree', 'feat-orphan')
    // 手造孤儿:删掉 git 的登记管理目录,登记里从此没有这条(实测的「目录在、登记不在」)
    rmSync(join(repo, '.git', 'worktrees', 'feat-orphan'), { recursive: true, force: true })
    expect(git(repo, ['worktree', 'list', '--porcelain'])).not.toContain('feat-orphan')
    // list 给出孤儿目录实况:registered:false、branch 未知留空
    expect(await service.list({ projectPath: repo })).toEqual([
      {
        path: `${gitStyle(repo)}/.worktree/feat-orphan`,
        branch: '',
        registered: false,
        dirExists: true
      }
    ])

    // 强删只能由调用方在用户二次确认后传入(brief I1 #12 的口径):没有 force 先拒绝,目录分支都保留
    await expect(
      service.remove({ projectPath: repo, name: 'feat-orphan', force: false })
    ).rejects.toMatchObject({ code: 'WORKTREE_GIT' })
    expect(existsSync(orphanPath)).toBe(true)
    expect(git(repo, ['rev-parse', '--verify', '--quiet', 'refs/heads/feat-orphan'])).not.toBe('')

    const result = await service.remove({ projectPath: repo, name: 'feat-orphan', force: true })
    expect(result).toEqual({ removed: true, forced: true })
    expect(existsSync(orphanPath)).toBe(false)
    // 最后一个删掉后空父目录被移除
    expect(existsSync(join(repo, '.worktree'))).toBe(false)

    // 期望值来源:spec 覆盖标准「项目外路径」—— 指向项目外的目录 WORKTREE_PATH_OUTSIDE 拒绝
    try {
      resolveWorktreePath(repo, '../evil')
      expect.unreachable('路径越出项目 .worktree 应拒绝')
    } catch (error) {
      expect((error as { code?: string }).code).toBe('WORKTREE_PATH_OUTSIDE')
    }
  })
})
