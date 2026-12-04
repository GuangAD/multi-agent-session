// 接缝 scanCandidates:清单接线 + 空 home 行为(T3 契约测试规格第 2 条)
// 期望值来源:契约完成标准 2(agent 存储目录不存在 → 不抛错、不空转,按空数组处理)。
// 五家各对同一个空 home 扫一遍:目录不存在与「存在但空」同待遇,这正是未装某 agent 的本机常态。
// 经注册表链路走(scanCandidates 按 id 取插件 scan):注册表不自带清单,装载真实清单 plugins/index。
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { listAgents } from '../agent-registry.js'
import { scanCandidates } from '../scan-candidates.js'
import './index.js'

const homes: string[] = []

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })))
})

describe('scanCandidates(空 home)', () => {
  it('空 home → 五家各返回 [],不抛;清单顺序 = claude/codex/antigravity/pi/kimi', async () => {
    const home = await mkdtemp(join(tmpdir(), 'cli-scan-empty-'))
    homes.push(home)

    expect(listAgents().map((agent) => agent.id)).toEqual([
      'claude',
      'codex',
      'antigravity',
      'pi',
      'kimi'
    ])
    for (const agent of listAgents()) {
      const candidates = await scanCandidates({
        agentId: agent.id,
        projectPath: 'D:\\不存在的项目',
        homeDir: home
      })
      expect(candidates, `${agent.id} 在空 home 下应返回空数组`).toEqual([])
    }
  })
})
