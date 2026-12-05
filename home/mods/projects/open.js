// 会话打开(T11):点一条会话行 → 活会话只聚焦,否则起终端续接并认领原记录
// (spec 模块契约 projects.openSession 的生产面、brief 第 5 节第 42、43、47 条)。
//
// 两条路(契约完成标准 1):
//   活会话 = 记录 terminalId 仍在 terminals() 且对应 tab 在 panes() 里 app 非空
//            → run("terminal.show", {terminal}) 聚焦,不起新终端;
//            已有别的 tab 贴着同一记录的认领标签 → 同样只聚焦那条(见下方 I1 说明);
//   否则续接:resume 出 argv → 按 worktree 目录是否存在定目标目录 → tab.new(项目 space)
//            → 唯一名反查 tab 后清回标签名 → hc 贴 soloport.session=<recordId> → record claim
//            → 登记回填待办(backfill.js,由 main.js 的泵起任务)。
//   重启后 kept pane 是干净 shell(app 为空),不能当活会话 —— 这正是判据里 app 非空的原因。
//
// 并发与重复认领(评审 I1 修复轮 1):同一记录同时只允许一次续接在跑(模块级 opening 集),且认领前
// 先看有没有别的 tab 已贴着同一记录的认领标签——有就只聚焦它,不再贴标签/claim。
// 两条 tab 同贴一个 recordId 时记录只能有一个 terminalId,观测器每轮会在两条 tab 间交替 adopt
// (record bind-terminal + touch,约 2 次 CLI 进程/秒)且永不收敛,故从源头挡住。
//
// mod 纪律:无 npm、不持有 cx(cx 只作参数,只在单次调用/单次 spawn 体内用)、cx.timer 不在本文件、
// 不用 setTimeout(回填的等待在 backfill.js 用 cx.sleep)、无顶层 await;记录只经 ./cli.js 的 callCli 写。
import { notify, panes, run, terminals } from "herdr";
import { callCli, cliErrorText } from "./cli.js";
import { awaitTab, resolveSpace, uniqueName } from "./space-resolve.js";
import { CLAIM_LABEL, labelTerminal } from "./claim.js";
import { queueBackfill } from "./backfill.js";

/** 路径比较键:反斜杠归一成正斜杠、去尾斜杠;盘符路径(Windows)折叠大小写。
 *  与 space-resolve.js / observer.js 的私有 pathKey 同规则(它们未导出,本文件再写一份)。 */
function pathKey(value) {
  const unified = String(value).replace(/\\/g, "/").replace(/\/+$/, "") || "/";
  return /^[a-z]:\//i.test(unified) ? unified.toLowerCase() : unified;
}

/** 按 code 出中文提示;SPACE_LOOKUP_TIMEOUT 是本 mod 自己的中文错(resolveSpace 抛的),用消息本身。 */
function errorText(error) {
  if (error && error.code === "SPACE_LOOKUP_TIMEOUT") return error.message;
  return cliErrorText(error);
}

/** 记录的 agent 规范 id;没有(shell 会话)返回空串。 */
function agentOf(session) {
  return typeof session.agentId === "string" && session.agentId !== "" ? session.agentId : "";
}

/**
 * 活会话判据(契约完成标准 1):记录的 terminalId 仍是活终端,且该终端所属 tab 在 panes() 里
 * app 非空(= 这个 pane 上还有 agent 在跑)。重启后 kept pane 是干净 shell,app 为空 → 不算活会话。
 */
function isLiveSession(session) {
  const terminalId = typeof session.terminalId === "string" ? session.terminalId : "";
  if (terminalId === "") return false;
  const known = terminals().some(
    (terminal) => terminal && terminal.address === terminalId && terminal.state === "live"
  );
  if (!known) return false;
  return panes().some(
    (pane) => pane && pane.terminal === terminalId && typeof pane.app === "string" && pane.app !== ""
  );
}

/** 正在续接中的 recordId(评审 I1):双击的第二下在第一条 tab 还没出现在 panes() 前就到了,
 *  isLiveSession 与标签都还看不到它,靠这个集挡住「同一条记录建两条终端、各贴一次标签」。 */
const opening = new Set();

/**
 * 已贴着同一记录认领标签的活终端(评审 I1):双击的第二下,或重启后保留的旧 kept shell 仍带着
 * soloport.session=<recordId>。命中就只聚焦它,不再贴标签、不再 claim —— 否则两条 tab 同贴一个
 * recordId,记录只能有一个 terminalId,观测器每轮交替 adopt,永久 1Hz 写记录。
 * @returns {string | null} 终端地址;没有返回 null
 */
function claimHolderTerminal(sessionId) {
  const holder = terminals().find(
    (terminal) =>
      terminal &&
      terminal.state === "live" &&
      typeof terminal.address === "string" &&
      terminal.address !== "" &&
      terminal.labels &&
      terminal.labels[CLAIM_LABEL] === sessionId
  );
  return holder ? holder.address : null;
}

/**
 * worktree 目录是否还在:经 CLI `worktree list` 的 dirExists(目录实况)判,mod 侧没有 fs。
 * 判不了(CLI 失败/git 缺失)按「还在」处理:不阻断这次续接,真不在时 tab.new 与后面的提示兜底。
 */
async function worktreeExists(projectId, path) {
  if (typeof projectId !== "string" || projectId === "") return true;
  try {
    const data = await callCli(["worktree", "list", "--project", projectId]);
    const list = Array.isArray(data && data.worktrees) ? data.worktrees : [];
    const hit = list.find((entry) => entry && typeof entry.path === "string" && pathKey(entry.path) === pathKey(path));
    return hit !== undefined && hit.dirExists === true;
  } catch (error) {
    console.log(`projects: 无法确认 worktree 目录是否还在:${cliErrorText(error)}`);
    return true;
  }
}

/**
 * 目标目录(契约完成标准 3):worktree 会话先判目录存在,不在就退回项目目录并带 fallback。
 * @returns {Promise<{folder: string, fallback: boolean}>}
 */
async function resolveFolder(session, projectPath) {
  const worktreePath =
    session.worktree && typeof session.worktree.path === "string" ? session.worktree.path : "";
  if (worktreePath === "") return { folder: projectPath, fallback: false };
  if (await worktreeExists(session.projectId, worktreePath)) return { folder: worktreePath, fallback: false };
  return { folder: projectPath, fallback: true };
}

/**
 * 续接 argv(契约完成标准 2):`resume --agent <id> [--external <id>]` 取 {program,args,unsupportedResume}。
 * unsupportedResume 为真时只取 program、不带参数(CLI 只对「未知 agent + --command」回 true)。
 * 未知 agent:不带 --command 时 CLI 回 AGENT_UNKNOWN,改把记录里的 agentId 当启动命令原样拉起
 *   (记录里没有单独的 command 字段,agentId 就是这台机器上可执行的程序名候选)。
 * 记录没有 agentId(shell 会话)→ 起一条干净终端(argv 为空),不回填。
 * @returns {Promise<null | {argv: string[], unsupportedResume: boolean}>} null = 取不到,已提示
 */
async function resumePlan(agentId, externalSessionId) {
  if (agentId === "") return { argv: [], unsupportedResume: false };
  const args = ["resume", "--agent", agentId];
  const external = typeof externalSessionId === "string" ? externalSessionId : "";
  if (external !== "") args.push("--external", external);
  let spec;
  try {
    spec = await callCli(args);
  } catch (error) {
    if (!error || error.code !== "AGENT_UNKNOWN") {
      notify({ title: "无法续接会话", body: errorText(error), level: "error" });
      return null;
    }
    try {
      spec = await callCli(["resume", "--agent", agentId, "--command", agentId]);
    } catch (retry) {
      notify({ title: "无法续接会话", body: errorText(retry), level: "error" });
      return null;
    }
  }
  const program = spec && typeof spec.program === "string" ? spec.program : "";
  if (program === "") {
    notify({ title: "无法续接会话", body: "续接命令没有给出启动程序", level: "error" });
    return null;
  }
  const unsupportedResume = spec.unsupportedResume === true;
  if (unsupportedResume) return { argv: [program], unsupportedResume };
  const extra = Array.isArray(spec.args) ? spec.args.filter((part) => typeof part === "string") : [];
  return { argv: [program, ...extra], unsupportedResume };
}

/**
 * 用途：按一条记录打开会话(聚焦已有终端,或起终端续接)(契约函数节 openSession)。
 * 怎么用：可重复点击。①记录有活终端 → 只聚焦;②已有别的 tab 贴着同一记录的认领标签 → 也只聚焦;
 *   ③同一记录已有一次续接在跑(双击) → 直接返回 null;都不命中才续接并认领(见文件头 I1 说明)。
 *   ctx.projectPath 是项目目录绝对路径;ctx.spaceId 是项目记录上的 space 指针(有就不必按 cwd 反查)。
 *   cx 是发起调用的 cx.spawn 给的 AsyncContext(space/tab 反查要用 cx.sleep)。
 * 出错时：不抛;失败时 notify 一行中文,记录状态不变。
 * @param {object} s        会话记录(session get / session list 的原样条目)
 * @param {{projectPath: string, spaceId?: string | null}} ctx
 * @param {import("gpui-kit").AsyncContext} cx
 * @returns {Promise<null | {focused: boolean, folder: string, fallback: boolean}>}
 *   focused 真 = 只聚焦、没起终端;fallback 真 = worktree 目录不在、退到项目目录续接。
 */
export async function openSession(s, ctx, cx) {
  const session = s && typeof s === "object" ? s : null;
  const options = ctx && typeof ctx === "object" ? ctx : {};
  const projectPath = typeof options.projectPath === "string" ? options.projectPath : "";
  if (session === null || typeof session.id !== "string" || session.id === "") return null;
  if (projectPath === "") {
    notify({ title: "无法打开会话", body: "找不到会话所属项目的目录", level: "error" });
    return null;
  }

  // ① 记录里有活终端在管这条会话:只聚焦(契约完成标准 1)
  if (isLiveSession(session)) {
    run("terminal.show", { terminal: session.terminalId });
    return { focused: true, folder: projectPath, fallback: false };
  }

  // ② 记录没有活终端,但已有别的 tab 贴着同一记录的认领标签(双击的第二下、旧 kept shell 的残留标签):
  //    只聚焦它,不再贴一次标签、不再 claim 一次 —— 两条 tab 同贴一个 recordId 会触发观测器交替 adopt
  const holder = claimHolderTerminal(session.id);
  if (holder !== null) {
    run("terminal.show", { terminal: holder });
    return { focused: true, folder: projectPath, fallback: false };
  }

  // ③ 同一记录已有一次续接在跑(双击,第一条 tab 还没出现在 panes() 里):不再起第二条终端
  if (opening.has(session.id)) {
    console.log(`projects: 会话正在打开中,忽略重复点击:${session.id}`);
    return null;
  }
  opening.add(session.id);
  try {
    return await resumeOpenSession(session, options, projectPath, cx);
  } finally {
    opening.delete(session.id);
  }
}

/**
 * 续接路径(契约完成标准 2、3):worktree 目录判定 → resume argv → tab.new → 清唯一名 → 贴认领标签
 * → record claim → 登记回填待办。openSession 的 ①②③ 都未命中时才走到这里。
 * @param {object} session
 * @param {{spaceId?: string | null}} options   projectPath 单独传(本函数的 JSDoc 不为它再要求一次)
 * @param {string} projectPath
 * @param {import("gpui-kit").AsyncContext} cx
 * @returns {Promise<null | {focused: boolean, folder: string, fallback: boolean}>}
 */
async function resumeOpenSession(session, options, projectPath, cx) {
  const target = await resolveFolder(session, projectPath);
  if (target.fallback) {
    notify({
      title: "worktree 目录已不存在",
      body: `已改用项目目录续接:${target.folder}`,
      level: "warning"
    });
  }

  const plan = await resumePlan(agentOf(session), session.externalSessionId);
  if (plan === null) return null;
  if (plan.unsupportedResume) {
    notify({
      title: "该 agent 暂不支持自动续接",
      body: `已按原命令启动:${plan.argv[0]}`,
      level: "warning"
    });
  }

  let spaceId;
  try {
    spaceId = await resolveSpace(
      {
        projectId: typeof session.projectId === "string" ? session.projectId : "",
        path: projectPath,
        spaceId: typeof options.spaceId === "string" ? options.spaceId : null
      },
      cx
    );
  } catch (error) {
    notify({ title: "打开会话失败", body: errorText(error), level: "error" });
    return null;
  }

  const tabName = uniqueName("tab");
  const startedAt = Date.now(); // 回填的新鲜度基准:终端创建时刻
  run("tab.new", {
    name: tabName,
    space: spaceId,
    folder: target.folder,
    ...(plan.argv.length > 0 ? { argv: plan.argv } : {})
  });
  const tab = await awaitTab(cx, spaceId, tabName);
  if (tab === null) {
    notify({
      title: "打开会话未完成",
      body: "新终端可能已经打开,但没能定位它的地址;这条会话暂未认领",
      level: "warning"
    });
    return null;
  }
  // 唯一名只是反查手段,不能留在标签栏(T10 的 I1 教训):反查到就清回 herdr 的自动数字名
  try {
    run("tab.rename", { id: tab.tabId, name: "" });
  } catch (error) {
    console.log(`projects: 标签页名未清回:${String(error)}`);
  }

  await labelTerminal(tab.terminal, session.id); // 失败只记日志:记录还有 terminalId 兜底
  try {
    await callCli(["record", "claim", "--id", session.id, "--terminal", tab.terminal]);
  } catch (error) {
    notify({
      title: "会话未认领",
      body: `终端已打开,但没能把会话记录绑到它:${errorText(error)}`,
      level: "error"
    });
    return { focused: false, folder: target.folder, fallback: target.fallback };
  }

  // 回填按「实际续接目录」扫描:scan 的候选以 cwd 与 --project 精确相等筛(cli/src/agents/path-match.ts),
  // worktree 会话的 cwd 就是 worktree 目录,拿项目目录扫不到新对话;非 worktree 时两者是同一路径。
  if (agentOf(session) !== "") queueBackfill(session, { projectPath: target.folder, startedAt });
  return { focused: false, folder: target.folder, fallback: target.fallback };
}

/**
 * 用途：会话行点击的入口。行模型 SessionRow(T9 定形)只有展示字段,拿不到记录与项目路径。
 * 怎么用：rows.js 的 on_click 在 cx.spawn 里调用;先 `session get` 取记录,再 `project list` 取目录与
 * space 指针,然后走 openSession。点一次读一次(记录是 CLI 的唯一真值),不缓存。
 * 出错时：不抛;记录或项目取不到时 notify 一行中文。
 * @param {string} sessionId
 * @param {import("gpui-kit").AsyncContext} cx
 */
export async function openSessionById(sessionId, cx) {
  if (typeof sessionId !== "string" || sessionId === "") return null;
  let session = null;
  try {
    const data = await callCli(["session", "get", "--id", sessionId]);
    session = data && data.session ? data.session : null;
  } catch (error) {
    notify({ title: "无法打开会话", body: errorText(error), level: "error" });
    return null;
  }
  if (session === null) {
    notify({ title: "无法打开会话", body: "会话记录不存在:可能已被删除", level: "error" });
    return null;
  }
  let project = null;
  try {
    const data = await callCli(["project", "list"]);
    const projects = Array.isArray(data && data.projects) ? data.projects : [];
    project = projects.find((entry) => entry && entry.id === session.projectId) ?? null;
  } catch (error) {
    notify({ title: "无法打开会话", body: errorText(error), level: "error" });
    return null;
  }
  if (project === null || typeof project.path !== "string" || project.path === "") {
    notify({ title: "无法打开会话", body: "会话所属项目记录不存在:可能已被移除", level: "error" });
    return null;
  }
  return openSession(
    session,
    { projectPath: project.path, spaceId: typeof project.spaceId === "string" ? project.spaceId : null },
    cx
  );
}
