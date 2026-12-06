// 自绘标题栏 mod(T17):设置窗口标题、画按钮、拦住关闭。
// 关闭链:活终端数 → CLI 的 closePromptDismissed → 需要提示时开出厂 confirm;
// confirm 确认后直接 run("window.close")(全局命令,不经任何 mod 的 nextCommand),取消/Esc 什么都不做。
// 出厂 confirm 没有勾选框;「不再提示」由 T16 设置弹窗预先写入 CLI store,这里只预读。
//
// mod 纪律:无 npm、不持有 cx(cx 只随按钮事件起一次任务)、不用 setTimeout、无顶层 await;
// 颜色只取 theme() token;按钮不建 focus_handle、不 focus(),不夺终端键盘焦点。

import { View } from "gpui-kit";
import { checking, openOverlay, run, setShared, setWindowTitle, terminals } from "herdr";
import { titleBar } from "./buttons.js";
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
 * 用途:关闭窗口前的检查与确认(spec chrome.requestClose)。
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
    mod: "confirm",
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

export default class SoloportChrome extends View {
  init() {
    // herdr-app check 没有 OS 窗口;真启动时每次启动重设一次(不跨重启)。
    if (!checking()) setWindowTitle("Soloport");
  }

  render() {
    return titleBar(requestClose);
  }
}
