import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // e2e/flow 与 serve/serve.int 的 beforeAll 都构建 cli/dist 并 spawn 真进程:
    // 并行文件会同时跑 tsc 互踩同一 dist(一边重写一边在 spawn),文件级串行换确定性
    fileParallelism: false
  }
})
