// T13「用 VS Code 打开」与文件右键项(打开 / 在资源管理器中显示 / 复制路径)。
// Windows 上 `code` 在 PATH 上是 bash 脚本 `code` 与 `code.cmd`(本机实测 where code →
// C:\Program Files\Microsoft VS Code\bin\code 与 …\bin\code.cmd,没有 code.exe),直接 spawn
// `code` 找不到可执行的 .exe;仓库 src/main/ipc/open-in-editor.ts 有同源教训(命中 code.cmd,
// 无 shell 执行 .cmd 恒失败)。herdr 的 exec 对 .cmd 走 cmd.exe 包装,本机实测 hc exec code.cmd
// 成功(见报告);失败或未装只 notify 一次,不重试、不抛。
import { h_flex, v_flex } from "gpui-base";
import { exec, notify, window } from "herdr";

const FAIL_OPEN = "无法打开 VS Code";
const FAIL_REVEAL = "无法在资源管理器中显示";
const FAIL_COPY = "无法复制路径";

/** 失败一律 notify 一次并返回 false(契约:失败/未装 notify 错误,不抛、不重试)。 */
function fail(title) {
  notify({ title, level: "error" });
  return false;
}

/** 当前平台的 window().platform;herdr-app check 里没有窗口,按非 Windows 处理(那里不会点)。 */
function osName() {
  return window()?.platform ?? "linux";
}

/** 路径的父目录(不用 node:path:mod 侧只允许 herdr / gpui 与自身相对导入)。 */
function parentOf(path) {
  const parts = String(path).split(/[\\/]/);
  parts.pop();
  return parts.join("/");
}

/** 在当前平台拉起 file:line:col;成功(退出码 0)返回 true。 */
async function launch(target) {
  // Windows 直拉 code.cmd:PATH 上没有可执行的 code.exe(只有 bash 脚本 code 与 code.cmd),
  // 而 exec 的启动器对 .cmd 走 cmd.exe 包装,含空格的目标串原样传参不会散架。
  const command = osName() === "windows" ? "code.cmd" : "code";
  const r = await exec(command, ["-g", target]).catch(() => null);
  return Boolean(r && r.code === 0);
}

/**
 * 用途:用 VS Code 打开文件并定位到行列(spec 模块契约 panels.openInVSCode)。
 * 怎么用:line/col 缺省 1;目标串 <path>:<line>:<col>;成功 true。
 * 出错时:不抛;失败或未装 notify「无法打开 VS Code」并返回 false。
 */
export async function openInVSCode(p) {
  const path = typeof p?.path === "string" ? p.path : "";
  if (path === "") return fail(FAIL_OPEN);
  const line = Number.isFinite(p?.line) ? p.line : 1;
  const col = Number.isFinite(p?.col) ? p.col : 1;
  try {
    if (await launch(`${path}:${line}:${col}`)) return true;
  } catch {
    // 落到下面的统一提示
  }
  return fail(FAIL_OPEN);
}

/**
 * 用途:在系统文件管理器中定位文件(右键项之一)。
 * 怎么用:Windows 用 explorer /select,;macOS 用 open -R;其余用 xdg-open 打开父目录。
 * 出错时:不抛;启动失败 notify 并返回 false(explorer 成功也常返回 1,故只看能否启动)。
 */
export async function revealInExplorer(path) {
  const target = typeof path === "string" ? path : "";
  if (target === "") return fail(FAIL_REVEAL);
  try {
    if (osName() === "windows") await exec("explorer.exe", [`/select,${target}`]);
    else if (osName() === "macos") await exec("open", ["-R", target]);
    else await exec("xdg-open", [parentOf(target)]);
    return true;
  } catch {
    return fail(FAIL_REVEAL);
  }
}

/**
 * 用途:把文件路径复制到剪贴板(右键项之一)。cx 来自点击事件(本 mod 不持有 cx)。
 * 出错时:不抛;写剪贴板失败 notify 并返回 false。
 */
export function copyPath(cx, path) {
  try {
    cx.write_to_clipboard(String(path));
    notify({ title: "已复制路径", level: "success" });
    return true;
  } catch {
    return fail(FAIL_COPY);
  }
}

/**
 * 用途:文件右键菜单(打开 / 在资源管理器中显示 / 复制路径),由 Files 部件内联渲染。
 * 怎么用:path 是文件的绝对路径;close 清掉调用方的菜单态;菜单项自己 cx.notify 让面板重画。
 * 出错时:条目动作各自 notify,不抛;原型交互(点外、Esc 关闭)不在本任务范围。
 */
export function renderFileMenu(t, path, close) {
  const item = (id, label, action) =>
    h_flex().id(id).h(28).flex_none().px(10).items_center().rounded(6)
      .text_size(12).text_color(t.foreground).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => {
        close();
        action(cx);
        cx.notify();
      })
      .child(label);
  return v_flex().absolute().top(46).right(10).w(190).p(4).gap(1).rounded(8)
    .bg(t.popover).border_1().border_color(t.border).shadow_lg()
    .child(item("file-menu-code", "用 VS Code 打开", (cx) => {
      cx.spawn(async () => {
        await openInVSCode({ path });
      });
    }))
    .child(item("file-menu-reveal", "在资源管理器中显示", (cx) => {
      cx.spawn(async () => {
        await revealInExplorer(path);
      });
    }))
    .child(item("file-menu-copy", "复制路径", (cx) => copyPath(cx, path)));
}
