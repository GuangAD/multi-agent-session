// 两类右键菜单(T12,spec 模块契约 projects.projectMenu;brief 第 5 节第 30、31、63、64、65 条)。
// 项目行七项(新建会话 / 导入历史会话 / 建 worktree 会话 / 重命名项目 / 在资源管理器中打开 /
// 在终端中打开 / 移除项目…),会话行五项(打开 / 重命名 / 复制工作目录 / 在资源管理器中打开 /
// 删除会话…);「⋯」按钮打开同一张项目菜单(不另做一套)。不可用项 disabled 而不是隐藏;
// 唯一例外是「建 worktree 会话」:is-root 为假(或还不知道)时整项隐藏。
//
// 载体复用 T10 的弹层骨架(gpui-kit 原生 dialog:window.open_dialog + focus_handle + 方向键/回车/Esc)。
// 不写成 `openOverlay({mod:"projects", props:{menu}})` 的原因:T10 已裁定 —— 那样要 main.js 在
// render 里按 props().menu 分支,而 T12 只获准在 main.js 加两行命令循环。
// 破坏性动作委托 confirm-dialogs.js(confirm 走完再经 nextCommand 回到 handleCommand);
// 重命名委托 rename-dialog.js 的自绘输入层(修复轮 1:C1,输入文本不经 nextCommand 回传)。
// 本文件只管「条目表 + 弹层 + 打开目录」。
//
// 导入历史会话是本文件唯一不关菜单的动作:耗时期间菜单项显示「导入中…」并禁用重复点击,
// 结果由 toast 报告(菜单留着等用户 Esc,避免导入结束时误关后来打开的别的弹层)。
//
// mod 纪律:无 npm、不持有 cx(cx 只作参数/事件处理器的 Context)、cx.timer 不用、无 setTimeout、
// 无顶层 await、run() 恒返回 null;记录与 CLI 交互全部经 ./cli.js 与 confirm-dialogs.js。
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, exec, notify, shared, theme, window as windowInfo } from "herdr";
import { callCli, cliErrorText } from "./cli.js";
import { AGENTS_KEY, openAgentMenu } from "./new-session.js";
import { openSessionById } from "./open.js";
import {
  importProjectHistory,
  isImporting,
  openCreateWorktreeConfirm,
  openDeleteSessionConfirm,
  openRemoveProjectConfirm
} from "./confirm-dialogs.js";
import { openRenameDialog } from "./rename-dialog.js";

/** 菜单宽度(与 T10 的 agent 菜单同量级;菜单自己用,不导出)。 */
const MENU_WIDTH = 232;
const MENU_ROW_H = 30;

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

/** 关掉本菜单(gpui 的 dialog 是窗口根上的一层栈,close_dialog 关最上面那层 = 我们的菜单)。 */
function closeMenu() {
  window.close_dialog();
}

/** 程序表缓存里一个已安装 agent 都没有时,「新建会话」禁用(缓存为空 = 还没检测过,不禁用)。 */
function noInstalledAgent() {
  const cached = shared(AGENTS_KEY);
  if (!Array.isArray(cached) || cached.length === 0) return false;
  return !cached.some((agent) => agent && agent.installed === true);
}

/** 当前平台:herdr 的 window() 在 check 期间为 null;`window` 为全局(open_dialog 在它上面),
 *  所以从 herdr 导入时改名为 windowInfo,不遮蔽全局。 */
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
 *   env.importNow 是菜单自己给「导入历史会话」的落地函数(要显示「导入中…」,动作必须落在菜单里);
 *   缺它时该项 disabled(只有打开菜单的那条路会给)。
 * 出错时:不抛;id/name/path 缺字段按空串(项照出,只是相关动作禁用)。
 * @param {{id?: string, name?: string, path?: string}} p
 * @param {{isRepoRoot?: boolean, importing?: boolean, noAgent?: boolean, importNow?: (cx: import("gpui-kit").Context) => void}} env
 * @returns {MenuItem[]}
 */
export function projectMenu(p, env) {
  const id = p && typeof p.id === "string" ? p.id : "";
  const name = p && typeof p.name === "string" ? p.name : "";
  const path = p && typeof p.path === "string" ? p.path : "";
  const state = env && typeof env === "object" ? env : {};
  const importing = state.importing === true;
  const items = [
    /** @type {MenuItem} */ ({
      id: "new-session",
      label: "新建会话",
      disabled: state.noAgent === true || id === "",
      run: (cx) => {
        closeMenu();
        openAgentMenu({ projectId: id, path }, cx);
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
              closeMenu();
              openCreateWorktreeConfirm(id, name);
            }
          })
        ]
      : []),
    /** @type {MenuItem} */ ({
      id: "rename-project",
      label: "重命名项目",
      disabled: id === "",
      run: (cx) => {
        closeMenu();
        // 修复轮 1 的 C1:自绘单输入弹层(prompt 的文本经 nextCommand 回不来)
        openRenameDialog({ kind: "project", id, value: name }, cx);
      }
    }),
    /** @type {MenuItem} */ ({
      id: "reveal",
      label: "在资源管理器中打开",
      disabled: path === "",
      run: () => {
        closeMenu();
        revealFolder(path);
      }
    }),
    /** @type {MenuItem} */ ({
      id: "terminal",
      label: "在终端中打开",
      disabled: path === "",
      run: () => {
        closeMenu();
        openFolderInTerminal(path);
      }
    }),
    /** @type {MenuItem} */ ({ id: "separator", label: "", separator: true, run: () => {} }),
    /** @type {MenuItem} */ ({
      id: "remove-project",
      label: "移除项目…",
      disabled: id === "",
      run: () => {
        closeMenu();
        openRemoveProjectConfirm(id, name);
      }
    })
  ];
  return items;
}

/**
 * 用途:声明一个会话行的右键条目表(完成标准 1 的五项 + 分隔线)。
 * 怎么用:纯函数;s 是 CLI 的会话记录(session get 的原样条目),env.projectPath 是项目目录。
 *   工作目录 = 该会话自己的 worktree 目录,否则项目目录(契约「复制工作目录」)。
 * 出错时:不抛;s 缺字段按空串(相关项 disabled)。
 * @param {{id?: string, title?: string, worktree?: {path?: string} | null}} s
 * @param {{projectPath?: string}} env
 * @returns {MenuItem[]}
 */
export function sessionMenu(s, env) {
  const id = s && typeof s.id === "string" ? s.id : "";
  const title = s && typeof s.title === "string" ? s.title : "";
  const worktreePath = s && s.worktree && typeof s.worktree.path === "string" ? s.worktree.path : "";
  const projectPath = env && typeof env.projectPath === "string" ? env.projectPath : "";
  const folder = worktreePath !== "" ? worktreePath : projectPath;
  return [
    /** @type {MenuItem} */ ({
      id: "open",
      label: "打开",
      disabled: id === "",
      run: (cx) => {
        closeMenu();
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
      run: (cx) => {
        closeMenu();
        openRenameDialog({ kind: "session", id, value: title }, cx);
      }
    }),
    /** @type {MenuItem} */ ({
      id: "copy-cwd",
      label: "复制工作目录",
      disabled: folder === "",
      run: (cx) => {
        closeMenu();
        copyText(cx, folder, "已复制工作目录");
      }
    }),
    /** @type {MenuItem} */ ({
      id: "reveal",
      label: "在资源管理器中打开",
      disabled: folder === "",
      run: () => {
        closeMenu();
        revealFolder(folder);
      }
    }),
    /** @type {MenuItem} */ ({ id: "separator", label: "", separator: true, run: () => {} }),
    /** @type {MenuItem} */ ({
      id: "delete-session",
      label: "删除会话…",
      disabled: id === "",
      run: () => {
        closeMenu();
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

/** 菜单内容:一层弹层里的条目表;键盘焦点由 openProjectMenu/openSessionMenu 建的 handle 承担。 */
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
      } else if (event.key === "escape") {
        closeMenu();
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

/**
 * 用途:打开项目行右键菜单(右键与「⋯」共用同一张表,完成标准 1)。
 * 怎么用:rows.js 的右键处理器与「⋯」锚点调用;先取项目记录 / 仓库根 / 导入态(只读 CLI),
 * 再开弹层并选中第一项。
 * 出错时:不抛;读不到项目记录时路径相关的两项保持 disabled,并记一行日志。
 * @param {string} projectId
 * @param {import("gpui-kit").Context} cx 事件处理器的 Context
 */
export function openProjectMenu(projectId, cx) {
  if (checking()) return; // herdr-app check 会真跑渲染链路:不弹层
  if (typeof projectId !== "string" || projectId === "") return;
  const state = {
    projectId,
    project: null,
    isRepoRoot: false,
    importRun: false,
    at: -1,
    handle: null,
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
        importNow: (clickContext) => startMenuImport(state, clickContext)
      }
    )
  };
  // Why(修复轮 1 / I1):cx.notify() 只重绘本视图(这里是侧栏),弹层的内容函数只在弹层自己重绘时
  // 重跑 —— 先开弹层再补数据会让「建 worktree 会话」与目录两项永远停在灰态。故先取完再开
  // (与 worktree-dialog.js 的 openWorktreeDialog 同形);open_dialog 在任务里调用是合法的。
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
    state.handle = acx.focus_handle();
    window.open_dialog(() => renderMenu(state));
    state.handle.focus();
    moveSelection(state, 1);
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
      acx.notify();
    }
  }, { owner: null });
}

/**
 * 用途:打开会话行右键菜单(完成标准 1 的五项)。
 * 怎么用:rows.js 的右键处理器调用;行模型只有展示字段,菜单先 `session get` + `project list`
 * 补齐工作目录,再开弹层(title 先用行上的,到位后以后记录为准)。
 * 出错时:不抛;记录取不到时「打开/重命名/删除」仍可用(只认 id),目录两项保持 disabled。
 * @param {{id: string, title?: string}} row 会话行(SessionRow 的 id/title)
 * @param {import("gpui-kit").Context} cx 事件处理器的 Context
 */
export function openSessionMenu(row, cx) {
  if (checking()) return;
  const sessionId = row && typeof row.id === "string" ? row.id : "";
  if (sessionId === "") return;
  const state = {
    session: { id: sessionId, title: row && typeof row.title === "string" ? row.title : "", worktree: null },
    projectPath: "",
    at: -1,
    handle: null,
    items: () => sessionMenu(state.session, { projectPath: state.projectPath })
  };
  // Why(修复轮 1 / I1):与 openProjectMenu 同因 —— 先取完记录与项目目录,再开弹层重算条目。
  cx.spawn(async (acx) => {
    try {
      const data = await callCli(["session", "get", "--id", sessionId]);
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
    state.handle = acx.focus_handle();
    window.open_dialog(() => renderMenu(state));
    state.handle.focus();
    moveSelection(state, 1);
  });
}
