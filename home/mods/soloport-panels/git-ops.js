// T14 Git 操作:Changes 面板的所有 git 调用都收在这里(spec 模块契约 panels.refresh /
// panels.stageFile 等一行;brief 第 5 节第 57 条补齐 G1/G2/G3)。
// 一律 exec("git", [...]) 直调,不经 hc、不引任何库(mod 侧无 npm,git 一律直调)。
// Why READ_ARGS:读操作若让 git 刷新索引、写 fsmonitor cookie 或拿可选锁,面板自己挂的 watchFolder
// 会把 git 的写当成用户改动,每次刷新触发下一次刷新(出厂 mods/changes/main.js 的同源教训)。
// 写操作(暂存/取消暂存/丢弃/切分支/新建分支/提交)各一条命令;失败一律抛带 git 原文的 Error,
// 由调用方显示在面板底部(T14「失败与退出」)。
import { exec } from "herdr";

/** 读操作的固定前缀(契约常量 READ_ARGS):读不写 .git。 */
export const READ_ARGS = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];

/** 一条 git 命令;read 为真时带 READ_ARGS,on 是远程机器名(null 表示本机)。 */
function git(cwd, args, on, read) {
  return exec("git", read ? [...READ_ARGS, ...args] : args, { cwd, on: on ?? null });
}

/** 非零退出 → 带 git 原文的 Error(stderr 优先,空时退回 stdout,再退回退出码)。 */
function failed(result, what) {
  const text = (result.stderr || result.stdout || "").trim();
  return new Error(text || `${what}失败(git 退出码 ${result.code})`);
}

/**
 * 用途:仓库根(绝对路径),供面板确认「是不是 git 仓库」。
 * 怎么用:不是仓库时返回 null,不抛(完成标准 3:显示「不是 git 仓库」而不是报错)。
 */
export async function repoRoot(cwd, on = null) {
  const result = await git(cwd, ["rev-parse", "--show-toplevel"], on, true);
  const root = result.stdout.trim();
  return result.code === 0 && root !== "" ? root : null;
}

/**
 * 用途:当前分支名,给顶部分支栏。
 * 怎么用:detached HEAD 返回 ""(分支栏显示「无」),git 失败返回 null(调用方据此不重置视图);不抛。
 */
export async function currentBranch(cwd, on = null) {
  const result = await git(cwd, ["branch", "--show-current"], on, true);
  return result.code === 0 ? result.stdout.trim() : null;
}

/**
 * 用途:本地分支名列表(契约:`git branch --format='%(refname:short)'`)。
 * 怎么用:切换弹层的可搜索列表;git 已按名字排好,不再二次排序。
 * 出错时:抛原文(如不是仓库)。
 */
export async function listBranches(cwd, on = null) {
  const result = await git(cwd, ["branch", "--format=%(refname:short)"], on, true);
  if (result.code !== 0) throw failed(result, "读取分支");
  return result.stdout.split("\n").map((line) => line.trim()).filter(Boolean);
}

/** 暂存一个路径(契约固定命令:`add <path>`;`--` 只把路径与选项隔开,不改命令)。 */
export async function stageFile(cwd, path, on = null) {
  const result = await git(cwd, ["add", "--", path], on, false);
  if (result.code !== 0) throw failed(result, "暂存");
}

/** 取消暂存一个路径(契约固定命令:`restore --staged <path>`)。 */
export async function unstageFile(cwd, path, on = null) {
  const result = await git(cwd, ["restore", "--staged", "--", path], on, false);
  if (result.code !== 0) throw failed(result, "取消暂存");
}

/** 丢弃一个已跟踪路径的工作区改动(契约固定命令:`restore <path>`);未跟踪文件由调用方不给入口。 */
export async function discardFile(cwd, path, on = null) {
  const result = await git(cwd, ["restore", "--", path], on, false);
  if (result.code !== 0) throw failed(result, "丢弃");
}

/**
 * 用途:切到已有本地分支。
 * 怎么用:切换后调用方强制刷新(契约);用 `switch` 而不是 `checkout`,避免分支名与文件名撞车。
 * 出错时:抛原文(如「有未提交改动」)。
 */
export async function switchBranch(cwd, name, on = null) {
  const result = await git(cwd, ["switch", name], on, false);
  if (result.code !== 0) throw failed(result, "切换分支");
}

/** 新建并切到分支(`switch -c`);名字非法或已存在时抛 git 原文。 */
export async function createBranch(cwd, name, on = null) {
  const result = await git(cwd, ["switch", "-c", name], on, false);
  if (result.code !== 0) throw failed(result, "新建分支");
}

/**
 * 用途:把索引区改动提交成一次 commit(契约:`git commit -m <message>`)。
 * 怎么用:message 为空时拒绝并给中文提示,不发 git。
 * 出错时:抛 git 原文(如「未配置 user.email」),由调用方显示。
 */
export async function commit(cwd, message, on = null) {
  const text = String(message ?? "").trim();
  if (text === "") throw new Error("提交信息不能为空");
  const result = await git(cwd, ["commit", "-m", text], on, false);
  if (result.code !== 0) throw failed(result, "提交");
}

/** 供 changes-diff.js 的读聚合用:一条带 READ_ARGS 的读命令。 */
export function gitRead(cwd, args, on = null) {
  return git(cwd, args, on, true);
}
