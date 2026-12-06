// T18 Windows 系统通知:PowerShell 走 Windows.UI.Notifications,不引第三方模块。
// 标题/正文一律单引号包住,只有 ASCII ' (U+0027) 是 PowerShell 单引号串的定界符需双写;
// 弯引号 ‘’‚‛ 是普通字符,双写会凭空多一个字符、改写通知内容(T18 评审 Important)。

import { exec } from "herdr";

/**
 * @typedef {Object} ToastProps
 * @property {string} title
 * @property {string} [body]
 * @property {"info" | "success" | "warning" | "error"} [level]
 * @property {string} [icon]
 * @property {number} [timeout]
 * @property {{ name: string; args?: Record<string, unknown> }} [action]
 * @property {string} overlay
 */

/** 投递命令的硬超时(契约常量);超过即判失败,不重试。 */
export const DELIVER_TIMEOUT_MS = 5000;

/** PowerShell 单引号串:只把 ASCII ' 双写,其余字符(含弯引号)原样。 */
function psQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

/** herdr 的 notify() 保证 title 是字符串;空串兜底为中文,body 不改写。 */
function titleOf(p) {
  return typeof p.title === "string" && p.title !== "" ? p.title : "通知";
}

function bodyOf(p) {
  return typeof p.body === "string" ? p.body : "";
}

/**
 * 用途:把一条通知转交 Windows 通知中心(标题含会话名,正文原样)。
 * 怎么用:由 deliver() 在 platform === "windows" 时调用;成功返回 true。
 * 出错时:不抛;超时、非零退出码、命令不存在都返回 false,调用方保留窗口内 toast。
 * @param {ToastProps} p
 * @returns {Promise<boolean>}
 */
export async function deliverWindows(p) {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]",
    "$template = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)",
    "$nodes = $template.GetElementsByTagName('text')",
    `$nodes.Item(0).AppendChild($template.CreateTextNode(${psQuote(titleOf(p))})) | Out-Null`,
    `$nodes.Item(1).AppendChild($template.CreateTextNode(${psQuote(bodyOf(p))})) | Out-Null`,
    "$toast = New-Object -TypeName Windows.UI.Notifications.ToastNotification -ArgumentList $template",
    "$appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'",
    "$notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId)",
    "$notifier.Show($toast)"
  ].join("\n");

  try {
    const result = await exec("powershell", ["-NoProfile", "-Command", script], { timeout: DELIVER_TIMEOUT_MS });
    return result.code === 0;
  } catch {
    return false;
  }
}
