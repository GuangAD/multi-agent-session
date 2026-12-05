// T13 Files 面板:跟随聚焦 pane 的 cwd 的只读文件树 + 预览。
// 目录读取、每目录 500 / 总计 5000 上限、折叠展开、「窗口不活跃不扫」与 10 秒兜底轮询
// 移植自出厂 mods/files/main.js(herdr,MIT);预览分流在 files-preview.js,VS Code 打开与右键项在 editor.js。
// 本部件不持键盘:树与预览只用 on_click / on_mouse_down,不建 Input、不取 focus_handle、不调 focus,
// 所以点面板不会把终端键盘焦点抢走(brief 第 18 条)。不读 git:变更列表归 T14 的 Changes。
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, focused, panes, props, readTextFile, settings, spaces, theme, watchFolder, window } from "herdr";
import { IMAGE_EXT, NOTICE, extOf, primePreview, renderPreview } from "./files-preview.js";
import { openInVSCode, renderFileMenu } from "./editor.js";

const PER_FOLDER = 500, TOTAL = 5000;
const POLL_MS = 10_000;

// 图片预览缓存(brief 第 56 条要求「图片走 image()」):herdr 的 image() 只从**应用目录**(appHome)
// 读图,AppAssets 对绝对路径与 `..` 一律拒绝,所以本地图片先拷进 appHome/soloport-preview/ 再按
// 相对路径渲染。每次打开换一个新文件名:gpui 按资源路径做图片缓存键,同名会一直显示旧图。
const PREVIEW_DIR = "soloport-preview";
let previewSeq = 0;
// AppAssets 的单个资源上限(宿主 assets.rs 的 MAX_ASSET_BYTES):超限的图片会画成空白,
// 所以拷贝前先判大小,过大走「无法预览这张图片」而不是静默空白。
const MAX_IMAGE_BYTES = 16 * 1024 * 1024;

/** PowerShell 单引号串(它把弯单引号也当引号,所以像 ' 一样成对;与 directory() 同一套规则)。 */
function psQuote(value) {
  return `'${String(value).replace(/['‘’‚‛]/g, "$&$&")}'`;
}

/** 8 位十六进制路径哈希(FNV-1a):缓存名要短且稳定,不把用户路径写进文件名。 */
function shortHash(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** 应用目录的绝对路径(去尾斜杠);缓存目录与 image() 的引用都基于它。 */
function appRoot() {
  return String(appHome()).replace(/[\\/]+$/, "");
}

/**
 * 用途:把要预览的本地图片拷进应用目录,返回 image() 能读的相对路径。
 * 怎么用:src 是绝对路径;远程机器(on 非空)不拷,返回 null 由调用方给说明行。
 * 出错时:返回 null(不抛);失败原因由调用方统一显示。
 */
export async function materializeImage(src, on) {
  if (on) return null;
  const ext = extOf(src);
  const name = `${shortHash(String(src))}-${previewSeq}${ext ? `.${ext}` : ""}`;
  previewSeq += 1;
  const dest = `${PREVIEW_DIR}/${name}`;
  const target = `${appRoot()}/${dest}`;
  try {
    if (window()?.platform === "windows") {
      const script = `$d = ${psQuote(target)}; if ((Get-Item -LiteralPath ${psQuote(src)} -ErrorAction Stop).Length -gt ${MAX_IMAGE_BYTES}) { exit 3 }; New-Item -ItemType Directory -Force -Path (Split-Path -Parent $d) | Out-Null; Copy-Item -LiteralPath ${psQuote(src)} -Destination $d -Force`;
      const r = await exec("powershell", ["-NoProfile", "-Command", script]);
      return r.code === 0 ? dest : null;
    }
    const r = await exec("sh", ["-c", `[ "$(wc -c < "$1")" -gt ${MAX_IMAGE_BYTES} ] && exit 3; mkdir -p "\${2%/*}" && cp -f -- "$1" "$2"`, "preview-copy", src, target]);
    return r.code === 0 ? dest : null;
  } catch {
    return null;
  }
}

/**
 * 用途:清掉上一次运行留下的图片缓存(应用自己产生的临时文件,不碰用户内容)。
 * 怎么用:部件构造时起一次任务;`herdr-app check` 会真跑 init,所以 checking() 里不写盘。
 * 出错时:忽略(缓存清不掉不影响预览)。
 */
function clearPreviewCache(cx) {
  const dir = `${appRoot()}/${PREVIEW_DIR}`;
  cx.spawn(async () => {
    try {
      if (window()?.platform === "windows") {
        await exec("powershell", ["-NoProfile", "-Command", `Remove-Item -LiteralPath ${psQuote(dir)} -Recurse -Force -ErrorAction SilentlyContinue`]);
      } else {
        await exec("sh", ["-c", 'rm -rf -- "$1"', "preview-clear", dir]);
      }
    } catch {
      // 缓存目录不存在或删不掉:下次打开图片会重建,不影响显示
    }
  });
}

/**
 * 用途:算面板该显示哪个目录(spec 模块契约 panels.location;T14 的 Changes 同源消费)。
 * 怎么用:纯读;优先级 = 聚焦 pane 的 cwd → focused().cwd → 活动 space 的 folder。
 * 出错时:三者都空时 cwd 为 null,面板显示「未选择目录」;on/space 也按 null 兜底。
 */
export function location() {
  const space = spaces().find((s) => s.active);
  const f = focused();
  const pane = f?.pane ? panes().find((p) => p.pane === f.pane) : null;
  // 终端地址形如 "<machine>/<terminal>" 时前缀是机器名;本机终端用活动 space 的机器。
  const on = f?.pane === null
    ? (f.terminal?.includes("/") ? f.terminal.split("/")[0] : null)
    : space?.machine ?? null;
  return { cwd: pane?.cwd || f?.cwd || space?.folder || null, on: on ?? null, space: space?.id ?? null };
}

/** 面板上下文的签名:目录或机器变了就重建树(切回旧目录时从 saved 恢复展开与预览)。 */
const key = () => JSON.stringify(location());
const under = (root, path) => `${root.endsWith("/") ? root : root + "/"}${path}`;

/**
 * 用途:列一个目录(最多 501 条,调用方截到上限);'.git' 永不列出。
 * 怎么用:本机 Windows 走 PowerShell(UTF-8 输出 + reparse point 判定),其余机器走 sh;on 是远程机器名。
 * 出错时:抛 Error(exec 的 stderr 原文,空时中文兜底),由 refresh 显示在树下方。
 */
async function directory(path, on) {
  const windowsDirectory = async () => {
    // PowerShell 默认按控制台代码页输出,exec 按 UTF-8 解码;先钉死 UTF-8。
    // 链接即使悬空也保留目录属性,看 Target 是否存在;OneDrive 一类 reparse point 没有 LinkType,按目录算。
    // PowerShell 把弯单引号也当引号,所以像 ' 一样成对。
    const r = await exec("powershell", ["-NoProfile", "-Command", "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & { param($p) @(Get-ChildItem -LiteralPath $p -Force -ErrorAction Stop | Where-Object Name -ne '.git' | Select-Object -First 501 | ForEach-Object { @{ name=$_.Name; dir=($_.PSIsContainer -and (-not ($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -or -not $_.LinkType -or ($_.Target -and [IO.Directory]::Exists(([IO.Path]::Combine([IO.Path]::GetDirectoryName($_.FullName), $_.Target[0])))))) } }) | ConvertTo-Json -Compress } '" + path.replace(/['‘’‚‛]/g, "$&$&") + "'"], { on });
    if (r.code !== 0) throw new Error(r.stderr || "无法列出该目录");
    const result = JSON.parse(r.stdout || "[]");
    return Array.isArray(result) ? result : [result];
  };
  if (!on && window()?.platform === "windows" && !settings()?.wsl) return windowsDirectory();
  const script = 'n=0; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] || [ -L "$p" ] || continue; name=${p##*/}; [ "$name" = .git ] && continue; if [ -d "$p" ]; then kind=d; else kind=f; fi; printf "%s\\0%s\\0" "$kind" "$name"; n=$((n+1)); [ "$n" -gt 500 ] && break; done; test -d "$1"';
  let r;
  try { r = await exec("sh", ["-c", script, "files", path], { on }); }
  catch (e) {
    // 本机装了 Windows 版 herdr 却没装 sh 时,退回 PowerShell。
    if (!on && String(e).includes("cannot start sh: program not found")) return windowsDirectory();
    throw e;
  }
  if (r.code !== 0) throw new Error(r.stderr || "无法列出该目录");
  const fields = r.stdout.split("\0"), out = [];
  for (let i = 0; i + 1 < fields.length; i += 2) out.push({ name: fields[i + 1], dir: fields[i] === "d" });
  return out;
}

/** 面板部件(main.js 按 props().part === "files" 实例化;T14 的 changes 部件另立)。 */
export default class FilesPart {
  constructor(cx) {
    this.saved = new Map();     // 目录上下文 key → { folders, file },切回来时恢复
    this.entries = new Map();   // 已加载目录的 Entry[](文件夹在前、名字排序)
    this.folders = new Set();   // 展开的目录(相对 root 的路径)
    this.pending = new Set();   // 正在加载的目录
    this.context = null;        // { key, cwd, on, dirtyAt, pollAt, watch }
    this.root = null;           // 当前显示的绝对目录
    this.on = null;             // 远程机器名(null 表示本机)
    this.file = null;           // 预览中的文件(相对 root);null 表示看树
    this.preview = null;        // { path, text, error },读好后交 renderPreview
    this.loadingFile = false;
    this.error = null;          // 列目录失败的原文
    this.loading = false;
    this.limited = false;       // 命中 500/5000 上限
    this.menu = null;           // 右键菜单打开的文件(相对 root)
    this.windowActive = window()?.active !== false;
    this.refresh(cx);
    cx.timer.every(500, (cx) => this.refreshIfDue(cx)); // 每 500ms 判一次是否到期(兜底轮询 POLL_MS)
    // 上一次进程留下的图片缓存(应用目录内的临时文件):`herdr-app check` 里 init 会真跑,所以判 checking() 再写盘
    if (!checking()) clearPreviewCache(cx);
  }

  /** 由定时器/渲染调用:窗口不活跃时不扫;回到窗口或 watch 报脏时补一次。 */
  refreshIfDue(cx) {
    const active = window()?.active !== false, context = this.context;
    const refocused = active && this.windowActive === false;
    this.windowActive = active;
    if (!active || this.loading) return;
    if (!context) { this.refresh(cx); return; }
    if (refocused) context.dirtyAt = Date.now();
    const now = Date.now();
    if (context.dirtyAt > 0 || now >= context.pollAt) this.refresh(cx);
  }

  /** 给当前目录挂 watchFolder;远程机器(on 非空)不挂,靠 10 秒轮询。 */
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

  /** 上下文是否仍是这份(切目录/切会话后,旧任务自己退出)。 */
  current(context) {
    return this.context === context && key() === context.key;
  }

  /** 读一个目录并截到上限;路径已被折叠或上下文已换则丢弃结果。 */
  async loadFolder(path, context) {
    const { on, cwd: root } = context;
    const entries = await directory(path ? under(root, path) : root, on);
    if (!this.current(context) || (path && !this.folders.has(path))) return;
    const used = [...this.entries.entries()].filter(([p]) => p !== path).reduce((n, [, e]) => n + e.length, 0);
    this.entries.set(path, entries.slice(0, Math.max(0, Math.min(PER_FOLDER, TOTAL - used))).sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name)));
    if (entries.length > PER_FOLDER || used + entries.length > TOTAL) this.limited = true;
  }

  /** 重扫当前目录(目录列表 + 本次已展开的所有目录);目录没变时保留展开与预览。 */
  refresh(cx) {
    const { cwd, on } = location(), next = key();
    const visiting = next !== this.context?.key;
    if (visiting) {
      if (this.context) {
        this.saved.set(this.context.key, { folders: this.folders, file: this.file });
        this.context.watch?.pending?.cancel(); // 出厂 files/main.js 同款:旧上下文先放手,别占住 watch 名额
      }
      const saved = this.saved.get(next);
      this.context = { key: next, cwd, on, dirtyAt: 0 };
      this.root = cwd;
      this.on = on;
      this.entries = new Map();
      this.folders = new Set(saved?.folders ?? []);
      this.pending = new Set();
      this.show(null);
      this.error = null;
      this.limited = false;
      this.loading = false;
      if (saved?.file) this.show(saved.file, cx);
    }
    const context = this.context, now = Date.now();
    if (!cwd) {
      context.dirtyAt = 0;
      context.pollAt = now + POLL_MS;
      return;
    }
    if (this.loading) return;
    context.dirtyAt = 0;
    context.pollAt = now + POLL_MS;
    this.loading = true;
    this.limited = false;
    cx.spawn(async (cx) => {
      try {
        this.watch(cwd, context, cx);
        for (const path of ["", ...this.folders]) {
          if (!this.current(context)) return;
          await this.loadFolder(path, context);
        }
        this.error = null;
      } catch (e) {
        if (this.current(context)) this.error = String(e?.message ?? e);
      } finally {
        if (this.context === context) this.loading = false;
        cx.notify();
      }
    });
  }

  /** 折叠/展开一个目录;展开时按需加载(已加载过的直接用缓存)。 */
  toggle(path, cx) {
    this.menu = null;
    if (this.folders.has(path)) {
      for (const folder of [...this.folders]) if (folder === path || folder.startsWith(path + "/")) {
        this.folders.delete(folder);
        this.entries.delete(folder);
      }
    } else {
      this.folders.add(path);
      if (!this.entries.has(path) && !this.pending.has(path)) {
        const context = this.context;
        this.pending.add(path);
        cx.spawn(async (cx) => {
          try { await this.loadFolder(path, context); }
          catch (e) { if (this.current(context)) this.error = String(e?.message ?? e); }
          finally { if (this.context === context) this.pending.delete(path); cx.notify(); }
        });
      }
    }
    cx.notify();
  }

  /** 进/出预览:path 为 null 时回到树;读文件在任务里做,读完交 renderPreview。 */
  show(path, cx) {
    this.file = path ?? null;
    this.preview = null;
    this.menu = null;
    this.loadingFile = Boolean(this.file);
    if (!this.file || !cx) return;
    const context = this.context, root = this.root, on = this.on, target = this.file;
    const ext = extOf(target);
    cx.spawn(async (cx) => {
      // 预览中的路径是「renderPreview 拿去渲染」的路径:图片是应用目录内的相对路径(见 materializeImage),
      // 其余文件就是项目目录下的绝对路径。
      let shown = under(root, target);
      let text = null, error = null;
      if (IMAGE_EXT.includes(ext)) {
        const asset = await materializeImage(shown, on);
        if (asset) shown = asset;
        else error = on ? "远程机器上的图片暂不支持预览" : "无法预览这张图片(过大或无法复制)";
      } else {
        try {
          text = await readTextFile(shown, { on });
          if (text === null) error = NOTICE;
        } catch {
          error = NOTICE;
        }
      }
      if (this.file !== path || !this.current(context)) return;
      this.preview = { path: shown, text, error };
      primePreview(this.preview);
      this.loadingFile = false;
      cx.notify();
    });
  }

  /** 树行:一次最多 TOTAL 行,深度上限 40(病态目录不炸栈)。 */
  rows(prefix, depth, out, t) {
    if (out.length >= TOTAL || depth > 40) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      if (out.length >= TOTAL) break;
      const path = prefix ? `${prefix}/${entry.name}` : entry.name, open = this.folders.has(path);
      out.push(h_flex().id(`panels-file-${path}`).h(28).flex_none().pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(7).cursor_pointer()
        .when(this.file === path, (el) => el.bg(t.selected))
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => (entry.dir ? this.toggle(path, cx) : this.show(path, cx)))
        .on_mouse_down("right", (_e, cx) => { this.menu = entry.dir ? null : path; cx.notify(); })
        .child(entry.dir ? svg(`mods/soloport-panels/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
        .child(svg(`mods/soloport-panels/${entry.dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().child(entry.name)));
      if (entry.dir && open) this.rows(path, depth + 1, out, t);
    }
    return out;
  }

  render(cx) {
    if (key() !== this.context?.key) {
      // 窗口不活跃时不扫(契约):回来后的第一次render或定时器再建上下文。
      if (window()?.active !== false) this.refresh(cx);
    } else this.refreshIfDue(cx);
    const t = theme();
    const bare = props()?.bare === true;
    const toolbar = h_flex().h(bare ? 32 : 42).flex_none().px(14).gap(8).items_center()
      .when(bare, (el) => el.text_size(12.5))
      .when(!bare, (el) => el.border_b(1).border_color(t.border))
      .when(Boolean(this.file), (el) => el.child(div().id("panels-files-back").w(20).flex_none().cursor_pointer().text_color(t.muted)
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => { this.show(null); cx.notify(); })
        .child("←")))
      .child((bare ? div().font_medium() : div().font_semibold()).child("Files"))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(bare ? 12.5 : 12).text_color(t.dim)
        .child(this.file ?? this.root?.split(/[\\/]/).pop() ?? "未选择目录"))
      .when(Boolean(this.file), (el) => el.child(h_flex().id("panels-files-vscode").h(24).flex_none().px(8).rounded(6).items_center()
        .text_size(12).text_color(t.foreground).bg(t.raised).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { cx.spawn(async () => { await openInVSCode({ path: under(this.root, this.file) }); }); })
        .child("VS Code 打开")));
    return v_flex().id("panels-files").size_full().min_h(0).overflow_hidden().text_color(t.foreground).text_size(13)
      .when(!bare, (el) => el.rounded(10).bg(t.background).border_1().border_color(t.border))
      .relative()
      .child(toolbar)
      .when(!this.file, (el) => el.child(v_flex().id("panels-files-tree").flex_1().min_h(0).overflow_y_scrollbar().p(6)
        .children(this.rows("", 0, [], t))
        .when(Boolean(this.error) || !this.entries.get("")?.length, (el) => el.child(div().p(8).text_size(12).text_color(t.dim)
          .child(this.error || (this.loading ? "正在读取…" : this.root ? "空目录" : "未选择目录"))))
        .when(this.limited, (el) => el.child(div().p(8).text_size(11).text_color(t.dim)
          .child("列表已达上限(每目录 500 条、总计 5000 条)")))))
      .when(Boolean(this.file), (el) => el.child(this.loadingFile || !this.preview
        ? div().p(12).text_color(t.dim).child("正在读取…")
        : v_flex().flex_1().min_h(0).child(renderPreview(this.preview))))
      .when(Boolean(this.menu), (el) => el.child(renderFileMenu(t, under(this.root, this.menu), () => { this.menu = null; })));
  }
}
