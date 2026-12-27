import { z } from "zod";

const Env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().startsWith("postgres"),
  API_HOST: z.string().default("127.0.0.1"),
  API_PORT: z.coerce.number().int().default(3001),
  AUTH_MODE: z.enum(["dev", "entra"]).default("dev"),
  /** Origin people open the web at; the Entra redirect URI is `${WEB_ORIGIN}/api/v1/auth/entra/callback`. */
  WEB_ORIGIN: z.url().default("http://localhost:5173"),
  /** App registration "Opt News" (single tenant): only accounts of this tenant can sign in. */
  ENTRA_TENANT_ID: z.uuid().optional(),
  ENTRA_CLIENT_ID: z.uuid().optional(),
  ENTRA_CLIENT_SECRET: z.string().min(1).optional(),
  /** Language the pipeline writes summaries in; recorded on every story. */
  CONTENT_LANGUAGE: z.string().default("pt-BR"),
  /** `simulated` costs nothing and needs no network; `foundry` is the approved provider (Q-03). */
  MODEL_PROVIDER: z.enum(["simulated", "foundry"]).default("simulated"),
  /** Foundry resource endpoint and deployment name; auth is Entra only (az login / managed identity). */
  FOUNDRY_ENDPOINT: z.url({ protocol: /^https$/ }).optional(),
  FOUNDRY_DEPLOYMENT: z.string().min(1).optional(),
  MODEL_MINUTE_CALL_LIMIT: z.coerce.number().int().min(0).optional(),
  MODEL_HOURLY_CALL_LIMIT: z.coerce.number().int().min(0).optional(),
  MODEL_DAILY_CALL_LIMIT: z.coerce.number().int().min(0).default(500),
  INGEST_WORK_BUDGET_SECONDS: z.coerce.number().int().min(1).max(86400).default(720),
  /** Hostnames collectors may reach on private addresses: local fake feeds only. Empty in any shared environment. */
  INGEST_PRIVATE_HOSTS: z
    .string()
    .default("")
    .transform((v) =>
      v
        .split(",")
        .map((h) => h.trim())
        .filter(Boolean),
    ),
  /** Where the seed points the synthetic sources (tools/fake-feeds). */
  FAKE_FEEDS_BASE_URL: z.url().default("http://127.0.0.1:4020"),
  SERVE_WEB: z.stringbool().default(false),
  /**
   * Where the API runs. `vercel`: behind Vercel's edge, which overwrites X-Forwarded-For with the client address
   * (ADR-0018), so the forwarded address is trusted. Set by the build in the function config, not by hand.
   */
  PLATFORM: z.enum(["self", "vercel"]).default("self"),
  /** Bearer secret the scheduler sends to /api/cron/ingest (Vercel Cron). Without it the endpoint does not exist. */
  CRON_SECRET: z.string().min(32).optional(),
  /**
   * Let the model read the article page (never stored or shown) for scoring and writing. Off until the rights
   * policy (Q-02) allows third-party text to reach the AI provider.
   */
  ARTICLE_READING: z.stringbool().default(false),
  /** Optional BYOK/official API credentials & base URLs for multi-source connectors (ADR-0019). Secrets stay in env only. */
  X_BEARER_TOKEN: z.string().min(1).optional(),
  X_API_BASE_URL: z.url().default("https://api.x.com"),
  GITHUB_TOKEN: z.string().min(1).optional(),
  GITHUB_API_BASE_URL: z.url().default("https://api.github.com"),
  GITHUB_TRENDING_BASE_URL: z.url().default("https://github.com"),
  SCRAPECREATORS_API_KEY: z.string().min(1).optional(),
  SCRAPECREATORS_BASE_URL: z.url().default("https://api.scrapecreators.com"),
  HN_API_BASE_URL: z.url().default("https://hn.algolia.com"),
  ARXIV_API_BASE_URL: z.url().default("https://export.arxiv.org"),
  REDDIT_BASE_URL: z.url().default("https://www.reddit.com"),
  YOUTUBE_BASE_URL: z.url().default("https://www.youtube.com"),
});

export type Config = z.infer<typeof Env>;

/** Loopback and the docker compose service: plain connections are fine there. */
const LOCAL_DB_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "db"]);

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const config = Env.parse(env);
  // Simulated login must never reach production; the real Entra flow is blocked on Q-04 (tenant/app registration).
  if (config.AUTH_MODE === "dev" && config.NODE_ENV === "production") {
    throw new Error("AUTH_MODE=dev é recusado com NODE_ENV=production");
  }
  if (config.NODE_ENV === "production" && config.INGEST_PRIVATE_HOSTS.length > 0) {
    throw new Error("INGEST_PRIVATE_HOSTS é só para feeds locais de desenvolvimento");
  }
  // The postgres driver treats sslmode=require as "encrypt but trust any certificate"; a remote database must verify it.
  const db = new URL(config.DATABASE_URL);
  if (!LOCAL_DB_HOSTS.has(db.hostname) && db.searchParams.get("sslmode") !== "verify-full") {
    throw new Error("DATABASE_URL remoto exige sslmode=verify-full (certificado verificado)");
  }
  if (
    config.AUTH_MODE === "entra" &&
    (!config.ENTRA_TENANT_ID || !config.ENTRA_CLIENT_ID || !config.ENTRA_CLIENT_SECRET)
  ) {
    throw new Error("AUTH_MODE=entra exige ENTRA_TENANT_ID, ENTRA_CLIENT_ID e ENTRA_CLIENT_SECRET");
  }
  if (config.PLATFORM === "vercel" && !config.CRON_SECRET) {
    throw new Error("PLATFORM=vercel exige CRON_SECRET (≥ 32 caracteres) para a curadoria agendada");
  }
  if (config.NODE_ENV === "production" && !config.WEB_ORIGIN.startsWith("https://")) {
    throw new Error("WEB_ORIGIN precisa ser https em produção");
  }
  if (config.MODEL_PROVIDER === "foundry" && (!config.FOUNDRY_ENDPOINT || !config.FOUNDRY_DEPLOYMENT)) {
    throw new Error("MODEL_PROVIDER=foundry exige FOUNDRY_ENDPOINT e FOUNDRY_DEPLOYMENT");
  }
  if (config.NODE_ENV === "production") {
    for (const [name, value] of [
      ["X_API_BASE_URL", config.X_API_BASE_URL],
      ["GITHUB_API_BASE_URL", config.GITHUB_API_BASE_URL],
      ["GITHUB_TRENDING_BASE_URL", config.GITHUB_TRENDING_BASE_URL],
      ["SCRAPECREATORS_BASE_URL", config.SCRAPECREATORS_BASE_URL],
      ["HN_API_BASE_URL", config.HN_API_BASE_URL],
      ["ARXIV_API_BASE_URL", config.ARXIV_API_BASE_URL],
      ["REDDIT_BASE_URL", config.REDDIT_BASE_URL],
      ["YOUTUBE_BASE_URL", config.YOUTUBE_BASE_URL],
    ] as const) {
      if (!value.startsWith("https://")) throw new Error(`${name} precisa ser https em produção`);
    }
  }
  return config;
}
