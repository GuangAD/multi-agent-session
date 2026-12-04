// worktree 纯规则层(T6):名称校验、排除内容、porcelain 解析、建前冲突判定、git 失败描述、
// 删除动作六个纯函数,外加路径归一键。移植自 src/main/git-worktree.ts(T2 版本),按 herdr
// 迁移契约收窄:排除条目只剩 '.worktree/' 一条(brief 第 5 节第 9 条,hook 注入随 hook 通道
// 退役),冲突判定改收「分支是否存在 / 目录是否存在」两个事实,git 调用全部移到 service 层。
// Why 纯函数:规则要在单测里钉死,不打真实 git、不依赖机器 git 版本(期望值来源见 rules.test.ts)。
import { resolve } from 'node:path'

export interface WorktreeRef {
  path: string
  branch: string // bare/detached 条目为空串
}

export type RemovalAction = 'remove' | 'prune' | 'skip'

// 建 worktree 时写进 .git/info/exclude 的全部条目(brief 第 5 节第 9 条:只此一条)。
// Why 要写排除:不预设排除,worktree 里应用产生的未跟踪文件会把 status 弄满,`worktree remove`
// 也会因「有未跟踪文件」拒绝。Why 不改用户的 .gitignore:只写仓库本机排除文件,可随仓库共存。
export const EXCLUDE_ENTRIES = ['.worktree/'] as const

// worktree 目录固定落在 <项目>/.worktree/<名称>(brief 第 5 节第 8 条)
export const WORKTREE_DIR = '.worktree'

// 名称同时是 worktree 目录名与新建的分支名,故按 git check-ref-format 的常用子集取白名单:
// 非空、只含 A-Za-z0-9._/-、不含 `..`、不以 / . - 开头或结尾。
// Why 白名单而非黑名单:放行一个 git 或文件系统不接受的字符,就会在 `worktree add` 后才报错,
// 留下半成品目录;返回的字符串直接给用户看,说明被挡在哪一条。
const NAME_CHARS = /^[A-Za-z0-9._/-]+$/
const EDGE_CHARS = ['/', '.', '-']

// 用途:校验 worktree 名称,同时作为分支名与目录名;返回 null 表示通过,否则是给用户看的中文理由
export function validateWorktreeName(name: string): string | null {
  if (name === '') {
    return '名称不能为空'
  }
  if (!NAME_CHARS.test(name)) {
    return '名称只能包含字母、数字、点、下划线、斜杠与短横线'
  }
  if (name.includes('..')) {
    return '名称不能包含连续的点(..)'
  }
  // git check-ref-format 的规则是逐段判:任一段不能为空(即连续斜杠)、不能以点开头、
  // 不能以 .lock 结尾。本地挡住是为了让用户看到 name-invalid 而不是 git 原文
  for (const segment of name.split('/')) {
    if (segment === '') {
      return '名称不能包含连续的斜杠(//)'
    }
    if (segment.startsWith('.')) {
      return '名称的每一段都不能以点开头'
    }
    if (segment.endsWith('.lock')) {
      return '名称的每一段都不能以 .lock 结尾'
    }
  }
  const first = name.charAt(0)
  const last = name.charAt(name.length - 1)
  if (EDGE_CHARS.includes(first)) {
    return `名称不能以 ${first} 开头`
  }
  if (EDGE_CHARS.includes(last)) {
    return `名称不能以 ${last} 结尾`
  }
  return null
}

// 幂等追加多条:逐条判「原文是否已含」,缺的按给定顺序追加,已含的跳过可重复调用;
// 追加时保证落在前一行之后(原文末尾无换行则先补一个),最后一行同样带换行,不与残行粘连。
// 行比较取 trim 后的值——gitignore 语义里行尾空白不参与匹配,带空白也算已含。
export function buildExcludeContent(existing: string, entries: readonly string[]): string {
  let content = existing
  for (const entry of entries) {
    // 每条重算行集:上一条追加的条目会影响下一条的判定
    if (content.split(/\r?\n/).some((line) => line.trim() === entry)) {
      continue
    }
    if (content === '') {
      content = `${entry}\n`
    } else if (content.endsWith('\n')) {
      content = `${content}${entry}\n`
    } else {
      content = `${content}\n${entry}\n`
    }
  }
  return content
}

// porcelain 每条以 `worktree <绝对路径>` 开头,分支写在 `branch refs/heads/<名>`;detached / bare 条目
// 没有 branch 行,故 branch 留空串(建前判定只用到路径)。畸形行跳过:git 将来加字段不影响解析。
const WORKTREE_PREFIX = 'worktree '
const BRANCH_PREFIX = 'branch '
const LOCAL_BRANCH_PREFIX = 'refs/heads/'

export function parseWorktreeList(raw: string): WorktreeRef[] {
  const refs: WorktreeRef[] = []
  let current: WorktreeRef | null = null

  for (const line of raw.split(/\r?\n/)) {
    if (line.startsWith(WORKTREE_PREFIX)) {
      const path = line.slice(WORKTREE_PREFIX.length)
      current = path === '' ? null : { path, branch: '' }
      if (current) {
        refs.push(current)
      }
      continue
    }
    if (current && line.startsWith(BRANCH_PREFIX)) {
      const ref = line.slice(BRANCH_PREFIX.length)
      current.branch = ref.startsWith(LOCAL_BRANCH_PREFIX)
        ? ref.slice(LOCAL_BRANCH_PREFIX.length)
        : ref
    }
  }

  return refs
}

// 路径比较键:git 的 worktree list 在 Windows 上回正斜杠(本机实测),而应用用 path.join 得到反斜杠;
// 尾分隔符两边写法也不同,故归一后再比。Windows 路径大小写不敏感。
// Why 先 resolve:入参可能带 `..`,不解析的话 `D:/demo/.worktree/../evil` 会含 `.worktree/`
// 前缀,让「只在 .worktree/ 下才允许应用自删」的守卫放行到目录之外。
export function dirKey(path: string): string {
  // 入参约定为绝对路径(调用方都来自 store 与 git 输出);相对路径按进程 cwd 解析,语义不定
  const normalized = resolve(path).replace(/\\/g, '/').replace(/\/+$/, '')
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

// 建前一次判掉两类冲突,优先级:目录已存在 → 分支已占用。
// Why 目录先于分支:目录已存在时用户看到的是「那里已经有东西」,先清目录才能继续;
// 分支占用则给可执行提示(换个名称,或 git branch -D 后再试)。
export function decideCreateConflict(p: {
  branchExists: boolean
  dirExists: boolean
}): 'ok' | 'branch-taken' | 'exists' {
  if (p.dirExists) {
    return 'exists'
  }
  if (p.branchExists) {
    return 'branch-taken'
  }
  return 'ok'
}

// 把 git 的失败原文翻成「能指导下一次动作」的说明:原文一字不改地保留,只在分支被占用时
// 补一句怎么办。Why 认这句话:分支保留是迁移后的决策(删 worktree 不删分支),于是「同名重建」
// 是唯一会稳定撞到它的路径,而 git 原文("a branch named 'x' already exists")没说清能怎么办。
// 分支被占用的原文形如 `fatal: a branch named 'feat-a' already exists`(git 2.49 实测);
// 目录冲突是 `fatal: '<path>' already exists`,两者措辞不同,可据此区分。
const BRANCH_EXISTS = /a branch named '[^']+' already exists/

export function describeGitFailure(name: string, message: string): string {
  if (BRANCH_EXISTS.test(message)) {
    return `${message}(分支 ${name} 已存在:换个名称,或先执行 git branch -D ${name} 再试)`
  }
  return message
}

// 两件事实 → 一种清理动作。git 对「目录没了但登记还在」的条目只认 prune;目录在、登记不在是
// 孤儿目录(实测可达:目录被占时 `worktree remove` 会先摘登记再报 Permission denied),迁移后
// 与登记孤儿合一同走清理(prune 清残留登记,目录由 service 按「仅限项目 .worktree/ 下」自删,
// spec Review Focus:有界重试 + 孤儿判定合一);两者都不在无事可做,skip。
export function pickRemovalAction(p: { dirExists: boolean; registered: boolean }): RemovalAction {
  if (p.dirExists && p.registered) {
    return 'remove'
  }
  return p.registered || p.dirExists ? 'prune' : 'skip'
}
