// 两类右键菜单(T12;T25 起改由 openOverlay 的 popup 弹层承载,
// spec 模块契约 projects.projectMenu;brief 第 5 节第 30、31、63、64、65 条)。
// 项目行七项(新建会话 / 导入历史会话 / 建 worktree 会话 / 重命名项目 / 在资源管理器中打开 /
// 在终端中打开 / 移除项目…),会话行五项(打开 / 重命名 / 复制工作目录 / 在资源管理器中打开 /
// 删除会话…);「⋯」按钮打开同一张项目菜单(不另做一套)。不可用项 disabled 而不是隐藏;
// 唯一例外是「建 worktree 会话」:is-root 为假(或还不知道)时整项隐藏。
//
// T25 载体:openOverlay({ mod: "projects", kind: "popup", width, height, props: { menu: "project" | "session", … } }),
// 视图状态由 main.js 的 init 经 createMenuOverlay() 建在 overlay 实例上,render 经
// props().menu 分派到 renderMenuOverlay()。关闭只关自己这层(closeOverlay(props().overlay));
// Esc 归宿主。旧载体(gpui-kit 的 Window 对话框 API)在 herdr 0.1.20 的 mod 沙箱里静默无效,已弃用。
//
// 破坏性动作委托 confirm-dialogs.js(先关本菜单,再 openOverlay 出确认框;确认后由那层执行动作);
// 重命名委托 rename-dialog.js 的自绘输入层。本文件只管「条目表 + 弹层 + 打开目录」。
//
// 导入历史会话是本文件唯一不关菜单的动作:耗时期间菜单项显示「导入中…」并禁用重复点击,
// 结果由 toast 报告(菜单留着等用户 Esc,避免导入结束时误关后来打开的别的弹层)。
//
// mod 纪律:无 npm、不持有 cx(cx 只作参数/事件处理器的 Context)、cx.timer 不用、无 setTimeout、
// 无顶层 await、run() 恒返回 null;记录与 CLI 交互全部经 ./cli.js 与 confirm-dialogs.js。
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, exec, notify, openOverlay, setShared, shared, theme, window as windowInfo } from "herdr";
import { callCli, cliErrorText } from "./cli.js";
import { AGENTS_KEY, openAgentMenu } from "./new-session.js";
import { openSessionById } from "./open.js";
import {
  importProjectHistory,
  isImporting,
  openDeleteSessionConfirm,
  openRemoveProjectConfirm
} from "./confirm-dialogs.js";
import { openRenameDialog } from "./rename-dialog.js";

/** 菜单宽度(与 T10 的 agent 菜单同量级;菜单自己用,不导出)。 */
const MENU_WIDTH = 232;
const MENU_ROW_H = 30;
const MENU_CHROME_H = 10;      // 容器 p(5) 的上下内边距

/** 弹层行数:项目菜单七项 + 分隔线(「建 worktree 会话」隐藏时留一行余量),会话菜单五项 + 分隔线。
 *  高度 = 行数 × 30 + 10(每行 30px + 容器内边距);分隔线只占 9px,余量正好兜住。 */
const PROJECT_MENU_ROWS = 8;
const SESSION_MENU_ROWS = 6;

/**
 * 契约数据结构节的 MenuItem(逐字形状,不得改)。
 * @typedef {Object} MenuItem
 * @property {string} id
 * @property {string} label
 * @property {boolean} [disabled]
 * @property {boolean} [separator]
 * @property {(cx: import("gpui-kit").Context) => void | Promise<void>} run
 */

/** 主题 token 在 herdr 侧是 Record<string, string>,gpui 侧 bg/border 要 Color(`#${string}`):
 *  在这里一次断言收口,新文件不新增类型面诊断(既有文件各自的同类噪声不动)。 */
function palette() {
  return /** @type {Record<string, any>} */ (theme());
}

/** 重绘本层;这一层若已被宿主关掉(Esc),notify 会抛,不该冒到宿主的 errors。 */
function repaint(cx) {
  try {
    cx.notify();
  } catch {
    // 弹层已关:导入/读取的结果只由 toast 与日志报告
  }
}

/** 关掉本菜单这一层 popup:overlay id 由宿主注入,拿不到就不动作(不猜、不去关别人那层)。 */
function closeMenu(state) {
  if (state && typeof state.overlay === "string" && state.overlay !== "") closeOverlay(state.overlay);
}

/** 程序表缓存里一个已安装 agent 都没有时,「新建会话」禁用(缓存为空 = 还没检测过,不禁用)。 */
function noInstalledAgent() {
  const cached = shared(AGENTS_KEY);
  if (!Array.isArray(cached) || cached.length === 0) return false;
  return !cached.some((agent) => agent && agent.installed === true);
}

/** 当前平台:herdr 的 window() 在 check 期间为 null,故从 herdr 导入时改名为 windowInfo。 */
function platformName() {
  const info = windowInfo();
  return info && typeof info.platform === "string" ? info.platform : null;
}

/** exec 结果的失败一行(stderr 首行,否则退出码)。 */
function failureText(result) {
  const stderr = result && typeof result.stderr === "string" ? result.stderr.trim() : "";
  return stderr !== "" ? stderr.split("\n")[0] : `退出码 ${result ? result.code : "?"}`;
}

/** 在系统文件管理器里打开一个目录(契约完成标准 1;平台分支,失败 toast 中文)。 */
export function revealFolder(folder) {
  const target = typeof folder === "string" ? folder : "";
  if (target === "") {
    notify({ title: "无法打开目录", body: "这个项目/会话没有可用的目录", level: "error" });
    return;
  }
  const platform = platformName();
  if (platform === null) {
    notify({ title: "无法打开目录", body: "拿不到当前窗口的平台信息", level: "error" });
    return;
  }
  const command = platform === "macos" ? "open" : platform === "windows" ? "explorer.exe" : "xdg-open";
  exec(command, [target]).then((result) => {
    // Why: explorer.exe 打开目录成功也常回非零退出码,Windows 上只认「起不来」(exec reject),
    // 其余平台按退出码判失败。
    if (platform !== "windows" && result && typeof result.code === "number" && result.code !== 0) {
      notify({ title: "在资源管理器中打开失败", body: failureText(result), level: "error" });
    }
  }).catch((error) => {
    notify({ title: "在资源管理器中打开失败", body: (error && error.message) || String(error), level: "error" });
  });
}

/** 在系统终端里打开一个目录(契约完成标准 1;平台分支,失败 toast 中文)。 */
export function openFolderInTerminal(folder) {
  const target = typeof folder === "string" ? folder : "";
  if (target === "") {
    notify({ title: "无法打开终端", body: "这个项目/会话没有可用的目录", level: "error" });
    return;
  }
  const platform = platformName();
  if (platform === null) {
    notify({ title: "无法打开终端", body: "拿不到当前窗口的平台信息", level: "error" });
    return;
  }
  // Windows:cmd /c start 起新控制台,新 shell 继承 exec 的 cwd;macOS:open -a Terminal <目录>;
  // Linux:x-terminal-emulator 以 cwd 起在项目目录。
  const command = platform === "windows" ? "cmd.exe" : platform === "macos" ? "open" : "x-terminal-emulator";
  const args = platform === "windows"
    ? ["/c", "start", "", "cmd.exe"]
    : platform === "macos"
      ? ["-a", "Terminal", target]
      : [];
  exec(command, args, { cwd: target }).then((result) => {
    if (result && typeof result.code === "number" && result.code !== 0) {
      notify({ title: "在终端中打开失败", body: failureText(result), level: "error" });
    }
  }).catch((error) => {
    notify({ title: "在终端中打开失败", body: (error && error.message) || String(error), level: "error" });
  });
}

/** 复制文本到剪贴板(Context 的方法,只能在事件处理器里用),附一行 toast。 */
function copyText(cx, text, title) {
  const value = typeof text === "string" ? text : "";
  if (value === "") return;
  cx.write_to_clipboard(value);
  notify({ title, body: value, level: "success" });
}

/**
 * 用途:声明一个项目行的右键条目表(契约函数节 projectMenu)。
 * 怎么用:纯函数;可用条件在调用时求值(isRepoRoot / 是否正在导入 / 是否装了 agent)。
 *   不可用项 disabled 而不是隐藏;「建 worktree 会话」按 isRepoRoot 整项隐藏。
 *   env.close 关掉承载这张表的 popup(T25:overlay id 在菜单状态上,条目表只拿到关闭函数);
 *   env.importNow 是菜单自己给「导入历史会话」的落地函数(要显示「导入中…」,动作必须落在菜单里),
 *   缺它时该项 disabled(只有打开菜单的那条路会给)。
 * 出错时:不抛;id/name/path 缺字段按空串(项照出,只是相关动作禁用)。
 * @param {{id?: string, name?: string, path?: string}} p
 * @param {{isRepoRoot?: boolean, importing?: boolean, noAgent?: boolean, importNow?: (cx: import("gpui-kit").Context) => void, close?: () => void}} env
 * @returns {MenuItem[]}
 */
export function projectMenu(p, env) {
  const id = p && typeof p.id === "string" ? p.id : "";
  const name = p && typeof p.name === "string" ? p.name : "";
  const path = p && typeof p.path === "string" ? p.path : "";
  const state = env && typeof env === "object" ? env : {};
  const close = typeof state.close === "function" ? state.close : () => {};
  const importing = state.importing === true;
  const items = [
    /** @type {MenuItem} */ ({
      id: "new-session",
      label: "新建会话",
      disabled: state.noAgent === true || id === "",
      run: () => {
        close();
        openAgentMenu({ projectId: id, path });
      }
    }),
    /** @type {MenuItem} */ ({
      id: "import",
      label: importing ? "导入中…" : "导入历史会话",
      disabled: importing || id === "" || typeof state.importNow !== "function",
      run: (cx) => {
        // 不关菜单:导入期间菜单项就地显示「导入中…」(完成标准 3 的禁用态)
        if (typeof state.importNow === "function") state.importNow(cx);
      }
    }),
    ...(state.isRepoRoot === true
      ? [
          /** @type {MenuItem} */ ({
            id: "worktree",
            label: "建 worktree 会话…",
            disabled: id === "",
            run: () => {
              // J-019:菜单是弹层副本,任何 exec 都会挂死——只写 open 信号,
              // 由主副本泵(projects.worktreeSignal)消费后在主侧跑 worktree is-root 复核与输入层。
              setShared("projects.worktreeSignal", { action: "open", projectId: id, at: Date.now() });
              close();
            }
          })
        ]
      : []),
    /** @type {MenuItem} */ ({
      id: "rename-project",
      label: "重命名项目",
      disabled: id === "",
      run: () => {
        close();
        openRenameDialog({ kind: "project", id, value: name });
      }
    }),
    /** @type {MenuItem} */ ({
      id: "reveal",
      label: "在资源管理器中打开",
      disabled: path === "",
      run: () => {
        close();
        revealFolder(path);
      }
    }),
    /** @type {MenuItem} */ ({
      id: "terminal",
      label: "在终端中打开",
      disabled: path === "",
      run: () => {
        close();
        openFolderInTerminal(path);
      }
    }),
    /** @type {MenuItem} */ ({ id: "separator", label: "", separator: true, run: () => {} }),
    /** @type {MenuItem} */ ({
      id: "remove-project",
      label: "移除项目…",
      disabled: id === "",
      run: () => {
        close();
        openRemoveProjectConfirm(id, name);
      }
    })
  ];
  return items;
}

/**
 * 用途:声明一个会话行的右键条目表(完成标准 1 的五项 + 分隔线)。
 * 怎么用:纯函数;s 是 CLI 的会话记录(session get 的原样条目),env.projectPath 是项目目录,
 *   env.close 关掉承载这张表的 popup(T25)。
 *   工作目录 = 该会话自己的 worktree 目录,否则项目目录(契约「复制工作目录」)。
 * 出错时:不抛;s 缺字段按空串(相关项 disabled)。
 * @param {{id?: string, title?: string, worktree?: {path?: string} | null}} s
 * @param {{projectPath?: string, close?: () => void}} env
 * @returns {MenuItem[]}
 */
export function sessionMenu(s, env) {
  const id = s && typeof s.id === "string" ? s.id : "";
  const title = s && typeof s.title === "string" ? s.title : "";
  const worktreePath = s && s.worktree && typeof s.worktree.path === "string" ? s.worktree.path : "";
  const projectPath = env && typeof env.projectPath === "string" ? env.projectPath : "";
  const close = env && typeof env.close === "function" ? env.close : () => {};
  const folder = worktreePath !== "" ? worktreePath : projectPath;
  return [
    /** @type {MenuItem} */ ({
      id: "open",
      label: "打开",
      disabled: id === "",
      run: (cx) => {
        close();
        // 点击本身不等待(T11 的既有口径);任务不属于菜单,故 owner: null
        cx.spawn(async (acx) => {
          await openSessionById(id, acx);
        }, { owner: null });
      }
    }),
    /** @type {MenuItem} */ ({
      id: "rename-session",
      label: "重命名",
      disabled: id === "",
      run: () => {
        close();
        openRenameDialog({ kind: "session", id, value: title });
      }
    }),
    /** @type {MenuItem} */ ({
      id: "copy-cwd",
      label: "复制工作目录",
      disabled: folder === "",
      run: (cx) => {
        close();
        copyText(cx, folder, "已复制工作目录");
      }
    }),
    /** @type {MenuItem} */ ({
      id: "reveal",
      label: "在资源管理器中打开",
      disabled: folder === "",
      run: () => {
        close();
        revealFolder(folder);
      }
    }),
    /** @type {MenuItem} */ ({ id: "separator", label: "", separator: true, run: () => {} }),
    /** @type {MenuItem} */ ({
      id: "delete-session",
      label: "删除会话…",
      disabled: id === "",
      run: () => {
        close();
        openDeleteSessionConfirm(id, title);
      }
    })
  ];
}

// 下面三件与 T10 的 new-session.js 同构但不是同一套:那份是「数字键 1–9 + 固定 agent 列表」,
// 这份要按 `state.items()` 跳过 disabled/分隔线再用 ↑/↓ 选。合并得同时改两份状态形状与键位规则,
// 属 T10 的交付面;本轮按评审 M5 的口径保留重复并写明原因(renderMenu 的视觉骨架同理)。
/** 可键盘选中的条目下标(跳过分隔线与 disabled)。 */
function selectableIndexes(items) {
  const indexes = [];
  items.forEach((item, index) => {
    if (item.separator === true || item.disabled === true) return;
    indexes.push(index);
  });
  return indexes;
}

/** 选中一项:先关菜单,再执行;同步异常与返回 promise 的拒绝都 toast,不冒泡到渲染。 */
function chooseItem(state, index, cx) {
  const item = state.items()[index];
  if (!item || item.separator === true || item.disabled === true) return;
  try {
    const result = item.run(cx);
    if (result && typeof result.then === "function") {
      result.catch((error) => {
        notify({ title: "菜单动作失败", body: (error && error.message) || String(error), level: "error" });
      });
    }
  } catch (error) {
    notify({ title: "菜单动作失败", body: (error && error.message) || String(error), level: "error" });
  }
}

/** ↑/↓ 在可用项之间移动(循环);没有可用项时不动。 */
function moveSelection(state, step) {
  const indexes = selectableIndexes(state.items());
  if (indexes.length === 0) return;
  const current = indexes.indexOf(state.at);
  const next = current < 0 ? (step > 0 ? 0 : indexes.length - 1) : (current + step + indexes.length) % indexes.length;
  state.at = indexes[next];
}

/** 一条菜单项:disabled 灰显且不接悬停/点击(与「不可用项 disabled 而不是隐藏」同义)。 */
function menuRowElement(item, index, state, t) {
  const enabled = item.disabled !== true;
  const row = h_flex().id(`projects-menu-${item.id}`).h(MENU_ROW_H).px(9).gap(8)
    .rounded(7).items_center().flex_none()
    .text_color(enabled ? t.foreground : t.dim)
    .child(div().flex_1().min_w(0).truncate().child(item.label));
  if (!enabled) return row;
  return row
    .when(enabled && index === state.at, (el) => el.bg(t.selected))
    .hover((style) => style.bg(t.hover))
    .on_click((_event, cx) => chooseItem(state, index, cx));
}

/**
 * 用途:渲染菜单内容(由 main.js 的 render 按 props.menu 分派)。
 * 怎么用:每次弹层重绘重跑;键盘焦点由 createMenuOverlay 建的 handle 承担;
 * ↑/↓ 移动、Enter 执行;Esc 不在这里处理 —— 归宿主关最上层 popup(自己再关一次会关到别人那层)。
 * @param {any} state createMenuOverlay 建的状态
 */
function renderMenu(state) {
  const t = palette();
  const items = state.items();
  return v_flex().id("projects-menu").w(MENU_WIDTH).flex_none()
    .bg(t.popover).rounded(10).border(1).border_color(t.border).p(5).gap(1).text_size(12.5)
    .track_focus(state.handle)
    .on_key_down((event, cx) => {
      if (event.key === "down" || event.key === "up") {
        moveSelection(state, event.key === "down" ? 1 : -1);
      } else if (event.key === "enter") {
        chooseItem(state, state.at, cx);
      } else {
        return;
      }
      cx.stop_propagation();
      cx.notify();
    })
    .children(items.map((item, index) => (item.separator === true
      ? div().mx(4).my(4).h(1).bg(t.border)
      : menuRowElement(item, index, state, t))));
}

/** 项目菜单的迟到数据:项目记录(name/path)与是否仓库根;取完选中第一项并重绘。 */
function loadProjectMenuData(state, cx) {
  cx.spawn(async (acx) => {
    try {
      const data = await callCli(["project", "list"]);
      const projects = Array.isArray(data?.projects) ? data.projects : [];
      state.project = projects.find((project) => project && project.id === state.projectId) ?? null;
    } catch (error) {
      console.log(`projects: 右键菜单读项目失败:${cliErrorText(error)}`);
    }
    if (state.project !== null) {
      try {
        const data = await callCli(["worktree", "is-root", "--project", state.projectId]);
        state.isRepoRoot = data?.isRoot === true;
      } catch (error) {
        // 判不了按非仓库根:入口整项隐藏(与「只有仓库根才出现」同向的保守选择)
        console.log(`projects: 判不了项目是否仓库根:${cliErrorText(error)}`);
      }
    }
    moveSelection(state, 1);
    repaint(acx);
  });
}

/** 会话菜单的迟到数据:会话记录(worktree/标题)与项目目录;取完选中第一项并重绘。 */
function loadSessionMenuData(state, cx) {
  cx.spawn(async (acx) => {
    try {
      const data = await callCli(["session", "get", "--id", state.session.id]);
      if (data && data.session) state.session = data.session;
    } catch (error) {
      console.log(`projects: 右键菜单读会话失败:${cliErrorText(error)}`);
    }
    const projectId = state.session && typeof state.session.projectId === "string" ? state.session.projectId : "";
    if (projectId !== "") {
      try {
        const data = await callCli(["project", "list"]);
        const projects = Array.isArray(data?.projects) ? data.projects : [];
        const project = projects.find((entry) => entry && entry.id === projectId) ?? null;
        state.projectPath = project && typeof project.path === "string" ? project.path : "";
      } catch (error) {
        console.log(`projects: 右键菜单读项目目录失败:${cliErrorText(error)}`);
      }
    }
    moveSelection(state, 1);
    repaint(acx);
  });
}

/**
 * 用途:打开项目行右键菜单(右键与「⋯」共用同一张表,完成标准 1)。
 * 怎么用:rows.js 的右键处理器与「⋯」锚点调用;经 openOverlay 开一层 popup(props.menu = "project"),
 * 项目记录 / 仓库根 / 导入态在弹层自己的 init 任务里补(先开层,数据到了重绘)。
 * 出错时:不抛;读不到项目记录时路径相关的两项保持 disabled,并记一行日志。
 * @param {string} projectId
 */
export function openProjectMenu(projectId) {
  if (checking()) return; // herdr-app check 会真跑渲染链路:不弹层
  if (typeof projectId !== "string" || projectId === "") return;
  openOverlay({
    mod: "projects",
    kind: "popup",
    frame: "none",
    width: MENU_WIDTH,
    height: PROJECT_MENU_ROWS * MENU_ROW_H + MENU_CHROME_H,
    props: { menu: "project", projectId }
  });
}

/**
 * 「导入历史会话」的菜单内落地:菜单不关、条目转「导入中…」并禁用,任务 owner: null
 * (侧栏与菜单都不等它);结束时清标志并重绘,toast 由 importProjectHistory 给。
 * @param {any} state
 * @param {import("gpui-kit").Context} cx 点击给的 Context
 */
function startMenuImport(state, cx) {
  if (state.importRun === true) return;
  state.importRun = true;
  cx.notify();
  cx.spawn(async (acx) => {
    try {
      await importProjectHistory(state.projectId);
    } catch (error) {
      notify({ title: "导入失败", body: (error && error.message) || String(error), level: "error" });
    } finally {
      state.importRun = false;
      // 修复轮 1 / M1:导入结束(成功或失败)都要重绘,否则「导入中…」会粘在菜单上
      repaint(acx);
    }
  }, { owner: null });
}

/**
 * 用途:打开会话行右键菜单(完成标准 1 的五项)。
 * 怎么用:rows.js 的右键处理器调用;经 openOverlay 开一层 popup(props.menu = "session"),
 * 工作目录在弹层自己的 init 任务里经 session get + project list 补齐(title 先用行上的)。
 * 出错时:不抛;记录取不到时「打开/重命名/删除」仍可用(只认 id),目录两项保持 disabled。
 * @param {{id: string, title?: string}} row 会话行(SessionRow 的 id/title)
 */
export function openSessionMenu(row) {
  if (checking()) return;
  const sessionId = row && typeof row.id === "string" ? row.id : "";
  if (sessionId === "") return;
  openOverlay({
    mod: "projects",
    kind: "popup",
    frame: "none",
    width: MENU_WIDTH,
    height: SESSION_MENU_ROWS * MENU_ROW_H + MENU_CHROME_H,
    props: {
      menu: "session",
      sessionId,
      title: row && typeof row.title === "string" ? row.title : ""
    }
  });
}

/**
 * 用途:为一层项目/会话菜单弹层建状态(由 main.js 的 init 按 props.menu 调用)。
 * 怎么用:焦点句柄在这里建并聚焦;项目菜单补项目记录与 is-root,会话菜单补记录与项目目录;
 * 数据到之前条目照常出(路径相关项灰显),到位后选中第一项并重绘。
 * @param {any} p 宿主给的 props(menu/projectId/sessionId/title/overlay)
 * @param {import("gpui-kit").AsyncContext} cx init 给的 AsyncContext
 */
export function createMenuOverlay(p, cx) {
  const overlay = p && typeof p.overlay === "string" ? p.overlay : "";
  const handle = cx.focus_handle();
  handle.focus();
  const sessionMode = p && p.menu === "session";
  const state = sessionMode
    ? {
        menu: "session",
        overlay,
        handle,
        at: -1,
        session: {
          id: p && typeof p.sessionId === "string" ? p.sessionId : "",
          title: p && typeof p.title === "string" ? p.title : "",
          worktree: null
        },
        projectPath: "",
        items: () => sessionMenu(state.session, {
          projectPath: state.projectPath,
          close: () => closeMenu(state)
        })
      }
    : {
        menu: "project",
        overlay,
        handle,
        at: -1,
        projectId: p && typeof p.projectId === "string" ? p.projectId : "",
        project: null,
        isRepoRoot: false,
        importRun: false,
        items: () => projectMenu(
          {
            id: state.projectId,
            name: state.project ? state.project.name : "",
            path: state.project ? state.project.path : ""
          },
          {
            isRepoRoot: state.isRepoRoot,
            importing: state.importRun === true || isImporting(state.projectId),
            noAgent: noInstalledAgent(),
            importNow: (clickContext) => startMenuImport(state, clickContext),
            close: () => closeMenu(state)
          }
        )
      };
  if (checking()) return state; // check 只建状态,不 exec
  if (sessionMode) {
    if (state.session.id !== "") loadSessionMenuData(state, cx);
  } else if (state.projectId !== "") {
    loadProjectMenuData(state, cx);
  }
  return state;
}

/**
 * 用途:渲染项目/会话菜单(由 main.js 的 render 按 props.menu 分派)。
 * @param {any} state createMenuOverlay 建的状态
 */
export function renderMenuOverlay(state) {
  return renderMenu(state);
}
