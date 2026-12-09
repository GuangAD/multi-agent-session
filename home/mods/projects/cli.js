// projects.callCli:mod 侧调 CLI 的唯一入口(spec.md 模块契约)。
// T9~T12/T16/T17 一律经这里调用,不在各自文件里再解析 CLI 路径(2026-12-03 评审裁定)。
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

// OSC app 归一表(C1 修复轮裁决):herdr 的 OSC app 上报串是「程序识别名」,不是本应用 CLI 插件 id。
// 出厂 programs.json 的 match 字段(.reference/herdr-app-0.1.17/defaults/programs.json):
// claude 条目 match ["claude-code"]、antigravity 条目 match ["agy"]、kimi 条目 match
// ["kimi-code","kimicodecli"];codex/pi 无 match(上报串即插件 id),原样。
// 原串直存记录会让续接 resume --agent 落 AGENT_UNKNOWN、adopt 把导入记录的规范 id
// 覆写成上报串、图标路径 icons/<agentId>.svg 落空。
// Why: 静态只读映射,不是第二份 agent 存储——不读写文件、不引 npm、CLI 侧 agentById 别名表不动;
// 未知 app 原样保留(brief 第 5 节第 52 条:五家之外不支持导入/续接,但允许启动)。
const AGENT_APP_ALIASES = {
  "claude-code": "claude",
  "agy": "antigravity",
  "kimi-code": "kimi",
  "kimicodecli": "kimi"
};

/**
 * 身份串归一:app 非空优先(身份判定第一位),否则 programKey 非空(program.agent 为真才非空),
 * 都无 → null(shell)。归一表命中换规范 id,未命中原样返回。写记录 agentId 与 adopt 判断前一律先过这里。
 */
export function normalizeAgentId(app, programKey) {
  const raw =
    typeof app === "string" && app !== ""
      ? app
      : typeof programKey === "string" && programKey !== ""
        ? programKey
        : null;
  if (raw === null) return null;
  const canonical = AGENT_APP_ALIASES[raw];
  return typeof canonical === "string" && canonical !== "" ? canonical : raw;
}

// 模块级缓存:模块代码按源码版本单次加载、被所有副本共享(AGENTS.md「A mod」节),缓存命中即全副本受益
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

/** 构造带 code(与可选 detail)的 Error,供 cliErrorText 按 code 出中文提示。 */
function cliError(code, message, detail) {
  const error = new Error(message);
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
 * 成功返回封套里的 data;exec 失败或封套 ok:false 都抛带 code/message/detail 的错,
 * 调用方按 code 出中文提示(cliErrorText),不吞。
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
  // CLI 约定:失败封套写 stderr(一行 JSON),退出码 1=运行失败 2=用法错误
  const parsed = tryParse(result.stderr);
  if (parsed && parsed.ok === false && parsed.error) {
    throw cliError(parsed.error.code, parsed.error.message, parsed.error.detail);
  }
  throw cliError("CLI_IO", `CLI 以退出码 ${result.code} 失败且没有结构化错误`, snippet(result.stderr) || snippet(result.stdout));
}

/** 按错误 code 出中文提示;未知 code 退回 CLI 自己的 message。 */
export function cliErrorText(error) {
  const code = error && error.code;
  switch (code) {
    case "CLI_NOT_FOUND":
    case "CLI_EXEC":
    case "CLI_IO":
      return error.message;
    case "NODE_TOO_OLD":
      return "机器上的 Node 版本过低:需要 Node ≥ 22 才能读写记录";
    case "SQLITE_UNAVAILABLE":
      return "记录库不可用:需要 Node ≥ 22.13,或本机 Node 的 sqlite 模块不可用";
    case "STORE_LOCKED":
      return "记录文件正被其他进程占用,稍后会自动重试";
    case "STORE_CORRUPT":
      return "记录文件损坏:坏文件已留档,从空库继续";
    case "STORE_IO":
      return "记录文件读写失败:请检查磁盘与权限";
    case "PROJECT_NOT_FOUND":
      return "项目记录不存在:可能已被移除";
    case "PROJECT_EXISTS":
      return "项目已存在";
    case "SESSION_NOT_FOUND":
      return "会话记录不存在:可能已被删除";
    case "AGENT_UNKNOWN":
      return "未知的 agent";
    case "USAGE":
      return "CLI 参数用法错误";
    default:
      return `CLI 调用失败:${(error && error.message) || String(error)}`;
  }
}
