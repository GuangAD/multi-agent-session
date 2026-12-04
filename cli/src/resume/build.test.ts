// 接缝 agents.resumeArgv → buildResume(契约「测试规格 · 模块内单测」7 行之 1–5)
// 期望值来源:旧插件 src/main/agents/plugins/<id>/plugin.ts 的 resumeArgv 字面(逐字,不从新代码反推)。
// 只验参数生成,不启动任何程序;经注册表链路走(注册表不自带清单,装载真实清单 plugins/index)。
// 契约开发步骤 1 的两条附加断言都落:①无 --external → 短路不调 resumeArgv,参数为空、
// unsupportedResume:false;②resumeArgv 返回 null(五家真实插件对「有 id」永不返 null,真实清单上
// 是死路径,用桩插件直测,见下方 null-resume-probe)→ 同样空参数不置 unsupported。旧实现同义:
// 旧插件 resumeArgv 对无 id 返回 null → 主进程原样拉起,见 src/main/ipc/pty.ts
// 「null / 无 resumeArgv / 无 resume → 原样拉起(不抛错)」。
import { describe, expect, it } from 'vitest'
import { agentById, registerAgents } from '../agents/agent-registry.js'
import '../agents/plugins/index.js'
import { buildResume } from './build.js'

// 退化分支直测桩(契约开发步骤 1 第二条附加断言,评审 I1):注册表是模块级单例且无清理 seam,
// 桩 id 用唯一名避免撞五家与别名 kimi-code,本文件只在模块装载时登记一次(经导出的 registerAgents,
// 与 plugins/index.ts 同入口);command 故意 ≠ id,program 断言可同时钉住「取插件 command」
// 与「不回显 agentId 原串」两个来源。
registerAgents([
  {
    id: 'null-resume-probe',
    name: 'Null Resume Probe',
    command: 'null-resume-cli',
    resumeArgv: () => null
  }
])

describe('buildResume(五家参数与退化)', () => {
  it('1. claude + 4b0c9d2e → ["--resume","4b0c9d2e"];无 external → 参数为空不置 unsupported', () => {
    // 旧插件 claude/plugin.ts 字面:(ref) => (ref.id ? ['--resume', ref.id] : null)
    expect(buildResume({ agentId: 'claude', external: '4b0c9d2e' })).toEqual({
      program: 'claude',
      args: ['--resume', '4b0c9d2e'],
      unsupportedResume: false
    })
    expect(buildResume({ agentId: 'claude' })).toEqual({
      program: 'claude',
      args: [],
      unsupportedResume: false
    })
  })

  it('2. codex + abc → ["resume","abc"];无 external → 参数为空不置 unsupported', () => {
    // 旧插件 codex/plugin.ts 字面:(ref) => (ref.id ? ['resume', ref.id] : null)
    expect(buildResume({ agentId: 'codex', external: 'abc' })).toEqual({
      program: 'codex',
      args: ['resume', 'abc'],
      unsupportedResume: false
    })
    expect(buildResume({ agentId: 'codex' })).toEqual({
      program: 'codex',
      args: [],
      unsupportedResume: false
    })
  })

  it('3. antigravity + abc → ["--conversation","abc"];无 external → 参数为空不置 unsupported', () => {
    // 旧插件 antigravity/plugin.ts 字面:(ref) => (ref.id ? ['--conversation', ref.id] : null)
    expect(buildResume({ agentId: 'antigravity', external: 'abc' })).toEqual({
      program: 'agy',
      args: ['--conversation', 'abc'],
      unsupportedResume: false
    })
    expect(buildResume({ agentId: 'antigravity' })).toEqual({
      program: 'agy',
      args: [],
      unsupportedResume: false
    })
  })

  it('4. pi + abc → ["--session","abc"];无 external → 参数为空不置 unsupported', () => {
    // 旧插件 pi/plugin.ts 字面:(ref) => (ref.id ? ['--session', ref.id] : null)
    expect(buildResume({ agentId: 'pi', external: 'abc' })).toEqual({
      program: 'pi',
      args: ['--session', 'abc'],
      unsupportedResume: false
    })
    expect(buildResume({ agentId: 'pi' })).toEqual({
      program: 'pi',
      args: [],
      unsupportedResume: false
    })
  })

  it('5. kimi + abc → ["--session","abc"];无 external → 参数为空不置 unsupported;别名 kimi-code → program 归一为 kimi', () => {
    // 旧插件 kimi/plugin.ts 字面:(ref) => (ref.id ? ['--session', ref.id] : null)
    expect(buildResume({ agentId: 'kimi', external: 'abc' })).toEqual({
      program: 'kimi',
      args: ['--session', 'abc'],
      unsupportedResume: false
    })
    expect(buildResume({ agentId: 'kimi' })).toEqual({
      program: 'kimi',
      args: [],
      unsupportedResume: false
    })
    // 别名回归钉(评审 M1,T4 别名教训):kimi-code 经 agentById 的别名表归一到 id kimi,
    // program 必须是归一后的插件 command('kimi'),不得出现别名原串 'kimi-code'
    expect(buildResume({ agentId: 'kimi-code', external: 'abc' })).toEqual({
      program: 'kimi',
      args: ['--session', 'abc'],
      unsupportedResume: false
    })
    // 五家插件必须真挂了 resumeArgv(接缝本体在插件上,buildResume 只消费)
    for (const id of ['claude', 'codex', 'antigravity', 'pi', 'kimi'] as const) {
      expect(typeof agentById(id)?.resumeArgv, `${id} 未挂 resumeArgv`).toBe('function')
    }
  })
})

describe('buildResume(未知 agent,brief 第 5 节第 7、24 条)', () => {
  it('6. agentId:"x" + command:"x-cli" → 原样返回 {program:"x-cli",args:[],unsupportedResume:true}', () => {
    // brief 第 5 节第 24 条:未知 agent 的启动命令由调用方传入,CLI 原样返回(不改写、不解析 PATH);
    // 第 7 条:带「不支持自动续接」标记由调用方提示,失败形态「越点越多」的源头之一
    expect(buildResume({ agentId: 'x', command: 'x-cli' })).toEqual({
      program: 'x-cli',
      args: [],
      unsupportedResume: true
    })
  })

  it('7. agentId:"x" 无 command → 抛 AGENT_UNKNOWN(退出码 1 的带码载体)', () => {
    // brief 第 5 节第 24 条 + 契约「失败与退出」:未知 agent 且没有 --command 才失败;
    // 错误码落 spec 固定集合 AGENT_UNKNOWN,由 runCli 统一出失败封套
    let caught: unknown
    try {
      buildResume({ agentId: 'x' })
    } catch (error) {
      caught = error
    }
    expect(caught, '无 command 的未知 agent 应抛错而不是返回退化结果').toBeInstanceOf(Error)
    expect((caught as { code?: string }).code).toBe('AGENT_UNKNOWN')
  })
})

describe('buildResume(退化:resumeArgv 返回 null,契约开发步骤 1 附加断言)', () => {
  it('8. 桩插件 resumeArgv 恒返 null + 有 external → 参数为空不置 unsupported', () => {
    // 有 external 才真正走到 resumeArgv({id}) 调用、其返回 null → ?? [] 退化(无 external 的
    // 短路退化由 #1–#5 覆盖);同义于旧消费点:退化为空参数是「原样拉起」的正常路径,
    // 不是「不支持续接」的错误态,不置 unsupportedResume
    expect(buildResume({ agentId: 'null-resume-probe', external: 'abc' })).toEqual({
      program: 'null-resume-cli',
      args: [],
      unsupportedResume: false
    })
  })
})
