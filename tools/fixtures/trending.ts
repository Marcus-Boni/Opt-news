// Synthetic GitHub Trending HTML fixtures & curated pt-BR scripted dossiers (ADR-0021).
// Used by local seed, fake-feeds dev server and offline tests — zero network, zero third-party copy.
import type { TrendingPeriod } from "@optnews/contracts";

export interface FixtureTrendingRepo {
  fullName: string;
  githubDescription: string;
  language: string;
  languageColor: string;
  license: string;
  starsTotal: number;
  forksTotal: number;
  starsToday: number;
  starsWeek: number;
  builtBy: string[];
  /** Scripted pt-BR dossier returned by scriptedModel() for realistic local dev demos. */
  dossier: {
    headline: string;
    whatItDoes: string;
    whyTrending: string;
    whenToUse: string;
    bestPractices: string[];
    categoryTopic: string;
    tags: string[];
  };
}

export const TRENDING_FIXTURE_REPOS: FixtureTrendingRepo[] = [
  {
    fullName: "atlas-labs/agent-sandbox",
    githubDescription:
      "Deterministic execution sandbox for AI agents with per-tool human approval gates and structured audit logs.",
    language: "TypeScript",
    languageColor: "#3178c6",
    license: "MIT",
    starsTotal: 14820,
    forksTotal: 1140,
    starsToday: 1420,
    starsWeek: 4860,
    builtBy: ["mcosta", "lin-dev", "rpaiva"],
    dossier: {
      headline: "Sandbox determinístico para agentes de IA com aprovação humana por ferramenta e trilha de auditoria.",
      whatItDoes:
        "Isola a execução de ações de agentes em contêineres leves com permissões declarativas. Cada ferramenta sensível exige confirmação explícita antes de alterar dados ou chamar APIs externas.",
      whyTrending:
        "Ganhou +1.420 estrelas hoje impulsionado pela demanda por governança e segurança em agentes autônomos em produção.",
      whenToUse:
        "Indicado para pilotos de agentes corporativos que precisam de ponto de controle humano e log auditável de cada ação.",
      bestPractices: [
        "Definir lista explícita de ferramentas permitidas (allowlist) e manter ações destrutivas sob aprovação humana obrigatória.",
        "Executar em ambiente sem credenciais de produção na fase de POC e validar a licença MIT das dependências transitivas.",
        "Centralizar os logs estruturados de decisão para auditoria e reprodução de incidentes.",
      ],
      categoryTopic: "agentes",
      tags: ["agentes", "typescript", "governanca"],
    },
  },
  {
    fullName: "lumen-ai/rag-bench-br",
    githubDescription:
      "Reproducible benchmark harness for hybrid search (FTS + vector) over technical corpora with acronyms and tables.",
    language: "Python",
    languageColor: "#3572a5",
    license: "Apache-2.0",
    starsTotal: 6490,
    forksTotal: 492,
    starsToday: 1085,
    starsWeek: 2740,
    builtBy: ["kferreira", "ana-ml"],
    dossier: {
      headline: "Benchmark reproduzível para comparar busca híbrida (FTS + vetorial) em bases técnicas com siglas.",
      whatItDoes:
        "Permite medir precisão, recall e latência de pipelines de busca lexical, vetorial e híbrida usando conjuntos sintéticos versionados. Facilita identificar quando embeddings realmente superam o FTS tradicional.",
      whyTrending:
        "Estreou no ranking com +1.085 estrelas hoje ao atacar um gargalo comum: medir qualidade de RAG antes de investir em banco vetorial dedicado.",
      whenToUse:
        "Ideal para squads de dados e arquitetura que estão desenhando busca interna em bases documentais ou avaliando pgvector vs. FTS.",
      bestPractices: [
        "Usar massa sintética ou anonimizada nos testes de benchmark; nunca enviar documentos confidenciais de clientes para avaliadores externos.",
        "Estabelecer baseline com PostgreSQL FTS antes de adicionar custo operacional de índices vetoriais.",
        "Fixar versões de dataset e métricas no CI para detectar regressões de recall após mudanças de chunking.",
      ],
      categoryTopic: "dados-rag",
      tags: ["rag", "python", "avaliacao"],
    },
  },
  {
    fullName: "forge-rs/mcp-gateway",
    githubDescription:
      "Low-latency Model Context Protocol gateway in Rust with RBAC policies, per-tool rate limits and OpenTelemetry traces.",
    language: "Rust",
    languageColor: "#dea584",
    license: "MIT",
    starsTotal: 9130,
    forksTotal: 620,
    starsToday: 860,
    starsWeek: 3910,
    builtBy: ["tlima", "dvorak-rs", "nunes"],
    dossier: {
      headline:
        "Gateway MCP em Rust de baixa latência com RBAC, limite de taxa por ferramenta e tracing OpenTelemetry.",
      whatItDoes:
        "Centraliza o acesso de clientes e agentes a servidores MCP atrás de uma única camada de autenticação e controle de cota. Emite métricas e traces nativos para observabilidade operacional.",
      whyTrending:
        "Mantém forte tração na semana (+860 estrelas hoje) conforme equipes saem de integrações MCP locais para cenários multi-usuário.",
      whenToUse:
        "Útil para times de plataforma que precisam expor ferramentas internas via MCP com controle de acesso por papel e auditoria.",
      bestPractices: [
        "Aplicar princípio do menor privilégio por papel no gateway e nunca repassar tokens administrativos de sessão para ferramentas externas.",
        "Configurar rate limit e timeout por ferramenta para impedir que um agente em loop esgote recursos compartilhados.",
        "Acompanhar a estabilidade do protocolo MCP e fixar a tag da imagem binária antes de promover para staging.",
      ],
      categoryTopic: "infraestrutura",
      tags: ["mcp", "rust", "observabilidade"],
    },
  },
  {
    fullName: "verve-dev/prompt-guard-ts",
    githubDescription:
      "Zero-dependency TypeScript guardrails for untrusted content fencing, prompt injection checks and strict JSON schema output.",
    language: "TypeScript",
    languageColor: "#3178c6",
    license: "MIT",
    starsTotal: 4210,
    forksTotal: 315,
    starsToday: 640,
    starsWeek: 2150,
    builtBy: ["gsoares", "bcampos"],
    dossier: {
      headline:
        "Biblioteca TypeScript sem dependências para cercar conteúdo não confiável e validar saídas estruturadas de LLMs.",
      whatItDoes:
        "Fornece delimitadores resistentes a escape de tags, sanitização de caracteres bidirecionais e validação estrita de JSON Schema na resposta do modelo. Pensada para pipelines que consomem conteúdo externo.",
      whyTrending:
        "Atraiu +640 estrelas hoje pela abordagem enxuta sem SDKs pesados e foco direto em proteção contra prompt injection.",
      whenToUse:
        "Recomendado para backends Node.js/TypeScript que resumem feeds, e-mails, tickets ou qualquer entrada externa com LLMs.",
      bestPractices: [
        "Tratar todo dado de fonte externa como não confiável mesmo após sanitização, separando claramente instruções de sistema e payload.",
        "Combinar cerca de prompt com validação determinística de schema e bloqueio de ações privilegiadas sem revisão.",
        "Incluir casos adversariais de injeção na suíte automatizada com modelo simulado no CI.",
      ],
      categoryTopic: "seguranca-governanca",
      tags: ["seguranca", "typescript", "guardrails"],
    },
  },
  {
    fullName: "cinder-go/pg-outbox-relay",
    githubDescription:
      "Resilient PostgreSQL transactional outbox worker in Go with exponential backoff, idempotency keys and dead-letter inspection.",
    language: "Go",
    languageColor: "#00add8",
    license: "Apache-2.0",
    starsTotal: 3840,
    forksTotal: 278,
    starsToday: 510,
    starsWeek: 1490,
    builtBy: ["vrezende", "c-silva"],
    dossier: {
      headline:
        "Worker de outbox transacional para PostgreSQL em Go com retry exponencial, idempotência e inspeção de DLQ.",
      whatItDoes:
        "Lê eventos gravados na mesma transação do negócio no PostgreSQL e entrega para filas ou webhooks sem perda silenciosa. Expõe uma visão clara de falhas recorrentes para reprocessamento seguro.",
      whyTrending:
        "Entrou em alta com +510 estrelas hoje por simplificar entregas confiáveis sem exigir infraestrutura pesada de streaming.",
      whenToUse:
        "Boa referência para sistemas modulares sobre PostgreSQL que precisam despachar notificações, integrações ou reindexação assíncrona.",
      bestPractices: [
        "Garantir consumidores idempotentes usando chave de evento única, já que a entrega é no mínimo uma vez (at-least-once).",
        "Monitorar o tamanho da fila de falhas (DLQ) e limitar conexões do worker para não competir com o pool da API.",
        "Definir política de retenção e limpeza periódica dos eventos já processados.",
      ],
      categoryTopic: "engenharia-software",
      tags: ["postgresql", "go", "outbox"],
    },
  },
  {
    fullName: "kestrel-ml/quant-eval",
    githubDescription:
      "Deterministic quality regression suite for quantized open-weight LLMs across coding, extraction and Portuguese QA.",
    language: "Python",
    languageColor: "#3572a5",
    license: "BSD-3-Clause",
    starsTotal: 5190,
    forksTotal: 410,
    starsToday: 435,
    starsWeek: 1820,
    builtBy: ["p-almeida", "h-rocha"],
    dossier: {
      headline:
        "Suíte determinística para medir perda de qualidade em LLMs quantizados em código, extração e português.",
      whatItDoes:
        "Compara modelos em diferentes níveis de quantização (FP16, INT8, 4-bit) usando tarefas padronizadas de extração estruturada e respostas em português. Mostra o equilíbrio real entre custo de memória e fidelidade.",
      whyTrending:
        "Somou +435 estrelas hoje com o interesse crescente em rodar modelos menores e quantizados com custo previsível.",
      whenToUse:
        "Útil antes de trocar de modelo ou reduzir precisão em implantações locais e de menor custo, validando se a taxa de erro continua aceitável.",
      bestPractices: [
        "Avaliar com amostras representativas do domínio real (em português) em vez de confiar apenas em rankings públicos genéricos.",
        "Registrar versão exata do modelo, prompt e temperatura junto ao relatório para reprodutibilidade.",
        "Validar limites de saída estruturada (JSON válido) antes de aprovar modelos muito compactos.",
      ],
      categoryTopic: "modelos-llm",
      tags: ["llm", "python", "quantizacao"],
    },
  },
  {
    fullName: "prism-ui/motion-audit",
    githubDescription:
      "Automated WCAG 2.2 AA accessibility and reduced-motion verifier for React SPAs with keyboard focus path reports.",
    language: "TypeScript",
    languageColor: "#3178c6",
    license: "MIT",
    starsTotal: 2940,
    forksTotal: 195,
    starsToday: 318,
    starsWeek: 980,
    builtBy: ["l-martins"],
    dossier: {
      headline:
        "Verificador automatizado de acessibilidade WCAG 2.2 AA, foco por teclado e prefers-reduced-motion para React.",
      whatItDoes:
        "Percorre fluxos reais de aplicações React conferindo contraste, ordem de foco, landmarks e desligamento correto de animações sob movimento reduzido. Gera relatórios legíveis para integração no pipeline de CI.",
      whyTrending:
        "Subiu no ranking com +318 estrelas hoje ao unir testes de acessibilidade e verificação de movimento em uma única etapa de CI.",
      whenToUse:
        "Excelente complemento para times frontend que mantêm design systems e precisam evitar regressões de contraste e navegação por teclado.",
      bestPractices: [
        "Rodar a auditoria automatizada em conjunto com revisão manual de leitor de tela — automação captura cerca de metade dos critérios WCAG.",
        "Validar tanto o tema claro quanto o tema escuro em larguras móveis (320–390 px) e desktop.",
        "Travar novos erros de contraste no pipeline sem mascarar falhas reais com exclusões amplas.",
      ],
      categoryTopic: "ferramentas-dev",
      tags: ["acessibilidade", "typescript", "react"],
    },
  },
  {
    fullName: "nimbus-ops/kube-quota-lens",
    githubDescription:
      "Kubernetes shared-namespace diagnostics for memory limits, ResourceQuota headroom and safe Recreate rollout checks.",
    language: "Go",
    languageColor: "#00add8",
    license: "Apache-2.0",
    starsTotal: 1870,
    forksTotal: 134,
    starsToday: 245,
    starsWeek: 760,
    builtBy: ["e-oliveira", "s-barros"],
    dossier: {
      headline:
        "Diagnóstico de cotas de memória, headroom e rollout seguro em namespaces compartilhados do Kubernetes.",
      whatItDoes:
        "Inspeciona limites de CPU e memória em namespaces com ResourceQuota restrita e simula se um novo deploy caberá antes de aplicar os manifestos. Evita travamentos de rollout por falta de cota.",
      whyTrending:
        "Chamou atenção (+245 estrelas hoje) de times que operam ambientes DEV compartilhados sob políticas rígidas de segurança e cota.",
      whenToUse:
        "Apropriado para equipes DevOps e plataforma que mantêm vários serviços em clusters AKS/Kubernetes com orçamento apertado de memória.",
      bestPractices: [
        "Executar somente com permissão read-only (RBAC mínimo) no cluster; nunca conceder permissão de escrita a ferramentas de diagnóstico.",
        "Alinhar `--max-old-space-size` da aplicação abaixo do limite do contêiner para evitar OOMKill silencioso.",
        "Simular o impacto de cota no pipeline de CI antes de promover manifestos de release.",
      ],
      categoryTopic: "infraestrutura",
      tags: ["kubernetes", "go", "devops"],
    },
  },
];

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const fmtNum = (n: number) => n.toLocaleString("en-US");

/** Renders a synthetic GitHub Trending HTML document matching the real `article.Box-row` markup. */
export function renderTrendingHtml(
  repos: readonly FixtureTrendingRepo[],
  period: TrendingPeriod = "daily",
  overrides: Partial<Record<string, { starsToday?: number; starsWeek?: number; starsTotal?: number }>> = {},
): string {
  const periodSuffix =
    period === "weekly" ? "stars this week" : period === "monthly" ? "stars this month" : "stars today";

  const rows = repos.map((r) => {
    const [owner = "", name = ""] = r.fullName.split("/");
    const ov = overrides[r.fullName];
    const starsTotal = ov?.starsTotal ?? r.starsTotal;
    const starsPeriod =
      period === "weekly"
        ? (ov?.starsWeek ?? r.starsWeek)
        : period === "monthly"
          ? (ov?.starsWeek ?? r.starsWeek) * 3
          : (ov?.starsToday ?? r.starsToday);

    const contributors = r.builtBy
      .map(
        (handle) =>
          `<a class="d-inline-block" href="/${esc(handle)}"><img class="avatar mb-1 avatar-user" alt="@${esc(handle)}" width="20" height="20"></a>`,
      )
      .join("");

    return `<article class="Box-row" data-license="${esc(r.license)}">
  <h2 class="h3 lh-condensed">
    <a href="/${esc(owner)}/${esc(name)}">
      <span class="text-normal">${esc(owner)} /</span>
      ${esc(name)}
    </a>
  </h2>
  <p class="col-9 color-fg-muted my-1 pr-4">${esc(r.githubDescription)}</p>
  <div class="f6 color-fg-muted mt-2">
    <span class="d-inline-block ml-0 mr-3">
      <span class="repo-language-color" style="background-color: ${esc(r.languageColor)}"></span>
      <span itemprop="programmingLanguage">${esc(r.language)}</span>
    </span>
    <a href="/${esc(owner)}/${esc(name)}/stargazers" class="Link Link--muted d-inline-block mr-3">${fmtNum(starsTotal)}</a>
    <a href="/${esc(owner)}/${esc(name)}/forks" class="Link Link--muted d-inline-block mr-3">${fmtNum(r.forksTotal)}</a>
    <span class="d-inline-block mr-3">Built by ${contributors}</span>
    <span class="d-inline-block float-sm-right">${fmtNum(starsPeriod)} ${periodSuffix}</span>
  </div>
</article>`;
  });

  return `<!doctype html><html lang="en"><body><div class="Box">${rows.join("\n")}</div></body></html>`;
}

/** Yesterday's synthetic ranking (different order & fewer entries) so today's edition shows ↑, ↓, =, Novo and streaks. */
export function yesterdayTrendingRepos(): FixtureTrendingRepo[] {
  const byName = new Map(TRENDING_FIXTURE_REPOS.map((r) => [r.fullName, r]));
  const order = [
    "forge-rs/mcp-gateway",
    "atlas-labs/agent-sandbox",
    "kestrel-ml/quant-eval",
    "verve-dev/prompt-guard-ts",
    "prism-ui/motion-audit",
    "nimbus-ops/kube-quota-lens",
  ];
  return order.flatMap((name) => {
    const r = byName.get(name);
    if (!r) return [];
    return [
      { ...r, starsTotal: Math.max(0, r.starsTotal - r.starsToday), starsToday: Math.round(r.starsToday * 0.78) },
    ];
  });
}

/** Looks up the curated pt-BR dossier for a synthetic fixture repo (used by scriptedModel in seed/tests). */
export function fixtureRepoBrief(fullName: string) {
  const hit = TRENDING_FIXTURE_REPOS.find((r) => r.fullName.toLowerCase() === fullName.toLowerCase());
  return hit?.dossier ?? null;
}
