// T13 文件预览:按扩展名分流(spec 模块契约 panels.renderPreview)。
// markdown 走 TextView 富文本、图片走 image()、其余文本走只读 EditorState、二进制/过大给一行中文说明。
// 纯渲染:本文件不读文件,内容由调用方读好后传入(契约);T14 的 Changes 文件内容视图复用本函数。
// 唯一的宿主调用是 EditorState.new(保留态),它按「路径 + 内容」缓存在模块级 Map。
// 宿主禁止在渲染/布局相位建态(herdr 的 refuse_creation_in_render),所以首次渲染前必须由调用方
// 在自己的任务里调 primePreview() 预热(spec 模块契约 panels.primePreview);render 里未命中就
// 退回无高亮纯文本,不在 render 里建态。
import { image } from "gpui-kit";
import { Editor, EditorState, TextView, v_flex } from "gpui-base";
import { settings, theme } from "herdr";

export const MARKDOWN_EXT = ["md", "markdown"];
export const IMAGE_EXT = ["png", "jpg", "jpeg", "gif", "webp", "svg"];
export const PREVIEW_LIMIT = 400_000;

// 扩展名 → Editor 的语言名;同族扩展名归一到同一高亮(出厂 files/main.js 的表)。
const LANG = { ts: "js", tsx: "js", mts: "js", cts: "js", jsx: "js", mjs: "js", toml: "yaml", jsonc: "json", svelte: "html", vue: "html" };

// 二进制、读失败、非 UTF-8 都是这一行(契约:读文件失败显示「无法预览(binary / 过大 / 不可读)」)。
export const NOTICE = "无法预览(binary / 过大 / 不可读)";

// 编辑器保留态缓存:同一文件重渲染不重建状态(选择与滚动因此保留),最多留 MAX_EDITORS 个。
const MAX_EDITORS = 4;
const editors = new Map();

/** 扩展名(小写,不带点);无扩展名返回 ""。 */
export function extOf(path) {
  const name = String(path).split(/[\\/]/).pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** 截断到 PREVIEW_LIMIT 字符,并在末尾追加一行中文说明。 */
function cut(text) {
  return text.length > PREVIEW_LIMIT
    ? `${text.slice(0, PREVIEW_LIMIT)}\n\n文件过大,已截断(仅显示前 400KB)。`
    : text;
}

/** 取(或补建)只读编辑器的保留态;宿主拒绝建态时返回 null,由调用方退回说明行。 */
function editorStateFor(path, text, t) {
  const hit = editors.get(path);
  if (hit && hit.text === text) return hit.state;
  let state = null;
  const ext = extOf(path);
  try {
    state = EditorState.new({
      language: LANG[ext] ?? (ext === "" ? "txt" : ext),
      value: text,
      readonly: true,
      syntax: { keyword: t.ansi5, string: t.ansi2, comment: t.dim, function: t.ansi4, type: t.ansi3, number: t.ansi1, constant: t.ansi6 }
    });
  } catch {
    return null;
  }
  if (hit) {
    try { hit.state.release(); } catch { /* 已释放过 */ }
    editors.delete(path);
  }
  editors.set(path, { text, state });
  while (editors.size > MAX_EDITORS) {
    const [old] = editors.keys();
    try { editors.get(old).state.release(); } catch { /* 已释放过 */ }
    editors.delete(old);
  }
  return state;
}

/**
 * 用途:把读好的文件内容渲染成预览(spec 模块契约 panels.renderPreview)。
 * 怎么用:传 { path, text, error };text 为 null 或含 \0 时给一行中文说明;不读文件、不抛。
 * 出错时:任何分支都返回元素;图片只按扩展名判定,读失败也不影响显示。
 */
export function renderPreview(p) {
  const path = typeof p?.path === "string" ? p.path : "";
  const text = typeof p?.text === "string" ? p.text : null;
  const error = typeof p?.error === "string" ? p.error : null;
  const t = theme();
  const ext = extOf(path);

  // 读取失败先于分流:远程图片拿不到应用目录内的副本,只能给说明行(见 files-tree.js 的 materializeImage)。
  if (error) {
    return v_flex().size_full().p(14).gap(6).text_size(12).text_color(t.dim)
      .child(v_flex().min_w(0).child(path))
      .child(error);
  }
  if (IMAGE_EXT.includes(ext)) {
    return v_flex().size_full().items_center().justify_center().p(14)
      .child(image(path).max_w_full().max_h_full());
  }
  if (text === null || text.includes("\0")) {
    return v_flex().size_full().p(14).gap(6).text_size(12).text_color(t.dim)
      .child(v_flex().min_w(0).child(path))
      .child(NOTICE);
  }
  const body = cut(text);
  if (MARKDOWN_EXT.includes(ext)) {
    return v_flex().size_full().min_h(0).p(14)
      .child(TextView.markdown(`preview-${path}`, body).scrollable(true).selectable(true).flex_1().min_h(0));
  }
  const state = editorStateFor(path, body, t);
  if (!state) {
    return v_flex().size_full().min_h(0).overflow_y_scrollbar().p(14)
      .child(v_flex().text_size(12).text_color(t.muted).child(body));
  }
  // 字体跟设置走(出厂 files/main.js 同款);缺省时留 Edge 默认值,不传 undefined。
  const font = settings() ?? {};
  let editor = Editor.new(state).flex_1().min_h(0);
  if (typeof font.font_family === "string") editor = editor.font_family(font.font_family);
  if (typeof font.font_size === "number") editor = editor.text_size(font.font_size);
  return v_flex().size_full().min_h(0).child(editor);
}

/**
 * 用途:在调用方的任务里预热预览的保留态(spec 模块契约 panels.primePreview)。
 * 怎么用:与 renderPreview 同参;markdown/图片/非文本不建态,直接返回。
 * 出错时:不抛;建态失败留给 renderPreview 退回说明行。
 */
export function primePreview(p) {
  const path = typeof p?.path === "string" ? p.path : "";
  const text = typeof p?.text === "string" ? p.text : null;
  if (text === null || text.includes("\0")) return;
  const ext = extOf(path);
  if (IMAGE_EXT.includes(ext) || MARKDOWN_EXT.includes(ext)) return;
  editorStateFor(path, cut(text), theme());
}
