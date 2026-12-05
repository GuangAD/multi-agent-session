// 续接认领标签(T11):给续接起的终端贴 soloport.session=<recordId>,观测器的认领路径据此复用原记录
// (observer.js 读 terminals()[].labels["soloport.session"],命中即 adopt、不新建)。
// 标签键固定 CLAIM_LABEL;值传 recordId(不是 externalSessionId)。
//
// hc 写法按出厂 mod 与 herdr.d.ts 的既有口径:`hc(["label", <终端地址>, "k=v"])`(出厂
// mods/sheet-side/agents.js 的 herdr.pinned 同形);hc 不因核心侧失败而 reject——失败也在
// 返回的 ExecResult.code 里,所以判 code 而不是只等 resolve。
//
// mod 纪律:无 npm、不持有 cx、不起定时器、无顶层 await;不写记录文件(记录只经 ./cli.js 的 callCli 写)。
import { hc } from "herdr";

/** 认领标签键(spec 数据结构节;值 = 记录 id)。 */
export const CLAIM_LABEL = "soloport.session";

/**
 * 用途：给终端贴认领标签(契约函数节 labelTerminal)。
 * 怎么用：标签值传 recordId;失败不影响续接本身(记录还有 terminalId 兜底)。
 * 出错时：不抛,失败写 console 一行并返回 false。
 * @param {string} terminal
 * @param {string} sessionId
 * @returns {Promise<boolean>}
 */
export async function labelTerminal(terminal, sessionId) {
  if (typeof terminal !== "string" || terminal === "") return false;
  if (typeof sessionId !== "string" || sessionId === "") return false;
  try {
    const result = await hc(["label", terminal, `${CLAIM_LABEL}=${sessionId}`]);
    if (result && result.code === 0) return true;
    console.log(`projects: 贴认领标签被拒:${String(result && result.stderr)}`);
    return false;
  } catch (error) {
    console.log(`projects: 贴认领标签失败:${String(error)}`);
    return false;
  }
}
