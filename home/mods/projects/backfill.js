// 续接回填(T11):续接起的终端跑起 agent 后,把新对话的 agent 侧 id 写回原记录
// (spec 模块契约 observer.pump 的认领路径、brief 第 5 节第 45、46 条)。
// 轮询 `scan --project <续接目录> --agent <id>`:每 SCAN_POLL_MS 一次、上限 SCAN_WINDOW_MS。
//
// 挑候选三条件(评审 I2/I4 修复轮 1):
//   ① 未被导入或认领:该候选的 externalSessionId 不出现在现有记录里(别的记录已经指向它 = 不是新对话),
//      也不在进程内 taken 集里(已被别的回填挑走的新对话,不能再写进第二条记录);
//   ② 新鲜:候选 activityAt ≥ 本次续接的启动时间;
//   ③ 并发上限:同一 agent + 同一目录同一时刻只跑一个回填(后来者等它释放,不丢队列、不并发写)。
// 写回不因「id 已存在于别的记录」而拒绝(set-external 照写):同一对话的两个运行实例允许并存,不合并。
//
// 取舍(mod 侧拿不到 fs):mod 没有 node:fs,拿不到候选 filePath 的 mtime(契约要求的 mtime ≥ 启动时间),
// 按契约允许的近似口径用候选自带的 activityAt 当新鲜度——CLI 扫描器把它由 jsonl 的 updatedAt 或文件
// mtime 折算而来(cli/src/agents/plugins/*/scan.ts);两个条件合起来是「activityAt ≥ 启动时间 +
// externalSessionId 未出现在现有记录里」。全部候选都不带 activityAt 时(如 antigravity 缺 updatedAt)
// **不写回**:无法证明它比本会话新,写回会把别的旧对话 id + 标题写错到这条记录上;只记一行日志
// 「无法判定新对话」并保持原 externalSessionId(宁可少回填,不可写错)。
//
// 谁起任务:open.js 续接成功后只登记待办(queueBackfill),由 main.js 的泵认领并 cx.spawn 起
// backfillExternal —— 120 秒的等待不挂在点击处理器上,也不让本文件持有 cx。
//
// mod 纪律:无 npm、不持有 cx(cx 只作参数,等待用 cx.sleep)、不用 setTimeout、cx.timer 零使用、
// 无顶层 await、不写记录文件(只经 ./cli.js 的 callCli)、不直接读 agent 存储(只经 scan 命令)。
import { callCli, cliErrorText } from "./cli.js";

export const SCAN_POLL_MS = 2000;      // 轮询间隔(契约:2 秒一次)
export const SCAN_WINDOW_MS = 120_000; // 轮询上限(契约:120 秒)

const pending = [];          // 待起的回填待办(open.js 登记,main.js 的泵取走);同一记录只留一条
const running = new Map();   // 并发上限:同一 agent + 同一目录同一时刻只跑一个回填(后来者等它释放)
const taken = new Set();     // 已被某个回填挑走的 externalSessionId(进程内):同一新对话不写进两条记录

/** 登记一条回填待办(open.js 续接并认领成功后调用);只存纯数据,不存 cx。
 *  同一记录已有待办未起(连点、聚焦后重试)时替换成最新一条,不排队两次。 */
export function queueBackfill(session, params) {
  const id = session && typeof session.id === "string" ? session.id : "";
  if (id !== "") {
    for (let index = 0; index < pending.length; index += 1) {
      const job = pending[index];
      if (job && job.session && job.session.id === id) {
        pending[index] = { session, params };
        return;
      }
    }
  }
  pending.push({ session, params });
}

/** 取走当前全部回填待办(main.js 的泵每轮调用一次,取走即清空)。 */
export function takeBackfillJobs() {
  return pending.splice(0, pending.length);
}

/**
 * 扫描候选(cli/src/agents/agent-registry.ts 的 ImportCandidate;这里只声明回填用到的字段)。
 * @typedef {{externalSessionId: string, externalTitle?: string, activityAt?: string}} ScanCandidate
 */

/** 路径比较键:反斜杠归一成正斜杠、去尾斜杠;盘符路径(Windows)折叠大小写。
 *  与 space-resolve.js / observer.js 的私有 pathKey 同规则(它们未导出,本文件再写一份)。 */
function pathKey(value) {
  const unified = String(value).replace(/\\/g, "/").replace(/\/+$/, "") || "/";
  return /^[a-z]:\//i.test(unified) ? unified.toLowerCase() : unified;
}

/** ISO 时间串 → epoch ms;缺失或垃圾值返回 null(不抛)。 */
function stamp(text) {
  if (typeof text !== "string" || text === "") return null;
  const value = Date.parse(text);
  return Number.isFinite(value) ? value : null;
}

/** 时间最新的候选(activityAt 缺失按 0 排,不抛)。 */
function newest(list) {
  let best = list[0];
  for (const candidate of list) {
    if ((stamp(candidate.activityAt) ?? 0) > (stamp(best.activityAt) ?? 0)) best = candidate;
  }
  return best;
}

/**
 * 用途：把本轮扫描候选分成「可写回」与「无法判定新旧」两组(契约完成标准 2;规则见文件头的取舍)。
 * 怎么用：纯函数;records 是本轮 session list 的快照(sessionId 是本次续接的记录,自己的 id 不算「被认领」);
 *   taken 是进程内「已被别的回填挑走」的 externalSessionId 集合。
 * 出错时：不抛;候选缺 shape 的跳过。
 * @param {ScanCandidate[]} candidates
 * @param {Array<{id?: string, externalSessionId?: string}>} records
 * @param {string} sessionId
 * @param {number} startedAt  epoch ms,本次续接的启动时间
 * @param {Set<string>} taken
 * @returns {{fresh: ScanCandidate[], untimed: ScanCandidate[]}}
 *   fresh = 能证明比本次续接更新(activityAt ≥ startedAt)的候选;untimed = 未认领但缺 activityAt
 *   (无法证明新旧,只能记日志、不能写回);activityAt 早于 startedAt 的候选两边都不进。
 */
function classifyCandidates(candidates, records, sessionId, startedAt, taken) {
  const claimed = new Set();
  for (const record of records) {
    if (!record || record.id === sessionId) continue;
    const external = record.externalSessionId;
    if (typeof external === "string" && external !== "") claimed.add(external);
  }
  const fresh = [];
  const untimed = [];
  const list = Array.isArray(candidates) ? candidates : [];
  for (const candidate of list) {
    if (!candidate || typeof candidate.externalSessionId !== "string" || candidate.externalSessionId === "") continue;
    if (claimed.has(candidate.externalSessionId)) continue;
    if (taken.has(candidate.externalSessionId)) continue;
    const at = stamp(candidate.activityAt);
    if (at === null) {
      untimed.push(candidate);
      continue;
    }
    if (at >= startedAt) fresh.push(candidate);
  }
  return { fresh, untimed };
}

/** 一次扫描(失败只记日志,当 0 候选 —— 下一拍重试)。 */
async function scanList(folder, agentId) {
  try {
    const data = await callCli(["scan", "--project", folder, "--agent", agentId]);
    return Array.isArray(data && data.candidates) ? data.candidates : [];
  } catch (error) {
    console.log(`projects: 续接回填扫描失败:${cliErrorText(error)}`);
    return [];
  }
}

/** 命中候选后写回记录(不因 id 已存在于别的记录而拒绝);失败只记日志。 */
async function writeBack(sessionId, candidate) {
  const args = ["record", "set-external", "--id", sessionId, "--external", candidate.externalSessionId];
  const title = typeof candidate.externalTitle === "string" ? candidate.externalTitle : "";
  if (title !== "") args.push("--title", title);
  try {
    await callCli(args);
    return true;
  } catch (error) {
    console.log(`projects: 续接回填写回失败:${cliErrorText(error)}`);
    return false;
  }
}

/**
 * 用途：标题跟随(J-022 简化):对活跃且未锁定的会话重扫 agent 存储,把记录标题刷新为
 * candidate.latestTitle(pi:最新一条用户消息)/ externalTitle(claude:custom-title 等四级标题)。
 * 怎么用：main.js 的泵每 FOLLOW_SWEEP_MS 起一次(owner: null);按 externalSessionId 精确匹配候选,
 * 标题没变就不写;record.titleNamed(用户手动改名)的记录跳过。
 * 出错时：单条失败只记日志,不影响其余记录。
 * @param {Array<{id: string, agentId?: string, externalSessionId?: string, title?: string, titleNamed?: boolean, projectId?: string}>} records
 * @param {Array<{id: string, path: string}>} projects
 */
export async function refreshTitles(records, projects) {
  const pathById = new Map();
  for (const p of projects || []) {
    if (p && typeof p.id === "string") pathById.set(p.id, typeof p.path === "string" ? p.path : "");
  }
  for (const record of records || []) {
    if (!record || record.state !== "live" || record.titleNamed === true) continue;
    const agentId = typeof record.agentId === "string" ? record.agentId : "";
    const external = typeof record.externalSessionId === "string" ? record.externalSessionId : "";
    if (agentId === "" || external === "") continue;
    const folder = pathById.get(record.projectId) ?? "";
    if (folder === "") continue;
    try {
      const candidates = await scanList(folder, agentId);
      const hit = candidates.find((c) => c && c.externalSessionId === external);
      const title = hit && typeof hit.latestTitle === "string" && hit.latestTitle !== ""
        ? hit.latestTitle
        : (hit && typeof hit.externalTitle === "string" ? hit.externalTitle : "");
      if (title !== "" && title !== record.title) {
        await callCli(["record", "set-external", "--id", record.id, "--external", external, "--title", title]);
        console.log(`projects: 会话标题跟随更新:${record.id.slice(0, 8)} → ${title.slice(0, 40)}`);
      }
    } catch (error) {
      console.log(`projects: 标题跟随扫描失败:${error && error.message}`);
    }
  }
}

/**
 * 用途：续接后把新对话的 agent 侧 id 写回记录(契约函数节 backfillExternal)。
 * 怎么用：main.js 的泵从 takeBackfillJobs() 取到待办后调用;每 SCAN_POLL_MS 扫一次、上限 SCAN_WINDOW_MS;
 * 命中即 `record set-external --id --external [--title]`;同一 agent + 目录同一时刻只跑一个回填(并发上限)。
 * cx 是 cx.spawn 给的 AsyncContext(等待用 cx.sleep,不用 setTimeout)。
 * 出错时：不抛;超时或扫描失败只记日志,记录保持原 externalSessionId(下次续接可能指向旧对话,可接受)。
 * @param {object} s          续接的记录(session get / session list 的原样条目)
 * @param {{projectPath: string, startedAt: number}} p  续接时实际用的目录与启动时刻
 * @param {import("gpui-kit").AsyncContext} cx
 * @returns {Promise<boolean>} true = 已写回
 */
export async function backfillExternal(s, p, cx) {
  const session = s && typeof s === "object" ? s : null;
  const folder = p && typeof p.projectPath === "string" ? p.projectPath : "";
  const startedAt = p && typeof p.startedAt === "number" ? p.startedAt : 0;
  const agentId = session && typeof session.agentId === "string" ? session.agentId : "";
  if (session === null || typeof session.id !== "string" || session.id === "") return false;
  if (agentId === "" || folder === "") return false;
  const lock = `${agentId}\u0001${pathKey(folder)}`;
  const deadline = Date.now() + SCAN_WINDOW_MS;
  let held = false;
  try {
    // 并发上限(评审 I2):同一 agent + 目录同一时刻只跑一个回填;后来的待办等它释放,不丢队列。
    while (running.has(lock)) {
      if (running.get(lock) === session.id) {
        console.log(`projects: 同一记录的另一个回填还在跑,本次跳过:${session.id}`);
        return false;
      }
      if (Date.now() >= deadline) {
        console.log(`projects: 等待同一 agent 与目录的回填释放超时(${SCAN_WINDOW_MS}ms),本次跳过:${session.id}`);
        return false;
      }
      await cx.sleep(SCAN_POLL_MS);
    }
    running.set(lock, session.id);
    held = true;

    let records = [];
    try {
      const data = await callCli(["session", "list"]);
      records = Array.isArray(data && data.sessions) ? data.sessions : [];
    } catch (error) {
      console.log(`projects: 续接回填读记录失败,跳过本次回填:${cliErrorText(error)}`);
      return false;
    }
    let notedUntimed = false;
    for (;;) {
      const { fresh, untimed } = classifyCandidates(
        await scanList(folder, agentId),
        records,
        session.id,
        startedAt,
        taken
      );
      if (fresh.length > 0) {
        const picked = newest(fresh);
        taken.add(picked.externalSessionId); // 本轮挑走:同一新对话不再被别的待办写进另一条记录
        const written = await writeBack(session.id, picked);
        if (written) {
          console.log(`projects: 续接回填写回 ${picked.externalSessionId}`);
        } else {
          taken.delete(picked.externalSessionId); // 写回失败放回候选池,下一拍还能再试
        }
        return written;
      }
      if (!notedUntimed && untimed.length > 0) {
        notedUntimed = true;
        console.log(
          `projects: 续接回填无法判定新对话(候选都没有 activityAt),记录保持原 externalSessionId:${session.id}`
        );
      }
      if (Date.now() >= deadline) {
        console.log(`projects: 续接回填超时(${SCAN_WINDOW_MS}ms),记录保持原 externalSessionId:${session.id}`);
        return false;
      }
      await cx.sleep(SCAN_POLL_MS);
    }
  } catch (error) {
    console.log(`projects: 续接回填中断:${String(error)}`);
    return false;
  } finally {
    if (held) running.delete(lock);
  }
}
