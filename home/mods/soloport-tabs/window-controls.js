// 窗口按钮 + 关闭确认链(合并标题栏后搬自 soloport-chrome/{buttons,main}.js)。
// Why: 布局把 soloport-chrome 块删掉、只留 tabs 一行后,窗口按钮与「后台仍有 N 个终端」确认
// 要跟着搬过来;关闭确认链是 brief 第 74 条与 T17 的既定语义,原样保留,只换挂载点。
//
// mod 纪律:QuickJS 沙箱无 npm;按钮不建 focus_handle、不 focus(),不夺终端键盘焦点;
// cx 只随按钮事件起一次任务、不持有;颜色只取 theme() token。

import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { openOverlay, run, setShared, terminals, theme, window } from "herdr";
import { callCli } from "./cli.js";

/** 关闭提示读数(spec 共享键表,形状 { count, dismissed })。 */
const CLOSE_PROMPT_KEY = "soloport.closePrompt";

/** 活终端计数:取不到按 0,与「契约失败与退出」一致。 */
function liveTerminalCount() {
  try {
    const list = terminals();
    if (!Array.isArray(list)) return 0;
    return list.filter((terminal) => terminal && terminal.state === "live").length;
  } catch {
    return 0;
  }
}

/** 读 T16 写下的「关闭窗口时不再提示」;失败一律按「未勾」处理(宁可多提示一次)。 */
async function closePromptDismissed() {
  try {
    const data = await callCli(["settings", "get"]);
    const settings = data && typeof data === "object" ? data.settings : null;
    return Boolean(settings && settings.closePromptDismissed === true);
  } catch {
    return false;
  }
}

/**
 * 用途:关闭窗口前的检查与确认(spec chrome.requestClose,原样搬自 soloport-chrome/main.js)。
 * 怎么用:标题栏关闭按钮的 on_click 里 spawn 一次;不持有 cx、不返回命令结果。
 * 出错时:不抛;计数失败按 0 直接关,设置读失败按未勾处理。
 * @returns {Promise<void>}
 */
export async function requestClose() {
  const count = liveTerminalCount();
  const dismissed = await closePromptDismissed();
  setShared(CLOSE_PROMPT_KEY, { count, dismissed });

  if (dismissed || count === 0) {
    run("window.close");
    return;
  }

  openOverlay({
    // 中文克隆(出厂 confirm 按钮是英文 Cancel/Confirm)
    mod: "soloport-confirm",
    kind: "dialog",
    width: 460,
    height: 190,
    props: {
      title: "关闭窗口?",
      detail: `后台仍有 ${count} 个终端在运行,重新打开可继续`,
      command: { name: "window.close" }
    }
  });
}

/** 自有控件:按下即停传播,布局的 window_drag 不会把按钮按下当成拖窗。 */
function own(element) {
  return element
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .on_mouse_down("right", (_event, cx) => cx.stop_propagation());
}

function windowButton(id, label, tooltip, action, t, danger) {
  return own(
    div()
      .id(id)
      .size(26)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(6)
      .text_size(14)
      .text_color(t.muted)
      .tooltip(tooltip)
      .hover((style) => danger
        ? style.bg(t.blocked).text_color(t.solid_foreground)
        : style.bg(t.hover).text_color(t.foreground))
      .on_click(action)
      .child(label)
  );
}

/**
 * 用途:渲染窗口按钮组(─ ▢ ✕),追加在 tabs 行尾;macOS 系统三灯时返回空。
 * 怎么用:在 soloport-tabs.render() 的行尾调用;close 走 requestClose 确认链。
 * 出错时:不抛;取不到 window() 时按 Windows 画按钮。
 * @returns {any} gpui 元素
 */
export function windowControls() {
  const t = /** @type {Record<string, any>} */ (theme());
  const w = window();
  const drawButtons = w?.buttons !== false;
  if (!drawButtons) return h_flex().flex_none().w(0);

  const close = (_event, cx) => {
    // cx 只作这次任务的入口,不存到视图上;等待 CLI 读设置期间不持有事件帧的 cx。
    cx.spawn(async () => {
      await requestClose();
    });
  };

  return h_flex().id("soloport-tabs-window-controls").flex_none().gap(2).pl(6)
    .child(windowButton("tabs-minimize", "─", "最小化", () => run("window.minimize"), t, false))
    .child(windowButton("tabs-maximize", "▢", "最大化或还原", () => run("window.maximize"), t, false))
    .child(windowButton("tabs-close", "✕", "关闭窗口", close, t, true));
}
