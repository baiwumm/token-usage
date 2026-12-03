import { fileURLToPath, URL } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    // 壳层默认 node 环境测 transport 契约与纯逻辑；React hook 级测试通过
    // 文件头 `// @vitest-environment jsdom` 显式切换（D7）。
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
});
