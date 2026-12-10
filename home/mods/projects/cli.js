// projects.callCli:mod 侧调 CLI 的唯一入口(spec.md 模块契约),三层:serve → 一次性 → 抛错。
// serve 层走回环 TCP 帧协议(T3 交付;协议常量与 cli/src/serve/server.ts 两侧钉同一值,改动必须
// 两侧同步,两处文件头互指)。serve 不可用(未起/崩溃/版本不匹配/端口被占/超时/帧损坏)整体
// 静默转一次性子进程(原实现原样保留),不新增用户可见错误;两层全败才抛错,错误形状不变。
// T9~T12/T16/T17 一律经这里调用,不在各自文件里再解析 CLI 路径(2026-12-03 评审裁定)。
//
// 路径解析按序探测两个候选,找到即缓存;失败不缓存,下一轮重试(便于用户后来补装):
//   1) <appHome()>/../cli/dist/main.js —— 仓库自持 home(HERDR_APP_HOME=<repo>/home)
//      与发行布局(<install>/home 与 <install>/cli 同级);
//   2) <appHome()>/cli/dist/main.js    —— CLI JS 拷进 herdr home 的布局。
// 存在性用 readTextFile(path) === null 判定(缺文件),只探测不解析内容。
//
// mod 纪律:QuickJS 沙箱无 node:path,路径用字符串拼接;无顶层 await;本文件不持有 cx、不起定时器
// (serve 超时不用 setTimeout,读循环按截止时刻检查);拉起 serve 归 CLI 一次性收尾,mod 不拉。

import { appHome, exec, readTextFile } from "herdr";
import net from "net";

const CLI_CANDIDATES = ["../cli/dist/main.js", "cli/dist/main.js"];

// serve 客户端协议常量(spec.md「数据结构」serve 协议/端口节;与 cli/src/serve/server.ts 钉同一值,
// 改动必须两侧同步:SERVE_PORT ↔ SERVE_PORT、EXPECTED_SERVE_VERSION ↔ SERVE_VERSION——后者随
// cli/package.json version 同步改,两侧互指;SOLOPORT_SERVE_PORT 是 CLI 侧测试隔离用 env,mod 不读)
const SERVE_HOST = "127.0.0.1";
const SERVE_PORT = 47813;
const EXPECTED_SERVE_VERSION = "0.1.0";
// 分级超时(serve 不感知客户端超时,僵死防线归本文件):connect/hello 各 300ms,
// 请求 5000ms 覆盖 worktree create 一类 git 慢命令
const CONNECT_TIMEOUT_MS = 300;
const HELLO_TIMEOUT_MS = 300;
const REQUEST_TIMEOUT_MS = 5000;
// 单命令组的 serve method 必须写全两级(cli/src/commands 各 defineCommand 的注册名:scan→list、
// import→run、resume→build):mod 调用方 argv 走省略 action 形态(["scan","--project",…]),
// 这里换算回全名才与一次性路径同语义,服务端不会从帧里替我们补 action
const SOLE_GROUP_ACTIONS = { scan: "list", import: "run", resume: "build" };
// 慢命令旁路(门 3 真机发现):本仓库 worktree create 检出 3.8 万文件实测 >40s,mod 侧 5s 截止
// 必先触发 → 回退重跑撞「目标已存在」。这类低频重活直接走一次性进程——exec 无超时,跑多久等都行,
// 也无双执行窗口。CLI 侧命令注册名变化时须同步此处。
const SERVE_SKIP_METHODS = new Set(["worktree create", "worktree remove", "import run"]);
// 慢命令的 exec 超时:宿主 exec 默认 30s(EXEC_LIMIT)会掐死大仓库检出;EXEC_MAX=600s 是宿主上限。
// 判据与 SERVE_SKIP_METHODS 同一组命令(它们的耗时天花板就是这套超时存在的理由)。
const EXEC_TIMEOUT_MS = 600000;
// scan 只读:serve 5s 截止回退无害(重跑不写库),但回退后的 exec 也要放大超时(大历史扫描)
const SLOW_EXEC_METHODS = new Set([...SERVE_SKIP_METHODS, "scan list"]);
function slowExec(args) {
  const group = args[0];
  const soleAction = typeof group === "string" ? SOLE_GROUP_ACTIONS[group] : undefined;
  const action = soleAction !== undefined ? soleAction : args[1];
  return typeof group === "string" && typeof action === "string"
    && SLOW_EXEC_METHODS.has(`${group} ${action}`);
}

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

// ---------------------------------------------------------------------------
// serve 客户端(T4):单请求单连接(connect → hello 校版本 → 请求帧 → 应答帧 → close)。
// 帧形状/握手时序/转义以 cli/src/serve/server.ts 为准:应答帧一律 ASCII(服务端 \uXXXX 转义),
// 按字节拼串后 JSON.parse;帧边界 \n;请求方向不要求转义。VERSION_MISMATCH 应答冲刷后 serve
// 进程即退、端口释放,收到即转一次性路径,不重试连接;同一连接握手通过后可直接续发请求帧。
// ---------------------------------------------------------------------------

// 请求 id 计数器:单请求单连接,服务端原样回显 id,自增只为每笔请求对得上自己的应答帧
let serveRequestId = 0;

// TextDecoder 惰性单例(沙箱解码能力未证实,先探测再用;decode 默认非流式,共享安全)
let serveTextDecoder = null;

/** 应答帧字节 → 文本:服务端保证帧内全 ASCII(0x80 以上已转义),按字节拼串无损;
 * TextDecoder 可用则优先,不可用(沙箱解码能力未证实)退回分批 String.fromCharCode。 */
function bytesToText(chunk) {
  if (typeof TextDecoder === "function") {
    if (serveTextDecoder === null) serveTextDecoder = new TextDecoder();
    return serveTextDecoder.decode(chunk);
  }
  let text = "";
  for (let at = 0; at < chunk.length; at += 4096) {
    text += String.fromCharCode.apply(null, chunk.subarray(at, at + 4096));
  }
  return text;
}

/** 读到一帧完整行(至 \n);截至时刻未得完整行即放弃并抛内部错。socket.read 是 pull 模式无短超时,
 * 截止检查只能落在两次 read 之间;完全静默的对端由宿主侧 socket I/O 超时兜底,不会永久挂起。 */
async function serveReadLine(socket, deadline, state) {
  for (;;) {
    const newlineAt = state.pending.indexOf("\n");
    if (newlineAt !== -1) {
      const line = state.pending.slice(0, newlineAt);
      state.pending = state.pending.slice(newlineAt + 1);
      return line;
    }
    if (Date.now() > deadline) {
      throw new Error("serve 应答超时:截止时刻未得完整帧");
    }
    const chunk = await socket.read(64 * 1024);
    if (chunk === null) {
      throw new Error("serve 连接已断(EOF)");
    }
    state.pending += bytesToText(chunk);
  }
}

/** 应答行 → 封套;坏 JSON 或形状不对(ok 非 true/false、失败缺 code/message)→ null(帧损坏)。 */
function parseServeEnvelope(line) {
  const parsed = tryParse(line);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  if (parsed.ok !== true && parsed.ok !== false) return null;
  if (parsed.ok === false) {
    const error = parsed.error;
    if (
      error === null ||
      typeof error !== "object" ||
      typeof error.code !== "string" ||
      typeof error.message !== "string"
    ) {
      return null;
    }
  }
  return parsed;
}

/**
 * 单次 serve 请求:连接 → hello 握手校版本 → 请求帧 → 应答帧 → 关闭,应答封套原样返回
 * (ok:true 带 data / ok:false 带 error,与一次性进程 stdout/stderr 封套同形)。
 * 任何传输层失败(连接拒绝/超时/EOF/版本不匹配/帧损坏/id 不符)抛内部错,由 tryServeCall 吞掉;
 * argv 不足两级构不成 method 时同样抛(--help 一类用法层调用本就只能走一次性进程)。
 */
async function serveCall(args) {
  const group = args[0];
  const soleAction = typeof group === "string" ? SOLE_GROUP_ACTIONS[group] : undefined;
  const action = soleAction !== undefined ? soleAction : args[1];
  if (typeof group !== "string" || typeof action !== "string") {
    throw new Error("argv 不足两级,构不成 serve method");
  }
  const method = `${group} ${action}`;
  const rest = soleAction !== undefined ? args.slice(1) : args.slice(2);
  const requestId = serveRequestId;
  serveRequestId += 1;

  const connectDeadline = Date.now() + CONNECT_TIMEOUT_MS;
  const socket = await net.connect(SERVE_HOST, SERVE_PORT);
  try {
    if (Date.now() > connectDeadline) {
      throw new Error("serve 连接超时");
    }
    const state = { pending: "" };
    await socket.write(`${JSON.stringify({ id: requestId, method: "hello", args: [EXPECTED_SERVE_VERSION] })}\n`);
    const hello = parseServeEnvelope(await serveReadLine(socket, Date.now() + HELLO_TIMEOUT_MS, state));
    if (hello === null || hello.id !== requestId) {
      throw new Error("serve 握手帧损坏");
    }
    const version = hello.data !== null && typeof hello.data === "object" ? hello.data.version : undefined;
    if (hello.ok !== true || version !== EXPECTED_SERVE_VERSION) {
      // VERSION_MISMATCH(或应答版本对不上):服务端已拒服并退场,直接转一次性,不重试连接
      throw new Error("serve 版本不匹配");
    }
    await socket.write(`${JSON.stringify({ id: requestId, method, args: rest })}\n`);
    const envelope = parseServeEnvelope(await serveReadLine(socket, Date.now() + REQUEST_TIMEOUT_MS, state));
    if (envelope === null || envelope.id !== requestId) {
      throw new Error("serve 应答帧损坏");
    }
    return envelope;
  } finally {
    // 异常路径一并关,不留连接
    socket.close();
  }
}

/** serveCall 的静默外壳:传输层内部错一律吞掉换 null,callCli 据此转一次性路径;错误不外泄。 */
async function tryServeCall(args) {
  // 慢命令旁路:method 命中 SERVE_SKIP_METHODS 直接转一次性,不经 serve——
  // 它们的执行时长(大仓库检出/扫描)远超 mod 侧截止,超时回退会造成命令双执行
  const group = args[0];
  const soleAction = typeof group === "string" ? SOLE_GROUP_ACTIONS[group] : undefined;
  const action = soleAction !== undefined ? soleAction : args[1];
  if (typeof group === "string" && typeof action === "string"
    && SERVE_SKIP_METHODS.has(`${group} ${action}`)) {
    return null;
  }
  try {
    return await serveCall(args);
  } catch {
    return null;
  }
}

/**
 * mod 侧调 CLI 的唯一入口,三层:serve → 一次性 → 抛错。先走 serveCall(常驻,单次 5-20ms),
 * 传输层任何失败静默转一次性路径(serveCall 返回 null 才回退;serve 的业务失败封套 ok:false
 * 与一次性路径同形上抛,不回退重跑——写命令回退会双执行)。一次性路径:把 argv 交给机器上的
 * node 跑 cli/dist/main.js,解 JSON 封套。成功返回封套里的 data;exec 失败或封套 ok:false 都
 * 抛带 code/message/detail 的错,调用方按 code 出中文提示(cliErrorText),不吞。
 */
export async function callCli(args, opts) {
  const envelope = await tryServeCall(args);
  if (envelope !== null) {
    if (envelope.ok === true) return envelope.data;
    throw cliError(envelope.error.code, envelope.error.message, envelope.error.detail);
  }
  const cliMain = await resolveCliMain();
  if (cliMain === null) {
    throw cliError("CLI_NOT_FOUND", "找不到随包 CLI(cli/dist/main.js):需要机器上有 Node ≥ 22 且随包 CLI 完整");
  }
  let result;
  try {
    const cwd = opts && typeof opts.cwd === "string" && opts.cwd !== "" ? opts.cwd : undefined;
    const options = cwd === undefined ? {} : { cwd };
    // 慢命令显式放大 exec 超时(门 3 真机缺陷):宿主 exec 默认 30s 硬超时(EXEC_LIMIT,mod.rs),
    // 会掐死大仓库的 worktree create(实测 >40s)。上限 EXEC_MAX=600s。快速命令不吃这个值。
    if (slowExec(args)) options.timeout = EXEC_TIMEOUT_MS;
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
