// Regenerates docs/API_ROUTES.md, the inventory of every route registered by the API,
// by reading the three files that call app.get|post|put|patch|delete.
//
// Usage: node scripts/gen-api-routes.mjs [repoRoot] [outFile]
//   repoRoot  defaults to the current directory
//   outFile   defaults to docs/API_ROUTES.md, resolved against repoRoot
//
// It reads source text only: nothing is imported or executed, no database is needed.
// Run it after any change to the files listed in FILES.
import fs from "node:fs"
import path from "node:path"
const repo = path.resolve(process.argv[2] ?? ".")
const outFile = path.resolve(repo, process.argv[3] ?? "docs/API_ROUTES.md")
// Branch name for the header, read from .git/HEAD so no child process is needed.
const branch = (() => {
  try {
    const head = fs.readFileSync(path.join(repo, ".git", "HEAD"), "utf8").trim()
    const ref = head.match(/^ref: refs\/heads\/(.+)$/)
    return ref ? ref[1] : null
  } catch {
    return null
  }
})()
const today = new Date().toISOString().slice(0, 10)
const FILES = ["server/app.ts", "server/agents/workspace-api.ts", "server/reporting/api.ts"]
const CONSTS = {
  "server/agents/workspace-api.ts": { base: "/api/v1/agentic/workspace" },
  "server/reporting/api.ts": { base: "/api/v1/reporting", admin: "/api/v1/administration" },
}
function splitArgs(src, start) {
  const args = []
  let depth = 0, cur = "", str = null
  for (let i = start; i < src.length; i++) {
    const c = src[i]
    if (str) { cur += c; if (c === "\\") { cur += src[++i]; continue } if (c === str) str = null; continue }
    if (c === '"' || c === "'" || c === "`") { str = c; cur += c; continue }
    if (c === "/" && src[i + 1] === "/") { while (i < src.length && src[i] !== "\n") i++; continue }
    if ("([{".includes(c)) { depth++; cur += c; continue }
    if (")]}".includes(c)) { if (depth === 0) { args.push(cur); break } depth--; cur += c; continue }
    if (c === "," && depth === 0) { args.push(cur); cur = ""; continue }
    cur += c
  }
  return args.map((a) => a.replace(/\s+/g, " ").trim()).filter(Boolean)
}
const routes = []
const notes = []
for (const file of FILES) {
  const src = fs.readFileSync(path.join(repo, file), "utf8").replace(/\r\n/g, "\n")
  // verify declared constants still match the source
  for (const [k, v] of Object.entries(CONSTS[file] ?? {})) {
    if (!new RegExp(`\\b${k}\\s*=\\s*"${v.replace(/[/.]/g, "\\$&")}"`).test(src)) throw new Error(`constant ${k} changed in ${file}`)
  }
  const re = /\b(app|router)\.(get|post|put|patch|delete)\(/g
  let m
  while ((m = re.exec(src))) {
    const args = splitArgs(src, m.index + m[0].length)
    const line = src.slice(0, m.index).split("\n").length
    let p = args[0]
    const guards = args.slice(1, -1)
    const handler = args[args.length - 1] ?? ""
    const inline = []
    for (const g of handler.matchAll(/\b(scopedAgenc\w*|agencyFilter|\w*[Pp]ermission\w*|canSection|isGlobalAdmin|sandboxTenant|requireRoles)\(([^()]{0,80})/g)) {
      const lit = /Permission|canSection|requireRoles/.test(g[1]) ? g[2].match(/"[^"]+"/) : null
      const label = g[1] + (lit ? `(${lit[0]})` : "")
      if (!inline.includes(label)) inline.push(label)
    }
    // routes registered in a loop over a declared table: expand the table
    const loop = p.match(/^(\w+)\.path$/) ?? p.match(/^`([^`$]*)\$\{(\w+)\.path\}`$/)
    if (loop) {
      const prefix = loop.length === 3 ? loop[1] : ""
      const v = loop.length === 3 ? loop[2] : loop[1]
      const before = src.slice(0, m.index)
      const forRe = new RegExp("for\\s*\\(const\\s+" + v + "\\s+of\\s+(\\w+)\\)", "g")
      let table = null, fm
      while ((fm = forRe.exec(before))) table = fm[1]
      if (!table) throw new Error("loop table not found for " + p + " at line " + line)
      const declAt = before.lastIndexOf("const " + table)
      const blockStart = before.indexOf("= [", declAt)
      const tableSrc = before.slice(blockStart, before.indexOf("\n  ]", blockStart))
      const items = tableSrc.split(/(?=\bpath:\s*")/).slice(1)
      if (!items.length) throw new Error("empty table " + table)
      for (const it of items) {
        const pth = it.match(/path:\s*"([^"]+)"/)[1]
        const perm = it.match(/permission:\s*([^,}\n]+)/)
        const roles = it.match(/roles:\s*\[([^\]]*)\]/)
        const g = guards.map((x) =>
          perm && x.includes(v + ".permission") ? x.replace(v + ".permission", perm[1].trim())
          : roles && x.includes("..." + v + ".roles") ? x.replace("..." + v + ".roles", roles[1].replace(/\s+/g, " ").trim())
          : x)
        routes.push({ file, line, method: m[2].toUpperCase(), path: prefix + pth, guards: g, inline, table })
      }
      continue
    }
    const c = CONSTS[file] ?? {}
    const mm = p.match(/^(\w+)(?:\s*\+\s*"([^"]*)")?$/)
    if (mm && c[mm[1]]) p = c[mm[1]] + (mm[2] ?? "")
    else if (/^"[^"]*"$/.test(p)) p = p.slice(1, -1)
    else notes.push(`${file}:${line} chemin non littéral : ${p}`)
    routes.push({ file, line, method: m[2].toUpperCase(), path: p, guards, inline })
  }
}
const SECTIONS = [
  ["Santé, session et contexte", (p) => /^\/api\/v1\/(livez|readyz|auth\/|me$|platform\/)/.test(p)],
  ["Analytique gouvernée (contrat partagé BI / Data Science / Agentic)", (p) => /^\/api\/v1\/(analytics\/|bi\/overview$|demo\/)/.test(p)],
  ["BI 360 de l'application historique (`server/bi/`)", (p) => /^\/api\/v1\/bi\/360/.test(p)],
  ["Application historique : tableau de bord et ERP bac à sable", (p) => /^\/api\/v1\/(dashboard$|erp\/)/.test(p)],
  ["Copilot et conversations", (p) => /^\/api\/v1\/(conversations|copilot\/)/.test(p)],
  ["Agents spécialisés (lecture seule)", (p) => /^\/api\/v1\/agentic\/(?!workspace)/.test(p)],
  ["Espace de travail Agentic (missions, approbations, signaux, chat)", (p) => /^\/api\/v1\/agentic\/workspace/.test(p)],
  ["Documents (Smart OCR) et règles financières", (p) => /^\/api\/v1\/(documents|settings\/)/.test(p)],
  ["Reporting", (p) => /^\/api\/v1\/reporting/.test(p)],
  ["Administration", (p) => /^\/api\/v1\/administration/.test(p)],
]
const esc = (s) => s.replace(/\|/g, "\\|")
const code = (s) => "`" + esc(s) + "`"
let md = ""
md += "# Inventaire des routes de l'API\n\n"
md += "> **Fichier généré, ne pas le modifier à la main.** Commande : `node scripts/gen-api-routes.mjs`.\n>\n"
md += "> **Extrait du code le " + today + "** par lecture de l'arbre de travail" + (branch ? " de la branche `" + branch + "`" : "") + ", à partir de trois fichiers : `server/app.ts`, `server/agents/workspace-api.ts` et `server/reporting/api.ts` (les deux derniers sont montés par `registerAgenticWorkspaceRoutes` et `registerReportingRoutes` dans `server/app.ts`). Aucun autre fichier de `server/` n'enregistre de route.\n>\n"
md += "> **Les colonnes d'autorisation doivent être régénérées après toute modification de ces fichiers.** L'extraction lit l'arbre de travail, modifications non validées comprises ; les numéros de ligne sont ceux du jour de l'extraction. Ce document recopie les gardes telles qu'elles sont écrites à l'enregistrement de la route ; il ne prouve pas leur comportement et ne remplace pas les tests d'autorisation.\n>\n"
md += "> Ce document complète `API_DOCUMENTATION.md`, qui ne décrit qu'une partie des routes, avec leur corps de requête, et [SECURITY_MODEL.md](SECURITY_MODEL.md), qui explique la matrice des permissions. Constat d'origine : DOC-01 dans [audit/AUDIT_COMPLET_2026-12-30.md](audit/AUDIT_COMPLET_2026-12-30.md).\n\n"
md += `Total : **${routes.length} routes** (${Object.entries(routes.reduce((a, r) => ((a[r.method] = (a[r.method] ?? 0) + 1), a), {})).map(([k, v]) => `${k} ${v}`).join(", ")}).\n\n`
md += "## Règles communes (lues dans `server/app.ts`)\n\n"
md += "- Toutes les routes sont sous `/api/` et passent par le limiteur de débit (`RATE_LIMIT_PER_MINUTE`).\n"
md += "- `GET /api/v1/livez`, `GET /api/v1/readyz` et `POST /api/v1/auth/dev-session` sont enregistrées **avant** `app.use(\"/api/v1\", auth.middleware)` : elles ne demandent pas de jeton. Toutes les autres routes sont enregistrées après et exigent `Authorization: Bearer <jeton>`.\n"
md += "- `POST /api/v1/auth/dev-session` et le filtre `localOnly()` ne sont enregistrés que lorsque le mode d'authentification est `local-dev`.\n"
md += "- Une route sans garde dans la colonne « Gardes à l'enregistrement » n'a donc que l'authentification commune ; cela ne signifie pas qu'elle soit publique.\n"
md += "- Toute adresse `/api/*` non enregistrée répond 404 `NOT_FOUND`.\n\n"
md += "## Lexique des gardes\n\n"
md += "| Nom dans le code | Définition lue | Fichier |\n|---|---|---|\n"
md += "| `requireRoles(...)` | Liste de rôles admis | `server/auth.ts` |\n"
md += "| `requirePermission(\"...\")` | Permission nommée, résolue par la matrice rôle → permissions | `server/permissions.ts` |\n"
{
  // error codes are read from the guard bodies so the lexicon follows the code
  const appSrc = fs.readFileSync(path.join(repo, "server/app.ts"), "utf8").replace(/\r\n/g, "\n")
  const body = (name) => {
    const at = appSrc.search(new RegExp("const " + name + "\\s*:\\s*express\\.RequestHandler"))
    if (at < 0) throw new Error("guard not found: " + name)
    const rest = appSrc.slice(at + 10)
    const stop = rest.search(/\n  (const |register|\/\*\*|\/\/ |app\.)/)
    return rest.slice(0, stop < 0 ? 1500 : stop)
  }
  const codes = (name) => {
    const b = body(name)
    const list = [...b.matchAll(/res\.status\((\d{3})\)\.json\(\s*\{\s*error:\s*\{\s*code:\s*"([A-Z_]+)"/g)].map((x) => x[1] + " `" + x[2] + "`")
    if (/sandboxDenied\(res\)/.test(b)) {
      const sd = appSrc.match(/const sandboxDenied[\s\S]{0,160}?res\.status\((\d{3})\)[\s\S]{0,80}?code:\s*"([A-Z_]+)"/)
      if (sd) list.unshift(sd[1] + " `" + sd[2] + "` hors de l'organisation bac à sable (`sandboxTenant`)")
    }
    if (!list.length) throw new Error("no error code read for " + name)
    return list.join(" ; ")
  }
  md += "| `requireErpData` | Garde de source de données. Refus lus dans son corps : " + codes("requireErpData") + " | `server/app.ts` |\n"
  md += "| `erpGuard` | Garde du bac à sable ERP SQLite. Refus lus dans son corps : " + codes("erpGuard") + " | `server/app.ts` |\n"
}
md += "| `allAgents` | `requireRoles(\"admin\",\"manager\",\"commercial\",\"accountant\")` | `server/agents/workspace-api.ts` |\n"
md += "| `bi` | `requirePermission(\"analytics.bi.read\")` | `server/reporting/api.ts` |\n"
md += "| `adminOnly` | `isGlobalAdmin(...)`, sinon 403 « Administrateur toutes agences requis » | `server/reporting/api.ts` |\n"
md += "| `sandboxOnly` | Jeu synthétique, hors production, organisation bac à sable ; sinon 403 `SANDBOX_ONLY` | `server/reporting/api.ts` |\n"
md += "| `upload.single(\"file\")` | Réception du fichier (multer), pas une autorisation | `server/app.ts` |\n"
if (routes.some((r) => r.guards.some((g) => g.includes("BI_MODULE_PERMISSION")))) {
  const perms = fs.readFileSync(path.join(repo, "server/permissions.ts"), "utf8")
  const mm = perms.match(/export const BI_MODULE_PERMISSION = \{([\s\S]*?)\}/)
  if (!mm) throw new Error("BI_MODULE_PERMISSION not found")
  const pairs = [...mm[1].matchAll(/(\w+):\s*"([^"]+)"/g)].map((x) => x[1] + " → `" + x[2] + "`").join(" ; ")
  md += "| `BI_MODULE_PERMISSION.<module>` | Table module → permission, lue le jour de l'extraction : " + pairs + " | `server/permissions.ts` |\n"
}
md += "\n"
md += "La colonne « Contrôles dans le gestionnaire » liste les appels `scopedAgencies`, `agencyFilter`, `hasPermission`, `canSection`, `isGlobalAdmin` et `sandboxTenant` trouvés dans le corps du gestionnaire. Elle est produite par recherche de texte : un tiret signifie que la recherche n'a rien trouvé dans le corps du gestionnaire, non que le contrôle est absent. `server/agents/workspace-api.ts` calcule par exemple le périmètre d'agence dans une fonction auxiliaire (`scope`), invisible ici.\n\n"
const seen = new Set()
for (const [title, test] of SECTIONS) {
  const rows = routes.filter((r) => test(r.path))
  if (!rows.length) continue
  md += `## ${title}\n\n`
  md += "| Méthode | Chemin | Gardes à l'enregistrement | Contrôles dans le gestionnaire | Source |\n|---|---|---|---|---|\n"
  for (const r of rows) {
    seen.add(r)
    md += `| ${r.method} | ${code(r.path)} | ${r.guards.length ? r.guards.map(code).join(", ") : "—"} | ${r.inline.length ? r.inline.map(code).join(", ") : "—"} | \`${r.file}:${r.line}\` |\n`
  }
  md += "\n"
}
const rest = routes.filter((r) => !seen.has(r))
if (rest.length) {
  md += "## Autres routes\n\n| Méthode | Chemin | Gardes à l'enregistrement | Contrôles dans le gestionnaire | Source |\n|---|---|---|---|---|\n"
  for (const r of rest) md += `| ${r.method} | ${code(r.path)} | ${r.guards.length ? r.guards.map(code).join(", ") : "—"} | ${r.inline.length ? r.inline.map(code).join(", ") : "—"} | \`${r.file}:${r.line}\` |\n`
  md += "\n"
}
md += "## Méthode de régénération\n\n"
md += "Commande, depuis la racine du dépôt : `node scripts/gen-api-routes.mjs`. Le script (`scripts/gen-api-routes.mjs`) ne lit que du texte, n'exécute aucun code du serveur et n'a besoin d'aucune base de données.\n\n"
md += "L'inventaire est produit par lecture de texte : recherche de chaque appel `app.get|post|put|patch|delete(` dans les trois fichiers, premier argument pris comme chemin, arguments intermédiaires pris comme gardes, dernier argument pris comme gestionnaire. Les routes enregistrées dans une boucle (`agentHandlers` et `biModuleRoutes` dans `server/app.ts`) sont développées à partir de leur table ; pour elles, la ligne citée est celle de la boucle. Le script s'arrête avec une erreur s'il ne retrouve plus une constante de préfixe, une table de boucle ou le corps d'une garde. Aucun contrôle en intégration continue ne compare encore ce fichier au code : le constat DOC-01 de l'audit le recommande.\n"
if (notes.length) md += "\nPoints à vérifier à la main :\n\n" + notes.map((n) => `- ${n}`).join("\n") + "\n"
fs.writeFileSync(outFile, md)
// Guard mix, printed so the figures quoted in docs/SECURITY_MODEL.md can be re-checked.
// A route that carries both a role list and a permission is counted with the role lists,
// because the role list still has to be maintained by hand.
const mix = { permission: 0, roles: 0, both: 0, adminOnly: 0, other: 0 }
for (const r of routes) {
  const hasPermission = r.guards.some((g) => /requirePermission\(/.test(g) || g === "bi")
  const hasRoles = r.guards.some((g) => /requireRoles\(/.test(g) || g === "allAgents")
  if (hasRoles) { mix.roles++; if (hasPermission) mix.both++ }
  else if (hasPermission) mix.permission++
  else if (r.guards.includes("adminOnly")) mix.adminOnly++
  else mix.other++
}
console.log(path.relative(repo, outFile) + ":", routes.length, "routes;", rest.length, "unsectioned;", notes.length, "notes")
console.log(`guards: ${mix.permission} permission only; ${mix.roles} role list (${mix.both} of them also check a permission); ${mix.adminOnly} adminOnly; ${mix.other} authentication only or public`)
