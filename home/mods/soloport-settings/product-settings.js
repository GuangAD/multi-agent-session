// 产品设置(T16 决策 4 + 2026-12-07 用户裁决):默认 agent、「关闭窗口时不再提示」、「界面字号」。
//
// 契约:ProductSettings 形状 { defaultAgentId?, closePromptDismissed?, uiFontSize? }(2026-12-07 扩)。
// 不变量「开关类改动立即写」—— 三个控件都是点选/± 即写。
// 唯一真值是 CLI store:读走 settings get,写走 settings set --key --value(键集三键)。
// 「界面字号」特殊:CLI 写完后还要转写 herdr settings.json 的 ui_font_size(herdr 无此字段的
// 命令面,文件写入是唯一通道),重启应用生效;写 CLI 成功但转写失败时 toast 警告,store 仍是真值。
// 不写 localStorage、不自己存第二份 JSON;写失败回滚界面值 + toast 中文错误。
//
// mod 纪律:无 npm、不持有 cx(cx 只在单个处理器/spawn 体内用)、不用 setTimeout、
// 无顶层 await、run() 恒返回 null、不引第三方。
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { knownAgents, notify, shared, theme } from "herdr";
import { callCli, cliErrorText } from "./cli.js";
import { patchHerdrSettings } from "./herdr-settings.js";

/**
 * 产品设置(spec 数据结构 ProductSettings,形状不得改)。
 * @typedef {{ defaultAgentId?: string, closePromptDismissed?: boolean, uiFontSize?: number }} ProductSettings
 */

/** 下拉里的一项:够渲染名字与灰显未安装,不复制 agent 的图标/启动参数。 */
/** @typedef {{ key: string, name: string, installed: boolean }} AgentOption */

/** T10 写的缓存键(spec 共享键表):knownAgents() 失败时的唯一回退来源。 */
export const AGENTS_KEY = "projects.agents";
/** 「不设默认」的取值:CLI `settings set --key defaultAgentId --value ""` 表示清掉该项。 */
export const NO_DEFAULT_AGENT = "";

const KEY_DEFAULT_AGENT = "defaultAgentId";
const KEY_CLOSE_PROMPT = "closePromptDismissed";
/** 界面字号(px,10..24):写 CLI store 后转写 herdr settings.json 的 ui_font_size,重启生效。 */
const KEY_UI_FONT_SIZE = "uiFontSize";
const UI_FONT_SIZE_MIN = 10;
const UI_FONT_SIZE_MAX = 24;

/** 主题 token 是 Record<string, string>,gpui 侧要 Color:一处断言收口(同 rename-dialog.js)。 */
function palette() {
  return /** @type {Record<string, any>} */ (theme());
}

/**
 * 用途:把 CLI settings 出参归一成 ProductSettings(只认契约两键,多余字段丢弃)。
 * 怎么用:读回与写回都用它对齐界面 —— 界面值恒等于 CLI 回的那一份。
 * 出错时:不抛;形状不对按空表(等于「没设默认、没关提示」)。
 * @param {unknown} raw
 * @returns {ProductSettings}
 */
export function normalizeSettings(raw) {
  const source = raw && typeof raw === "object" ? /** @type {Record<string, unknown>} */ (raw) : {};
  /** @type {ProductSettings} */
  const settings = {};
  if (typeof source.defaultAgentId === "string" && source.defaultAgentId !== "") {
    settings.defaultAgentId = source.defaultAgentId;
  }
  if (typeof source.closePromptDismissed === "boolean") {
    settings.closePromptDismissed = source.closePromptDismissed;
  }
  const uiFontSize = source.uiFontSize;
  if (typeof uiFontSize === "number" && Number.isFinite(uiFontSize)) {
    settings.uiFontSize = Math.min(UI_FONT_SIZE_MAX, Math.max(UI_FONT_SIZE_MIN, uiFontSize));
  }
  return settings;
}

/**
 * 用途:写一项产品设置,返回 CLI 回整份 settings 归一后的值(界面据此对齐/回滚)。
 * 怎么用:值一律传字符串(CLI 的 --value 只认字符串);空串表示清掉该项。
 * 出错时:上抛带 code 的错,调用方按 cliErrorText 出中文并回滚。
 */
function writeSetting(key, value) {
  return callCli(["settings", "set", "--key", key, "--value", value]).then((data) =>
    normalizeSettings(data && data.settings)
  );
}

/**
 * 用途:读当前产品设置。
 * 怎么用:打开弹窗时读一次(契约:再打开时读到的是当前值)。
 * 出错时:不抛;返回默认值 + 一行中文错误,只影响产品设置区,主题区照常。
 * @returns {Promise<{ settings: ProductSettings, error: string | null }>}
 */
export async function loadProductSettings() {
  try {
    const data = await callCli(["settings", "get"]);
    return { settings: normalizeSettings(data && data.settings), error: null };
  } catch (error) {
    return { settings: {}, error: `读取产品设置失败:${cliErrorText(error)}` };
  }
}

/** 默认 agent:agentId 为空串即「不设默认」(CLI 收到空串删键)。 */
export async function saveDefaultAgent(agentId) {
  return writeSetting(KEY_DEFAULT_AGENT, agentId);
}

/** 「关闭窗口时不再提示」:CLI 的 closePromptDismissed 只接受 "true" / "false"。 */
export async function saveClosePromptDismissed(dismissed) {
  return writeSetting(KEY_CLOSE_PROMPT, dismissed === true ? "true" : "false");
}

/**
 * 用途:保存界面字号 —— 先写 CLI store(唯一真值),再把值转写 herdr settings.json 的
 * ui_font_size(herdr 无此字段的命令面,文件写入是唯一通道)。
 * 怎么用:± 按钮回调;value 已由调用方夹在 10..24。
 * 出错时:CLI 失败上抛(调用方回滚);CLI 成功但 herdr 写失败只 console,真值不受影响。
 * @param {number} size
 */
export async function saveUiFontSize(size) {
  const data = await writeSetting(KEY_UI_FONT_SIZE, String(size));
  const ok = await patchHerdrSettings({ ui_font_size: size });
  if (!ok) {
    console.log(`projects-settings: herdr settings.json 写 ui_font_size 失败(store 已记 ${size},重启后仍按旧值)`);
  }
  return data;
}

/**
 * 一条 knownAgents()/shared 缓存记录 → 下拉项;缺 key 或缺可执行 argv 的条目丢弃
 * (与 projects/new-session.js 的 normalizeAgent 同口径:缓存里的旧形状不作数)。
 * @param {unknown} raw
 * @returns {AgentOption | null}
 */
function agentOptionOf(raw) {
  if (!raw || typeof raw !== "object") return null;
  const entry = /** @type {Record<string, unknown>} */ (raw);
  if (typeof entry.key !== "string" || entry.key === "") return null;
  if (!Array.isArray(entry.run) || entry.run.length === 0) return null;
  if (entry.run.some((part) => typeof part !== "string")) return null;
  return {
    key: entry.key,
    name: typeof entry.name === "string" && entry.name !== "" ? entry.name : entry.key,
    installed: entry.installed === true
  };
}

/**
 * @param {unknown} list
 * @returns {AgentOption[]}
 */
function agentOptions(list) {
  const items = Array.isArray(list) ? list : [];
  /** @type {AgentOption[]} */
  const options = [];
  for (const item of items) {
    const option = agentOptionOf(item);
    if (option !== null) options.push(option);
  }
  return options;
}

/**
 * 用途:默认 agent 下拉的候选(决策 4:knownAgents() → shared 缓存 → 只剩「不设默认」)。
 * 怎么用:打开弹窗时加载一次;本文件不写这份缓存(写缓存是 T10 侧栏的事)。
 * 出错时:不抛;knownAgents() 拒绝时用缓存并标 failed(界面据此加一行「无法检测」)。
 * @returns {Promise<{ options: AgentOption[], failed: boolean }>}
 */
export async function loadAgentOptions() {
  try {
    const list = await knownAgents();
    return { options: agentOptions(list), failed: false };
  } catch (error) {
    console.log(`soloport-settings: 无法检测已安装 agent:${String(error)}`);
    return { options: agentOptions(shared(AGENTS_KEY)), failed: true };
  }
}

/**
 * 改默认 agent:先乐观改界面,写失败回滚到写前的值并 toast(契约「失败与退出」)。
 * 怎么用:下拉里点一项时调用;待写的 key 由下拉给,不做 id 映射(五家之外原样存)。
 * 出错时:不抛;失败时 state.product 回到 previous 并写 state.productError。
 * @param {any} state 视图状态(init 里立的那份)
 * @param {string} agentId
 * @param {import("gpui-kit").Context} cx 点击处理器的 Context
 */
function pickAgent(state, agentId, cx) {
  state.agentListOpen = false;
  const previous = state.product.defaultAgentId;
  state.product = withDefaultAgent(state.product, agentId);
  cx.notify();
  cx.spawn(async (acx) => {
    try {
      // 只回写自己这一键:另一控件的乐观值还在途时,不能被整份回包盖回去(评审 M2)
      state.product = withDefaultAgent(state.product, (await saveDefaultAgent(agentId)).defaultAgentId);
      state.productError = null;
    } catch (error) {
      state.product = withDefaultAgent(state.product, previous);
      state.productError = `保存默认 agent 失败:${cliErrorText(error)}`;
      notify({ title: "保存失败", body: cliErrorText(error), level: "error" });
    }
    acx.notify();
  });
}

/**
 * 改「关闭窗口时不再提示」:同 pickAgent —— 乐观写、失败回滚并 toast。
 * @param {any} state
 * @param {boolean} next
 * @param {import("gpui-kit").Context} cx
 */
function pickClosePrompt(state, next, cx) {
  const previous = state.product.closePromptDismissed;
  state.product = withClosePrompt(state.product, next);
  cx.notify();
  cx.spawn(async (acx) => {
    try {
      state.product = withClosePrompt(state.product, (await saveClosePromptDismissed(next)).closePromptDismissed);
      state.productError = null;
    } catch (error) {
      state.product = withClosePrompt(state.product, previous);
      state.productError = `保存「关闭提示」失败:${cliErrorText(error)}`;
      notify({ title: "保存失败", body: cliErrorText(error), level: "error" });
    }
    acx.notify();
  });
}

/**
 * 只改 defaultAgentId 那一键(其余键原样),空串/undefined 表示删键 —— 回滚与乐观都用它,
 * 免得回滚顺手抹掉另一个控件刚写进去的值。
 * @param {ProductSettings} settings
 * @param {string | undefined} agentId
 * @returns {ProductSettings}
 */
export function withDefaultAgent(settings, agentId) {
  const next = { ...settings };
  if (typeof agentId === "string" && agentId !== "") next.defaultAgentId = agentId;
  else delete next.defaultAgentId;
  return next;
}

/**
 * @param {ProductSettings} settings
 * @param {boolean | undefined} dismissed
 * @returns {ProductSettings}
 */
function withClosePrompt(settings, dismissed) {
  const next = { ...settings };
  if (typeof dismissed === "boolean") next.closePromptDismissed = dismissed;
  else delete next.closePromptDismissed;
  return next;
}

/** 界面字号字段的整体写/删(withClosePrompt 同款口径,缺数字时删字段)。 */
function withUiFontSize(settings, size) {
  const next = { ...settings };
  if (typeof size === "number" && Number.isFinite(size)) next.uiFontSize = size;
  else delete next.uiFontSize;
  return next;
}

/**
 * 下拉触发行显示的文案:选中 agent 在候选里就用它的显示名,不在(未安装/缓存缺)就用原 key,
 * 空串即「不设默认」。
 * @param {any} state
 * @returns {string}
 */
function agentLabel(state) {
  const selected = state.product.defaultAgentId ?? NO_DEFAULT_AGENT;
  if (selected === NO_DEFAULT_AGENT) return "不设默认";
  const options = Array.isArray(state.agents) ? state.agents : [];
  const hit = options.find((option) => option.key === selected);
  return hit ? hit.name : selected;
}

/** 下拉展开后的选项列表:第一项恒是「不设默认」,其后按 knownAgents() 的顺序。 */
function agentList(state, t) {
  const selected = state.product.defaultAgentId ?? NO_DEFAULT_AGENT;
  const options = Array.isArray(state.agents) ? state.agents : [];
  /** @type {{ key: string, label: string, installed: boolean }[]} */
  const rows = [{ key: NO_DEFAULT_AGENT, label: "不设默认", installed: true }];
  for (const option of options) rows.push({ key: option.key, label: option.name, installed: option.installed });
  const wrap = v_flex().id("settings-agent-list").w_full().gap(1).p(4).rounded(8)
    .bg(t.canvas).border(1).border_color(t.border)
    .child(v_flex().max_h(148).min_h(0).overflow_y_scrollbar().mode("hover")
      .children(rows.map((row) => h_flex().id(`settings-agent-${row.key === NO_DEFAULT_AGENT ? "none" : row.key}`)
        .h(28).px(6).gap(6).rounded(6).items_center().flex_none()
        .text_size(12.5).text_color(row.installed ? t.foreground : t.dim)
        .hover((style) => style.bg(t.hover))
        .on_click((_event, cx) => pickAgent(state, row.key, cx))
        .child(div().flex_1().min_w(0).truncate().child(row.label))
        .when(row.installed !== true, (el) => el.child(div().text_size(10.5).text_color(t.dim).child("未安装")))
        .when(row.key === selected, (el) => el.child(div().text_size(10.5).text_color(t.accent).child("✓"))))));
  if (state.agents === null) {
    wrap.child(div().px(6).py(4).text_size(11).text_color(t.dim).child("正在检测已安装 agent…"));
  } else if (rows.length === 1) {
    wrap.child(div().px(6).py(4).text_size(11).text_color(t.dim)
      .child("未检测到已安装 agent,只能保持「不设默认」"));
  }
  return wrap;
}

/** 默认 agent 一行:标题 + 触发行(点开/收起列表)。 */
function agentRow(state, t) {
  const block = v_flex().w_full().gap(6)
    .child(div().text_size(12).text_color(t.muted).child("默认 agent"))
    .child(h_flex().id("settings-default-agent").h(32).px(10).gap(6).rounded(8).items_center()
      .border(1).border_color(state.agentListOpen ? t.accent : t.input)
      .bg(t.raised).text_size(12.5).text_color(t.foreground).cursor_pointer()
      .hover((style) => style.bg(t.hover))
      .on_click((_event, cx) => {
        state.agentListOpen = !state.agentListOpen;
        cx.notify();
      })
      .child(div().flex_1().min_w(0).truncate().child(agentLabel(state)))
      .child(div().text_size(11).text_color(t.dim).child(state.agentListOpen ? "▴" : "▾")));
  if (state.agentListOpen) block.child(agentList(state, t));
  return block;
}

/** 开关里的胶囊轨道:开=强调色底、关=输入框描边色底,视觉与出厂 mod 的自绘开关同款。 */
function switchTrack(t, on) {
  return h_flex().w(34).h(18).flex_none().rounded_full().p(2).bg(on ? t.accent : t.input)
    .when(on, (el) => el.justify_end())
    .child(div().size(14).rounded_full().bg(on ? t.accent_foreground : t.muted));
}

/** 「关闭窗口时不再提示」一行:点击整行即翻转(等价于开关本身,点击目标更大)。 */
function closePromptRow(state, t) {
  const on = state.product.closePromptDismissed === true;
  return h_flex().id("settings-close-prompt").h(32).px(10).gap(8).rounded(8).items_center()
    .bg(t.raised).cursor_pointer()
    .hover((style) => style.bg(t.hover))
    .on_click((_event, cx) => pickClosePrompt(state, !on, cx))
    .child(div().flex_1().min_w(0).text_size(12.5).text_color(t.foreground).child("关闭窗口时不再提示"))
    .child(switchTrack(t, on));
}

/**
 * 用途:界面字号的 ± 处理:乐观更新界面 → CLI 保存 → 转写 herdr settings.json。
 * 怎么用:numberRow 的按钮回调;step 是 ± 步进(0.5);值夹在 10..24。
 * 出错时:CLI 失败回滚界面值 + 弹窗错误行 + toast;herdr 转写失败只警告不回滚(store 是真值)。
 * @param {any} state
 * @param {number} step
 * @param {import("gpui-kit").Context} cx
 */
function pickUiFontSize(state, step, cx) {
  const current = typeof state.product.uiFontSize === "number"
    ? state.product.uiFontSize
    : 13; // herdr 默认 13:store 没记时按当前实际生效值算
  const next = Math.min(UI_FONT_SIZE_MAX, Math.max(UI_FONT_SIZE_MIN, Math.round((current + step) * 2) / 2));
  if (next === current) return;
  const previous = state.product.uiFontSize;
  state.product = withUiFontSize(state.product, next);
  state.productError = null;
  cx.notify();
  cx.spawn(async (acx) => {
    try {
      state.product = withUiFontSize(state.product, (await saveUiFontSize(next)).uiFontSize);
    } catch (error) {
      state.product = withUiFontSize(state.product, previous);
      state.productError = `保存「界面字号」失败:${cliErrorText(error)}`;
      notify({ title: "保存失败", body: cliErrorText(error), level: "error" });
    }
    acx.notify();
  });
}

/**
 * 用途:界面字号一行:标签 + [−] 值 [+](± 0.5,重启应用生效)。
 * 怎么用:renderProductSettings 组装;按钮停传播,不夺终端焦点。
 * @param {any} state
 * @param {any} t 主题 palette
 * @returns {any}
 */
function uiFontSizeRow(state, t) {
  const stop = (_e, ecx) => ecx.stop_propagation();
  const button = (id, label, step) => div().id(`settings-uifont-${id}`).w(28).h(26).flex_none()
    .rounded(6).flex().items_center().justify_center()
    .bg(t.input).text_size(13).text_color(t.muted).cursor_pointer()
    .hover((style) => style.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", stop)
    .on_click((_e, cx) => pickUiFontSize(state, step, cx))
    .child(label);
  const value = typeof state.product.uiFontSize === "number" ? state.product.uiFontSize : 13;
  return h_flex().id("settings-ui-font-size").h(32).px(10).gap(8).rounded(8).items_center()
    .bg(t.raised)
    .child(div().flex_1().min_w(0).text_size(12.5).text_color(t.foreground).child("界面字号(重启生效)"))
    .child(button("minus", "−", -0.5))
    .child(h_flex().w(40).justify_center().flex_none()
      .child(div().text_size(12).text_color(t.muted).child(String(value))))
    .child(button("plus", "+", 0.5));
}

/**
 * 用途:渲染产品设置区(两个控件 + 错误行),契约「生产:ProductSettings」在界面上的落点。
 * 怎么用:main.js 的 render 调用;state 就是视图实例的那份状态
 * ({ product, productError, agents, agentsFailed, agentListOpen }),处理器用事件自带的 cx。
 * 出错时:不抛;product 还没读回时只渲染一行「正在读取」。
 * @param {any} state
 * @returns {any} 产品设置区的元素
 */
export function renderProductSettings(state) {
  const t = palette();
  const wrap = v_flex().id("settings-product").w_full().gap(6)
    .child(div().pt(10).pb(2).text_size(11.5).font_medium().text_color(t.dim).child("产品设置"));
  if (!state.product) {
    return wrap.child(div().text_size(11.5).text_color(t.dim).child("正在读取产品设置…"));
  }
  wrap.child(agentRow(state, t)).child(closePromptRow(state, t)).child(uiFontSizeRow(state, t));
  if (state.agentsFailed === true && Array.isArray(state.agents) && state.agents.length > 0) {
    wrap.child(div().text_size(11).text_color(t.dim).child("无法检测已安装 agent:列表取自上次缓存"));
  }
  if (typeof state.productError === "string" && state.productError !== "") {
    wrap.child(div().text_size(11.5).text_color(t.blocked).child(state.productError));
  }
  return wrap;
}
