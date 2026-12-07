// T14 diff 数据与渲染:一次刷新 = status --porcelain -z + diff --numstat -z(T14 处理策略),
// 单个文件的 diff 行编号、最长行宽与虚拟列表渲染移植自出厂 mods/changes/main.js(herdr,MIT)。
// 本文件只读:git 读一律经 ./git-ops.js 的 gitRead(带 READ_ARGS,读不写 .git,否则目录监听自激)。
// 渲染不建保留态(无 InputState / EditorState / focus handle),可在 render 相位安全调用。
import { div } from "gpui-kit";
import { h_flex, Scrollbar, v_virtual_list } from "gpui-base";
import { readTextFile } from "herdr";
import { gitRead } from "./git-ops.js";

/** 变更文件上限(契约 MAX_FILES):超出只列前 1000 条。 */
export const MAX_FILES = 1000;
/** 单文件 diff 行上限(契约 MAX_DIFF_LINES)。 */
export const MAX_DIFF_LINES = 1500;
/** 未跟踪文件按文本造 diff 时的读取上限(与 files-preview.js 的 400KB 一致)。 */
const TEXT_LIMIT = 400_000;
/** 未跟踪文件数行的文件上限(T22 F4):git 的 numstat 不含未跟踪文件,只能读文本数行;
 *  仓库里未跟踪过 20 个时通常是构建产物,再数下去只会拖慢每次刷新,超出就记 0。 */
const UNTRACKED_STAT_FILES = 20;
/** 单行字符上限:一行几万字符会把虚拟列表的宽度算到失真。 */
const LINE_LIMIT = 4000;

const countLines = (text) => (text ? text.split("\n").length - Number(text.endsWith("\n")) : 0);

/**
 * 用途:刷新文件列表与统计(契约 panels.refresh 的数据面)。
 * 怎么用:root 是仓库根;有 HEAD 时一条 `diff HEAD --numstat` 同时覆盖索引区与工作区,
 *   首个提交前没有 HEAD,退回 `--cached` + 工作区两条。
 * 出错时:抛带 git 原文的 Error,由调用方写进面板底部。
 * @param {string} root 仓库根(绝对路径)
 * @param {string | null} on 远程机器名(null 表示本机)
 * @returns {Promise<{files: Array<{path: string, status: "M" | "A" | "D" | "U", fresh: boolean, add: number, del: number, staged: boolean}>, hasHead: boolean, limited: boolean}>}
 */
export async function readChanges(root, on) {
  const scan = await gitRead(root, ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"], on);
  if (scan.code !== 0) throw new Error((scan.stderr || scan.stdout).trim() || "无法读取变更");
  const entries = scan.stdout.split("\0").filter(Boolean);
  const shown = entries.slice(0, MAX_FILES);
  const tracked = shown.some((entry) => !entry.startsWith("??"));
  const hasHead = tracked && (await gitRead(root, ["rev-parse", "--verify", "HEAD"], on)).code === 0;
  const results = !tracked ? []
    : hasHead ? [await gitRead(root, ["diff", "HEAD", "--numstat", "-z", "--no-renames"], on)]
    : [await gitRead(root, ["diff", "--cached", "--numstat", "-z", "--no-renames"], on),
       await gitRead(root, ["diff", "--numstat", "-z", "--no-renames"], on)];
  const stats = new Map();
  for (const result of results) {
    if (result.code !== 0) throw new Error((result.stderr || result.stdout).trim() || "无法读取增删统计");
    for (const entry of result.stdout.split("\0")) {
      const [add, del, ...parts] = entry.split("\t");
      if (!parts.length) continue;
      const path = parts.join("\t"), old = stats.get(path) ?? { add: 0, del: 0 };
      stats.set(path, { add: old.add + (Number(add) || 0), del: old.del + (Number(del) || 0) });
    }
  }
  const files = shown.map((entry) => {
    const xy = entry.slice(0, 2), path = entry.slice(3), fresh = xy === "??";
    const conflict = xy.includes("U") || xy === "AA" || xy === "DD";
    /** @type {"M" | "A" | "D" | "U"} */
    const status = conflict ? "U" : xy.includes("D") ? "D" : fresh || xy.includes("A") ? "A" : "M";
    const stat = stats.get(path) ?? { add: 0, del: 0 };
    // 索引区有改动:porcelain 的第一列不是空格(未跟踪的 `??` 不算)。
    return { path, status, fresh, add: stat.add, del: stat.del, staged: !fresh && xy[0] !== " " };
  });
  // 未跟踪文件不出现在 numstat 里,`+0 −0` 是假数(T22 F4):按文本数行补上 +N。
  // 读失败、二进制、超出上限的一律保持 0,不猜。
  let budget = UNTRACKED_STAT_FILES;
  for (const file of files) {
    if (!file.fresh) continue;
    if (budget-- <= 0) break;
    const text = await readTextFile(`${root}/${file.path}`, { on }).catch(() => null);
    if (text === null || text.includes("\0")) continue;
    file.add = countLines(text.length > TEXT_LIMIT ? text.slice(0, TEXT_LIMIT) : text);
  }
  return { files, hasHead, limited: entries.length > MAX_FILES };
}

/**
 * 用途:取一个文件的 diff 行(契约不变量:同一时刻只给一个文件用)。
 * 怎么用:未跟踪文件与首个提交前的 A 走读文件造 `+` 行,其余走 `git diff [HEAD] -- <path>`;
 *   返回已按 MAX_DIFF_LINES / LINE_LIMIT 截断的行数组。
 * 出错时:git 失败抛原文;二进制与不可读给一行中文说明,不抛。
 * @param {{root: string, on: string | null, path: string, file: {fresh: boolean, status: string}, hasHead: boolean}} target
 * @returns {Promise<string[]>}
 */
export async function readDiff({ root, on, path, file, hasHead }) {
  const clip = (line) => (line.length > LINE_LIMIT ? `${line.slice(0, LINE_LIMIT)}…(本行已截断)` : line);
  if (file.fresh || (!hasHead && file.status === "A")) {
    const text = await readTextFile(`${root}/${path}`, { on }).catch(() => null);
    if (text === null) return ["无法预览这个文件的 diff(binary / 过大 / 不可读)"];
    if (text.includes("\0")) return ["二进制文件,无文本 diff"];
    const body = text.length > TEXT_LIMIT ? text.slice(0, TEXT_LIMIT) : text;
    const lines = body.replace(/\n$/, "").split("\n").map((line) => `+${line}`);
    return [`@@ -0,0 +1,${countLines(body)} @@`, ...lines].slice(0, MAX_DIFF_LINES).map(clip);
  }
  const result = await gitRead(root, ["diff", ...(hasHead ? ["HEAD"] : []), "--no-ext-diff", "--no-textconv", "--no-color", "--", path], on);
  if (result.code !== 0) throw new Error((result.stderr || result.stdout).trim() || "无法读取 diff");
  const all = result.stdout.replace(/\n$/, "").split("\n");
  const first = all.findIndex((line) => line.startsWith("@@"));
  if (first < 0) return [result.stdout.includes("Binary files") ? "二进制文件,无文本 diff" : "没有可显示的文本 diff"];
  return all.slice(first).slice(0, MAX_DIFF_LINES).map(clip);
}

// 宽字形(中文、emoji、谚文等):排版上至少占两列。
const wideGlyph = /[\p{Ideographic}\p{Emoji_Presentation}\p{Extended_Pictographic}\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\ufe10-\ufe19\ufe30-\ufe6f\uff01-\uff60\uffe0-\uffe6]/gu;

/**
 * 用途:文本占几列(给 diff 的横向最小宽度与行号栏留位)。
 * 怎么用:纯函数;宽字形按两列算。
 */
export function displayColumns(text) {
  let columns = text.length;
  for (const glyph of text.match(wideGlyph) ?? []) {
    if (glyph.length === 1) columns += 1;
  }
  return columns;
}

/** 文本把 tab 画成空白:每个 tab 补到下一个 4 列停靠点(出厂 changes/main.js 同款)。 */
const untab = (text) => text.replace(/[^\t]*\t/g, (s) => s.slice(0, -1).padEnd((s.length - 1) - (s.length - 1) % 4 + 4));

/**
 * 用途:diff 原始行 → 契约 DiffRow[](kind / number / text)。
 * 怎么用:每个改动行只编一次行号,渲染时只画屏幕内的行(出厂 changes/main.js 的 diffRows)。
 * @param {string[]} lines
 * @returns {Array<{kind: "+" | "-" | "@" | " " | "", number?: number, text: string}>}
 */
export function diffRows(lines) {
  let old = 0, next = 0;
  return lines.map((line) => {
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (match) {
      old = +match[1];
      next = +match[2];
      return { kind: "@", text: line };
    }
    const kind = line[0];
    if (kind === "-") return { kind, number: old++, text: untab(line.slice(1)) || " " };
    if (kind === "+") return { kind, number: next++, text: untab(line.slice(1)) || " " };
    if (kind === " ") {
      old++;
      return { kind, number: next++, text: untab(line.slice(1)) || " " };
    }
    return { kind: "", text: line };
  });
}

// 行高与字宽按出厂排版换算:虚拟列表要的是像素,11px 正文对应 20px 行高、7px 字符宽。
const rowHeight = (size) => Math.ceil(size * 1.8);
const charWidth = (size) => size * 0.64;
const gutterWidth = (size, chars) => Math.ceil(chars * charWidth(size)) + 2;

/**
 * 用途:diff 行 → 面板视图模型(rows + 最长行宽 + 行号栏位数)。
 * 怎么用:readDiff 的行进来,renderDiff 拿它去画;行号栏至少 4 位。
 * @param {string[]} lines
 */
export function diffView(lines) {
  const rows = diffRows(lines);
  return {
    rows,
    longest: Math.max(0, ...rows.map((row) => displayColumns(row.text))),
    gutterChars: Math.max(4, String(Math.max(0, ...rows.map((row) => row.number ?? 0))).length),
    error: null
  };
}

/** 增删行的浅色底:gpui 的 bg 要 `#${string}` 字面量,这里一次断言收口(出厂同款 8 位带透明度)。 */
const tint = (color) => /** @type {any} */ (color + "18");

/** 一行 diff:头信息单独一条底色,增删行带浅色底与行号栏。 */
function diffRow(row, t, size, gutterChars) {
  const height = rowHeight(size);
  if (row.kind === "@") {
    return div().w_full().px(12).h(height).flex_none().truncate().bg(t.raised).text_color(t.dim).child(row.text);
  }
  return h_flex().w_full().h(height).flex_none().gap(10)
    .when(row.kind === "+", (el) => el.bg(tint(t.ansi2)))
    .when(row.kind === "-", (el) => el.bg(tint(t.ansi1)))
    .child(div().w(gutterWidth(size, gutterChars)).flex_none().text_right().text_color(t.dim)
      .child(row.number === undefined ? "" : String(row.number)))
    .child(div().flex_1().min_w(0).truncate().child(row.text));
}

/**
 * 用途:渲染全屏 diff(完成标准 1);只画屏幕内的行,长 diff 不卡。
 * 怎么用:view 是 diffView() 的返回值;style = { t, size, family };只在 render 里调,不建态。
 * 出错时:不抛;行内文字来自 git 或文件内容。
 */
export function renderDiff(view, style) {
  const { t, size, family } = style;
  return div().flex_1().min_h(0).relative().font_family(family).text_size(size)
    .child(div().id("panels-changes-diff-x").size_full().overflow_x_scrollbar()
      .child(div().w_full().min_w(Math.max(300, view.longest * charWidth(size) + gutterWidth(size, view.gutterChars) + 20)).h_full()
        .child(v_virtual_list("panels-changes-diff", view.rows.length, rowHeight(size), (index) => String(index),
          (range) => view.rows.slice(range.start, range.end).map((row) => diffRow(row, t, size, view.gutterChars))).size_full())))
    .child(Scrollbar.vertical("panels-changes-diff").viewport_from_layout().absolute().inset_0());
}
