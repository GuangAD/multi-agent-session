// 行渲染(T9):项目行与会话行(spec 模块契约 projects.renderTree 的「单行」生产面,
// 给 T10 行内锚点与 T12 右键菜单扩展)。常量逐字照 tasks/T9.md 数据结构节;
// 折叠/展开只读 shared、点击时 setShared(契约 renderProject 注释)——两个键互相独立
// (projects.collapsed = 项目收起,projects.expanded = 超 8 条的「显示更多」展开),
// 重启保持由 herdr 对 shared 的持久化负责,本任务不写任何文件。
// 身份纪律:行的分组/标题/分支全部来自 model.view(T8);本文件不读 panes()/spaces()/terminals()
// 承担身份,opts 只收 main.js 算好的展示性读数(强调条、状态未上报集合、悬停锚点状态)。
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { shared, setShared, theme } from "herdr";
import { agentIcon, statusDot } from "./icons.js";
import { openAgentMenu } from "./new-session.js";
import { openSessionById } from "./open.js";
import { openProjectMenu, openSessionMenu } from "./menus.js";

// —— 视觉常量(逐字契约 tasks/T9.md 数据结构节)——
export const ROW_H = 32;               // 项目行高
export const AVATAR_PX = 18;           // 项目首字母方块
export const NAME_SIZE = 13;           // 项目名与会话标题
export const NAME_WEIGHT = 600;        // 项目名与会话标题字重
export const PROJECT_GAP = 6;          // 项目之间
export const COLLAPSED_H = 28;         // 项目区收起后的标题行
export const STALE_REPORT_MS = 10_000; // 起会话后多久仍无状态上报就提示「状态未上报」
// 会话行两行文字(12.5px 标题 + 9.5px 分支)的容纳高度;契约只钉项目行(ROW_H/COLLAPSED_H),
// 会话行按内容自取,D4「图标垂直居中于两行文字」。40px = 设计稿 layout-mockup.html .srow 高度。
export const SESSION_ROW_H = 40;
/** 会话标题 / 分支字号与 working 提亮色:取自 D4 设计稿(3 个 html 的 .stitle/.sbranchline/.srow.working)。 */
export const SESSION_TITLE_SIZE = 12.5;
export const SESSION_BRANCH_SIZE = 9.5;
export const WORKING_TITLE_COLOR = "#cfd2d6";
export const MORE_LIMIT = 8;           // 每项目默认显示的会话条数,超出「显示更多(N)」
// working spinner(T22 用户要求恢复 D4 设计稿的 braille 帧):10 帧 / 80ms,与旧 Electron SessionRow 同形。
export const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
export const SPINNER_FRAME_MS = 80;
/** 当前帧与循环守卫:模块级 —— 所有 projects 副本共享同一帧;只有布局副本起循环。 */
let spinnerFrame = 0;
let spinnerLoopStarted = false;

/**
 * 怎么用:仅布局副本的 init 调一次(cx.timer 必须在 init 注册);弹层副本不调。
 * 出错时:不抛;rows 形状不对按「无 working」处理。
 * @param {import("gpui-kit").Context} cx 布局副本 init 的 Context
 * @param {{rows?: {sessions?: Map<string, object[]>} | null}} view 布局副本视图(闭包读它的 rows)
 */
export function startSpinnerLoop(cx, view) {
  if (spinnerLoopStarted) return;
  spinnerLoopStarted = true;
  cx.timer.every(SPINNER_FRAME_MS, (acx) => {
    const rows = view && view.rows ? view.rows : null;
    let working = false;
    if (rows && rows.sessions instanceof Map) {
      for (const list of rows.sessions.values()) {
        if (Array.isArray(list) && list.some((row) => row && row.status === "working")) {
          working = true;
          break;
        }
      }
    }
    if (!working) return;
    spinnerFrame += 1;
    acx.notify();
  });
}

// —— 共享键(spec.md「共享键」;键名字面即契约)——
export const COLLAPSED_KEY = "projects.collapsed";
export const EXPANDED_KEY = "projects.expanded";

/** 读一个 Record<string, boolean> 形状的共享键;缺失或垃圾值按空表,不抛。 */
function sharedMap(key) {
  const value = shared(key);
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

/** 项目是否收起(折叠态键 projects.collapsed[projectId] === true)。 */
export function isCollapsed(projectId) {
  return sharedMap(COLLAPSED_KEY)[projectId] === true;
}

/** 「显示更多」是否展开(展开态键 projects.expanded[projectId] === true)。 */
export function isExpanded(projectId) {
  return sharedMap(EXPANDED_KEY)[projectId] === true;
}

/** 收起/展开一个项目:整表读-改-写,setShared 让所有副本同步重渲(多窗口同观感)。 */
export function setCollapsed(projectId, collapsed) {
  const next = { ...sharedMap(COLLAPSED_KEY) };
  if (collapsed) next[projectId] = true;
  else delete next[projectId];
  setShared(COLLAPSED_KEY, next);
}

/** 展开/收起「显示更多」:同上,独立键。 */
export function setExpanded(projectId, expanded) {
  const next = { ...sharedMap(EXPANDED_KEY) };
  if (expanded) next[projectId] = true;
  else delete next[projectId];
  setShared(EXPANDED_KEY, next);
}

/**
 * 用途:「状态未上报」判定(契约完成标准 4):起会话超过 STALE_REPORT_MS 仍是
 * 「活 + 有 agent + 无 status」的行进 stale 集合(status 非 null 即已上报,提示即消失)。
 * 怎么用:main.js 每次 render(即 T8 泵的采样节奏,泵每秒 notify)传 now;seen 由视图实例持有,
 * 记每行首见时刻并清掉不再满足条件的行,不积压。不新增定时器(执行纪律 4)。
 * 出错时:sessions 不是 Map / 行缺字段按不满足处理,不抛。
 */
export function staleSessionIds(sessions, seen, now) {
  const stale = new Set();
  const watching = new Set();
  const buckets = sessions instanceof Map ? sessions.values() : [];
  for (const rows of buckets) {
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!row || row.state !== "live" || row.agentId === null || row.status !== null) continue;
      watching.add(row.id);
      const first = typeof seen.get(row.id) === "number" ? seen.get(row.id) : undefined;
      if (first === undefined) {
        seen.set(row.id, now);
        continue;
      }
      if (now - first >= STALE_REPORT_MS) stale.add(row.id);
    }
  }
  for (const id of [...seen.keys()]) {
    if (!watching.has(id)) seen.delete(id);
  }
  return stale;
}

// —— 项目首字母方块 ——
// 字色可读性写法移植自出厂 mods/sheet-side/spaces.js 的 letterMark/luminance(MIT);
// Why:主题 ansi 色在浅色主题下偏淡,按背景亮度选深字或白字,出厂侧已验证同一经验。
const LETTER_INK_DARK = "#1b1b1b";

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** 首字母方块:空间色(主题 ansi 名)打底,首字形大写;缺名给「?」。 */
export function letterAvatar(name, color, t, size) {
  const bg = typeof color === "string" && typeof t[color] === "string" ? t[color] : t.accent;
  const pale = /^#[0-9a-f]{6}$/i.test(bg) && luminance(bg) > 0.18;
  const letter = [...String(name ?? "")][0]?.toUpperCase() ?? "?";
  return h_flex().size(size).flex_none().rounded(5).bg(bg)
    .items_center().justify_center().text_size(size * 0.6).font_weight(NAME_WEIGHT)
    .text_color(pale ? LETTER_INK_DARK : "#ffffff")
    .child(letter);
}

/** 折叠指示箭头(出厂 chevron 资产,跨 mod 按路径引用与 sheet-side 同款)。 */
function chevron(open, t) {
  return svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`)
    .size(12).flex_none().text_color(t.dim);
}

/**
 * 行内锚点:悬停出现的「+」与「⋯」。「+」在 T10 接新建会话菜单(action 由调用方给);
 * 「⋯」在 T12 接项目右键菜单(与行右键同一张表)。点击一律 stop_propagation,防误触整行的折叠/切会话。
 */
function rowAnchor(kind, id, glyph, label, t, action) {
  return div().id(`${kind}-${id}`).flex_none().px(3).rounded(4).text_size(13)
    .text_color(t.dim).cursor_pointer()
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .tooltip(label)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation();
      if (typeof action === "function") action(cx);
    })
    .child(glyph);
}

/**
 * 用途:渲染项目标题行(单行;T10 的「+」/「⋯」锚点落在这里)。
 * 怎么用:纯渲染;折叠只读 shared,点击标题行 setCollapsed(仅折叠,不切会话,契约完成标准 3);
 * 右键与「⋯」都打开 T12 的项目菜单(同一张条目表,menus.js)。
 * 出错时:不抛;name/color/count/status 缺字段全部有兜底。
 * 视觉(契约完成标准 1/5、D4):行高 ROW_H、收起后 COLLAPSED_H;18px 空间色首字母方块;
 * 名称 13px/600;含当前会话的项目左侧 2px 强调条;项目行不显示分支;收起时显示会话数与聚合状态点。
 */
export function renderProjectRow(cx, p, state, t) {
  const opts = state && typeof state === "object" ? state : {};
  const collapsed = opts.collapsed === true;
  const hover = opts.hover && typeof opts.hover === "object" ? opts.hover : {};
  const hovered = hover.project === p.id;
  const name = String(p.name ?? "");
  return h_flex().id(`project-${p.id}`)
    .relative().h(collapsed ? COLLAPSED_H : ROW_H).px(8).gap(8)
    .items_center().rounded(6).cursor_pointer()
    .when(opts.focused === true, (el) => el.child(
      div().absolute().left(0).top(0).bottom(0).w(2).bg(t.accent)
    ))
    .hover((s) => s.bg(t.hover))
    .on_hover((over, notify) => {
      const next = over ? p.id : null;
      if (hover.project === next) return;
      hover.project = next;
      notify();
    })
    .on_mouse_down("right", (_event, cx) => {
      cx.stop_propagation();
      openProjectMenu(p.id);
    })
    .on_click(() => setCollapsed(p.id, !collapsed))
    .tooltip(collapsed ? `${name}(${p.count ?? 0})` : name)
    .child(chevron(!collapsed, t))
    .child(letterAvatar(name, p.color, t, AVATAR_PX))
    .child(div().flex_1().min_w(0).truncate()
      .text_size(NAME_SIZE).font_weight(NAME_WEIGHT)
      .text_color(t.foreground)
      .child(name))
    .when(hovered && !collapsed, (el) => el
      .child(rowAnchor("project-new", p.id, "+", "新建会话", t, () =>
        // 行模型(ProjectRow)没有项目路径:path 留空,菜单自己经 project list 补
        openAgentMenu({ projectId: p.id, path: "" })))
      .child(rowAnchor("project-more", p.id, "⋯", "更多", t, () =>
        openProjectMenu(p.id))))
    .when(collapsed, (el) => el
      .child(div().flex_none().text_size(11.5).text_color(t.dim)
        .child(String(p.count ?? 0)))
      .when(p.status !== null && p.status !== undefined, (el2) => el2.child(
        statusDot(t, p.status, 7)
      )));
}

/**
 * 用途:渲染会话行(单行;T11 的点击接续接已接、T12 的右键落点)。
 * 怎么用:纯渲染;点击走 open.js 的 openSessionById(T11),右键打开 T12 的会话菜单(menus.js);
 * 行内不读记录;stale 由调用方算好经 opts.stale 传入。
 * 出错时:不抛;title/branch 缺字段按空串。
 * 视觉(契约完成标准 2/5、D4):品牌图标 + 图标右下角状态点;上行标题 13px/600、下行分支
 * (worktree 前缀「⑂」);working 标题提亮为 theme().foreground,无转圈动画;
 * 起会话超 10 秒无状态上报 → 行内「状态未上报」小字(不自动重拉、不弹窗)。
 */
export function renderSessionRow(cx, row, opts, t) {
  const safe = row && typeof row === "object" ? row : {};
  const state = opts && typeof opts === "object" ? opts : {};
  const stale = state.stale === true;
  // 当前会话高亮(2026-12-07 用户要求):聚焦终端绑定的活记录行,常驻 t.selected 底 + 前景色标题。
  const focused = state.focused === true;
  const exited = safe.state === "exited";
  const title = String(safe.title ?? "");
  const branch = typeof safe.branch === "string" ? safe.branch : "";
  const tail = `${safe.worktree === true ? "⑂" : ""}${branch}`;
  // 标题色阶(2026-12-07 用户裁决:普通会话标题提亮):聚焦/working 用 foreground,
  // 普通会话不再用 muted(主题下常是 #7d8590 灰,偏暗),退一档用 dim 与 foreground 之间
  // 没有现成 token,直接取 foreground —— 侧栏文字本就该跟终端正文同级亮度;已退出仍 dim。
  const titleColor = focused || safe.status === "working"
    ? t.foreground
    : exited ? t.dim : t.foreground;
  return h_flex().id(`session-${safe.id}`)
    .h(SESSION_ROW_H).pl(26).pr(8).gap(8).items_center().rounded(6).cursor_pointer()
    .when(focused, (el) => el.bg(t.selected))
    .hover((s) => s.bg(focused ? t.selected : t.hover))
    .on_mouse_down("right", (_event, cx) => {
      // T12 会话菜单:右键与左键互不干扰(右键不开终端),先挡住冒泡再弹层
      cx.stop_propagation();
      openSessionMenu({ id: safe.id, title });
    })
    .on_click((_event, cx) => {
      // T11 接续接:活会话只聚焦,否则起终端续接并认领原记录(open.js)。任务经 cx.spawn 起,
      // 点击本身不等待;同一记录连点不额外加锁,靠观测器下一轮对账收敛。
      cx.spawn(async (acx) => {
        await openSessionById(safe.id, acx);
      });
    })
    .tooltip(exited ? `${title}(已退出)` : title)
    .child(h_flex().w(18).flex_none().justify_center()
      .child(div().relative().flex_none()
        .child(agentIcon(safe, 16, t))
        .when(safe.status !== null && safe.status !== undefined, (el) => el.child(
          statusDot(t, safe.status, 6).absolute().right(-2).bottom(-2)
        ))))
    .when(safe.status === "working", (el) => el.child(
      // working spinner(2026-12-07 用户要求恢复):braille 点阵逐帧(D4 设计稿的 .spin;帧循环
      // 由 startSpinnerLoop 驱动,布局副本 init 启动,有 working 会话才推帧)。
      div().w(17).flex_none().text_size(13).text_color(t.working)
        .child(SPINNER_FRAMES[spinnerFrame % SPINNER_FRAMES.length])))
    .child(v_flex().flex_1().min_w(0)
      .child(div().min_w(0).truncate()
        .text_size(SESSION_TITLE_SIZE)
        .text_color(titleColor)
        .child(title))
      .when(tail !== "" || stale, (el) => el.child(h_flex().min_w(0).gap(6).items_center()
        .when(tail !== "", (el2) => el2.child(div().min_w(0).truncate()
          .text_size(SESSION_BRANCH_SIZE).text_color(t.dim)
          .child(tail)))
        .when(stale, (el2) => el2.child(div().flex_none().text_size(10.5)
          .text_color(t.blocked)
          .child("状态未上报"))))));
}

/** 「显示更多(N)」/「收起」行:展开态读写 projects.expanded,落盘由 herdr 持久化负责。 */
function renderMoreRow(projectId, label, toggle, t) {
  return h_flex().id(`more-${projectId}`).h(28).pl(26).pr(8).items_center().rounded(6)
    .text_size(11.5).text_color(t.dim).cursor_pointer()
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_click(() => toggle())
    .child(label);
}

/**
 * 用途:渲染一个项目及其会话行(契约 renderProject)。
 * 怎么用:纯渲染;折叠与展开只读 shared,点击时 setShared;rail 分支在 rail.js,由 tree.js 分派。
 * 出错时:不抛;空项目渲染「还没有会话」一行;p/rows 缺形状按空兜底。
 */
export function renderProject(cx, p, rows, opts) {
  const t = theme();
  const safe = p && typeof p === "object" ? p : { id: "", name: "", color: "", count: 0, status: null };
  const list = Array.isArray(rows) ? rows : [];
  const outer = opts && typeof opts === "object" ? opts : {};
  const staleIds = outer.staleIds instanceof Set ? outer.staleIds : new Set();
  const collapsed = isCollapsed(safe.id);
  const focused = typeof outer.focusedSessionId === "string" &&
    list.some((row) => row && row.id === outer.focusedSessionId);
  const container = v_flex().flex_none().gap(0)
    .child(renderProjectRow(cx, safe, { collapsed, focused, hover: outer.hover }, t));
  if (collapsed) return container;
  if (list.length === 0) {
    container.child(h_flex().h(28).pl(26).pr(8).items_center()
      .child(div().text_size(11.5).text_color(t.dim).child("还没有会话")));
    return container;
  }
  const shown = list.slice(0, MORE_LIMIT);
  const focusedId = typeof outer.focusedSessionId === "string" ? outer.focusedSessionId : null;
  for (const row of shown) {
    container.child(renderSessionRow(cx, row, { stale: staleIds.has(row.id), focused: row.id === focusedId }, t));
  }
  if (list.length > MORE_LIMIT) {
    if (isExpanded(safe.id)) {
      for (const row of list.slice(MORE_LIMIT)) {
        container.child(renderSessionRow(cx, row, { stale: staleIds.has(row.id), focused: row.id === focusedId }, t));
      }
      container.child(renderMoreRow(safe.id, "收起", () => setExpanded(safe.id, false), t));
    } else {
      container.child(renderMoreRow(
        safe.id,
        `显示更多(${list.length - MORE_LIMIT})`,
        () => setExpanded(safe.id, true),
        t
      ));
    }
  }
  return container;
}
