// worktree overview 复合命令的模块内单测(T6,spec 覆盖标准「模块内单测 · 复合命令」第 1 行)。
// 注入假 service 断言四段出参与错误码:git 全部被假 service 挡住,期望值手算;落盘只建项目记录,
// 不建 git 仓库。overview 是只读聚合,建/删两写动作在假 service 里以抛错桩挡住(不被调用)。

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { closeDb, openDb } from '../store/db.js'
import { storePaths } from '../store/paths.js'
import { sessionRecords } from '../store/records.js'
import { updateStore } from '../store/save.js'
import type { WorktreeService } from '../worktree/service.js'
import { worktreeOverview } from './worktree.js'

let tempDir: string
let storePath: string
let savedStoreEnv: string | undefined

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'soloport-worktree-'))
  storePath = join(tempDir, 'store.sqlite')
  savedStoreEnv = process.env['SOLOPORT_STORE']
  process.env['SOLOPORT_STORE'] = storePath
  // 进程入口钩子(main.ts)在测试里的等价物:进命令分发前先开库
  await openDb(storePath)
})

afterEach(() => {
  // 库连接不关,Windows 上句柄占着目录,rmSync 删不掉(EPERM)
  closeDb(storePath)
  if (savedStoreEnv === undefined) {
    delete process.env['SOLOPORT_STORE']
  } else {
    process.env['SOLOPORT_STORE'] = savedStoreEnv
  }
  rmSync(tempDir, { recursive: true, force: true })
})

// 落一个项目记录,返回 id(走真实写路径,不走 SQL 直插)
async function seedProject(path: string): Promise<string> {
  return await updateStore(storePaths(), (store) => sessionRecords.addProject(store, { path }).id)
}

interface FakeQuery {
  name: 'isRepoRoot' | 'list' | 'branches'
  projectPath: string
}

// 假 service:三查各回手算固定值并记账(查了什么、用哪个路径);建/删是写动作,被调即测试失败
function fakeService(queries: FakeQuery[]): WorktreeService {
  return {
    create: async () => {
      throw new Error('overview 不该建 worktree')
    },
    remove: async () => {
      throw new Error('overview 不该删 worktree')
    },
    async isRepoRoot(p) {
      queries.push({ name: 'isRepoRoot', projectPath: p.projectPath })
      return true
    },
    async list(p) {
      queries.push({ name: 'list', projectPath: p.projectPath })
      return [{ path: '/p/.worktree/feat-a', branch: 'feat-a', registered: true, dirExists: true }]
    },
    async branches(p) {
      queries.push({ name: 'branches', projectPath: p.projectPath })
      return { branches: ['main', 'feat-a'] }
    }
  }
}

describe('worktree overview 复合命令', () => {
  it('注入假 service:四段出参一次返回;项目不存在 PROJECT_NOT_FOUND 且 service 零调用', async () => {
    const projectPath = join(tempDir, 'proj')
    const projectId = await seedProject(projectPath)
    const queries: FakeQuery[] = []

    const result = await worktreeOverview(projectId, fakeService(queries))

    // 四段出参(spec 模块契约 worktree overview 行:project + isRoot + worktrees + branches)
    expect(result.project.id).toBe(projectId)
    expect(result.project.name).toBe('proj')
    expect(result.project.path.replace(/\\/g, '/').endsWith('/proj')).toBe(true)
    expect(result.isRoot).toBe(true)
    expect(result.worktrees).toEqual([
      { path: '/p/.worktree/feat-a', branch: 'feat-a', registered: true, dirExists: true }
    ])
    expect(result.branches).toEqual(['main', 'feat-a'])
    // 三只读查询各恰好一次,全部落在项目路径上;建/删写动作零调用
    expect(queries.map((query) => query.name).sort()).toEqual(['branches', 'isRepoRoot', 'list'])
    for (const query of queries) {
      expect(query.projectPath.replace(/\\/g, '/').endsWith('/proj')).toBe(true)
    }

    // 项目不存在:与组内单查同码 PROJECT_NOT_FOUND,且 service 不被调
    queries.length = 0
    await expect(worktreeOverview('no-such-id', fakeService(queries))).rejects.toMatchObject({
      code: 'PROJECT_NOT_FOUND'
    })
    expect(queries).toEqual([])
  })
})
