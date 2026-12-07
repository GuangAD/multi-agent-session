// herdr settings.json 的写入(2026-12-07 重建,精简版):设置弹窗的「界面字号」在写完 CLI store 后,
// 需要转写 herdr 的 settings.json 的 `ui_font_size` —— herdr 没有暴露这个字段的任何命令面,
// settings() 只读,原生 Settings 也没有该项(界面字号在 herdr 是常量 13),文件写入是唯一通道。
// Why 精简:主题卡的写外观通道已随主题卡删除,这里只留 patch 一个函数。
//
// mod 纪律:QuickJS 沙箱无 node:path,路径用字符串拼接;无顶层 await;不持有 cx。

import { appHome, readTextFile, writeTextFile } from "herdr";

/** herdr 的 settings.json 路径(相对 appHome,与 herdr 自己写的位置一致)。 */
function settingsPath() {
  const base = appHome();
  return `${base.endsWith("/") || base.endsWith("\\") ? base : `${base}/`}settings.json`;
}

/**
 * 用途:把若干字段合并进 herdr 的 settings.json(只改传入键,其余原样保留)。
 * 怎么用:patchHerdrSettings({ ui_font_size: 14 })。
 * 出错时:不抛;读不到/坏 JSON/CAS 冲突/写失败返回 false,调用方 toast。
 * @param {Record<string, any>} patch 要合并的字段
 * @returns {Promise<boolean>}
 */
export async function patchHerdrSettings(patch) {
  let text;
  let data;
  try {
    text = await readTextFile(settingsPath());
    if (text === null) return false;
    data = JSON.parse(text);
  } catch {
    return false;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  try {
    // expected 用原文本:herdr 自己也在写这个文件,CAS 拒绝不覆盖别人的改动。
    await writeTextFile(settingsPath(), JSON.stringify({ ...data, ...patch }, null, 2), text);
    return true;
  } catch {
    return false;
  }
}
