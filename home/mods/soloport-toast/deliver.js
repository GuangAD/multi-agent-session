// T18 平台分派(spec toast.deliver):Windows 走 PowerShell 系统通知,macOS 走 osascript,
// Linux 走 notify-send;平台不明或 exec 失败都返回 false,由 main.js 保留窗口内 toast。
// 首版系统通知不接点击回调;内容取 notify() 的 title(含会话名),body 原样传递。

import { exec, window } from "herdr";
import { DELIVER_TIMEOUT_MS, deliverWindows } from "./deliver-windows.js";

/**
 * @typedef {import("./deliver-windows.js").ToastProps} ToastProps
 */

/** AppleScript 字符串:反斜杠与双引号转义,exec 直接传 argv,不经 shell。 */
function appleString(value) {
  return `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function titleOf(p) {
  return typeof p.title === "string" && p.title !== "" ? p.title : "通知";
}

function bodyOf(p) {
  return typeof p.body === "string" ? p.body : "";
}

/**
 * 用途:把一条通知按当前平台转交系统通知。
 * 怎么用:由 View.init() 的 cx.spawn 调用一次;true 表示已转交,调用方立刻关覆盖层。
 * 出错时:不抛;不支持的平台、exec 失败、超时都返回 false,不重试。
 * @param {ToastProps} p
 * @returns {Promise<boolean>}
 */
export async function deliver(p) {
  const platform = window()?.platform;
  try {
    if (platform === "windows") return await deliverWindows(p);
    if (platform === "macos") {
      const script = `display notification ${appleString(bodyOf(p))} with title ${appleString(titleOf(p))}`;
      const result = await exec("osascript", ["-e", script], { timeout: DELIVER_TIMEOUT_MS });
      return result.code === 0;
    }
    if (platform === "linux") {
      const result = await exec("notify-send", [titleOf(p), bodyOf(p)], { timeout: DELIVER_TIMEOUT_MS });
      return result.code === 0;
    }
    return false;
  } catch {
    return false;
  }
}
