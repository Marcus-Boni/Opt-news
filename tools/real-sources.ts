// Starter catalog of public feeds and official/BYOK multi-source connectors (Q-02, ADR-0008, ADR-0015, ADR-0019):
// official AI and cloud blogs (T1), technical press and analysis (T1_5), general tech press (T2), plus multi-source
// connectors (Hacker News, arXiv, GitHub Releases, Reddit RSS, YouTube Atom, X API v2 BYOK, ScrapeCreators BYOK).
// Every source uses the summary + link policy (ADR-0008): title, short excerpt and canonical link only, never full text.
// Registers through the same admin rule as the UI (URL guard, duplicates, audit), and pauses synthetic sources:
//   DATABASE_URL=... node tools/real-sources.ts                     (24 feeds/listagens base)
//   DATABASE_URL=... node tools/real-sources.ts --multi             (+ conectores oficiais gratuitos: HN, arXiv, GitHub, Reddit, YouTube)
//   DATABASE_URL=... node tools/real-sources.ts --multi --byok      (+ templates BYOK: X API v2, TikTok/Instagram/LinkedIn; ficam pausados se a chave não existir)
import type { CreatableSourceKind, SourceConfig } from "@optnews/contracts";
import { loadConfig } from "@optnews/api/config";
import { connect } from "@optnews/api/db/index";
import type { Actor } from "@optnews/api/identity/policy";
import { connectorRuntime } from "@optnews/api/intelligence/scheduled";
import { createSource, updateSource } from "@optnews/api/intelligence/sources";

type Tier = "T1" | "T1_5" | "T2";
export interface SourceSeedEntry {
  id: string;
  name: string;
  feedUrl?: string;
  kind?: CreatableSourceKind;
  linkPrefix?: string;
  config?: SourceConfig;
  tier: Tier;
  intervalMinutes: number;
  /** Env var required for active collection; if missing when registering, source starts paused. */
  requiresEnv?: "X_BEARER_TOKEN" | "SCRAPECREATORS_API_KEY";
}

export const REAL_SOURCES: SourceSeedEntry[] = [
  {
    id: "anthropic-news",
    name: "Anthropic — Notícias",
    kind: "web_list",
    feedUrl: "https://www.anthropic.com/news",
    tier: "T1",
    intervalMinutes: 60,
  },
  {
    id: "claude-blog",
    name: "Claude — Blog",
    kind: "web_list",
    feedUrl: "https://claude.com/blog",
    // The blog index links its posts under /resources/articles/ (claude.com/blog/<slug> redirects there).
    linkPrefix: "https://claude.com/resources/articles/",
    tier: "T1",
    intervalMinutes: 60,
  },
  { id: "mistral", name: "Mistral AI", feedUrl: "https://mistral.ai/news/rss", tier: "T1", intervalMinutes: 120 },
  {
    id: "google-research",
    name: "Google Research",
    feedUrl: "https://research.google/blog/rss/",
    tier: "T1",
    intervalMinutes: 120,
  },
  {
    id: "bair",
    name: "Berkeley AI Research (BAIR)",
    feedUrl: "https://bair.berkeley.edu/blog/feed.xml",
    tier: "T1_5",
    intervalMinutes: 360,
  },
  {
    id: "import-ai",
    name: "Import AI",
    feedUrl: "https://importai.substack.com/feed",
    tier: "T1_5",
    intervalMinutes: 360,
  },
  {
    id: "latent-space",
    name: "Latent Space",
    feedUrl: "https://www.latent.space/feed",
    tier: "T1_5",
    intervalMinutes: 360,
  },
  { id: "the-decoder", name: "The Decoder", feedUrl: "https://the-decoder.com/feed/", tier: "T2", intervalMinutes: 60 },
  { id: "openai", name: "OpenAI News", feedUrl: "https://openai.com/news/rss.xml", tier: "T1", intervalMinutes: 60 },
  {
    id: "google-deepmind",
    name: "Google DeepMind Blog",
    feedUrl: "https://deepmind.google/blog/rss.xml",
    tier: "T1",
    intervalMinutes: 60,
  },
  {
    id: "google-ai",
    name: "Google AI (The Keyword)",
    feedUrl: "https://blog.google/technology/ai/rss/",
    tier: "T1",
    intervalMinutes: 60,
  },
  {
    id: "azure-blog",
    name: "Microsoft Azure Blog",
    feedUrl: "https://azure.microsoft.com/en-us/blog/feed/",
    tier: "T1",
    intervalMinutes: 60,
  },
  {
    id: "microsoft-research",
    name: "Microsoft Research Blog",
    feedUrl: "https://www.microsoft.com/en-us/research/feed/",
    tier: "T1",
    intervalMinutes: 120,
  },
  { id: "github-blog", name: "GitHub Blog", feedUrl: "https://github.blog/feed/", tier: "T1", intervalMinutes: 60 },
  {
    id: "aws-ml",
    name: "AWS Machine Learning Blog",
    feedUrl: "https://aws.amazon.com/blogs/machine-learning/feed/",
    tier: "T1",
    intervalMinutes: 60,
  },
  {
    id: "nvidia-blog",
    name: "NVIDIA Blog",
    feedUrl: "https://blogs.nvidia.com/feed/",
    tier: "T1",
    intervalMinutes: 120,
  },
  {
    id: "hugging-face",
    name: "Hugging Face Blog",
    feedUrl: "https://huggingface.co/blog/feed.xml",
    tier: "T1",
    intervalMinutes: 120,
  },
  {
    id: "mit-tech-review-ai",
    name: "MIT Technology Review — IA",
    feedUrl: "https://www.technologyreview.com/topic/artificial-intelligence/feed",
    tier: "T1_5",
    intervalMinutes: 60,
  },
  {
    id: "ars-technica-ai",
    name: "Ars Technica — IA",
    feedUrl: "https://arstechnica.com/ai/feed/",
    tier: "T1_5",
    intervalMinutes: 60,
  },
  {
    id: "infoq-ai",
    name: "InfoQ — IA, ML e dados",
    feedUrl: "https://feed.infoq.com/ai-ml-data-eng/",
    tier: "T1_5",
    intervalMinutes: 60,
  },
  {
    id: "simon-willison",
    name: "Simon Willison’s Weblog",
    feedUrl: "https://simonwillison.net/atom/everything/",
    tier: "T1_5",
    intervalMinutes: 60,
  },
  {
    id: "the-verge-ai",
    name: "The Verge — IA",
    feedUrl: "https://www.theverge.com/rss/ai-artificial-intelligence/index.xml",
    tier: "T2",
    intervalMinutes: 30,
  },
  {
    id: "techcrunch-ai",
    name: "TechCrunch — IA",
    feedUrl: "https://techcrunch.com/category/artificial-intelligence/feed/",
    tier: "T2",
    intervalMinutes: 30,
  },
  { id: "tecnoblog", name: "Tecnoblog", feedUrl: "https://tecnoblog.net/feed/", tier: "T2", intervalMinutes: 30 },
];

/** Official free multi-source connectors (HN, arXiv, GitHub Releases, Reddit official RSS, YouTube official Atom). */
export const MULTI_SOURCE_FREE: SourceSeedEntry[] = [
  {
    id: "hn-ia-agentes",
    name: "Hacker News — IA, LLMs e Agentes",
    kind: "hackernews",
    config: { query: "AI agents OR LLM OR MCP", minPoints: 40, windowDays: 30 },
    tier: "T1_5",
    intervalMinutes: 60,
  },
  {
    id: "arxiv-cs-ai",
    name: "arXiv — Inteligência Artificial (cs.AI)",
    kind: "arxiv",
    config: { category: "cs.AI", query: "agents OR reasoning", windowDays: 30 },
    tier: "T1",
    intervalMinutes: 360,
  },
  {
    id: "arxiv-cs-cl",
    name: "arXiv — Computação e Linguagem (cs.CL)",
    kind: "arxiv",
    config: { category: "cs.CL", query: "LLM OR evaluation", windowDays: 30 },
    tier: "T1",
    intervalMinutes: 360,
  },
  {
    id: "gh-mcp-ts",
    name: "GitHub Releases — MCP TypeScript SDK",
    kind: "github_releases",
    config: { repo: "modelcontextprotocol/typescript-sdk", windowDays: 30 },
    tier: "T1",
    intervalMinutes: 120,
  },
  {
    id: "gh-ollama",
    name: "GitHub Releases — Ollama",
    kind: "github_releases",
    config: { repo: "ollama/ollama", windowDays: 30 },
    tier: "T1",
    intervalMinutes: 120,
  },
  {
    id: "gh-anthropic-sdk-ts",
    name: "GitHub Releases — Anthropic TypeScript SDK",
    kind: "github_releases",
    config: { repo: "anthropics/anthropic-sdk-typescript", windowDays: 30 },
    tier: "T1",
    intervalMinutes: 180,
  },
  {
    id: "gh-trending-daily",
    name: "GitHub Trending — Diário",
    kind: "github_trending",
    config: { since: "daily", windowDays: 7 },
    tier: "T1_5",
    intervalMinutes: 180,
  },
  {
    id: "gh-trending-weekly",
    name: "GitHub Trending — Semanal",
    kind: "github_trending",
    config: { since: "weekly", windowDays: 14 },
    tier: "T1_5",
    intervalMinutes: 720,
  },
  {
    id: "reddit-localllama",
    name: "Reddit — r/LocalLLaMA",
    kind: "reddit",
    config: { subreddit: "LocalLLaMA", windowDays: 30 },
    tier: "T2",
    intervalMinutes: 1440,
  },
  {
    id: "reddit-machinelearning",
    name: "Reddit — r/MachineLearning",
    kind: "reddit",
    config: { subreddit: "MachineLearning", windowDays: 30 },
    tier: "T1_5",
    intervalMinutes: 1440,
  },
  {
    id: "yt-google-deepmind",
    name: "YouTube — Google DeepMind",
    kind: "youtube",
    config: { channelId: "UCP7jMXSY2xbc3KCAE0MHQ-A", windowDays: 30 },
    tier: "T1",
    intervalMinutes: 360,
  },
  {
    id: "yt-openai",
    name: "YouTube — OpenAI",
    kind: "youtube",
    config: { channelId: "UCXZCJLdBC09xxGZ6gcdrc6A", windowDays: 30 },
    tier: "T1",
    intervalMinutes: 360,
  },
];

/** Opt-in BYOK connectors (X API v2, ScrapeCreators TikTok/Instagram/LinkedIn). Auto-paused if key is absent. */
export const MULTI_SOURCE_BYOK: SourceSeedEntry[] = [
  {
    id: "x-ia-agentes",
    name: "X — IA, Agentes e Engenharia",
    kind: "x_api",
    config: { query: "(AI agents OR MCP OR LLM) -is:retweet lang:en", windowDays: 7 },
    tier: "T2",
    intervalMinutes: 120,
    requiresEnv: "X_BEARER_TOKEN",
  },
  {
    id: "tiktok-ia-dev",
    name: "TikTok — Engenharia e Ferramentas de IA",
    kind: "scrapecreators",
    config: { platform: "tiktok", query: "AI agents engineering", windowDays: 30 },
    tier: "T2",
    intervalMinutes: 1440,
    requiresEnv: "SCRAPECREATORS_API_KEY",
  },
  {
    id: "instagram-ia-dev",
    name: "Instagram — Novidades de IA e Produto",
    kind: "scrapecreators",
    config: { platform: "instagram", query: "artificial intelligence tools", windowDays: 30 },
    tier: "T2",
    intervalMinutes: 1440,
    requiresEnv: "SCRAPECREATORS_API_KEY",
  },
  {
    id: "linkedin-ia-enterprise",
    name: "LinkedIn — IA Corporativa e Arquitetura",
    kind: "scrapecreators",
    config: { platform: "linkedin", query: "AI agents enterprise architecture", windowDays: 30 },
    tier: "T1_5",
    intervalMinutes: 1440,
    requiresEnv: "SCRAPECREATORS_API_KEY",
  },
];

if (import.meta.main) {
  const args = new Set(process.argv.slice(2));
  const includeMulti = args.has("--multi") || args.has("--all");
  const includeByok = args.has("--byok") || args.has("--all");
  const catalog = [
    ...REAL_SOURCES,
    ...(includeMulti ? MULTI_SOURCE_FREE : []),
    ...(includeByok ? MULTI_SOURCE_BYOK : []),
  ];

  const config = loadConfig();
  const sql = connect(config.DATABASE_URL, 1);
  // The audit trail names the admin who ran it (the dev admin persona locally).
  const [admin] = await sql<{ id: string; displayName: string; roles: Actor["roles"] }[]>`
    SELECT m.id, m.display_name, array_agg(r.role) AS roles FROM identity.members m
    JOIN identity.role_assignments r ON r.member_id = m.id
    WHERE m.status = 'active' GROUP BY m.id HAVING 'admin' = ANY(array_agg(r.role)) ORDER BY m.display_name LIMIT 1`;
  if (!admin) throw new Error("nenhum admin ativo: rode o seed base");
  const actor: Actor = admin;
  const deps = { privateHosts: [], model: "-", connectorBases: connectorRuntime(config).bases };
  try {
    for (const s of catalog) {
      const [exists] = await sql`SELECT 1 FROM content.sources WHERE id = ${s.id}`;
      if (exists) continue;
      const { requiresEnv, ...payload } = s;
      await sql.begin((tx) => createSource(tx, actor, { kind: "rss", ...payload }, deps, "tools/real-sources"));
      const missingKey = requiresEnv && !config[requiresEnv];
      if (missingKey) {
        await sql.begin((tx) => updateSource(tx, actor, s.id, { active: false }, deps, "tools/real-sources"));
        console.log("cadastrada (pausada; falta", requiresEnv, ")", s.id);
      } else {
        console.log("cadastrada", s.id);
      }
    }
    const real = catalog.map((s) => s.id);
    const synthetic = await sql<
      { id: string }[]
    >`SELECT id FROM content.sources WHERE active AND kind <> 'submission' AND id <> ALL(${real})`;
    for (const { id } of synthetic) {
      await sql.begin((tx) => updateSource(tx, actor, id, { active: false }, deps, "tools/real-sources"));
      console.log("pausada", id);
    }
  } finally {
    await sql.end();
  }
}
