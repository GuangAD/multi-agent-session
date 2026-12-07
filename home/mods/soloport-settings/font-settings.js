// 字体与字号设置(2026-12-07 用户新增):对照 herdr 原生 Settings 的 "Size and fonts" 七项。
// Why: 自建设置弹窗只有主题与两个产品开关,用户在一个地方调设置时找不到字号。herdr 没有写这些
// 字段的 mod 命令,settings() 也只读,所以这里直接写 herdr 的 settings.json(重启生效,toast 说明)。
//
// 字段映射(herdr 0.1.20 Person):zoom / font / font_size / font_weight / terminal_line_height /
// terminal_cell_width / terminal_scroll_speed / ui_font。数值范围照 herdr:line height/cell width
// 0.8..2,scroll speed 0.1..5,font_size 6..72,font_weight 100..900(步进 100)。
//
// mod 纪律:无 npm、不持有 cx(cx 只在按钮回调内用)、无顶层 await、不引第三方。

import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { notify, theme } from "herdr";
import { patchHerdrSettings } from "./herdr-settings.js";

/** 每个数值控件的定义:key= herdr settings.json 字段,min/max/step 决定 ± 步进。 */
const NUMBERS = [
  { key: "zoom", label: "界面缩放", min: 0.5, max: 2, step: 0.1, fmt: (v) => `${Math.round(v * 100)}%` },
  { key: "font_size", label: "终端字号", min: 6, max: 72, step: 1, fmt: (v) => String(v) },
  { key: "font_weight", label: "终端字重", min: 100, max: 900, step: 100, fmt: (v) => String(v) },
  { key: "terminal_line_height", label: "终端行高", min: 0.8, max: 2, step: 0.1, fmt: (v) => `${Math.round(v * 100)}%` },
  { key: "terminal_cell_width", label: "终端字宽", min: 0.8, max: 2, step: 0.1, fmt: (v) => `${Math.round(v * 100)}%` },
  { key: "terminal_scroll_speed", label: "终端滚动速度", min: 0.1, max: 5, step: 0.1, fmt: (v) => `${Math.round(v * 100)}%` }
];

/** herdr 默认值(settings.json 缺字段时):与 herdr 的 Person::default 一致。 */
const DEFAULTS = {
  zoom: 1,
  font_size: 14,
  font_weight: 400,
  terminal_line_height: 1,
  terminal_cell_width: 1,
  terminal_scroll_speed: 1
};

function palette() {
  return /** @type {Record<string, any>} */ (theme());
}

/** 数值归一:非数/越界回默认,并按 step 取整(浮点用 toFixed(2) 去尾差)。 */
function normalize(key, value) {
  const spec = NUMBERS.find((item) => item.key === key);
  const base = spec ?? NUMBERS[0];
  const number = typeof value === "number" && Number.isFinite(value) ? value : DEFAULTS[base.key];
  const clamped = Math.min(base.max, Math.max(base.min, number));
  return Number(((Math.round((clamped - base.min) / base.step) * base.step) + base.min).toFixed(2));
}

/**
 * 用途:写一项字号设置到 herdr settings.json,并 toast 提示重启生效。
 * 怎么用:数值控件的 +/- 回调;cx.spawn 起异步写,不持有。
 * 出错时:写失败只 toast,不改界面数值(下一帧从 settings.json 重读)。
 */
function writeNumber(key, value, cx) {
  cx.spawn(async () => {
    const ok = await patchHerdrSettings({ [key]: value });
    notify({
      title: ok ? "已保存字号设置" : "字号写入失败",
      body: ok ? "重启 Soloport 后生效" : "无法写入 herdr 的 settings.json,请检查安装目录权限",
      level: ok ? "info" : "error"
    });
  }, { owner: null });
}

/** 一行数值控件:标签 + [−] 值 [+];按钮停传播,不夺终端焦点。 */
function numberRow(spec, value, t, cx) {
  const stop = (_e, ecx) => ecx.stop_propagation();
  const button = (id, label, delta) => div().id(`${spec.key}-${id}`).w(30).h(26).flex_none()
    .rounded(6).flex().items_center().justify_center()
    .bg(t.raised).text_size(13).text_color(t.muted).cursor_pointer()
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", stop)
    .on_click(() => {
      const next = normalize(spec.key, value + delta);
      if (next !== value) writeNumber(spec.key, next, cx);
    })
    .child(label);
  return h_flex().id(`settings-font-${spec.key}`).h(34).w_full().gap(8).items_center()
    .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(spec.label))
    .child(button("minus", "−", -spec.step))
    .child(h_flex().w(54).justify_center().flex_none().child(div().text_size(12).text_color(t.muted).child(spec.fmt(value))))
    .child(button("plus", "+", spec.step));
}

/**
 * 用途:渲染字体与字号区(用户要求:在自建设置里加控件,写 herdr settings.json)。
 * 怎么用:main.js 读 herdr settings 后传入;每次 render 从入参取当前值,不持有本地状态。
 * 出错时:settings 缺字段按 herdr 默认值,不抛。
 * @param {Record<string, any> | null} herdrSettings herdr settings.json 的解析结果
 * @param {import("gpui-kit").Context} cx
 */
export function renderFontSettings(herdrSettings, cx) {
  const t = palette();
  const source = herdrSettings && typeof herdrSettings === "object" ? herdrSettings : {};
  const wrap = v_flex().id("settings-font").w_full().gap(4)
    .child(div().pt(10).pb(2).text_size(11.5).font_medium().text_color(t.dim).child("字体与字号（重启生效）"));
  for (const spec of NUMBERS) {
    const value = normalize(spec.key, source[spec.key]);
    wrap.child(numberRow(spec, value, t, cx));
  }
  return wrap;
}
