import { fileURLToPath, URL } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// viewer SPA 构建（docs/local-viewer-plan.md §1/§7）：产物 dist/ 由
// packages/cli 的本地服务在 /t/<token>/ 前缀下伺服 —— 资产引用必须相对
// （base "./"），绝对路径会把请求带出一次性 token 前缀。
export default defineConfig({
  plugins: [react()],
  base: "./",
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
});
