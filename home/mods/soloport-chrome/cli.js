// soloport-chrome.callCli:mod 侧调 CLI 的唯一入口(T2)。
// Why: herdr 不支持跨 mod 导入,跨 mod 复用只能拷文件 —— 本文件是
// home/mods/soloport-settings/cli.js 的剪裁副本,只保留「settings get」所需的路径探测与
// JSON 封套解析;改动请与 projects/cli.js、soloport-settings/cli.js 两处对齐。
//
// 路径解析按序探测两个候选,找到即缓存;失败不缓存,下一轮重试(便于用户后来补装):
//   1) <appHome()>/../cli/dist/main.js —— 仓库自持 home(HERDR_APP_HOME=<repo>/home)
//      与发行布局(<install>/home 与 <install>/cli 同级);
//   2) <appHome()>/cli/dist/main.js    —— CLI JS 拷进 herdr home 的布局。
// 存在性用 readTextFile(path) === null 判定(缺文件),只探测不解析内容。
//
// mod 纪律:QuickJS 沙箱无 node:path,路径用字符串拼接;无顶层 await;本文件不持有 cx、不起定时器。

import { appHome, exec, readTextFile } from "herdr";

const CLI_CANDIDATES = ["../cli/dist/main.js", "cli/dist/main.js"];

// 模块级缓存:模块代码按源码版本单次加载、被所有副本共享(AGENTS.md「A mod」节)。
let cachedCliMain = null;

function joinPath(base, relative) {
  const left = base.endsWith("/") || base.endsWith("\\") ? base : `${base}/`;
  return `${left}${relative}`;
}

/** 探测并缓存 CLI 主入口的绝对路径;找不到返回 null(不缓存失败)。 */
export async function resolveCliMain() {
  if (cachedCliMain !== null) return cachedCliMain;
  const base = appHome();
  if (typeof base !== "string" || base === "") return null;
  for (const relative of CLI_CANDIDATES) {
    const candidate = joinPath(base, relative);
    const probe = await readTextFile(candidate);
    if (probe !== null) {
      cachedCliMain = candidate;
      return cachedCliMain;
    }
  }
  return null;
}

/** 构造带 code(与可选 detail)的 Error 载体,供调用方按 code 归类。 */
function cliError(code, message, detail) {
  // Why 断言:Error 基类没有 code / detail 字段,这里是本 mod 与调用方约定的载体。
  const error = /** @type {any} */ (new Error(message));
  error.code = code;
  if (detail !== undefined && detail !== null && detail !== "") error.detail = detail;
  return error;
}

function tryParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function snippet(text) {
  const line = String(text ?? "").trim().split("\n")[0] ?? "";
  return line.slice(0, 200);
}

/**
 * mod 侧调 CLI 的唯一入口:把 argv 交给机器上的 node 跑 cli/dist/main.js,解 JSON 封套。
 * 成功返回封套里的 data;失败抛带 code/message/detail 的错,调用方按「未勾」处理。
 */
export async function callCli(args, opts) {
  const cliMain = await resolveCliMain();
  if (cliMain === null) {
    throw cliError("CLI_NOT_FOUND", "找不到随包 CLI(cli/dist/main.js):需要机器上有 Node ≥ 22 且随包 CLI 完整");
  }
  let result;
  try {
    const cwd = opts && typeof opts.cwd === "string" && opts.cwd !== "" ? opts.cwd : undefined;
    const options = cwd === undefined ? undefined : { cwd };
    result = await exec("node", [cliMain, ...args], options);
  } catch (error) {
    throw cliError("CLI_EXEC", `无法启动 CLI(需要机器上有 Node ≥ 22):${snippet(String(error))}`);
  }
  if (result.code === 0) {
    const parsed = tryParse(result.stdout);
    if (parsed && parsed.ok === true) return parsed.data;
    throw cliError("CLI_IO", "CLI 成功退出但输出不是有效 JSON", snippet(result.stdout) || snippet(result.stderr));
  }
  const parsed = tryParse(result.stderr);
  if (parsed && parsed.ok === false && parsed.error) {
    throw cliError(parsed.error.code, parsed.error.message, parsed.error.detail);
  }
  throw cliError("CLI_IO", `CLI 以退出码 ${result.code} 失败且没有结构化错误`, snippet(result.stderr) || snippet(result.stdout));
}
