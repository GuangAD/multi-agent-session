// herdr settings.json 的读写(2026-12-07 主题/字体设置)。
// Why: herdr 只暴露只读的 settings(),没有写 appearance / 字体 / 主题的 mod 命令;
// app.theme 只写当前明暗那一半且不切外观,浅色主题在深色外观下点了没反应。
// 所以这里直接读写 herdr 的 settings.json:纯文本 JSON + writeTextFile 的 CAS 语义(expected 原文本),
// 失败不抛、返回 false,调用方 toast 提示「重启生效」。
//
// mod 纪律:QuickJS 沙箱无 node:path,路径用字符串拼接;无顶层 await;不持有 cx。

import { appHome, readTextFile, writeTextFile } from "herdr";

/** herdr 的 settings.json 路径(相对 appHome,与 herdr 自己写的位置一致)。 */
function settingsPath() {
  const base = appHome();
  return `${base.endsWith("/") || base.endsWith("\\") ? base : `${base}/`}settings.json`;
}

/**
 * 用途:读 herdr 的 settings.json 原文 + 解析后的对象。
 * 怎么用:applyFont/ applyTheme 改字段前先读;读不到或坏 JSON 返回 { text: null, data: null }。
 * 出错时:不抛,返回空,调用方按「写不进去」处理。
 * @returns {Promise<{ text: string | null, data: Record<string, any> | null }>}
 */
export async function readHerdrSettings() {
  try {
    const text = await readTextFile(settingsPath());
    if (text === null) return { text: null, data: null };
    const data = JSON.parse(text);
    if (!data || typeof data !== "object" || Array.isArray(data)) return { text, data: null };
    return { text, data };
  } catch {
    return { text: null, data: null };
  }
}

/**
 * 用途:把若干字段合并进 herdr 的 settings.json(只改传入键,其余原样保留)。
 * 怎么用:传入 { appearance, theme } 或 { font, font_size, ... }。
 * 出错时:不抛;CAS 冲突/写失败返回 false,调用方 toast。
 * @param {Record<string, any>} patch 要合并的字段
 * @returns {Promise<boolean>}
 */
export async function patchHerdrSettings(patch) {
  const { text, data } = await readHerdrSettings();
  if (data === null) return false;
  const next = { ...data, ...patch };
  try {
    // expected 用原文本:并发写(herdr 自己也在写)时 CAS 拒绝,不覆盖别人的改动。
    await writeTextFile(settingsPath(), JSON.stringify(next, null, 2), text);
    return true;
  } catch {
    return false;
  }
}
