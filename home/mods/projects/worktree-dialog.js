// 建 worktree 会话的名称输入(T12 契约开发步骤 3)。
// 流程:菜单「建 worktree 会话…」→ confirm(确认后才动手)→ 命令循环的任务里开这个弹层
// (先 worktree is-root 再到这里)→ 填名称 / 起点分支 → 提交 → 「创建中…」禁用按钮、不阻塞侧栏
// → worktree create → tab.new 到该 worktree 目录 → session create --worktree --branch --base
// (起点分支必填:CLI 的 --worktree 分支要求 --base,见修复轮 1 的 C2)
// (shell 记录,agentId 为空)→ record claim + 贴 soloport.session 标签(T11 的认领链)
// → 结束关弹层 + toast。
//
// 载体是 gpui-kit 原生 dialog(window.open_dialog + 两个 InputState),因为它只能从活的宿主调用里建
// (open_dialog 要在事件处理器或任务里、InputState.new 不能在 render 里),而 T12 只获准在 main.js
// 加两行 —— 与 T10 的菜单同一套骨架。cx 由命令循环的任务一路传进来,本文件不留存它。
//
// mod 纪律:无 npm、不持有 cx、cx.timer 不用、无 setTimeout(等待用 cx.sleep 派生的 awaitTab)、
// 无顶层 await、run() 恒返回 null;记录只经 ./cli.js 的 callCli 写;不读写 agent 存储、不自己存 JSON。
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { checking, notify, run, theme } from "herdr";
import { callCli, cliErrorText } from "./cli.js";
import { awaitTab, resolveSpace, uniqueName } from "./space-resolve.js";
import { labelTerminal } from "./claim.js";

/**
 * 错误 → 中文一行。CLI 错误按 ./cli.js 的中文表;WORKTREE_ 开头的码与 GIT_MISSING 把 git 原文(detail)透出
 * (与 confirm-dialogs.js 的同名私有函数同规则;两文件互不 import,故各写一份)。
 * @param {any} error
 * @returns {string}
 */
function errorText(error) {
  const code = error && typeof error.code === "string" ? error.code : "";
  const detail = error && typeof error.detail === "string" ? error.detail : "";
  if (code === "GIT_MISSING" || code.startsWith("WORKTREE_")) {
    const message = (error && error.message) || "git 操作失败";
    return detail !== "" ? `${message}(${detail})` : message;
  }
  return cliErrorText(error);
}

/** 主题 token 在 herdr 侧是 Record<string, string>,gpui 侧 bg/border 要 Color(`#${string}`):
 *  在这里一次断言收口,新文件不新增类型面诊断(既有文件各自的同类噪声不动)。 */
function palette() {
  return /** @type {Record<string, any>} */ (theme());
}

/** 已有 worktree 列表(占用提示的数据源);读不到按空表 —— 没有提示,create 自己会报错。 */
async function listWorktrees(projectId) {
  try {
    const data = await callCli(["worktree", "list", "--project", projectId]);
    return Array.isArray(data?.worktrees) ? data.worktrees : [];
  } catch (error) {
    console.log(`projects: 读不到 worktree 列表:${errorText(error)}`);
    return [];
  }
}

/** 名称是否与已有 worktree 的分支撞车(只提示、不禁用输入;提交前再判一次)。 */
function branchTaken(state) {
  const name = state.name.trim();
  if (name === "") return false;
  return state.worktrees.some((entry) => entry && typeof entry.branch === "string" && entry.branch === name);
}

/** 小标签(与出厂 prompt mod 的 label 同形,文案中文)。 */
function fieldLabel(text, t) {
  return div().pt(14).pb(6).text_size(11.5).text_color(t.dim).child(text);
}

/** 弹层按钮:disabled 时灰显且点击不生效(提交期间显示「创建中…」)。 */
function dialogButton(id, text, primary, disabled, t, onClick) {
  const color = disabled ? t.dim : primary ? t.solid_foreground : t.foreground;
  return h_flex().id(id).h(32).px(14).flex_none().items_center().rounded(8)
    .border_1().border_color(primary && !disabled ? t.solid : t.input)
    .bg(primary && !disabled ? t.solid : t.raised)
    .text_size(12.5).text_color(color)
    .when(!disabled, (el) => el.cursor_pointer().hover((style) => style.opacity(0.88)))
    .on_click((_event, cx) => {
      if (disabled) return;
      onClick(cx);
    })
    .child(text);
}

/** 关掉本弹层一次并记账:任务结束时不再关第二次(可能关到别人那层)。 */
function closeSelf(state) {
  if (state.closed) return;
  state.closed = true;
  window.close_dialog();
}

/**
 * 提交:名称非空、分支没被占用才动手;按钮转「创建中…」并起一条不属于弹层的任务
 * (owner: null,gpui-shell.d.ts「null outlives every view」),侧栏渲染不被阻塞。
 * @param {any} state
 * @param {import("gpui-kit").Context} cx 事件处理器的 Context(只在本函数内用)
 */
function submit(state, cx) {
  if (state.busy || state.loading) return;
  const name = state.name.trim();
  if (name === "") {
    state.error = "名称不能为空";
    cx.notify();
    return;
  }
  if (state.base.trim() === "") {
    state.error = "起点分支不能为空(填当前分支名即可)";
    cx.notify();
    return;
  }
  if (branchTaken(state)) {
    state.error = `分支「${name}」已被占用:换个名称,或先处理那份工作副本`;
    cx.notify();
    return;
  }
  state.busy = true;
  state.error = null;
  cx.notify();
  cx.spawn(async (acx) => {
    await createWorktreeSession(state, acx);
  }, { owner: null });
}

/**
 * 真正建 worktree 并开会话(契约开发步骤 4 的执行半边):
 * is-root 再判一次(确认之后仓库可能已变)→ worktree create → resolveSpace → tab.new →
 * awaitTab 反查 terminal → tab.rename 清回自动名 → session create(--worktree/--branch/--base)→
 * record claim → hc 贴认领标签。全程结束都关弹层。
 * 出错时:不抛;失败 toast 中文(已建目录写在正文里,便于收尾),弹层关闭。
 * @param {any} state
 * @param {import("gpui-kit").AsyncContext} cx
 */
async function createWorktreeSession(state, cx) {
  const name = state.name.trim();
  const base = state.base.trim();
  let folder = "";
  try {
    const root = await callCli(["worktree", "is-root", "--project", state.projectId]);
    if (root?.isRoot !== true) {
      throw Object.assign(new Error("项目目录不是 git 仓库根,无法建工作副本"), { code: "WORKTREE_NOT_ROOT" });
    }
    const created = await callCli([
      "worktree",
      "create",
      "--project",
      state.projectId,
      "--name",
      name,
      "--base",
      base
    ]);
    folder = created && typeof created.path === "string" ? created.path : "";
    const branch = created && typeof created.branch === "string" && created.branch !== "" ? created.branch : name;

    const spaceId = await resolveSpace(
      { projectId: state.projectId, path: state.path, spaceId: state.spaceId },
      cx
    );
    const tabName = uniqueName("tab");
    run("tab.new", { name: tabName, space: spaceId, folder });
    const tab = await awaitTab(cx, spaceId, tabName);
    if (tab === null) {
      notify({
        title: "worktree 已建,终端未定位",
        body: `目录:${folder};终端可能已经打开,但没能定位它的地址,这条会话暂未登记`,
        level: "warning"
      });
      return;
    }
    // 唯一名只是反查手段,不能留在标签栏(T10 的 I1 教训)
    try {
      run("tab.rename", { id: tab.tabId, name: "" });
    } catch (error) {
      console.log(`projects: 标签页名未清回:${String(error)}`);
    }

    const args = [
      "session",
      "create",
      "--project",
      state.projectId,
      "--worktree",
      folder,
      "--branch",
      branch
    ];
    args.push("--base", base);
    const createdSession = await callCli(args);
    const sessionId = createdSession && createdSession.session && typeof createdSession.session.id === "string"
      ? createdSession.session.id
      : "";
    if (sessionId === "") {
      throw Object.assign(new Error("CLI 没有返回会话 id"), { code: "SESSION_CREATE_NO_ID" });
    }
    await callCli(["record", "claim", "--id", sessionId, "--terminal", tab.terminal]);
    await labelTerminal(tab.terminal, sessionId); // 失败只记日志:记录还有 terminalId 兜底
    notify({ title: "已建 worktree 会话", body: `目录:${folder}`, level: "success" });
  } catch (error) {
    const tail = folder !== "" ? `;工作副本已建在 ${folder}` : "";
    notify({ title: "建 worktree 会话失败", body: `${errorText(error)}${tail}`, level: "error" });
  } finally {
    closeSelf(state);
  }
}

/** 弹层内容:两个输入 + 分支占用提示;内容函数在每次重绘时重跑,状态全在 state 上。 */
function renderDialog(state) {
  const t = palette();
  const occupied = branchTaken(state);
  const hint = occupied
    ? `分支「${state.name.trim()}」已被占用:换个名称,或先处理那份工作副本`
    : "工作副本会建在 <项目>/.worktree/<名称>,分支同名称";
  const canSubmit = !state.busy && !state.loading && state.name.trim() !== ""
    && state.base.trim() !== "" && !occupied;
  return v_flex().id("projects-worktree-dialog")
    .track_focus(state.handle)
    .on_key_down((event, cx) => {
      // 创建中不允许关:任务还在写记录,关掉它就变成「后台默默完成、用户看不见结果」;
      // 非忙时也只走 closeSelf,保证 finally 不会关到别人那层(内建 Esc 已关掉,见 open_dialog 处)
      if (event.key !== "escape" || state.busy) return;
      closeSelf(state);
      cx.stop_propagation();
    })
    .w_full().min_h(0).p(18).gap(2)
    .bg(t.popover).text_color(t.foreground)
    .child(h_flex().items_center()
      .child(div().flex_1().text_size(15).font_semibold().child("建 worktree 会话"))
      .child(div().text_size(11).text_color(t.dim).child("Esc")))
    .child(fieldLabel("名称", t))
    .child(Input.new(state.nameInput).h(36).px(10).rounded(9).border_1()
      .border_color(occupied ? t.blocked : t.input).bg(t.background)
      .text_size(12.8).text_color(t.foreground))
    .child(div().pt(5).text_size(11.5).text_color(occupied ? t.blocked : t.dim).child(hint))
    .child(fieldLabel("起点分支(必填:当前分支名)", t))
    .child(Input.new(state.baseInput).h(36).px(10).rounded(9).border_1()
      .border_color(t.input).bg(t.background)
      .text_size(12.8).text_color(t.foreground))
    .when(state.error !== null, (el) => el
      .child(div().pt(8).text_size(11.5).text_color(t.blocked).child(String(state.error))))
    .child(h_flex().pt(16).gap(8).justify_end()
      .child(dialogButton("projects-worktree-cancel", "取消", false, state.busy, t, () => closeSelf(state)))
      .child(dialogButton(
        "projects-worktree-create",
        state.busy ? "创建中…" : "创建",
        true,
        !canSubmit,
        t,
        (cx) => submit(state, cx)
      )));
}

/**
 * 用途:打开「建 worktree 会话」的名称输入弹层(契约开发步骤 3)。
 * 怎么用:confirm 之后的命令回调(startWorktreeFlow)调用;先读一次 worktree 列表给占用提示,
 * 再建两个 InputState 与焦点句柄并开 dialog。cx 是命令循环任务的 AsyncContext。
 * 出错时:不抛;worktree 列表读不到只少一条提示,create 自己会报错。
 * @param {{id: string, path: string, name?: string, spaceId?: string | null}} project 项目记录
 * @param {import("gpui-kit").AsyncContext} cx
 */
export async function openWorktreeDialog(project, cx) {
  if (checking()) return; // herdr-app check 会真跑 init 链路:不弹层
  const projectId = project && typeof project.id === "string" ? project.id : "";
  const path = project && typeof project.path === "string" ? project.path : "";
  if (projectId === "" || path === "") {
    notify({ title: "无法建 worktree 会话", body: "项目记录缺少目录", level: "error" });
    return;
  }
  const state = {
    projectId,
    path,
    spaceId: project && typeof project.spaceId === "string" ? project.spaceId : null,
    name: "",
    base: "",
    worktrees: [],
    loading: true,
    busy: false,
    error: null,
    closed: false,
    handle: null,
    nameInput: null,
    baseInput: null
  };
  state.worktrees = await listWorktrees(projectId);
  state.nameInput = InputState.new({ placeholder: "例如 feat-login", value: "" });
  state.baseInput = InputState.new({ placeholder: "默认:当前分支名(手填)", value: "" });
  state.nameInput.on("change", (_event, icx) => {
    state.name = state.nameInput.value();
    icx.notify();
  });
  state.baseInput.on("change", (_event, icx) => {
    state.base = state.baseInput.value();
    icx.notify();
  });
  state.nameInput.on("submit", (_event, ecx) => submit(state, ecx));
  state.baseInput.on("submit", (_event, ecx) => submit(state, ecx));
  state.handle = cx.focus_handle();
  state.loading = false;
  // 弹层每次重绘都会重跑内容函数,state 就是它的全部状态。
  // Why: 内建 Esc/背景关闭在 open_dialog 时固定、无法随 busy 切换,且内建 Esc 会与本层的
  // on_key_down 各关一次(第二次就关到别人那层);故关闭只走本层的按钮 / Esc(忙时忽略)。
  window.open_dialog(() => renderDialog(state), { escape_dismissable: false, backdrop_dismissable: false });
  state.handle.focus();
  state.nameInput.focus();
}
