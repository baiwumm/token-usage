import { fileURLToPath, URL } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    // 壳层 node 环境可测 transport 契约与纯逻辑（T2.6 起）；React hook 级
    // 测试需 jsdom + @testing-library/react（决策 D7，待批准后再入）。
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
});
