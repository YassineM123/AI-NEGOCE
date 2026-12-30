import { defineConfig, type Plugin } from "vite"
import react from "@vitejs/plugin-react"
import path from "node:path"
import fs from "node:fs"
import { createReadStream } from "node:fs"
import { cpSync, mkdirSync } from "node:fs"
import type { IncomingMessage, ServerResponse } from "node:http"
import net from "node:net"
import { spawn, type ChildProcess } from "node:child_process"

const root = path.resolve(import.meta.dirname)
const repoRoot = path.resolve(root, "../..")
const target = path.resolve(repoRoot, "dist-agentic")
const localEnvFile = path.resolve(repoRoot, ".env")
if (fs.existsSync(localEnvFile)) process.loadEnvFile(localEnvFile)

// `devOnly` routes are development aids: the legacy Data Science prototype and the static
// mock-up of the suite, both made of fictional figures. The dev server serves them; they are
// neither copied into the production build nor served by `vite preview` (audit PRD-06).
const staticRoutes = [
  { prefix: "/platform/ds/", directory: path.resolve(repoRoot, "dashboards/data-science"), dest: "platform/ds", devOnly: true },
  // Only the 100%-fictional "Maquettes" scenarios; real/pseudonymized extractions stay blocked.
  { prefix: "/platform/bi-demo/", directory: path.resolve(repoRoot, "Database/extractions/demonstration"), dest: "platform/bi-demo", devOnly: false },
  { prefix: "/platform/suite-preview/", directory: path.resolve(repoRoot, "dashboards/unified-suite/prototype"), dest: "platform/suite-preview", devOnly: true },
] as const
const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
}
const shippedRoutes = staticRoutes.filter((entry) => !entry.devOnly)
function servePlatforms(): Plugin {
  const handlerFor = (routes: readonly (typeof staticRoutes)[number][]) => (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next()
    let pathname: string
    try { pathname = decodeURIComponent(new URL(req.url || "/", "http://127.0.0.1").pathname) }
    catch { res.statusCode = 400; res.end(); return }
    const mapping = routes.find((entry) => pathname.startsWith(entry.prefix))
    if (!mapping) return next()
    const relative = pathname.slice(mapping.prefix.length) || "index.html"
    if (relative.includes("\\") || relative.split("/").includes("..") || relative.startsWith("/")) {
      res.statusCode = 403
      res.end()
      return
    }
    const resolved = path.resolve(mapping.directory, relative)
    if (!resolved.startsWith(mapping.directory + path.sep)) {
      res.statusCode = 403
      res.end()
      return
    }
    fs.stat(resolved, (err, stat) => {
      if (err || !stat.isFile()) { res.statusCode = 404; res.end("Not found"); return }
      res.setHeader("Content-Type", contentTypes[path.extname(resolved)] || "application/octet-stream")
      res.setHeader("Cache-Control", "no-store")
      res.setHeader("X-Content-Type-Options", "nosniff")
      if (req.method === "HEAD") { res.end(); return }
      const stream = createReadStream(resolved)
      stream.on("error", () => { if (!res.headersSent) res.statusCode = 500; res.end() })
      stream.pipe(res)
    })
  }
  return {
    name: "ai-negoce-shared-platform-host",
    configureServer(server) { server.middlewares.use(handlerFor(staticRoutes)) },
    configurePreviewServer(server) { server.middlewares.use(handlerFor(shippedRoutes)) },
    closeBundle() {
      for (const item of shippedRoutes) {
        const dest = path.resolve(target, item.dest)
        mkdirSync(path.dirname(dest), { recursive: true })
        cpSync(item.directory, dest, { recursive: true, force: true })
      }
    },
  }
}
function denyLegacyDataRoutes(): Plugin {
  const blocked = ["/data/extractions/", "/Database/extractions/"]
  const handler = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const pathname = new URL(req.url || "/", "http://127.0.0.1").pathname
    if (!blocked.some((prefix) => pathname.startsWith(prefix))) return next()
    res.statusCode = 404
    res.setHeader("Cache-Control", "no-store")
    res.end("Not found")
  }
  return {
    name: "deny-legacy-dashboard-data",
    configureServer(server) { server.middlewares.use(handler) },
    configurePreviewServer(server) { server.middlewares.use(handler) },
  }
}
// The auto-started servers write to this terminal but do not share its standard input. When the
// portal is started with a piped stdin (Playwright does so), `tsx watch` reads that pipe, and on
// Windows a node process that starts while another one reads the same pipe can hang before it
// listens: BI 360 or BI V6 then never came up, at random.
const childStdio: ["ignore", "inherit", "inherit"] = ["ignore", "inherit", "inherit"]
function autoStartBi360(): Plugin {
  let child: ChildProcess | null = null
  const port = Number.parseInt(process.env.BI360_PORT || "8461", 10)
  const portInUse = () => new Promise<boolean>((resolve) => {
    const socket = net.connect({ port, host: "127.0.0.1" })
    socket.once("connect", () => { socket.destroy(); resolve(true) })
    socket.once("error", () => resolve(false))
  })
  const isBi360Server = async () => {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/platform/bi/`, { signal: AbortSignal.timeout(1500) })
      return response.ok && (await response.text()).includes("BI 360 Enterprise")
    } catch {
      return false
    }
  }
  const stop = () => {
    if (child && !child.killed) child.kill()
    child = null
  }
  return {
    name: "agentic-auto-start-bi360-react",
    apply: "serve",
    async configureServer(server) {
      if (process.env.AUTO_START_BI360 === "false") return
      if (await portInUse()) {
        if (await isBi360Server()) {
          server.config.logger.info(`[bi360] BI 360 already running on port ${port}`)
          return
        }
        throw new Error(`[bi360] Port ${port} is occupied by another service. Set BI360_PORT to an unused port; refusing to reuse the legacy dashboard.`)
      }
      const cli = path.resolve(repoRoot, "node_modules/vite/bin/vite.js")
      const config = path.resolve(repoRoot, "dashboards/bi-360/vite.config.ts")
      child = spawn(process.execPath, [cli, "--config", config, "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
        // BI 360 opened directly on its internal port must redirect to this portal, not to its own origin.
        cwd: repoRoot, stdio: childStdio, env: { ...process.env, VITE_PORTAL_ORIGIN: `http://127.0.0.1:${server.config.server.port}` },
      })
      child.on("error", (error) => server.config.logger.error("[bi360] " + error.message))
      child.on("exit", (code) => {
        if (code) server.config.logger.error("[bi360] exited with code " + code)
        child = null
      })
      server.httpServer?.once("close", stop)
    },
  }
}
// BI Standard V6 (React): embedded in the portal and fed by the same shared PostgreSQL snapshot as BI 360, through the session bridge.
function autoStartBiV6(): Plugin {
  let child: ChildProcess | null = null
  const port = Number.parseInt(process.env.BI_V6_PORT || "8462", 10)
  const appDir = path.resolve(repoRoot, "dashboards/bi-standard-v6")
  const portInUse = () => new Promise<boolean>((resolve) => {
    const socket = net.connect({ port, host: "127.0.0.1" })
    socket.once("connect", () => { socket.destroy(); resolve(true) })
    socket.once("error", () => resolve(false))
  })
  const stop = () => {
    if (child && !child.killed) child.kill()
    child = null
  }
  return {
    name: "agentic-auto-start-bi-v6",
    apply: "serve",
    async configureServer(server) {
      if (process.env.AUTO_START_BI_V6 === "false") return
      const cli = path.resolve(appDir, "node_modules/vite/bin/vite.js")
      if (!fs.existsSync(cli)) {
        server.config.logger.warn("[bi-v6] Dependencies missing: run `npm --prefix dashboards/bi-standard-v6 install`. BI V6 skipped.")
        return
      }
      if (await portInUse()) {
        server.config.logger.info(`[bi-v6] Port ${port} already in use; assuming BI V6 is running`)
        return
      }
      child = spawn(process.execPath, [cli, "--base", "/platform/bi-v6/", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
        // Opened directly on its internal port, V6 redirects to this portal to get the shared session.
        cwd: appDir, stdio: childStdio, env: { ...process.env, VITE_PORTAL_ORIGIN: `http://127.0.0.1:${server.config.server.port}` },
      })
      child.on("error", (error) => server.config.logger.error("[bi-v6] " + error.message))
      child.on("exit", (code) => {
        if (code) server.config.logger.error("[bi-v6] exited with code " + code)
        child = null
      })
      server.httpServer?.once("close", stop)
    },
  }
}
function autoStartApi(): Plugin {
  let child: ChildProcess | null = null
  const port = Number.parseInt(process.env.API_PORT || "3001", 10)
  const portInUse = () => new Promise<boolean>((resolve) => {
    const socket = net.connect({ port, host: "127.0.0.1" })
    socket.once("connect", () => { socket.destroy(); resolve(true) })
    socket.once("error", () => resolve(false))
  })
  const stop = () => {
    if (child && !child.killed) child.kill()
    child = null
  }
  return {
    name: "agentic-auto-start-api",
    apply: "serve",
    async configureServer(server) {
      if (process.env.AUTO_START_API === "false" || await portInUse()) return
      const cli = path.resolve(repoRoot, "node_modules/tsx/dist/cli.mjs")
      child = spawn(process.execPath, [cli, "watch", "--env-file-if-exists=.env", "server/index.ts"], {
        cwd: repoRoot,
        stdio: childStdio,
        env: { ...process.env, AUTH_MODE: process.env.AUTH_MODE || "local-dev" },
      })
      child.on("exit", (code) => {
        if (code) server.config.logger.error(`[api] exited with code ${code}`)
        child = null
      })
      server.httpServer?.once("close", stop)
    },
  }
}
export default defineConfig({
  root,
  // Own cache: the portal, BI 360 and ERP servers run together and would overwrite a shared one (duplicate React, blank page).
  cacheDir: path.resolve(repoRoot, "node_modules/.vite-agentic"),
  plugins: [react(), denyLegacyDataRoutes(), servePlatforms(), autoStartBi360(), autoStartBiV6(), autoStartApi()],
  server: {
    host: "127.0.0.1",
    port: 8444,
    strictPort: true,
    // Same port the auto-started API uses, so API_PORT=3002 moves both together.
    proxy: {
      "/api": `http://127.0.0.1:${Number.parseInt(process.env.API_PORT || "3001", 10)}`,
      "/platform/bi/": { target: `http://127.0.0.1:${Number.parseInt(process.env.BI360_PORT || "8461", 10)}`, changeOrigin: false },
      "/platform/bi-v6/": { target: `http://127.0.0.1:${Number.parseInt(process.env.BI_V6_PORT || "8462", 10)}`, changeOrigin: false },
    },
  },
  build: {
    outDir: target,
    emptyOutDir: true,
    sourcemap: false,
  },
})
