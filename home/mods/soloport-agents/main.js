// T15 Agents 区:把 herdr 的 agent 列表重画成状态四组(需要你 / 已完成 / 进行中 / 空闲),
// 状态点叠在图标右下角,侧栏窄于 RAIL_PX(160px)时只留图标 + 点 + 一个「»」展开。
// 数据来自 agents()(组)与 terminals()(helpers 子行:parent 指向父 agent 的活终端);
// 排序按契约不变量 blocked 4 > done 3 > working 2 > idle 1,再按 seq 倒序,每次 render 调一次
// setAgentOrder(排序后的 address 列表),让 agent.next / agent.prev / agent.select 跟着这张表走。
//
// 折叠态(spec「共享键」表):groups 与 helpers 两半都写 shared(COLLAPSED_KEY = "agents.collapsed"),
// 形状 { groups: Record<string, boolean>, helpers: Record<string, boolean> };写之前整表读-改-写,
// 合并别人写的另一半,不覆盖。mod 不自己存 JSON、不用 localStorage。
// helpers 的缺省折叠态取 layoutOptions().helpers(出厂 mods/sheet-side 的同名选项);有 blocked 的
// 助手强制展开(出厂 forced)。
//
// 移植来源:herdr 出厂 mods/sheet-side/agents.js 的 sections / rows 分组与 rail(MIT),
// 侧栏宽度探测照 home/mods/projects/layout.js 的口径自带一份(herdr 不支持跨 mod 导入)。
// 出厂 mod 的置顶(pinned,靠 hc label)与相对时长(age,需要每秒重渲)不在 T15 契约,未移植。
// mod 纪律:不持有 cx、不注册 timer、不用 setTimeout、无顶层 await、run() 恒返回 null、不引 npm;
// import 只有 gpui-kit / gpui-base / herdr 与自身相对路径。
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, focused, layout, layoutOptions, run, setAgentOrder, setShared, shared, terminals, theme } from "herdr";
import { renderAgentRow, renderHelperRow } from "./row.js";

/** @typedef {import("./row.js").AgentRowView} AgentRowView */
/** @typedef {import("./row.js").HelperRowView} HelperRowView */

export const RAIL_PX = 160;              // 侧栏窄于此值切图标列(brief 第 7 节 I2 第 18 条)
export const COLLAPSED_KEY = "agents.collapsed"; // 折叠态共享键(契约常量)
const DEFAULT_SIDEBAR_PX = 268;          // layout() 取不到 sidebar 节点时按出厂初值计(同 T9 口径)
const MAX_DEPTH = 32;                    // 布局树防御深度:异常嵌套不再递归
const MAX_HELPER_DEPTH = 4;              // 子 agent 树防御深度:异常 parent 链不再递归
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 }; // 契约不变量:排序权重

/** 状态分组(顺序即权重倒序;id 进 shared 的 groups 半边,label 是全中文文案)。 */
const SECTIONS = [
  { id: "blocked", label: "需要你" },
  { id: "done", label: "已完成" },
  { id: "working", label: "进行中" },
  { id: "idle", label: "空闲" }
];

/** 主题 token 是 Record<string,string>,gpui 侧要 Color:一处断言收口(同 rename-dialog.js 的 palette())。 */
function palette() {
  return /** @type {Record<string, any>} */ (theme());
}

/** 只认非空字符串;其余(null / undefined / 数字)读作 null。 */
function text(value) {
  return typeof value === "string" && value !== "" ? value : null;
}

/** 行状态只认四态;别的值(含 null)按 idle 兜底,不猜。 */
function stateOf(value) {
  return value === "working" || value === "blocked" || value === "done" || value === "idle" ? value : "idle";
}

/** 终端(子 agent)的状态是「plain word」:error 记 blocked、done 记 idle(出厂 subRow 同款),其余四态原样。 */
function helperStateOf(value) {
  if (value === "error") return "blocked";
  if (value === "done") return "idle";
  return value === "working" || value === "blocked" || value === "idle" ? value : null;
}

// 标题开头的转圈符号 / emoji 等装饰(出厂 clean 的裁剪版:保留字母、数字与开括号)。
const DECORATION = /^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u;
const DIGITS_ONLY = /^\d+$/;

/** 行标题:面板名 → tab 名 → 活标题 → 程序名 → 地址;纯数字的 tab 名退回程序名(出厂同款规则)。 */
function titleOf(a) {
  const programName = text(a.program && a.program.name);
  const live = (text(a.title) ?? "").replace(DECORATION, "").trim();
  const label = text(a.pane_name) ?? text(a.tab_name) ?? text(live) ?? programName ?? text(a.address) ?? "";
  return DIGITS_ONLY.test(label) ? programName ?? label : label;
}

/**
 * 行内路由事实:pane 用于聚焦、seq 用于组内倒序;不属于视图模型形状(AgentRowView 不动)。
 * @typedef {AgentRowView & { pane: string, seq: number }} AgentEntry
 */

/** 把一条 AgentInfo 折成行(契约 AgentRowView 八个字段 + 两个路由事实)。 */
function rowOf(a) {
  const address = typeof a.address === "string" ? a.address : "";
  return {
    address,
    title: titleOf(a),
    programName: text(a.program && a.program.name) ?? "",
    icon: text(a.program && a.program.icon),
    tint: Boolean(a.program && a.program.tint === true),
    status: stateOf(a.status),
    focused: a.focused === true,
    machine: address.includes("/") ? address.split("/")[0] : null,
    pane: typeof a.pane === "string" ? a.pane : "",
    seq: typeof a.seq === "number" ? a.seq : 0
  };
}

/** 按 parent 收 live 子终端(出厂 rows() 的 families;非 live 与无 parent 的不进树)。 */
function helperFamilies(all) {
  const families = new Map();
  for (const k of all) {
    if (!k || typeof k.address !== "string" || k.address === "") continue;
    const parent = text(k.parent);
    if (parent === null || k.state !== "live") continue;
    const list = families.get(parent);
    if (list) list.push(k);
    else families.set(parent, [k]);
  }
  return families;
}

/** 子行标题:名字 → 模板 → 程序名 → 地址(出厂 subRow 同款)。 */
function helperTitle(k) {
  return text(k.name) ?? text(k.template) ?? text(k.program && k.program.name) ?? text(k.address) ?? "";
}

/**
 * 用途:把一棵 helpers 子树摊平成带树线的行(照出厂 tree() 的 lead 数组)。
 * 怎么用:main.js 逐条顶级 agent 调一次;深度上限与 seen 表防 parent 链成环。
 * 出错时:不抛;缺字段的终端按空标题、无图标渲染。
 * @param {string} parent
 * @param {string[]} lead
 * @param {Map<string, any[]>} families
 * @param {Map<string, string>} listed address → agents() 的四态
 * @param {Set<string>} seen
 * @param {number} depth
 * @returns {HelperRowView[]}
 */
function helperTree(parent, lead, families, listed, seen, depth) {
  const members = families.get(parent) ?? [];
  const out = [];
  members.forEach((k, index) => {
    if (depth > MAX_HELPER_DEPTH || seen.has(k.address)) return;
    seen.add(k.address);
    const last = index === members.length - 1;
    const listedStatus = listed.get(k.address);
    out.push({
      address: k.address,
      title: helperTitle(k),
      icon: text(k.program && k.program.icon),
      tint: Boolean(k.program && k.program.tint === true),
      status: listedStatus !== undefined ? listedStatus : helperStateOf(k.status),
      lines: [...lead, last ? "└" : "├"],
      listed: listedStatus !== undefined,
      selected: false
    });
    out.push(...helperTree(k.address, [...lead, last ? "" : "│"], families, listed, seen, depth + 1));
  });
  return out;
}

/** 行的组状态:自身状态与全体 helpers 的最高权重(blocked 的助手把父行抬进「需要你」)。 */
function effectiveState(row, kids) {
  let best = row.status;
  for (const kid of kids) {
    // 助手自己也是 agent 且已完成时按 idle 计(出厂 rows() 的降级):父行不该因为助手跑完就被抬进「已完成」
    const weight = kid.status === "done" ? RANK.idle : RANK[kid.status];
    if (kid.status !== null && weight > RANK[best]) best = kid.status;
  }
  return best;
}

/** 读折叠表:形状 { groups, helpers };缺失或垃圾值按空表,不抛。 */
function collapsedState() {
  const value = shared(COLLAPSED_KEY);
  /** @type {any} */
  const table = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  return {
    groups: table.groups && typeof table.groups === "object" && !Array.isArray(table.groups) ? table.groups : {},
    helpers: table.helpers && typeof table.helpers === "object" && !Array.isArray(table.helpers) ? table.helpers : {}
  };
}

/**
 * 用途:写折叠态的一半(groups 或 helpers),另一半原样带上。
 * 怎么用:折叠写 true、展开写 false(始终落布尔,不删键);setShared 让所有副本重渲(多窗口同观感)。
 * 出错时:不抛;旧值不是对象时按空表重建。
 * @param {"groups" | "helpers"} half
 * @param {string} key
 * @param {boolean} folded
 */
function writeCollapsed(half, key, folded) {
  const current = collapsedState();
  const groups = { ...current.groups };
  const helpers = { ...current.helpers };
  const target = half === "groups" ? groups : helpers;
  // 始终落布尔:展开写 false 而不是删键 —— 删键会让「布局默认折叠」重新生效,点了等于没点
  // (出厂 sheet-side 也是始终写显式布尔:Your own folds are kept.)
  target[key] = folded;
  setShared(COLLAPSED_KEY, { groups, helpers });
}

/** helpers 是否收起:有显式选择就听它,否则听布局选项 layoutOptions().helpers。 */
function helperFolded(folded, address, byDefault) {
  const choice = folded.helpers[address];
  return typeof choice === "boolean" ? choice : byDefault;
}

/** 深度优先找 id 命中的布局节点(layout() 是 unknown:逐层只认普通对象与数组)。 */
function findNode(node, id) {
  let found = null;
  const visit = (value, depth) => {
    if (found !== null || depth > MAX_DEPTH) return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    if (!value || typeof value !== "object") return;
    if (value.id === id) {
      found = value;
      return;
    }
    for (const child of Object.values(value)) {
      if (child !== null && typeof child === "object") visit(child, depth + 1);
    }
  };
  visit(node, 0);
  return found;
}

/**
 * 用途:侧栏当前宽度(逻辑 px)。
 * 怎么用:每次 render 重读 layout()(不缓存:窗口缩放后下一帧自动跟随);取不到 sidebar 节点
 * 或 size.px 不是有限数值时按 DEFAULT_SIDEBAR_PX(268)计。
 * 出错时:不抛;root 缺省时自行读 layout()。
 * @param {unknown} [root]
 */
export function sidebarWidth(root) {
  const tree = root === undefined ? layout() : root;
  const node = findNode(tree, "sidebar");
  const px = node && typeof node.size === "object" && node.size !== null ? node.size.px : undefined;
  return typeof px === "number" && Number.isFinite(px) ? px : DEFAULT_SIDEBAR_PX;
}

/** 分组头:中文组名 + 条数 + 文本折叠箭头;点击写 shared 的 groups 半边。 */
function sectionHeader(t, section, count, open) {
  const tone = section.id === "idle" ? t.muted : t[section.id] ?? t.dim;
  return h_flex().id(`agents-section-${section.id}`).mt(4).h(26).px(8).gap(6).rounded(7).flex_none()
    .items_center().text_size(11.5).text_color(tone)
    .hover((s) => s.bg(t.hover)).cursor_pointer()
    .tooltip(open ? `收起「${section.label}」` : `展开「${section.label}」`)
    .on_click((_event, cx) => {
      writeCollapsed("groups", section.id, open);
      cx.notify();
    })
    .child(div().font_medium().truncate().child(section.label))
    .child(div().text_color(t.dim).child(String(count)))
    .child(div().flex_1())
    .child(div().text_size(11).text_color(t.dim).child(open ? "▾" : "▸"));
}

/**
 * helpers 折叠按钮:文本字形 ▸ / ▾(不新增 svg 资产)+ 折叠时的条数。
 * 有 blocked 的助手时 forced:颜色取 blocked、不响应点击、tooltip 说明(出厂 forced 同款)。
 * 按钮追加在行尾(renderAgentRow 返回的元素上再 child 一个),点击 stop_propagation 不误触发聚焦。
 */
function helperToggle(t, address, count, closed, forced) {
  const button = h_flex().id(`agents-helpers-${address}`).h(18).px(4).gap(2).flex_none()
    .items_center().rounded(4).text_size(11.5).text_color(forced ? t.blocked : t.dim);
  if (forced) {
    button.tooltip("有助手需要你,已强制展开");
  } else {
    button.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(closed ? "展开助手" : "收起助手")
      .on_click((_event, cx) => {
        cx.stop_propagation();
        writeCollapsed("helpers", address, !closed);
        cx.notify();
      });
  }
  button.child(closed ? "▸" : "▾");
  if (closed) button.child(String(count));
  return button;
}

/** rail 底部的「»」:把侧栏拉回默认宽度(出厂 sidebar.js 的展开口径)。 */
function expandButton(t) {
  return h_flex().h(28).flex_none().items_center().justify_center()
    .child(div().id("agents-expand").text_size(13).text_color(t.dim).cursor_pointer()
      .hover((s) => s.text_color(t.foreground))
      .tooltip("展开侧栏")
      .on_click(() => {
        run("layout.resize", { id: "sidebar", px: DEFAULT_SIDEBAR_PX });
      })
      .child("»"));
}

/** rail 形态:只有图标与状态点,底部一个展开入口(无文字位)。 */
function railArea(t, items) {
  return v_flex().size_full().min_h(0).px(4).pt(2)
    .child(v_flex().id("agents-rail").flex_1().min_h(0).gap(2)
      .overflow_y_scrollbar().mode("hover")
      .children(items.map((item) => renderAgentRow(item.row, { rail: true }))))
    .child(expandButton(t));
}

/** 空态:agent 上报状态后才出现在这里(中文一行);rail 无文字位,只留展开入口。 */
function emptyArea(t, rail) {
  const wrap = v_flex().size_full().min_h(0);
  if (rail) return wrap.child(div().flex_1()).child(expandButton(t));
  return wrap.child(div().px(16).pt(8).text_size(11.5).line_height("17px").text_color(t.dim)
    .tooltip("旧版本或跑在 tmux 里的 agent 可能不上报状态")
    .child("agent 上报状态后才会出现在这里"));
}

/**
 * 用途:渲染整个 Agents 区(spec 模块契约 agents.renderAgents):分组 + 折叠 + rail。
 * 怎么用:本文件 View.render 每次调用;数据来自 agents()/terminals(),排序用 setAgentOrder(),
 * 折叠态读写 shared(COLLAPSED_KEY);opts.rail 为真走图标列。
 * 出错时:不抛;空列表渲染一行中文说明,rail 下只有「»」。
 * @param {{ rail: boolean }} opts
 */
export function renderAgents(opts) {
  const t = palette();
  const rail = Boolean(opts && opts.rail);
  const live = agents();
  const list = Array.isArray(live) ? live : [];
  if (list.length === 0) return emptyArea(t, rail);

  /** @type {AgentEntry[]} */
  const rows = [];
  for (const a of list) {
    const row = rowOf(a);
    if (row.address !== "") rows.push(row);
  }
  /** @type {Map<string, string>} */
  const listed = new Map(rows.map((row) => [row.address, row.status]));
  const families = helperFamilies(terminals());
  const focus = focused();
  const shown = text(focus && focus.agent);
  /** @type {Map<string, HelperRowView[]>} */
  const helperRows = new Map();
  /** @type {Set<string>} */
  const nested = new Set();
  for (const row of rows) {
    // seen 预先放入自己:自指(parent === 自己)不会把这条 agent 从顶级列表里滤掉;
    // A↔B 互指这种病态链靠 MAX_HELPER_DEPTH 截断,不保证两行都留在顶级(出厂蓝本连环保护都没有)
    const kids = helperTree(row.address, [], families, listed, new Set([row.address]), 0)
      .map((kid) => ({ ...kid, selected: shown !== null && kid.address === shown }));
    helperRows.set(row.address, kids);
    for (const kid of kids) nested.add(kid.address);
  }

  // 顶级行:rail 全显示(图标列本身是压缩形态);展开态把「已作为别人助手」的行留给父行显示。
  const top = rail ? rows : rows.filter((row) => !nested.has(row.address));
  const items = top.map((row) => ({ row, state: effectiveState(row, helperRows.get(row.address) ?? []) }));
  items.sort((a, b) => RANK[b.state] - RANK[a.state] || b.row.seq - a.row.seq);
  setAgentOrder(items.map((item) => item.row.address));

  if (rail) return railArea(t, items);

  const folded = collapsedState();
  const byDefault = layoutOptions().helpers === "folded";
  const children = /** @type {any[]} */ ([]);
  const groups = /** @type {{ id: string, items: typeof items }[]} */ ([]);
  for (const item of items) {
    const last = groups[groups.length - 1];
    if (last && last.id === item.state) last.items.push(item);
    else groups.push({ id: item.state, items: [item] });
  }
  for (const group of groups) {
    const section = SECTIONS.find((entry) => entry.id === group.id) ?? SECTIONS[3];
    const open = folded.groups[group.id] !== true;
    children.push(sectionHeader(t, section, group.items.length, open));
    if (!open) continue;
    for (const item of group.items) {
      const kids = helperRows.get(item.row.address) ?? [];
      const forced = kids.some((kid) => kid.status === "blocked");
      const closed = !forced && helperFolded(folded, item.row.address, byDefault);
      const row = renderAgentRow(item.row, { rail: false });
      if (kids.length > 0) row.child(helperToggle(t, item.row.address, kids.length, closed, forced));
      children.push(row);
      if (!closed) for (const kid of kids) children.push(renderHelperRow(item.row.address, kid));
    }
  }

  return v_flex().size_full().min_h(0)
    .child(v_flex().id("agents-scroll").flex_1().min_h(0).px(8).pt(2)
      .overflow_y_scrollbar().mode("hover")
      .children(children));
}

/** 布局块入口:每次 render 重读 layout() 判 rail(不缓存,缩放后下一帧跟随)。 */
export default class AgentsArea extends View {
  render() {
    return renderAgents({ rail: sidebarWidth(layout()) < RAIL_PX });
  }
}
