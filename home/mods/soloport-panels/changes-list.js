// T14 Changes 面板:列表 → 全屏 diff → 文件内容视图的三段 drill-down(brief 第 5 节第 55 条),
// 加上逐文件暂存 / 取消暂存 / 丢弃、分支栏、底部提交框(brief 第 5 节第 57 条、第 7 节 I2 第 15 条)。
// 目录跟随复用 T13 的 location();内容视图复用 T13 的 renderPreview / primePreview(必须先预热再渲染:
// EditorState 在渲染相位建会被宿主拒绝,高亮会被静默丢掉);VS Code 打开复用 openInVSCode。
// 焦点纪律(brief 第 7 节 I2 第 18 条):列表行、工具条、diff 行只用 on_click / on_mouse_down /
// on_hover,不取 focus handle、不调 focus;可聚焦的只有底部提交信息输入框与用户点开的弹层。
// T26:丢弃确认改由本文件的自绘 dialog 弹层承载(main.js 按 props().dialog === "discard" 分派)——
// 弹层是独立 view、不闭包捕获本部件状态:行内按钮只把 path 交给 openOverlay,确认后那层自己定位
// 仓库根并跑 `git restore`。旧载体(gpui-kit 的 Window 对话框 API)在 herdr 0.1.20 的 mod 沙箱里
// 静默无效,已弃用;关闭只关自己那层(closeOverlay(props().overlay)),动作执行前先关层,Esc 归宿主。
// 刷新:弹层写的是磁盘,本部件靠自己的 watch(仓库根)+ 500ms 节拍 / 10 秒兜底轮询刷新,
// 不再由弹层设置标记(拿弹层的 cx.notify() 通知本部件本来就是错的)。
// mod 纪律:不持有 cx、cx.timer 只在构造里注册、无 setTimeout、无顶层 await、run() 恒返回 null。
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { checking, closeOverlay, notify, openOverlay, props, readTextFile, settings, theme, watchFolder, window as windowInfo } from "herdr";
import { location, materializeImage } from "./files-tree.js";
import { IMAGE_EXT, NOTICE, extOf, primePreview, renderPreview } from "./files-preview.js";
import { openInVSCode } from "./editor.js";
import { commit as commitStaged, currentBranch, discardFile, repoRoot, stageFile, unstageFile } from "./git-ops.js";
import { diffView, readChanges, readDiff, renderDiff } from "./changes-diff.js";
import { openBranchDialog, openNewBranchDialog, renderBranchBar } from "./changes-branches.js";

/** 兜底轮询间隔(契约 REFRESH_MS):目录监听拿不到的改动最迟 10 秒出现。 */
const REFRESH_MS = 10_000;
/** 定时器节拍:每 500ms 判一次是否到期(与 Files 部件同款)。 */
const TICK_MS = 500;
/** 丢弃确认弹层尺寸(设计值):标题 + 一行说明 + 路径 + 取消/丢弃两按钮(与确认框同量级)。 */
const DISCARD_DIALOG_WIDTH = 460;
const DISCARD_DIALOG_HEIGHT = 200;

/** 主题 token 在 herdr 侧是 Record<string, string>,gpui 侧 bg/border 要 Color(`#${string}`):
 *  在这里一次断言收口,新文件不新增类型面诊断(与 rename-dialog.js 的 palette() 同款)。 */
function palette() {
  return /** @type {Record<string, any>} */ (theme());
}

/** 面板上下文的签名:目录或机器变了就重建状态(与 files-tree.js 同一个 key)。 */
const key = () => JSON.stringify(location());

/** 空的 diff 视图模型。 */
const emptyDiff = () => ({ rows: [], longest: 0, gutterChars: 4, error: null });

/** 失败原因 → 一行里的原文(git 的 stderr 已由 git-ops.js 包进 message)。 */
function errorText(error) {
  return String(error?.message ?? error);
}

/** 状态标记的颜色:A 绿、D/U 红、M 用 blocked(出厂 changes/main.js 同款映射)。 */
function statusColor(file, t) {
  if (file.status === "A") return t.ansi2;
  if (file.status === "D" || file.status === "U") return t.ansi1;
  return t.blocked;
}

/** 工具条上的小按钮(不取焦点,点击不夺终端键盘焦点)。 */
function toolButton(id, text, t, onClick) {
  return h_flex().id(id).h(24).flex_none().px(8).items_center().rounded(6)
    .text_size(12).text_color(t.foreground).bg(t.raised).cursor_pointer()
    .hover((style) => style.bg(t.hover))
    .on_click((_event, cx) => onClick(cx))
    .child(text);
}

/** 行内操作按钮(悬停才出现);on_mouse_down 先断传播,免得点按钮同时进 diff。 */
function actionButton(id, text, t, onClick) {
  return h_flex().id(id).h(22).flex_none().px(7).items_center().rounded(5)
    .bg(t.raised).text_size(11).text_color(t.muted).cursor_pointer()
    .hover((style) => style.bg(t.hover).text_color(t.foreground))
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .on_click((_event, cx) => {
      cx.stop_propagation();
      onClick(cx);
    })
    .child(text);
}

/** 关掉本层的 overlay id(拿不到就不动作:不猜、不去关别人那层)。 */
function closeLayer(state) {
  if (typeof state.overlay === "string" && state.overlay !== "") closeOverlay(state.overlay);
}

/** 关掉本弹层一次并记账:取消按钮用;动作路径直接记账 + closeLayer(动作归属于已关掉的弹层)。 */
function closeSelf(state) {
  if (state.closed) return;
  state.closed = true;
  closeLayer(state);
}

/** 弹层按钮:disabled 时灰显且点击不生效。 */
function dialogButton(id, text, primary, disabled, t, onClick) {
  const color = disabled ? t.dim : primary ? t.solid_foreground : t.foreground;
  return h_flex().id(id).h(32).px(14).flex_none().items_center().rounded(8)
    .border_1().border_color(primary && !disabled ? t.solid : t.input)
    .bg(primary && !disabled ? t.solid : t.raised)
    .text_size(12.5).text_color(color)
    .when(!disabled, (el) => el.cursor_pointer().hover((style) => style.opacity(0.88)))
    .on_click((_event, cx) => {
      if (disabled) return;
      onClick(cx);
    })
    .child(text);
}

/**
 * 用途:丢弃的二次确认(自绘弹层,完成标准 1 的「丢弃(丢弃二次确认)」)。
 * 怎么用:行内「丢弃」调用;经 openOverlay 开一层 dialog(props.dialog = "discard",path 随 props
 *   进来),弹层状态与焦点句柄由 createDiscardDialog 在实例上建。
 * Why 不用出厂 confirm:它确认后只回传命令名、不回传路径(nextCommand() 的限制,T12 已踩过)。
 * @param {string} path 相对仓库根的路径(列表行给的那条)
 */
export function openDiscardDialog(path) {
  if (checking()) return; // herdr-app check 会真跑渲染链路:不弹层
  const target = typeof path === "string" ? path : "";
  if (target === "") return;
  openOverlay({
    mod: "soloport-panels",
    kind: "dialog",
    width: DISCARD_DIALOG_WIDTH,
    height: DISCARD_DIALOG_HEIGHT,
    // modal:点弹层外面不关(旧载体把 backdrop_dismissable 设成 false 的等价物);Esc 归宿主
    modal: true,
    props: { dialog: "discard", path: target }
  });
}

/**
 * 丢弃确认:只有点「丢弃」才动手;动作执行前先关本层(任务 owner: null,不随弹层关掉)。
 * 怎么用:仓库根由 location() 现读(列表里的 path 是相对仓库根的);失败 toast git 原文。
 * 未确认(取消 / Esc)什么都不做。
 */
function confirmDiscard(state, cx) {
  if (state.closed) return;
  const path = state.path;
  state.closed = true;
  cx.spawn(async () => {
    const { cwd, on } = location();
    if (!cwd) return; // 面板已不在任何目录:什么都不做(与旧的静默返回一致)
    try {
      const root = await repoRoot(cwd, on);
      if (!root) return;
      await discardFile(root, path, on);
    } catch (error) {
      notify({ title: "丢弃失败", body: errorText(error), level: "error" });
    }
  }, { owner: null });
  closeLayer(state);
}

/**
 * 用途:渲染丢弃弹层(由 main.js 的 render 按 props.dialog === "discard" 分派)。
 * 怎么用:内容函数每次重绘重跑,状态全在 state 上。
 * @param {any} state createDiscardDialog 建的状态
 */
export function renderDiscardDialog(state) {
  const t = palette();
  return v_flex().id("panels-changes-discard-dialog")
    .track_focus(state.handle)
    .w_full().min_h(0).p(18)
    .bg(t.popover).text_color(t.foreground)
    .child(h_flex().items_center()
      .child(div().flex_1().text_size(15).font_semibold().child("丢弃改动"))
      .child(div().text_size(11).text_color(t.dim).child("Esc")))
    .child(div().pt(14).pb(6).text_size(11.5).text_color(t.dim).child("未提交的改动会消失,丢弃后无法恢复。"))
    .child(div().pb(4).text_size(12).text_color(t.foreground).child(state.path))
    .child(h_flex().pt(16).gap(8).justify_end()
      .child(dialogButton("panels-changes-discard-cancel", "取消", false, state.closed, t, () => closeSelf(state)))
      .child(dialogButton("panels-changes-discard-ok", "丢弃", true, state.closed, t,
        (ecx) => confirmDiscard(state, ecx))));
}

/**
 * 用途:为一层丢弃确认弹层建状态(由 main.js 的 init 按 props.dialog === "discard" 调用)。
 * 怎么用:路径从宿主注入的 props 取;焦点句柄在这里建并聚焦。
 * @param {any} p 宿主给的 props(dialog/path/overlay)
 * @param {import("gpui-kit").AsyncContext} cx init 给的 AsyncContext
 */
export function createDiscardDialog(p, cx) {
  const state = {
    path: p && typeof p.path === "string" ? p.path : "",
    overlay: p && typeof p.overlay === "string" ? p.overlay : "",
    closed: false,
    handle: null
  };
  state.handle = cx.focus_handle();
  state.handle.focus();
  return state;
}

/** Changes 部件(main.js 按 props().part === "changes" 实例化)。 */
export default class ChangesPart {
  constructor(cx) {
    this.context = null;       // { key, cwd, on, dirtyAt, pollAt, watch }
    this.root = null;          // 仓库根(绝对路径);null = 非仓库或未选目录
    this.on = null;            // 远程机器名(null 表示本机)
    this.hasHead = false;      // 有 HEAD 才能用 `diff HEAD` 一次拿全量增删
    this.files = [];           // ChangeFile[](契约形状)
    this.limited = false;      // 命中 MAX_FILES 上限
    this.view = "list";        // list | diff | content(drill-down 状态机)
    this.open = null;          // 当前打开的文件(相对 root);同一时刻只显示一个文件的 diff
    this.diff = emptyDiff();   // DiffRow[] + 行宽 + 行号栏位数
    this.preview = null;       // { path, text, error },交 renderPreview
    this.loadingDiff = false;
    this.branch = "";          // 当前分支名("" = detached 或非仓库)
    this.message = "";         // 提交信息
    this.busy = false;         // 单路径操作进行中
    this.committing = false;
    this.loading = false;      // 一次刷新进行中
    this.error = null;         // git 失败原文(底部一行)
    this.hovered = null;       // 悬停出操作按钮的文件
    this.forceRefresh = false; // 刷新请求落在一次扫描进行中时的补扫标记(下一次定时器再来一次)
    this.windowActive = windowInfo()?.active !== false;
    this.input = InputState.new({ placeholder: "提交信息" });
    this.input.on("change", (_event, icx) => {
      this.message = this.input.value();
      icx.notify();
    });
    this.input.on("submit", (_event, ecx) => this.commit(ecx));
    this.refresh(cx);
    cx.timer.every(TICK_MS, (ecx) => this.refreshIfDue(ecx)); // 每 500ms 判一次是否到期(兜底轮询 REFRESH_MS)
  }

  /** 由定时器 / 渲染调用:窗口不活跃时不发 git;回到窗口、watch 报脏、弹层要求时补一次。 */
  refreshIfDue(cx) {
    const active = windowInfo()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!active) return;
    if (this.forceRefresh && !this.loading) {
      this.forceRefresh = false;
      this.refresh(cx, true);
      return;
    }
    if (this.loading || this.busy || this.committing) return; // 写操作进行中不扫,免得把半截状态刷上屏
    if (!context) {
      this.refresh(cx);
      return;
    }
    if (refocused) context.dirtyAt = Date.now();
    const now = Date.now();
    if (context.dirtyAt > 0 || now >= context.pollAt) this.refresh(cx);
  }

  /** 给仓库根挂 watchFolder;远程机器(on 非空)不挂,靠 10 秒轮询。 */
  watch(root, context, cx) {
    if (context.on || context.watch?.root === root) return;
    context.watch?.pending?.cancel();
    const watch = { root };
    context.watch = watch;
    cx.spawn(async (cx) => {
      try {
        while (this.context === context && context.watch === watch) {
          watch.pending = watchFolder(root);
          const paths = await watch.pending;
          if (paths.length && context.watch === watch && this.current(context)) {
            context.dirtyAt = Date.now();
            this.refreshIfDue(cx);
          }
        }
      } catch {
        if (context.watch === watch) context.watch = null;
      }
    });
  }

  /** 上下文是否仍是这份(切目录 / 切会话后,旧任务自己退出)。 */
  current(context) {
    return this.context === context && key() === context.key;
  }

  /**
   * 用途:刷新文件列表与统计(契约 panels.refresh)。
   * 怎么用:可重入,旧任务靠 current(context) 丢弃自己的结果;窗口不活跃时不发 git;
   *   一次刷新 = rev-parse 认仓库 + status --porcelain -z + diff --numstat -z + 当前分支。
   * 出错时:不抛,git 原文写进 this.error,由底部一行显示。
   * @param {any} cx 活的宿主 Context(定时器 / 点击 / 渲染给的都行)
   * @param {boolean} [force] 跳过「同一目录的旧结果还在用」的省事判断
   */
  refresh(cx, force = false) {
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      this.context?.watch?.pending?.cancel(); // 旧上下文先放手,别占住 watch 名额
      this.context = { key: next, cwd, on, dirtyAt: 0, pollAt: 0 };
      this.root = null;
      this.on = on;
      this.hasHead = false;
      this.files = [];
      this.limited = false;
      this.open = null;
      this.view = "list";
      this.diff = emptyDiff();
      this.preview = null;
      this.branch = "";
      this.hovered = null;
      this.error = null;
      this.loading = false;
      this.loadingDiff = false;
      this.busy = false;
      this.committing = false;
      this.message = "";
      this.input.set_value("");
    }
    const context = this.context, now = Date.now();
    if (!cwd) {
      context.dirtyAt = 0;
      context.pollAt = now + REFRESH_MS;
      return;
    }
    if (this.loading) {
      if (force) this.forceRefresh = true; // 正在扫:让下一次定时器补一次,避免两条并发扫描
      return;
    }
    context.dirtyAt = 0;
    context.pollAt = now + REFRESH_MS;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        // watch 要挂在仓库根(见下面 root 之后):cwd 只是入口,子目录打开时仓库其它位置的改动也要能报脏。
        const root = await repoRoot(cwd, on);
        if (!this.current(context)) return;
        if (!root) {
          this.root = null;
          this.files = [];
          this.limited = false;
          this.hasHead = false;
          this.branch = "";
          this.open = null;
          this.view = "list";
          this.diff = emptyDiff();
          this.preview = null;
          this.error = null;
          return;
        }
        this.watch(root, context, cx);
        const changes = await readChanges(root, on);
        if (!this.current(context)) return;
        const branch = await currentBranch(root, on);
        if (!this.current(context)) return;
        this.root = root;
        this.hasHead = changes.hasHead;
        this.files = changes.files;
        this.limited = changes.limited;
        this.error = null;
        // 换分支 = 换了一整份工作区:回到列表,不拿旧 diff 对着新分支显示。
        if (branch !== null && branch !== this.branch) {
          this.branch = branch;
          this.open = null;
          this.view = "list";
          this.diff = emptyDiff();
          this.preview = null;
        }
        if (this.open && !this.files.some((file) => file.path === this.open)) {
          this.open = null;
          this.view = "list";
          this.diff = emptyDiff();
        }
        if (this.view === "diff" && this.open) await this.loadDiff(this.open, context);
      } catch (error) {
        if (this.current(context)) this.error = errorText(error);
      } finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  /** 读一个文件的 diff;结果只在上下文与当前打开文件都没变时落到 this.diff。 */
  async loadDiff(path, context) {
    const file = this.files.find((entry) => entry.path === path);
    if (!file || !this.root) return;
    this.loadingDiff = true;
    try {
      const lines = await readDiff({ root: this.root, on: this.on, path, file, hasHead: this.hasHead });
      if (this.current(context) && this.open === path) this.diff = diffView(lines);
    } catch (error) {
      if (this.current(context) && this.open === path) this.diff = { rows: [], longest: 0, gutterChars: 4, error: errorText(error) };
    } finally {
      if (this.current(context)) this.loadingDiff = false;
    }
  }

  /** 列表行 → 全屏 diff(drill-down 第一段);同一时刻只显示一个文件的 diff。 */
  openFile(path, cx) {
    if (this.open === path && this.view === "diff") return;
    if (!this.files.some((file) => file.path === path)) return;
    this.open = path;
    this.view = "diff";
    this.preview = null;
    this.hovered = null;
    this.diff = emptyDiff();
    const context = this.context;
    cx.spawn(async (cx) => {
      await this.loadDiff(path, context);
      if (this.current(context)) cx.notify();
    });
    cx.notify();
  }

  /** `←`:内容视图退回 diff,diff 退回列表(列表 → 全屏 diff 的返回,完成标准 1)。 */
  back(cx) {
    if (this.view === "content") {
      this.view = "diff";
      this.preview = null;
    } else {
      this.view = "list";
      this.open = null;
      this.diff = emptyDiff();
    }
    cx.notify();
  }

  /**
   * 用途:diff 工具条的「查看文件」:切到文件内容视图(完成标准 1)。
   * 怎么用:先读文件、primePreview 预热保留态,再切视图让 render 里的 renderPreview 命中缓存
   *   (T13 评审确认:EditorState 在渲染相位建会被宿主拒绝,高亮会被静默丢掉)。
   */
  showContent(cx) {
    const path = this.open, root = this.root, on = this.on;
    if (!path || !root) return;
    const context = this.context;
    this.view = "content";
    this.preview = null;
    cx.spawn(async (cx) => {
      const target = `${root}/${path}`;
      const ext = extOf(path);
      // 图片走 image(),它只读应用目录:和 Files 部件一样先拷一份副本(T13 的 materializeImage),
      // 否则内容视图里的 png 会是空白。
      let shown = target, text = null, error = null;
      if (IMAGE_EXT.includes(ext)) {
        const asset = await materializeImage(target, on);
        if (asset) shown = asset;
        else error = on ? "远程机器上的图片暂不支持预览" : "无法预览这张图片(过大或无法复制)";
      } else {
        try {
          text = await readTextFile(target, { on });
          if (text === null) error = NOTICE;
        } catch {
          error = NOTICE;
        }
      }
      if (!this.current(context) || this.open !== path) return;
      this.preview = { path: shown, text, error };
      primePreview(this.preview);
      cx.notify();
    });
    cx.notify();
  }

  /** diff 里第一个新侧行号(「VS Code 打开(带行号)」的落点);没有 hunk 时回 1。 */
  anchorLine() {
    const row = this.diff.rows.find((entry) => (entry.kind === "+" || entry.kind === " ") && typeof entry.number === "number");
    return row ? row.number : 1;
  }

  /** 工具条「VS Code 打开」:带 diff 当前行号,失败由 openInVSCode 自己 toast。 */
  openInEditor(cx) {
    const path = this.open, root = this.root;
    if (!path || !root) return;
    const target = `${root}/${path}`, line = this.anchorLine();
    cx.spawn(async () => {
      await openInVSCode({ path: target, line, col: 1 });
    });
  }

  /** 单路径操作(暂存 / 取消暂存):完成后强制刷新,失败把 git 原文写到面板底部。 */
  mutate(cx, label, action) {
    if (this.busy || this.committing || this.loading || !this.root) return;
    const context = this.context;
    this.busy = true;
    this.error = null;
    cx.spawn(async (cx) => {
      try {
        await action();
      } catch (error) {
        if (this.current(context)) this.error = `${label}失败:${errorText(error)}`;
      } finally {
        if (this.context === context) this.busy = false; // 切了目录就别放新上下文的锁(它已由 visiting 重置)
        if (this.current(context)) this.refresh(cx, true);
        cx.notify();
      }
    });
    cx.notify();
  }

  stage(path, cx) {
    const root = this.root, on = this.on;
    if (!root) return;
    this.mutate(cx, "暂存", () => stageFile(root, path, on));
  }

  unstage(path, cx) {
    const root = this.root, on = this.on;
    if (!root) return;
    this.mutate(cx, "取消暂存", () => unstageFile(root, path, on));
  }

  /** 提交索引区改动(契约 panels.commit);刷新中禁止提交,避免半截状态。 */
  commit(cx) {
    const message = this.message.trim();
    if (message === "" || !this.root || this.busy || this.loading || this.committing) return;
    const root = this.root, on = this.on, context = this.context;
    this.committing = true;
    this.error = null;
    cx.spawn(async (cx) => {
      try {
        await commitStaged(root, message, on);
        // 提交成功才清输入框;提交期间切了目录就别清(那是新目录刚打的字)
        if (this.current(context)) {
          this.message = "";
          this.input.set_value("");
        }
      } catch (error) {
        if (this.current(context)) this.error = `提交失败:${errorText(error)}`;
      } finally {
        if (this.context === context) this.committing = false;
        if (this.current(context)) this.refresh(cx, true);
        cx.notify();
      }
    });
    cx.notify();
  }

  /** 列表行:状态标记 + 路径 + `+/−` 计数;悬停出「暂存 / 取消暂存 / 丢弃」。 */
  row(file, t) {
    const parts = file.path.split("/"), name = parts.pop();
    const hovered = this.hovered === file.path;
    return h_flex().id(`panels-change-${file.path}`).h(28).flex_none().px(8).gap(8).items_center().rounded(7)
      .cursor_pointer().hover((style) => style.bg(t.hover))
      .on_hover((isHovered, cx) => {
        const next = isHovered ? file.path : null;
        if (this.hovered === next) return;
        this.hovered = next;
        cx.notify();
      })
      .on_click((_event, cx) => this.openFile(file.path, cx))
      .child(div().w(14).flex_none().text_size(11).text_color(statusColor(file, t)).child(file.status))
      .child(h_flex().flex_1().min_w(0)
        .child(div().text_color(t.dim).truncate().child(parts.length ? `${parts.join("/")}/` : ""))
        .child(div().max_w(260).min_w(0).truncate().child(name)))
      .when(file.add > 0, (el) => el.child(div().text_size(11).text_color(t.ansi2).child(`+${file.add}`)))
      .when(file.del > 0, (el) => el.child(div().text_size(11).text_color(t.ansi1).child(`−${file.del}`)))
      .when(file.staged, (el) => el.child(div().text_size(10).text_color(t.dim).child("已暂存")))
      .when(hovered, (el) => el
        .child(actionButton(`panels-change-stage-${file.path}`, file.staged ? "取消暂存" : "暂存", t,
          (cx) => (file.staged ? this.unstage(file.path, cx) : this.stage(file.path, cx))))
        .when(!file.fresh, (row) => row.child(actionButton(`panels-change-discard-${file.path}`, "丢弃", t,
          () => openDiscardDialog(file.path)))));
  }

  /** 工具条:列表态是标题 + 计数 + 分支栏,drill-down 态是 `←` + 文件名 + 视图入口。 */
  toolbar(t, bare) {
    const drilled = this.view !== "list";
    const add = this.files.reduce((n, file) => n + file.add, 0);
    const del = this.files.reduce((n, file) => n + file.del, 0);
    return h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
      .when(bare, (el) => el.text_size(12.5))
      .when(!bare, (el) => el.border_b(1).border_color(t.border))
      .when(drilled, (el) => el.child(div().id("panels-changes-back").w(20).flex_none().cursor_pointer()
        .text_color(t.muted).hover((style) => style.text_color(t.foreground))
        .on_click((_event, cx) => this.back(cx))
        .child("←")))
      .when(!drilled, (el) => el.child((bare ? div().font_medium() : div().font_semibold()).child("Changes")))
      .when(drilled, (el) => el.child(div().font_semibold().min_w(0).truncate().child(this.open ?? "")))
      .when(!drilled, (el) => el
        .child(div().px(5).py(1).rounded(4).border_1().border_color(t.border).text_size(10).text_color(t.muted)
          .child(`${this.files.length} 个文件`))
        .child(div().text_size(11).text_color(t.ansi2).child(`+${add}`))
        .child(div().text_size(11).text_color(t.ansi1).child(`−${del}`)))
      .child(div().flex_1().min_w(0))
      .when(!drilled, (el) => el
        .child(renderBranchBar(t, this.branch, () => { if (this.root) openBranchDialog(this.branch); }))
        .child(toolButton("panels-changes-new-branch", "新建分支", t, () => { if (this.root) openNewBranchDialog(); })))
      .when(this.view === "diff", (el) => el
        .child(toolButton("panels-changes-view-file", "查看文件", t, (cx) => this.showContent(cx))))
      .when(drilled, (el) => el
        .child(toolButton("panels-changes-vscode", "VS Code 打开", t, (cx) => this.openInEditor(cx))));
  }

  /** 列表体:变更文件行 + 空态 / 上限说明。 */
  listBody(t) {
    const empty = this.loading ? "正在读取…"
      : !this.context?.cwd ? "未选择目录"
      : this.root ? "没有未提交的改动"
      : "不是 git 仓库";
    return v_flex().id("panels-changes-list").flex_1().min_h(0).overflow_y_scrollbar().p(6)
      .children(this.files.map((file) => this.row(file, t)))
      .when(this.files.length === 0, (el) => el.child(div().p(8).text_size(12).text_color(t.dim).child(empty)))
      .when(this.limited, (el) => el.child(div().p(8).text_size(11).text_color(t.dim)
        .child("列表已达上限(只显示前 1000 条变更)")));
  }

  render(cx) {
    if (key() !== this.context?.key) {
      // 窗口不活跃时不扫(契约):回来后的第一次渲染或定时器再建上下文。
      if (windowInfo()?.active !== false) this.refresh(cx);
    } else {
      this.refreshIfDue(cx);
    }
    const t = palette();
    const font = settings() ?? {};
    const size = typeof font.font_size === "number" ? font.font_size : 13;
    const family = typeof font.font_family === "string" ? font.font_family : "JetBrains Mono";
    const bare = props()?.bare === true;
    const enabled = Boolean(this.message.trim() !== "" && this.root && !this.busy && !this.loading && !this.committing);
    return v_flex().id("panels-changes").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(!bare, (el) => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .child(this.toolbar(t, bare))
      .when(this.view === "list", (el) => el.child(this.listBody(t)))
      .when(this.view === "diff", (el) => el.child(this.loadingDiff || (this.diff.rows.length === 0 && !this.diff.error)
        ? div().p(12).text_size(12).text_color(t.dim).child("正在读取 diff…")
        : this.diff.error
          ? div().p(12).text_size(12).text_color(t.blocked).child(this.diff.error)
          : renderDiff(this.diff, { t, size, family })))
      .when(this.view === "content", (el) => el.child(!this.preview
        ? div().p(12).text_size(12).text_color(t.dim).child("正在读取…")
        : v_flex().flex_1().min_h(0).child(renderPreview(this.preview))))
      .when(Boolean(this.error), (el) => el.child(div().px(10).pb(6).text_size(11).text_color(t.blocked).child(String(this.error))))
      .child(h_flex().flex_none().p(10).gap(8).border_t(1).border_color(t.border)
        .child(div().id("panels-changes-message").flex_1().min_w(0).h(32).px(10).flex().items_center().rounded(8)
          .border_1().border_color(t.border).bg(t.background).cursor_text()
          .child(Input.new(this.input).h_full().text_size(12).text_color(t.foreground)))
        .child(h_flex().id("panels-changes-commit").h(32).px(14).flex_none().items_center().rounded(8)
          .bg(enabled ? t.solid : t.raised).text_color(enabled ? t.solid_foreground : t.dim).text_size(12)
          .when(enabled, (el) => el.cursor_pointer())
          .on_click((_event, cx) => {
            if (enabled) this.commit(cx);
          })
          .child(this.committing ? "提交中…" : "提交")));
  }
}
