// 重命名的单输入弹层(T12 修复轮 1,C1)。
// Why: 出厂 prompt mod 在提交时才把文本 `run(<mod>.<命令>, {...args, name: 文本})` 交回,而
// nextCommand() 只回命令名、不回 args(herdr.d.ts)—— 文本永远到不了 handleCommand,重命名会恒走
// 「名称不能为空」。故改自绘:提交发生在弹层自己的任务里,直接 callCli 写记录;confirm-dialogs.js
// 的命令面因此收回契约的四条(deleteSession / removeProject / createWorktree / importSessions)。
//
// 载体与 worktree-dialog.js 同款(gpui-kit 原生 dialog + InputState):open_dialog 与 InputState.new
// 只能从活的宿主调用里建,所以 cx 由菜单点击处理器传进来,本文件不留存它。
//
// mod 纪律:无 npm、不持有 cx、cx.timer 不用、无 setTimeout、无顶层 await、run() 恒返回 null;
// 记录只经 ./cli.js 的 callCli 写;不读写 agent 存储、不自己存 JSON。
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { checking, notify, theme } from "herdr";
import { callCli, cliErrorText } from "./cli.js";

/** 主题 token 在 herdr 侧是 Record<string, string>,gpui 侧 bg/border 要 Color(`#${string}`):
 *  在这里一次断言收口,新文件不新增类型面诊断(既有文件各自的同类噪声不动)。 */
function palette() {
  return /** @type {Record<string, any>} */ (theme());
}

/** 小标签(与出厂 prompt mod 的 label 同形,文案中文)。 */
function fieldLabel(text, t) {
  return div().pt(14).pb(6).text_size(11.5).text_color(t.dim).child(text);
}

/** 弹层按钮:disabled 时灰显且点击不生效(保存期间显示「保存中…」)。 */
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
 * 记录改名:项目用 --name、会话用 --title(CLI 两组命令的旗标名不同);只改应用记录。
 * @param {"project" | "session"} kind
 * @param {string} id
 * @param {string} name
 * @returns {string[]}
 */
function renameArgs(kind, id, name) {
  return kind === "session"
    ? ["session", "rename", "--id", id, "--title", name]
    : ["project", "rename", "--id", id, "--name", name];
}

/**
 * 提交:名称非空才动手;按钮转「保存中…」并起一条不属于弹层的任务(owner: null),
 * 结束关本层 + toast。
 * @param {any} state
 * @param {import("gpui-kit").Context} cx 事件处理器的 Context(只在本函数内用)
 */
function submit(state, cx) {
  if (state.busy) return;
  const name = state.value.trim();
  if (name === "") {
    state.error = "名称不能为空";
    cx.notify();
    return;
  }
  state.busy = true;
  state.error = null;
  cx.notify();
  cx.spawn(async () => {
    try {
      await callCli(renameArgs(state.kind, state.id, name));
      notify({
        title: state.kind === "session" ? "已重命名会话" : "已重命名项目",
        body: name,
        level: "success"
      });
    } catch (error) {
      notify({ title: "重命名失败", body: cliErrorText(error), level: "error" });
    } finally {
      closeSelf(state);
    }
  }, { owner: null });
}

/** 弹层内容:标题 + 一个输入 + 错误行 + 取消/保存;内容函数每次重绘重跑,状态全在 state 上。 */
function renderDialog(state) {
  const t = palette();
  const title = state.kind === "session" ? "重命名会话" : "重命名项目";
  return v_flex().id("projects-rename-dialog")
    .track_focus(state.handle)
    .on_key_down((event, cx) => {
      if (event.key !== "escape" || state.busy) return;
      closeSelf(state);
      cx.stop_propagation();
    })
    .w_full().min_h(0).p(18).gap(2)
    .bg(t.popover).text_color(t.foreground)
    .child(h_flex().items_center()
      .child(div().flex_1().text_size(15).font_semibold().child(title))
      .child(div().text_size(11).text_color(t.dim).child("Esc")))
    .child(fieldLabel("名称", t))
    .child(Input.new(state.input).h(36).px(10).rounded(9).border_1()
      .border_color(t.input).bg(t.background)
      .text_size(12.8).text_color(t.foreground))
    .when(state.error !== null, (el) => el
      .child(div().pt(8).text_size(11.5).text_color(t.blocked).child(String(state.error))))
    .child(h_flex().pt(16).gap(8).justify_end()
      .child(dialogButton("projects-rename-cancel", "取消", false, state.busy, t, () => closeSelf(state)))
      .child(dialogButton(
        "projects-rename-save",
        state.busy ? "保存中…" : "保存",
        true,
        state.busy,
        t,
        (cx) => submit(state, cx)
      )));
}

/**
 * 用途:打开重命名输入弹层(项目菜单「重命名项目」/ 会话菜单「重命名」)。
 * 怎么用:菜单点击处理器调用;预填当前名称并全选;提交后直接 callCli(不经过 nextCommand)。
 * @param {{kind?: "project" | "session", id?: string, value?: string}} target
 * @param {import("gpui-kit").Context} cx 菜单点击给的 Context
 * 出错时:不抛;名称空 → 就地提示;CLI 失败 → 中文 toast。
 */
export function openRenameDialog(target, cx) {
  if (checking()) return; // herdr-app check 会真跑渲染链路:不弹层
  const kind = target && target.kind === "session" ? "session" : "project";
  const id = target && typeof target.id === "string" ? target.id : "";
  if (id === "") return;
  const value = target && typeof target.value === "string" ? target.value : "";
  const state = {
    kind,
    id,
    value,
    busy: false,
    error: null,
    closed: false,
    handle: null,
    input: null
  };
  state.handle = cx.focus_handle();
  state.input = InputState.new({ value });
  if (value !== "") state.input.set_selected_range({ start: 0, end: value.length });
  state.input.on("change", (_event, icx) => {
    state.value = state.input.value();
    icx.notify();
  });
  state.input.on("submit", (_event, ecx) => submit(state, ecx));
  // Why: 内建 Esc/背景关闭在 open_dialog 时固定、无法随 busy 切换,且内建 Esc 会与本层的
  // on_key_down 各关一次(第二次就关到别人那层);故关闭只走本层的按钮 / Esc(忙时忽略)。
  window.open_dialog(() => renderDialog(state), { escape_dismissable: false, backdrop_dismissable: false });
  state.handle.focus();
  state.input.focus();
}
