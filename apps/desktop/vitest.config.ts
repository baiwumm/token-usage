import { fileURLToPath, URL } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    // 纯逻辑测试已随监控 UI 迁往 packages/monitor-ui；壳层暂无测试，
    // vitest 空跑放行（迁移后门禁仍保持 lint/tsc/test/build 四段）。
    passWithNoTests: true,
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
});
