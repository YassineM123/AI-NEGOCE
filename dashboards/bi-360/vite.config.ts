import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import path from "node:path"
const root = path.resolve(import.meta.dirname)
const repoRoot = path.resolve(root, "../..")
export default defineConfig({
  root, base: "/platform/bi/", plugins: [react()],
  server: { host: "127.0.0.1", port: Number.parseInt(process.env.BI360_PORT || "8461", 10), strictPort: true },
  build: { outDir: path.resolve(repoRoot, "dist-agentic/platform/bi"), emptyOutDir: false, sourcemap: false },
})