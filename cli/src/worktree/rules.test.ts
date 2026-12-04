// worktree 纯规则测试(T6 契约「模块内单测 · seam worktree.* 纯函数」6 条,不跑 git)。
// 期望值来源:旧 src/main/git-worktree.test.ts 的字面断言、brief 第 5 节第 9 条、第 7 节 I1
// 第 6/8 条、契约数据结构(detached branch 空串);不用实现反推期望。
import { describe, expect, it } from 'vitest'

import {
  buildExcludeContent,
  decideCreateConflict,
  EXCLUDE_ENTRIES,
  parseWorktreeList,
  pickRemovalAction,
  validateWorktreeName
} from './rules.js'

describe('名称校验(validateWorktreeName)', () => {
  // 契约测试规格 1:遍历 6 种非法输入,各自的中文理由;理由串来自旧实现的字面文案
  it('6 种非法输入各自给中文理由;合法名放行', () => {
    const cases: Array<[string, string]> = [
      ['', '名称不能为空'],
      ['a b', '名称只能包含字母、数字、点、下划线、斜杠与短横线'],
      ['a..b', '名称不能包含连续的点(..)'],
      ['.a', '名称的每一段都不能以点开头'],
      ['a.lock', '名称的每一段都不能以 .lock 结尾'],
      ['a/', '名称不能包含连续的斜杠(//)']
    ]
    for (const [input, reason] of cases) {
      expect(validateWorktreeName(input)).toBe(reason)
    }
    // 旧实现断言:常规名 null
    expect(validateWorktreeName('feat-a')).toBeNull()
  })
})

describe('排除条目(buildExcludeContent)', () => {
  // 契约测试规格 2(期望值来源:brief 第 5 节第 9 条:排除条目只保留 .worktree/ 一条)
  it('空串追加一行;已含 .worktree/ 原样返回(幂等)', () => {
    expect(buildExcludeContent('', EXCLUDE_ENTRIES)).toBe('.worktree/\n')
    const existing = '# git ls-files --others --exclude-from=.git/info/exclude\n*.log\n.worktree/\n'
    expect(buildExcludeContent(existing, EXCLUDE_ENTRIES)).toBe(existing)
  })
})

describe('porcelain 解析(parseWorktreeList)', () => {
  // 契约测试规格 3:主仓 + 两条 worktree,路径与分支正确,主仓排第一(旧实现断言的字面形状)
  it('主仓 + 两条 worktree:顺序、路径与分支正确', () => {
    const raw = [
      'worktree D:/demo',
      'HEAD ef9444da9ee8dbcbfd2df4b7b36829dcc9d83219',
      'branch refs/heads/main',
      '',
      'worktree D:/demo/.worktree/feat-a',
      'HEAD ef9444da9ee8dbcbfd2df4b7b36829dcc9d83219',
      'branch refs/heads/feat-a',
      '',
      'worktree D:/demo/.worktree/feat-b',
      'HEAD ef9444da9ee8dbcbfd2df4b7b36829dcc9d83219',
      'branch refs/heads/feat-b',
      ''
    ].join('\n')

    expect(parseWorktreeList(raw)).toEqual([
      { path: 'D:/demo', branch: 'main' },
      { path: 'D:/demo/.worktree/feat-a', branch: 'feat-a' },
      { path: 'D:/demo/.worktree/feat-b', branch: 'feat-b' }
    ])
  })

  // 契约测试规格 4(期望值来源:契约数据结构「detached 时 branch 为空串」)
  it('detached 条目(无 branch 行):branch 为空串', () => {
    const raw = [
      'worktree C:/probe',
      'HEAD d9aaac59ffdc569da1efd93578be218d452b236e',
      'branch refs/heads/master',
      '',
      'worktree C:/probe-det',
      'HEAD d9aaac59ffdc569da1efd93578be218d452b236e',
      'detached',
      ''
    ].join('\n')

    expect(parseWorktreeList(raw)).toEqual([
      { path: 'C:/probe', branch: 'master' },
      { path: 'C:/probe-det', branch: '' }
    ])
  })
})

describe('建前冲突判定(decideCreateConflict)', () => {
  // 契约测试规格 5(期望值来源:brief 第 7 节 I1 第 6 条):分支存在 + 目录不存在 → branch-taken;
  // 其余组合按同一口径补齐(目录已存在优先,与旧实现「目录先于分支」的优先级一致)
  it('分支存在且目录不存在:branch-taken;其余组合如实判定', () => {
    expect(decideCreateConflict({ branchExists: true, dirExists: false })).toBe('branch-taken')
    expect(decideCreateConflict({ branchExists: false, dirExists: false })).toBe('ok')
    expect(decideCreateConflict({ branchExists: false, dirExists: true })).toBe('exists')
    expect(decideCreateConflict({ branchExists: true, dirExists: true })).toBe('exists')
  })
})

describe('删除动作(pickRemovalAction)', () => {
  // 契约测试规格 6(期望值来源:brief 第 7 节 I1 第 8 条):目录在、登记不在 → prune。
  // 旧实现此处是 skip,迁移契约改为「孤儿态合一走清理」(spec Review Focus:有界重试 + 孤儿判定合一),
  // 登记在、目录不在的 prune 分支维持旧实现断言
  it('目录在、登记不在 → prune;其余组合照旧', () => {
    expect(pickRemovalAction({ dirExists: true, registered: false })).toBe('prune')
    expect(pickRemovalAction({ dirExists: true, registered: true })).toBe('remove')
    expect(pickRemovalAction({ dirExists: false, registered: true })).toBe('prune')
    expect(pickRemovalAction({ dirExists: false, registered: false })).toBe('skip')
  })
})
