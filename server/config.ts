import { z } from "zod"

/** Hosts accepted as "this machine only" for the local development identities. */
export const LOOPBACK_HOSTS = ["127.0.0.1", "::1", "localhost"]

/** Signature algorithms an identity provider may use: public-key only, never HS* or "none". */
export const OIDC_ASYMMETRIC_ALGORITHMS: readonly string[] = [
  "RS256", "RS384", "RS512",
  "PS256", "PS384", "PS512",
  "ES256", "ES384", "ES512",
  "EdDSA",
]

const schema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  // No default: the authentication mode is always an explicit choice (fail closed).
  AUTH_MODE: z.enum(["oidc", "local-dev"]).optional(),
  // Bind address. Loopback by default so a forgotten setting never exposes the API;
  // containers set HOST=0.0.0.0 together with AUTH_MODE=oidc.
  HOST: z.string().min(1).default("127.0.0.1"),
  // HS256 key for local development sessions; a random per-process key when absent.
  AUTH_DEV_SIGNING_KEY: z.string().min(32).optional(),
  API_PORT: z.coerce.number().int().positive().default(3001),
  FRONTEND_ORIGIN: z.string().url().default("http://localhost:8443"),
  UPLOAD_DIR: z.string().default("var/uploads"),
  // Requests per minute and per caller: the authenticated identity when there is one, the
  // client address otherwise.
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(120),
  // Stricter budgets for the expensive routes (document upload/OCR, Copilot questions).
  RATE_LIMIT_UPLOAD_PER_MINUTE: z.coerce.number().int().positive().default(20),
  RATE_LIMIT_COPILOT_PER_MINUTE: z.coerce.number().int().positive().default(30),
  // Number of reverse-proxy hops whose X-Forwarded-For is trusted for the client address.
  // 0 (default) = none: the socket address is used. Never enable without a real proxy in front.
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
  DATABASE_URL: z.string().min(1).optional(),
  OIDC_ISSUER: z.string().url().optional(),
  OIDC_AUDIENCE: z.string().min(1).optional(),
  OIDC_JWKS_URL: z.string().url().optional(),
  // Token claim carrying the organization (tenant) identifier.
  OIDC_ORGANIZATION_CLAIM: z.string().min(1).default("org_id"),
  // Token claims carrying the application role and the list of authorized agencies.
  OIDC_ROLE_CLAIM: z.string().min(1).default("role"),
  OIDC_AGENCIES_CLAIM: z.string().min(1).default("agencies"),
  // Comma-separated signature algorithms accepted from the identity provider. Asymmetric
  // only: a shared-secret (HS*) or unsigned ("none") token is never accepted on this path.
  OIDC_ALGORITHMS: z
    .string()
    .default("RS256,PS256,ES256,EdDSA")
    .transform((value) => value.split(",").map((alg) => alg.trim()).filter(Boolean))
    .refine((algs) => algs.length > 0 && algs.every((alg) => OIDC_ASYMMETRIC_ALGORITHMS.includes(alg)), {
      message: `OIDC_ALGORITHMS accepts only asymmetric algorithms`,
    }),
  // Organization allowed to read the synthetic SQLite ERP sandbox (never used in production).
  ERP_SANDBOX_ORGANIZATION: z.string().min(1).default("demo-fictive"),
  // Explicitly opt into pseudonymized client demo CSV extracts; never production.
  DEMO_DATA_SOURCE: z.enum(["synthetic", "extractions"]).default("synthetic"),
  // Legacy SQLite/CSV remains the default; PostgreSQL is an explicit demo opt-in.
  UNIFIED_ANALYTICS_SOURCE:z.enum(["legacy","postgres"]).default("legacy"),
  ERP_BASE_URL: z.string().url().optional(),
  ERP_API_TOKEN: z.string().min(16).optional(),
  OCR_PROVIDER: z.enum(["disabled", "http", "local"]).default("disabled"),
  OCR_ENDPOINT: z.string().url().optional(),
  OCR_API_KEY: z.string().min(8).optional(),
  LLM_PROVIDER_API_KEY: z.string().min(8).optional(),
  GEMINI_API_KEY: z.string().min(8).optional(),
  ANTHROPIC_API_KEY: z.string().min(8).optional(),
  ANTHROPIC_MODEL: z.string().min(1).optional(),
  ANTHROPIC_EFFORT: z.enum(["low", "medium", "high", "xhigh", "max"]).optional(),
  AI_PROVIDER: z.enum(["gemini", "anthropic", "claude", "mock"]).optional(),
  GEMINI_MODEL: z.string().min(1).optional(),
  LLM_PROVIDER: z.enum(["gemini", "anthropic", "claude", "mock"]).optional(),
  LLM_MODEL: z.string().optional(),
})

export type AppConfig = Omit<z.infer<typeof schema>, "AUTH_MODE"> & {
  AUTH_MODE: "oidc" | "local-dev"
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const config = schema.parse(env)
  if(config.UNIFIED_ANALYTICS_SOURCE==="postgres"&&(
    !config.DATABASE_URL||config.NODE_ENV==="production"||config.AUTH_MODE!=="local-dev"
  ))throw new Error("UNIFIED_ANALYTICS_SOURCE=postgres requires local-dev and DATABASE_URL (demo only)")
  if (config.NODE_ENV === "production" && config.DEMO_DATA_SOURCE === "extractions")
    throw new Error("DEMO_DATA_SOURCE=extractions is forbidden in production")
  if (config.NODE_ENV === "production") {
    const missing = [
      "AUTH_MODE",
      "DATABASE_URL",
      "OIDC_ISSUER",
      "OIDC_AUDIENCE",
      "OIDC_JWKS_URL",
      "ERP_BASE_URL",
      "ERP_API_TOKEN",
    ].filter((key) => !env[key])
    if (missing.length)
      throw new Error(
        `Production configuration incomplete: ${missing.join(", ")}`,
      )
  }
  if (!config.AUTH_MODE)
    throw new Error(
      "AUTH_MODE is required: 'oidc' (identity provider) or 'local-dev' (local development identities, loopback only)",
    )
  const oidcKeys = ["OIDC_ISSUER", "OIDC_AUDIENCE", "OIDC_JWKS_URL"]
  const oidcMissing = oidcKeys.filter((key) => !env[key])
  if (config.AUTH_MODE === "oidc" && oidcMissing.length)
    throw new Error(`AUTH_MODE=oidc requires ${oidcMissing.join(", ")}`)
  // A partial identity-provider configuration would skip issuer or audience checks.
  if (oidcMissing.length && oidcMissing.length < oidcKeys.length)
    throw new Error(`Incomplete OIDC configuration: missing ${oidcMissing.join(", ")}`)
  if (config.AUTH_MODE === "local-dev") {
    if (config.NODE_ENV === "production")
      throw new Error("AUTH_MODE=local-dev is forbidden when NODE_ENV=production")
    if (!LOOPBACK_HOSTS.includes(config.HOST))
      throw new Error(
        `AUTH_MODE=local-dev requires a loopback HOST (${LOOPBACK_HOSTS.join(", ")}); got ${config.HOST}`,
      )
    // Development identities are loopback-only and refuse every proxy header.
    if (config.TRUST_PROXY > 0)
      throw new Error("TRUST_PROXY is forbidden when AUTH_MODE=local-dev (no proxy may front development identities)")
  }
  if (
    config.OCR_PROVIDER === "http" &&
    (!config.OCR_ENDPOINT || !config.OCR_API_KEY)
  )
    throw new Error("OCR http provider requires OCR_ENDPOINT and OCR_API_KEY")
  return config as AppConfig
}
