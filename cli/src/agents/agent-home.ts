// agent 存储根目录解析:扫描器 homeDir 唯一解析点
// 优先级:显式传入(ctx.homeDir,生产为缺省、测试与自定义 agent home 用)> 环境变量 > 当前用户 home。
// Why 留一条环境变量:本机可能没装某个 agent(无 ~/.claude、~/.codex),端到端扫描与导入只能靠临时目录造存储;
// 用环境变量把 home 指到临时目录即可在不碰用户数据的前提下跑完整链路(T3 fixture 回放与本机冒烟同用此口)。
import { homedir } from 'node:os'

// 冒烟/测试用:把 agent home 指到临时目录
export const AGENT_HOME_ENV = 'SOLOPORT_AGENT_HOME'

/** 解析本次扫描使用的 agent home 目录 */
export function resolveAgentHome(homeDir?: string): string {
  const override = process.env[AGENT_HOME_ENV]
  return homeDir ?? (override !== undefined && override !== '' ? override : homedir())
}
