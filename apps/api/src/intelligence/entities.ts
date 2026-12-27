// Deterministic entity and technical-token extraction (N-06, E-002, ADR-0019).
// Preserves symbol-edged tech tokens (C++, C#, .NET, Node.js, GPT-4o, Claude 4) and ignores domain-generic words
// so entity overlap never causes black-hole merges on words like "IA" or "modelo".

const STOPWORDS = new Set([
  // Portuguese
  "a",
  "o",
  "os",
  "as",
  "um",
  "uma",
  "uns",
  "umas",
  "de",
  "do",
  "da",
  "dos",
  "das",
  "em",
  "no",
  "na",
  "nos",
  "nas",
  "por",
  "para",
  "com",
  "sem",
  "sob",
  "sobre",
  "entre",
  "ate",
  "até",
  "apos",
  "após",
  "antes",
  "que",
  "se",
  "como",
  "mais",
  "menos",
  "muito",
  "muitos",
  "muita",
  "muitas",
  "pouco",
  "todo",
  "toda",
  "todos",
  "todas",
  "seu",
  "sua",
  "seus",
  "suas",
  "este",
  "esta",
  "estes",
  "estas",
  "esse",
  "essa",
  "isso",
  "isto",
  "aquele",
  "aquela",
  "ele",
  "ela",
  "eles",
  "elas",
  "nosso",
  "nossa",
  "ser",
  "estar",
  "ter",
  "fazer",
  "foi",
  "era",
  "sao",
  "são",
  "nao",
  "não",
  "sim",
  "mas",
  "ou",
  "e",
  "ja",
  "já",
  "ainda",
  "tambem",
  "também",
  "novo",
  "nova",
  "novos",
  "novas",
  "hoje",
  "ontem",
  "lanca",
  "lança",
  "anuncia",
  "apresenta",
  "divulga",
  "mostra",
  "traz",
  "chega",
  "usa",
  "usar",
  "guia",
  "estudo",
  // English
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "into",
  "over",
  "under",
  "about",
  "after",
  "before",
  "your",
  "our",
  "their",
  "its",
  "are",
  "was",
  "were",
  "has",
  "have",
  "had",
  "not",
  "but",
  "all",
  "can",
  "will",
  "how",
  "why",
  "what",
  "when",
  "where",
  "who",
  "new",
  "now",
  "more",
  "most",
  "best",
  "top",
  "latest",
  "launches",
  "announces",
  "introduces",
  "releases",
  "updates",
  "report",
  "blog",
  "post",
  "news",
]);

/** Generic domain words that appear in almost every AI/tech headline and must not anchor cross-story merges. */
const GENERIC_DOMAIN_ENTITIES = new Set([
  "ia",
  "ai",
  "llm",
  "llms",
  "ml",
  "tech",
  "tecnologia",
  "modelo",
  "modelos",
  "model",
  "models",
  "agente",
  "agentes",
  "agent",
  "agents",
  "dados",
  "data",
  "cloud",
  "nuvem",
  "api",
  "apis",
  "codigo",
  "código",
  "code",
  "open",
  "source",
  "aberto",
  "aberta",
  "framework",
  "ferramenta",
  "ferramentas",
  "sistema",
  "sistemas",
  "empresa",
  "empresas",
  "mercado",
  "benchmark",
  "benchmarks",
  "seguranca",
  "segurança",
  "security",
  "pesquisa",
  "research",
  "google",
  "microsoft",
  "amazon",
  "meta",
  "apple",
  "nvidia",
  "openai",
  "anthropic",
]);

const TECH_TOKEN_RE = /(?:\.[A-Za-z]{2,12}|[A-Za-z\p{L}][A-Za-z0-9\p{L}._+-]*)/gu;
const ENTITY_CANDIDATE_RE =
  /\b(?:[A-Z][A-Za-z0-9.+-]*(?:\s+[A-Z0-9][A-Za-z0-9.+-]*){0,2}|[A-Za-z]+[-.]?\d+[A-Za-z0-9.-]*|\d+(?:[.,]\d+)?%|\d+[BMK]\b|C\+\+|C#|F#|\.NET)\b/g;

function cleanToken(raw: string): string {
  return raw.replace(/^[.,;:!?()"']+/, "").replace(/[.,;:!?()"']+$/, "");
}

/** Normalized significant tokens preserving symbol-edged technical names (C++, C#, .NET, Node.js, GPT-4o). */
export function titleTokens(text: string): Set<string> {
  const out = new Set<string>();
  const matches = text.match(TECH_TOKEN_RE) ?? [];
  for (const raw of matches) {
    const cleaned = cleanToken(raw).toLowerCase();
    if (cleaned.length < 2) continue;
    if (STOPWORDS.has(cleaned)) continue;
    out.add(cleaned);
  }
  return out;
}

/** Jaccard similarity over significant title tokens (used by MMR diversity and story caps). */
export function titleSimilarity(a: string, b: string): number {
  return tokenSimilarity(titleTokens(a), titleTokens(b));
}

export function tokenSimilarity(ta: ReadonlySet<string>, tb: ReadonlySet<string>): number {
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  const union = ta.size + tb.size - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Extracts concrete technical entities (products, versions, proper nouns, model names, key figures) from text.
 * Excludes stopwords and overly broad domain terms so entity matching stays high-precision.
 */
export function extractEntities(text: string): Set<string> {
  const entities = new Set<string>();
  const matches = text.match(ENTITY_CANDIDATE_RE) ?? [];
  for (const raw of matches) {
    const cleaned = cleanToken(raw).trim();
    if (cleaned.length < 2) continue;
    const norm = cleaned.toLowerCase();
    if (STOPWORDS.has(norm) || GENERIC_DOMAIN_ENTITIES.has(norm)) continue;
    // Drop single short capitalized sentence starters unless they contain digits/symbols or inner uppercase.
    const special = /[\d.+#-]/.test(cleaned) || /[A-Z]/.test(cleaned.slice(1));
    if (!special && !cleaned.includes(" ") && cleaned.length < 4) continue;
    entities.add(norm);
    // Also index individual distinctive parts of multi-word names (e.g. "Atlas AI" → "atlas", "GPT-6 Luna" → "gpt-6").
    if (cleaned.includes(" ")) {
      for (const part of cleaned.split(/\s+/)) {
        const p = cleanToken(part).toLowerCase();
        if (p.length >= 3 && !STOPWORDS.has(p) && !GENERIC_DOMAIN_ENTITIES.has(p)) {
          entities.add(p);
        }
      }
    }
  }
  return entities;
}

export function sharedEntities(a: ReadonlySet<string>, b: ReadonlySet<string>): string[] {
  const shared: string[] = [];
  for (const e of a) if (b.has(e)) shared.push(e);
  return shared;
}

export function entityOverlap(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const e of a) if (b.has(e)) inter++;
  const denom = Math.min(a.size, b.size);
  return denom > 0 ? inter / denom : 0;
}
