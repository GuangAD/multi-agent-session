// 新建会话的 space 解析与唯一名反查(T10,spec 模块契约 projects.openAgentMenu 的生产面)。
// 三步解析:项目记录里的 space 指针仍存在 → 用;否则按该项目下任一 pane 的 cwd 反查;
// 仍没有 → space.new + 唯一名轮询反查 id + rename 清回默认名,并把 id 写回项目记录。
//
// 唯一名的理由(执行纪律):run() 恒返回 null,拿不到新建对象的 id,只能给新 space/tab 起一个
// 不会撞名的名字,再轮询 spaces() 反查;轮询上限 LOOKUP_TIMEOUT_MS,不用 setTimeout(mod 纪律),
// 用 cx.spawn 拿到的 AsyncContext.sleep 在 GPUI 前台执行器上等下一拍。
//
// mod 纪律:无 npm、不持有 cx(cx 只作为参数在单次 spawn 体内用)、无顶层 await、不写记录文件;
// 记录只经 ./cli.js 的 callCli 写。

import { notify, panes, run, spaces } from "herdr";
import { callCli, cliErrorText } from "./cli.js";

export const UNIQUE_PREFIX = "soloport-new-"; // 新建 space/tab 的唯一名前缀(契约钉死)
export const LOOKUP_TIMEOUT_MS = 4000;       // 唯一名反查上限(契约 1500ms 真机偏紧:tab.new 生效慢于 1.5s 时误走「终端未定位」降级,2026-12-08 test2 实测放宽;门 3 统一修订契约值)
export const POLL_MS = 100;                   // 反查间隔

// 单次加载内递增:同一毫秒连点两次也不会撞名(名字只需在当前进程里唯一到被反查到)
let uniqueSeq = 0;

/** 生成一个唯一名:前缀 + 用途 + 时刻 + 序号。 */
export function uniqueName(kind) {
  uniqueSeq += 1;
  return `${UNIQUE_PREFIX}${kind}-${Date.now().toString(36)}-${uniqueSeq}`;
}

/** 路径比较键:反斜杠归一成正斜杠、去尾斜杠;盘符路径(Windows)折叠大小写。
 *  与 observer.js 的 pathKey 同规则(那里是私有函数,不跨文件导出)。 */
function pathKey(value) {
  const unified = String(value).replace(/\\/g, "/").replace(/\/+$/, "") || "/";
  return /^[a-z]:\//i.test(unified) ? unified.toLowerCase() : unified;
}

/** 某个 cwd 是否就在项目目录里(含 worktree 工作副本)。 */
function insideProject(cwd, path) {
  const target = pathKey(cwd);
  const base = pathKey(path);
  return target === base || target.startsWith(`${base}/`);
}

/** 带 code 的 Error,供调用方按 code 出中文提示(与 cli.js 的好错误同形)。 */
function codedError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/** 轮询到 find() 给出非空值(字符串或对象),或超 LOOKUP_TIMEOUT_MS 返回 null;
 *  cx 是 cx.spawn 的 AsyncContext。 */
async function pollLookup(cx, find) {
  const started = Date.now();
  for (;;) {
    const found = find();
    if (found !== null && found !== undefined) return found;
    if (Date.now() - started >= LOOKUP_TIMEOUT_MS) return null;
    await cx.sleep(POLL_MS);
  }
}

/** 按唯一名反查新建 space 的 id;超时返回 null(调用方据此抛错,不静默另建)。 */
export async function awaitSpaceId(cx, name) {
  return pollLookup(cx, () => {
    const hit = spaces().find((space) => space && space.name === name);
    return hit ? hit.id : null;
  });
}

/** 按唯一名反查新 tab 的 { tabId, terminal };超时返回 null。
 *  tabId 是给调用方清回标签名的(I1:唯一名只是反查手段,不能留在标签栏)。 */
export async function awaitTab(cx, spaceId, tabName) {
  return pollLookup(cx, () => {
    const space = spaces().find((entry) => entry && entry.id === spaceId);
    const tabs = space && Array.isArray(space.tabs) ? space.tabs : [];
    const tab = tabs.find((entry) => entry && entry.name === tabName);
    if (!tab) return null;
    const pane = panes().find(
      (entry) => entry && entry.tab === tab.id && typeof entry.terminal === "string" && entry.terminal !== ""
    );
    return pane ? { tabId: tab.id, terminal: pane.terminal } : null;
  });
}

/**
 * 用途:算出该项目该用哪个 space(spec 函数契约 resolveSpace)。
 * 怎么用:先看 p.spaceId 是否仍在 spaces() 里;否则按该项目下任一 pane 的 cwd 反查;
 * 仍没有则 space.new + 唯一名反查 id + rename 清回默认名,并写回项目记录。
 * cx 是发起调用的 cx.spawn 给的 AsyncContext(只用于反查等待)。
 * 出错时:反查超时抛 SPACE_LOOKUP_TIMEOUT(中文消息),由调用方提示「无法定位窗口」,
 * 不静默新建重复 space;写回记录失败只提示,不阻断。
 */
export async function resolveSpace(p, cx) {
  const projectId = p && typeof p.projectId === "string" ? p.projectId : "";
  const path = p && typeof p.path === "string" ? p.path : "";
  const pointer = p && typeof p.spaceId === "string" && p.spaceId !== "" ? p.spaceId : null;
  const list = spaces();
  if (pointer !== null && list.some((space) => space && space.id === pointer)) return pointer;
  // 指针无效(项目记录空、或那个 space 已被关掉):按项目目录里已有 pane 的 cwd 反查 space
  for (const pane of panes()) {
    if (!pane || typeof pane.cwd !== "string" || pane.cwd === "") continue;
    if (!insideProject(pane.cwd, path)) continue;
    const space = list.find(
      (entry) => entry && Array.isArray(entry.tabs) && entry.tabs.some((tab) => tab && tab.id === pane.tab)
    );
    if (space) return space.id;
  }
  const name = uniqueName("space");
  run("space.new", { name, folder: path });
  const spaceId = await awaitSpaceId(cx, name);
  if (spaceId === null) {
    throw codedError("SPACE_LOOKUP_TIMEOUT", "无法定位新建的窗口");
  }
  run("space.rename", { id: spaceId, name: "" }); // 清回 herdr 的自动名(默认取目录名)
  try {
    await callCli(["project", "set-space", "--id", projectId, "--space", spaceId]);
  } catch (error) {
    // 写回失败不阻断:下次新建会按 cwd 反查回同一个 space
    notify({
      title: "无法记录项目窗口",
      body: cliErrorText(error),
      level: "warning"
    });
  }
  return spaceId;
}
