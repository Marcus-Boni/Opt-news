// Administração (N-01): sources, their health and what the curation pipeline did with their items. Curators pause,
// resume and change cadence; admins also register sources and change name, feed URL and tier. The server enforces
// all of it; the page only hides what the member cannot do.
import type {
  ConnectorReadiness,
  CreatableSourceKind,
  SourceConfig,
  SourceDetail,
  SourceStatus,
} from "@optnews/contracts";
import { toast } from "sonner";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { Link } from "@/link";
import CountUp from "@/components/CountUp";
import { FunnelChart } from "@/components/charts/funnel-chart";
import { Badge } from "@/components/ui/badge";
import { Plus, MotionButton } from "@/components/animate-ui/icons";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { reducedMotion } from "@/motion";
import { api, useAction, useApi } from "../api.ts";
import { formatDateTime, plural, SOURCE_HEALTH, SOURCE_KIND_LABEL, TIER } from "../format.ts";
import { useMe } from "../session.tsx";
import { ActivityMap, WeekStrip } from "@/components/activity";
import { Async, ExternalLink, Fact, Facts, Page, Pill, ProblemNote, Section, Time } from "../ui.tsx";

const ITEM_STATUS: Record<string, { label: string; tone: "neutral" | "success" | "warning" | "error" | "accent" }> = {
  discovered: { label: "Na fila", tone: "neutral" },
  selected: { label: "Publicada", tone: "success" },
  not_selected: { label: "Abaixo do limiar", tone: "neutral" },
  rejected: { label: "Rejeitada", tone: "warning" },
  archived: { label: "Arquivada (antiga)", tone: "neutral" },
  failed: { label: "Falhou", tone: "error" },
};
const INTERVALS = [15, 30, 60, 120, 360, 720, 1440];
const intervalLabel = (m: number) => (m < 60 ? `${m} min` : m === 1440 ? "1 dia" : `${m / 60} h`);
const number = new Intl.NumberFormat("pt-BR").format;
/** The kind "submission" source holds member links (N-11): it has no feed and is never fetched as one. */
const SUBMISSIONS = "Indicações da comunidade (links enviados por membros)";
/** A web_list source has no feed: a listing page whose article links start with a prefix (ADR-0015). */
const PREFIX_HELP = "Só links que começam com este endereço viram itens. Precisa ser do mesmo site da listagem.";

const CREATABLE_KINDS: CreatableSourceKind[] = [
  "rss",
  "web_list",
  "hackernews",
  "arxiv",
  "github_releases",
  "github_trending",
  "reddit",
  "youtube",
  "x_api",
  "scrapecreators",
];

function KindSelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: CreatableSourceKind;
  onChange: (v: CreatableSourceKind) => void;
}) {
  return (
    <Select name="kind" value={value} onValueChange={(v) => onChange(v as CreatableSourceKind)}>
      <SelectTrigger id={id} className="w-full data-[size=default]:h-9">
        <SelectValue placeholder="Escolha o tipo…" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {CREATABLE_KINDS.map((k) => (
            <SelectItem key={k} value={k}>
              {SOURCE_KIND_LABEL[k] ?? k}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

function Health({ s }: { s: SourceStatus }) {
  if (!s.active) return <Pill>Pausada</Pill>;
  if (s.kind === "submission") return <Pill tone="success">Recebendo indicações</Pill>;
  const state = SOURCE_HEALTH[s.healthState] ?? (s.lastError ? SOURCE_HEALTH.error : SOURCE_HEALTH.idle);
  if (s.healthState === "idle" && !s.lastSuccessAt && !s.lastError) {
    return <Badge variant="outline">Aguardando 1ª coleta</Badge>;
  }
  return <Pill tone={state?.tone ?? "neutral"}>{state?.label ?? s.healthState}</Pill>;
}

function connectorConfigFromForm(kind: string, f: FormData): SourceConfig | undefined {
  if (kind === "rss" || kind === "web_list" || kind === "submission") return undefined;
  const str = (key: string) => {
    const v = String(f.get(key) ?? "").trim();
    return v || undefined;
  };
  const num = (key: string) => {
    const raw = String(f.get(key) ?? "").trim();
    if (!raw) return undefined;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.trunc(n) : undefined;
  };
  const config: SourceConfig = {};
  if (kind === "hackernews") {
    config.query = str("cfgQuery");
    config.minPoints = num("cfgMinPoints");
    config.windowDays = num("cfgWindowDays");
  } else if (kind === "arxiv") {
    config.category = str("cfgCategory");
    config.query = str("cfgQuery");
    config.windowDays = num("cfgWindowDays");
  } else if (kind === "github_releases") {
    config.repo = str("cfgRepo");
    config.windowDays = num("cfgWindowDays");
  } else if (kind === "github_trending") {
    const since = str("cfgSince");
    if (since === "daily" || since === "weekly" || since === "monthly") config.since = since;
    config.language = str("cfgLanguage");
    config.windowDays = num("cfgWindowDays");
  } else if (kind === "reddit") {
    config.subreddit = str("cfgSubreddit");
    config.query = str("cfgQuery");
    config.windowDays = num("cfgWindowDays");
  } else if (kind === "youtube") {
    config.channelId = str("cfgChannelId");
    config.windowDays = num("cfgWindowDays");
  } else if (kind === "x_api") {
    config.query = str("cfgQuery");
    config.windowDays = num("cfgWindowDays");
  } else if (kind === "scrapecreators") {
    const platform = str("cfgPlatform");
    if (platform === "tiktok" || platform === "instagram" || platform === "linkedin") config.platform = platform;
    config.query = str("cfgQuery");
    config.windowDays = num("cfgWindowDays");
  }
  return config;
}

function ConnectorFields({ kind, config = {} }: { kind: string; config?: SourceConfig }) {
  if (kind === "rss" || kind === "web_list" || kind === "submission") return null;
  return (
    <>
      {kind === "github_releases" && (
        <Field>
          <FieldLabel htmlFor="cfg-repo">Repositório (org/repo)</FieldLabel>
          <Input
            id="cfg-repo"
            name="cfgRepo"
            required
            defaultValue={config.repo ?? ""}
            placeholder="Ex.: modelcontextprotocol/typescript-sdk"
          />
          <FieldDescription>
            Usa a API oficial de releases do GitHub (GITHUB_TOKEN opcional no servidor).
          </FieldDescription>
        </Field>
      )}
      {kind === "github_trending" && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="cfg-since">Janela do ranking</FieldLabel>
            <Select name="cfgSince" defaultValue={config.since ?? "daily"}>
              <SelectTrigger id="cfg-since" className="w-full data-[size=default]:h-9">
                <SelectValue placeholder="Escolha a janela…" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="daily">Diário (hoje)</SelectItem>
                  <SelectItem value="weekly">Semanal</SelectItem>
                  <SelectItem value="monthly">Mensal</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
            <FieldDescription>Define qual ranking de github.com/trending será capturado.</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="cfg-language">Linguagem (opcional)</FieldLabel>
            <Input
              id="cfg-language"
              name="cfgLanguage"
              defaultValue={config.language ?? ""}
              placeholder="Ex.: typescript, python, rust…"
            />
            <FieldDescription>Deixe em branco para coletar todas as linguagens.</FieldDescription>
          </Field>
        </div>
      )}
      {kind === "youtube" && (
        <Field>
          <FieldLabel htmlFor="cfg-channel">ID do canal no YouTube</FieldLabel>
          <Input
            id="cfg-channel"
            name="cfgChannelId"
            required
            defaultValue={config.channelId ?? ""}
            placeholder="Ex.: UC_x5XG1OV2P6uZZ5FSM9Ttw"
          />
          <FieldDescription>Lê apenas o feed Atom oficial do canal (título, descrição curta e link).</FieldDescription>
        </Field>
      )}
      {kind === "reddit" && (
        <Field>
          <FieldLabel htmlFor="cfg-sub">Subreddit (opcional se informar termo)</FieldLabel>
          <Input
            id="cfg-sub"
            name="cfgSubreddit"
            defaultValue={config.subreddit ?? ""}
            placeholder="Ex.: LocalLLaMA ou MachineLearning"
          />
          <FieldDescription>Coleta pelo feed RSS oficial do Reddit, sem cookies nem login pessoal.</FieldDescription>
        </Field>
      )}
      {kind === "arxiv" && (
        <Field>
          <FieldLabel htmlFor="cfg-cat">Categoria arXiv</FieldLabel>
          <Input
            id="cfg-cat"
            name="cfgCategory"
            defaultValue={config.category ?? "cs.AI"}
            placeholder="Ex.: cs.AI, cs.CL, cs.LG, cs.SE"
          />
          <FieldDescription>Filtra pela janela de submissão antes de limitar resultados.</FieldDescription>
        </Field>
      )}
      {kind === "scrapecreators" && (
        <Field>
          <FieldLabel htmlFor="cfg-platform">Plataforma (ScrapeCreators BYOK)</FieldLabel>
          <Select name="cfgPlatform" defaultValue={config.platform ?? "tiktok"}>
            <SelectTrigger id="cfg-platform" className="w-full data-[size=default]:h-9">
              <SelectValue placeholder="Escolha a plataforma…" />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="tiktok">TikTok</SelectItem>
                <SelectItem value="instagram">Instagram</SelectItem>
                <SelectItem value="linkedin">LinkedIn</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>
          <FieldDescription>
            Requer SCRAPECREATORS_API_KEY no ambiente do servidor. Guarda apenas legenda curta, autor e link.
          </FieldDescription>
        </Field>
      )}
      {(kind === "hackernews" ||
        kind === "arxiv" ||
        kind === "reddit" ||
        kind === "x_api" ||
        kind === "scrapecreators") && (
        <Field>
          <FieldLabel htmlFor="cfg-query">
            Termo de busca {kind === "arxiv" || kind === "reddit" ? "(opcional)" : ""}
          </FieldLabel>
          <Input
            id="cfg-query"
            name="cfgQuery"
            required={kind === "hackernews" || kind === "x_api" || kind === "scrapecreators"}
            defaultValue={config.query ?? ""}
            placeholder="Ex.: AI agents OR MCP OR GPT-6"
          />
          <FieldDescription>
            {kind === "x_api"
              ? "Usa X API v2 oficial (requer X_BEARER_TOKEN no ambiente do servidor; nunca usa cookies)."
              : "Preserva termos técnicos como C++, C#, .NET e Node.js."}
          </FieldDescription>
        </Field>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {kind === "hackernews" && (
          <Field>
            <FieldLabel htmlFor="cfg-points">Pontos mínimos</FieldLabel>
            <Input
              id="cfg-points"
              name="cfgMinPoints"
              type="number"
              min={0}
              max={5000}
              defaultValue={config.minPoints ?? 20}
            />
          </Field>
        )}
        <Field>
          <FieldLabel htmlFor="cfg-window">Janela (dias)</FieldLabel>
          <Input
            id="cfg-window"
            name="cfgWindowDays"
            type="number"
            min={1}
            max={30}
            defaultValue={config.windowDays ?? 30}
          />
          <FieldDescription>Até 30 dias para acompanhar novidades recentes.</FieldDescription>
        </Field>
      </div>
    </>
  );
}

/** Pause or resume, used in the list and on the source page. */
function ActiveToggle({ source, onSaved }: { source: SourceStatus; onSaved: (s: SourceDetail) => void }) {
  const save = useAction();
  const toggle = async () => {
    const res = await save.run(() =>
      api("updateSource", { params: { sourceId: source.id }, body: { active: !source.active } }),
    );
    if (res.ok) {
      onSaved(res.value);
      toast.success(source.active ? `Coleta de ${source.name} pausada` : `Coleta de ${source.name} retomada`);
    }
  };
  return (
    <div className="grid max-w-64 justify-items-end gap-1.5">
      <Button variant="outline" size="sm" onClick={toggle} disabled={save.pending}>
        {save.pending && <Spinner data-icon="inline-start" aria-hidden="true" />}
        {source.active ? "Pausar" : "Retomar"}
        <span className="sr-only"> {source.name}</span>
      </Button>
      <ProblemNote error={save.error} />
    </div>
  );
}

function TierSelect({ id, defaultValue }: { id: string; defaultValue: string }) {
  return (
    <Select name="tier" defaultValue={defaultValue}>
      <SelectTrigger id={id} className="w-full data-[size=default]:h-9">
        <SelectValue placeholder="Escolha o nível da fonte…" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {Object.entries(TIER).map(([v, l]) => (
            <SelectItem key={v} value={v}>
              {l}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

function IntervalSelect({ id, defaultValue }: { id: string; defaultValue: number }) {
  return (
    <Select name="interval" defaultValue={String(defaultValue)}>
      <SelectTrigger id={id} className="w-full data-[size=default]:h-9">
        <SelectValue placeholder="Escolha a frequência…" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {[...new Set([...INTERVALS, defaultValue])]
            .sort((a, b) => a - b)
            .map((m) => (
              <SelectItem key={m} value={String(m)}>
                {intervalLabel(m)}
              </SelectItem>
            ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

interface SourcePreset {
  id: string;
  label: string;
  name: string;
  kind: CreatableSourceKind;
  tier: "T1" | "T1_5" | "T2";
  intervalMinutes: number;
  config: SourceConfig;
}

const SOURCE_PRESETS: SourcePreset[] = [
  {
    id: "hn-ai",
    label: "Hacker News IA",
    name: "Hacker News — IA e Agentes",
    kind: "hackernews",
    tier: "T1_5",
    intervalMinutes: 60,
    config: { query: "AI agents OR LLM OR MCP", minPoints: 40, windowDays: 30 },
  },
  {
    id: "arxiv-ai",
    label: "arXiv cs.AI",
    name: "arXiv — Inteligência Artificial (cs.AI)",
    kind: "arxiv",
    tier: "T1",
    intervalMinutes: 360,
    config: { category: "cs.AI", query: "agents OR reasoning", windowDays: 30 },
  },
  {
    id: "gh-mcp",
    label: "GitHub MCP",
    name: "GitHub Releases — MCP TypeScript SDK",
    kind: "github_releases",
    tier: "T1",
    intervalMinutes: 120,
    config: { repo: "modelcontextprotocol/typescript-sdk", windowDays: 30 },
  },
  {
    id: "reddit-llm",
    label: "Reddit LocalLLaMA",
    name: "Reddit — r/LocalLLaMA",
    kind: "reddit",
    tier: "T2",
    intervalMinutes: 120,
    config: { subreddit: "LocalLLaMA", windowDays: 30 },
  },
  {
    id: "yt-deepmind",
    label: "YouTube DeepMind",
    name: "YouTube — Google DeepMind",
    kind: "youtube",
    tier: "T1",
    intervalMinutes: 360,
    config: { channelId: "UCP7jMXSY2xbc3KCAE0MHQ-A", windowDays: 30 },
  },
  {
    id: "x-ai",
    label: "X API v2 (BYOK)",
    name: "X — Lançamentos de IA e Agentes",
    kind: "x_api",
    tier: "T2",
    intervalMinutes: 120,
    config: { query: "(AI agents OR MCP OR LLM) -is:retweet lang:en", windowDays: 7 },
  },
  {
    id: "sc-tiktok",
    label: "TikTok / IG / LinkedIn",
    name: "TikTok — Tendências de IA (ScrapeCreators)",
    kind: "scrapecreators",
    tier: "T2",
    intervalMinutes: 360,
    config: { platform: "tiktok", query: "AI agents engineering", windowDays: 30 },
  },
];

function NewSourceForm({ onCancel }: { onCancel: () => void }) {
  const create = useAction();
  const navigate = useNavigate();
  const [kind, setKind] = useState<CreatableSourceKind>("rss");
  const [preset, setPreset] = useState<SourcePreset | null>(null);
  const [presetRev, setPresetRev] = useState(0);
  const listing = kind === "web_list";
  const needsUrl = kind === "rss" || kind === "web_list";

  const applyPreset = (p: SourcePreset) => {
    setKind(p.kind);
    setPreset(p);
    setPresetRev((n) => n + 1);
  };

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const rawUrl = String(f.get("feedUrl") ?? "").trim();
    const config = needsUrl && f.has("adaptiveCadence") ? { adaptiveCadence: true } : connectorConfigFromForm(kind, f);
    const res = await create.run(() =>
      api("createSource", {
        body: {
          name: String(f.get("name") ?? ""),
          kind,
          ...(rawUrl && { feedUrl: rawUrl }),
          ...(listing && f.get("linkPrefix") && { linkPrefix: String(f.get("linkPrefix")) }),
          ...(config && { config }),
          tier: String(f.get("tier")) as "T1" | "T1_5" | "T2",
          intervalMinutes: Number(f.get("interval")),
        },
      }),
    );
    if (res.ok) {
      toast.success("Fonte cadastrada", { description: "A primeira coleta entra na próxima execução do worker." });
      navigate(`/admin/fontes/${res.value.id}`);
    }
  };
  return (
    <form onSubmit={submit} className="flex flex-1 flex-col gap-6 px-4 pb-6" aria-label="Nova fonte">
      <div className="flex flex-col gap-2">
        <p className="text-xs font-medium text-muted-foreground">Modelos prontos (preenche os campos abaixo)</p>
        <div className="flex flex-wrap gap-1.5">
          {SOURCE_PRESETS.map((p) => (
            <Button
              key={p.id}
              type="button"
              variant={preset?.id === p.id ? "secondary" : "outline"}
              size="sm"
              className="h-7 px-2.5 text-xs"
              onClick={() => applyPreset(p)}
            >
              {p.label}
            </Button>
          ))}
        </div>
      </div>

      <FieldGroup key={presetRev}>
        <Field>
          <FieldLabel htmlFor="nova-fonte-nome">Nome</FieldLabel>
          <Input
            id="nova-fonte-nome"
            name="name"
            defaultValue={preset?.name ?? ""}
            placeholder="Ex.: Hacker News — IA e Agentes…"
            required
            minLength={3}
            maxLength={120}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="nova-fonte-tipo">Tipo</FieldLabel>
          <KindSelect
            id="nova-fonte-tipo"
            value={kind}
            onChange={(next) => {
              setKind(next);
              if (preset && preset.kind !== next) setPreset(null);
            }}
          />
        </Field>
        {needsUrl && (
          <Field>
            <FieldLabel htmlFor="nova-fonte-feed">{listing ? "Endereço da listagem" : "Endereço do feed"}</FieldLabel>
            <Input
              id="nova-fonte-feed"
              name="feedUrl"
              type="url"
              className="h-9"
              required
              placeholder={listing ? "https://exemplo.com/blog…" : "https://exemplo.com/feed.xml…"}
              aria-describedby="nova-fonte-feed-ajuda"
            />
            <FieldDescription id="nova-fonte-feed-ajuda">
              {listing
                ? "A página que lista os artigos. De cada artigo novo só são lidos título, descrição e data. Endereços de rede interna são recusados."
                : "Endereços de rede interna são recusados."}
            </FieldDescription>
          </Field>
        )}
        {listing && (
          <Field>
            <FieldLabel htmlFor="nova-fonte-prefixo">Prefixo dos links (opcional)</FieldLabel>
            <Input
              id="nova-fonte-prefixo"
              name="linkPrefix"
              type="url"
              className="h-9"
              placeholder="https://exemplo.com/blog/…"
              aria-describedby="nova-fonte-prefixo-ajuda"
            />
            <FieldDescription id="nova-fonte-prefixo-ajuda">
              {PREFIX_HELP} Em branco, vale o próprio endereço da listagem.
            </FieldDescription>
          </Field>
        )}
        <ConnectorFields kind={kind} config={preset?.kind === kind ? preset.config : undefined} />
        <Field>
          <FieldLabel htmlFor="nova-fonte-nivel">Nível da fonte</FieldLabel>
          <TierSelect id="nova-fonte-nivel" defaultValue={preset?.tier ?? "T2"} />
        </Field>
        <Field>
          <FieldLabel htmlFor="nova-fonte-intervalo">Coletar a cada</FieldLabel>
          <IntervalSelect id="nova-fonte-intervalo" defaultValue={preset?.intervalMinutes ?? 60} />
        </Field>
        {needsUrl && <AdaptiveCadenceField enabled={preset?.kind === kind && preset.config.adaptiveCadence === true} />}
      </FieldGroup>
      <ProblemNote error={create.error} />
      <div className="flex gap-2">
        <Button type="submit" disabled={create.pending}>
          {create.pending && <Spinner data-icon="inline-start" aria-hidden="true" />}
          Cadastrar
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}

function NoAccess() {
  return (
    <Page title="Administração">
      <p className="text-sm text-muted-foreground">
        Esta área é da curadoria e da administração. Seu perfil não tem acesso.
      </p>
    </Page>
  );
}

/** Key figures and the curation funnel, summed over every source. Every value comes from the API. */
function Overview({ rows }: { rows: SourceStatus[] }) {
  const sum = (f: (s: SourceStatus) => number) => rows.reduce((n, s) => n + f(s), 0);
  const collected = sum((s) => Object.values(s.items).reduce((a, b) => a + b, 0));
  // Neutral stages, orange only on the outcome: the funnel reads as data, not as an orange wall.
  const quiet = "color-mix(in oklab, var(--muted-foreground) 55%, var(--card))";
  const stages = [
    { label: "Coletados", value: collected, color: quiet },
    { label: "Avaliados", value: collected - sum((s) => s.items.pending + s.items.archived), color: quiet },
    { label: "Selecionados", value: sum((s) => s.items.selected), color: quiet },
    { label: "Publicados", value: sum((s) => s.published) },
  ];
  const failed = sum((s) => s.items.failed);
  const figures = [
    { label: "Fontes ativas", value: rows.filter((s) => s.active).length, of: rows.length },
    { label: "Publicadas", value: sum((s) => s.published) },
    { label: "Em revisão", value: sum((s) => s.underReview), to: "/curadoria#revisao" },
    { label: "Falhas", value: failed, alert: failed > 0, to: "/curadoria#decisoes" },
  ] as { label: string; value: number; of?: number; alert?: boolean; to?: string }[];
  const still = reducedMotion();
  return (
    <>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {figures.map((f) => (
          <div
            key={f.label}
            data-spotlight
            className="surface relative flex flex-col gap-2 rounded-2xl px-4 py-4 sm:px-5 sm:py-5"
          >
            <dt className="text-sm text-muted-foreground">
              {f.to ? (
                // The whole tile opens the queue behind the number.
                <Link to={f.to} className="after:absolute after:inset-0 hover:text-foreground">
                  {f.label}
                  <span className="sr-only"> (abrir na Curadoria)</span>
                </Link>
              ) : (
                f.label
              )}
            </dt>
            <dd
              className={cn(
                "flex items-baseline gap-1.5 text-[2.25rem] leading-none font-bold tracking-[-0.035em]",
                f.alert && "text-destructive",
              )}
            >
              <CountUp to={f.value} separator="." duration={1.2} />
              {f.of !== undefined && (
                <span className="tabular text-sm font-normal tracking-normal text-muted-foreground">de {f.of}</span>
              )}
            </dd>
          </div>
        ))}
      </dl>
      <Section title="Funil da curadoria">
        <figure className="flex flex-col gap-4 surface rounded-2xl p-4 sm:p-6">
          {collected > 0 ? (
            <div aria-hidden="true">
              <FunnelChart
                data={stages}
                color="var(--brand)"
                edges="curved"
                formatValue={number}
                staggerDelay={still ? 0 : 0.12}
                enterTransition={still ? { duration: 0 } : undefined}
                className="h-44 sm:h-52"
                style={{ aspectRatio: "auto" }}
              />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Nenhum item coletado ainda.</p>
          )}
          <figcaption className="text-xs text-muted-foreground">
            <span className="sr-only">{stages.map((s) => `${s.label}: ${number(s.value)}`).join("; ")}. </span>
            Soma de todas as fontes. Avaliados não inclui itens na fila nem os arquivados por idade.
          </figcaption>
        </figure>
      </Section>
    </>
  );
}

function SourcesTable({ rows, onSaved }: { rows: SourceStatus[]; onSaved: () => void }) {
  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>Fonte</TableHead>
          <TableHead className="hidden sm:table-cell">Estado</TableHead>
          <TableHead className="hidden lg:table-cell">7 dias</TableHead>
          <TableHead className="hidden text-right md:table-cell">Publicadas</TableHead>
          <TableHead className="hidden text-right md:table-cell">Em revisão</TableHead>
          <TableHead className="hidden text-right md:table-cell">Falhas</TableHead>
          <TableHead>
            <span className="sr-only">Ação</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((s) => (
          <TableRow key={s.id}>
            <TableCell className="min-w-56 py-3.5 align-top whitespace-normal">
              <p className="flex flex-wrap items-center gap-2">
                <Link
                  to={`/admin/fontes/${s.id}`}
                  className="font-medium text-foreground hover:text-brand-text hover:underline"
                >
                  {s.name}
                </Link>
                <span className="sm:hidden">
                  <Health s={s} />
                </span>
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {s.kind === "submission" ? (
                  <>
                    {SUBMISSIONS} · {TIER[s.tier]}
                  </>
                ) : (
                  <>
                    {TIER[s.tier]} · {SOURCE_KIND_LABEL[s.kind] ?? s.kind} · a cada {intervalLabel(s.intervalMinutes)} ·
                    última coleta {s.lastSuccessAt ? <Time iso={s.lastSuccessAt} /> : "nunca"}
                    {s.retryAfterAt && (
                      <>
                        {" "}
                        · retoma <Time iso={s.retryAfterAt} />
                      </>
                    )}
                  </>
                )}
              </p>
              <p className="tabular mt-1 text-xs text-muted-foreground">
                <span className="md:hidden">
                  {plural(s.published, "publicada", "publicadas")} · {s.underReview} em revisão ·{" "}
                </span>
                {s.items.notSelected} abaixo do limiar · {s.items.rejected} rejeitadas · {s.items.archived} arquivadas
                {s.items.failed > 0 && (
                  <span className="text-destructive md:hidden"> · {plural(s.items.failed, "falha", "falhas")}</span>
                )}
              </p>
              {s.lastError && <p className="mt-1 text-xs text-destructive">Último erro: {s.lastError}</p>}
            </TableCell>
            <TableCell className="hidden py-3.5 align-top sm:table-cell">
              <Health s={s} />
            </TableCell>
            <TableCell className="hidden py-3.5 align-top lg:table-cell">
              <WeekStrip week={s.week} />
            </TableCell>
            <TableCell className="tabular hidden py-3.5 text-right align-top md:table-cell">{s.published}</TableCell>
            <TableCell className="tabular hidden py-3.5 text-right align-top md:table-cell">{s.underReview}</TableCell>
            <TableCell
              className={cn(
                "tabular hidden py-3.5 text-right align-top md:table-cell",
                s.items.failed > 0 && "font-medium text-destructive",
              )}
            >
              {s.items.failed}
            </TableCell>
            <TableCell className="py-3 text-right align-top whitespace-normal">
              <ActiveToggle source={s} onSaved={onSaved} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

const MODE_LABEL: Record<ConnectorReadiness["mode"], string> = {
  official_free: "Oficial grátis",
  official_byok: "BYOK oficial",
  partner_byok: "BYOK parceiro",
};

function ConnectorReadinessGrid({ items }: { items: ConnectorReadiness[] }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((c) => (
        <li key={c.kind} className="surface flex flex-col gap-2 rounded-2xl p-4 text-sm">
          <div className="flex items-start justify-between gap-2">
            <span className="font-medium text-foreground">{SOURCE_KIND_LABEL[c.kind] ?? c.kind}</span>
            <Pill tone={c.configured ? "success" : "warning"}>{c.configured ? "Pronto" : "Chave ausente"}</Pill>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">{c.note}</p>
          <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-1">
            <Badge variant="outline" className="text-[11px]">
              {MODE_LABEL[c.mode]}
            </Badge>
            {c.envVar && (
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                {c.envVar}
              </code>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function Admin() {
  const me = useMe();
  const sources = useApi("sourceStatus", {}, me.can.moderate);
  const connectors = useApi("connectorReadiness", {}, me.can.moderate);
  const activity = useApi("activity", {}, me.can.moderate);
  const [creating, setCreating] = useState(false);
  if (!me.can.moderate) return <NoAccess />;
  return (
    <Page
      title="Administração"
      subtitle="Fontes, saúde da coleta e o que a curadoria automática fez com cada item."
      actions={
        me.can.administer && (
          <Sheet open={creating} onOpenChange={setCreating}>
            <SheetTrigger asChild>
              <MotionButton>
                <Plus data-icon="inline-start" />
                Nova fonte
              </MotionButton>
            </SheetTrigger>
            <SheetContent className="gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-md">
              <SheetHeader className="pr-12">
                <SheetTitle className="text-lg font-semibold tracking-[-0.015em]">Nova fonte</SheetTitle>
                <SheetDescription>
                  Feeds RSS/Atom, listagens web, APIs públicas (HN, arXiv, GitHub, Reddit RSS, YouTube Atom) ou
                  conectores BYOK com chave no ambiente do servidor. Política summary_link: nunca guarda texto integral.
                </SheetDescription>
              </SheetHeader>
              <NewSourceForm onCancel={() => setCreating(false)} />
            </SheetContent>
          </Sheet>
        )
      }
    >
      <Async q={sources} what="as fontes" lines={4} empty={(rows) => rows.length === 0 && "Nenhuma fonte cadastrada."}>
        {(rows) => (
          <div className="flex flex-col gap-10">
            <Overview rows={rows} />
            <Section title="Atividade do time">
              <Async q={activity} what="a atividade" lines={3}>
                {(a) => <ActivityMap days={a.days} />}
              </Async>
            </Section>
            <Section
              title="Conectores disponíveis"
              action={<span className="text-xs text-muted-foreground">Prontidão no ambiente do servidor</span>}
            >
              <Async q={connectors} what="os conectores" lines={3}>
                {(list) => <ConnectorReadinessGrid items={list} />}
              </Async>
            </Section>
            <Section title="Fontes">
              <SourcesTable rows={rows} onSaved={() => sources.reload()} />
            </Section>
          </div>
        )}
      </Async>
    </Page>
  );
}

function AdaptiveCadenceField({ enabled }: { enabled: boolean }) {
  return (
    <Field>
      <label className="flex items-center gap-2">
        <input type="checkbox" name="adaptiveCadence" defaultChecked={enabled} aria-describedby="cadencia-ajuda" />
        <span>Reduzir a frequência quando a fonte estiver sem novidades</span>
      </label>
      <FieldDescription id="cadencia-ajuda">
        O intervalo configurado é o mínimo. Fontes T1 mantêm o intervalo fixo.
      </FieldDescription>
    </Field>
  );
}

function ConfigForm({
  source,
  canAdmin,
  onSaved,
}: {
  source: SourceDetail;
  canAdmin: boolean;
  onSaved: (s: SourceDetail) => void;
}) {
  const save = useAction();
  const feed = source.kind === "rss" || source.kind === "web_list";
  const listing = source.kind === "web_list";
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const feedUrl = String(f.get("feedUrl") ?? "").trim();
    const config = feed
      ? { ...source.config, adaptiveCadence: f.has("adaptiveCadence") || undefined }
      : connectorConfigFromForm(source.kind, f);
    const body = canAdmin
      ? {
          intervalMinutes: Number(f.get("interval")),
          name: String(f.get("name") ?? ""),
          ...(feed && feedUrl !== source.feedUrl && { feedUrl }),
          ...(listing && { linkPrefix: String(f.get("linkPrefix") ?? "") }),
          ...(config && { config }),
          tier: String(f.get("tier")) as "T1" | "T1_5" | "T2",
        }
      : { intervalMinutes: Number(f.get("interval")) };
    const res = await save.run(() => api("updateSource", { params: { sourceId: source.id }, body }));
    if (res.ok) {
      onSaved(res.value);
      toast.success("Alterações salvas");
    }
  };
  return (
    <form onSubmit={submit} className="flex max-w-2xl flex-col gap-6">
      <FieldGroup>
        {canAdmin && (
          <>
            <Field>
              <FieldLabel htmlFor="fonte-nome">Nome</FieldLabel>
              <Input
                id="fonte-nome"
                name="name"
                placeholder="Ex.: Blog de engenharia da Atlas AI…"
                defaultValue={source.name}
                required
                minLength={3}
                maxLength={120}
              />
            </Field>
            {feed && (
              <Field>
                <FieldLabel htmlFor="fonte-feed">{listing ? "Endereço da listagem" : "Endereço do feed"}</FieldLabel>
                <Input
                  id="fonte-feed"
                  name="feedUrl"
                  type="url"
                  placeholder={listing ? "https://exemplo.com/blog…" : "https://exemplo.com/feed.xml…"}
                  defaultValue={source.feedUrl}
                  required
                  aria-describedby="fonte-feed-ajuda"
                />
                <FieldDescription id="fonte-feed-ajuda">
                  Trocar o endereço agenda uma nova coleta e limpa o último erro.
                </FieldDescription>
              </Field>
            )}
            {listing && (
              <Field>
                <FieldLabel htmlFor="fonte-prefixo">Prefixo dos links</FieldLabel>
                <Input
                  id="fonte-prefixo"
                  name="linkPrefix"
                  type="url"
                  placeholder="https://exemplo.com/blog/…"
                  defaultValue={source.linkPrefix ?? ""}
                  required
                  aria-describedby="fonte-prefixo-ajuda"
                />
                <FieldDescription id="fonte-prefixo-ajuda">{PREFIX_HELP}</FieldDescription>
              </Field>
            )}
            <ConnectorFields kind={source.kind} config={source.config} />
          </>
        )}
        <div className="grid gap-5 sm:grid-cols-2">
          {canAdmin && (
            <Field>
              <FieldLabel htmlFor="fonte-nivel">Nível da fonte</FieldLabel>
              <TierSelect id="fonte-nivel" defaultValue={source.tier} />
            </Field>
          )}
          <Field>
            <FieldLabel htmlFor="fonte-intervalo">Coletar a cada</FieldLabel>
            <IntervalSelect id="fonte-intervalo" defaultValue={source.intervalMinutes} />
          </Field>
        </div>
        {canAdmin && feed && <AdaptiveCadenceField enabled={source.config.adaptiveCadence === true} />}
      </FieldGroup>
      <ProblemNote error={save.error} />
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={save.pending}>
          {save.pending && <Spinner data-icon="inline-start" aria-hidden="true" />}
          Salvar
        </Button>
      </div>
    </form>
  );
}

function RecentItems({ items }: { items: SourceDetail["recent"] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>Estado</TableHead>
          <TableHead>Item</TableHead>
          <TableHead className="hidden text-right sm:table-cell">Notas</TableHead>
          <TableHead className="hidden text-right sm:table-cell">Coletado</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((r) => {
          const st = ITEM_STATUS[r.status] ?? { label: r.status, tone: "neutral" as const };
          return (
            <TableRow key={r.id}>
              <TableCell className="py-3 align-top">
                <Pill tone={st.tone}>{st.label}</Pill>
              </TableCell>
              <TableCell className="min-w-56 py-3 align-top whitespace-normal">
                <p className="text-sm text-foreground">
                  {r.storyId ? (
                    <Link to={`/noticias/${r.storyId}`} className="hover:text-brand-text hover:underline">
                      {r.title}
                    </Link>
                  ) : (
                    r.title
                  )}
                </p>
                {r.error && <p className="mt-0.5 text-xs text-muted-foreground">Motivo: {r.error}</p>}
                <p className="mt-1 flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                  <ExternalLink href={r.url} className="link">
                    Original
                  </ExternalLink>
                  <span className="sm:hidden">
                    {r.scores && (
                      <span className="tabular">
                        notas {r.scores[0]} e {r.scores[1]} ·{" "}
                      </span>
                    )}
                    coletado <Time iso={r.observedAt} />
                  </span>
                </p>
              </TableCell>
              <TableCell className="tabular hidden py-3 text-right align-top sm:table-cell">
                {r.scores ? `${r.scores[0]} e ${r.scores[1]}` : <span className="text-muted-foreground">—</span>}
              </TableCell>
              <TableCell className="hidden py-3 text-right align-top text-muted-foreground sm:table-cell">
                <Time iso={r.observedAt} />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

function CollectNowButton({ source, onDone }: { source: SourceDetail; onDone: () => void }) {
  const act = useAction();
  if (source.kind === "submission") return null;
  const run = async () => {
    const res = await act.run(() => api("collectSourceNow", { params: { sourceId: source.id } }));
    if (res.ok) {
      const r = res.value;
      onDone();
      if (r.error) {
        const label = SOURCE_HEALTH[r.healthState]?.label ?? r.healthState;
        toast.error(`Coleta: ${label}`, { description: r.error });
      } else if (r.notModified) {
        toast.success("Sem novidades (304)", { description: "O feed não mudou desde a última coleta." });
      } else {
        const parts = [
          r.added > 0 && `+${plural(r.added, "novo item", "novos itens")}`,
          r.sightings > 0 && `+${plural(r.sightings, "registro da mesma URL", "registros da mesma URL")}`,
          r.changed > 0 && `${plural(r.changed, "atualizado", "atualizados")}`,
        ].filter(Boolean);
        toast.success("Coleta concluída", {
          description: parts.length > 0 ? parts.join(" · ") : "Nenhum item novo encontrado na janela.",
        });
      }
    }
  };
  return (
    <div className="flex flex-col gap-1.5">
      <Button variant="secondary" size="sm" onClick={run} disabled={act.pending} className="w-full">
        {act.pending ? (
          <Spinner data-icon="inline-start" aria-hidden="true" />
        ) : (
          <RefreshCw data-icon="inline-start" aria-hidden="true" />
        )}
        Coletar agora
      </Button>
      <ProblemNote error={act.error} />
    </div>
  );
}

export function SourcePage() {
  const me = useMe();
  const { sourceId = "" } = useParams();
  const source = useApi("getSource", { params: { sourceId } }, me.can.moderate);
  if (!me.can.moderate) return <NoAccess />;
  return (
    <Async q={source} what="a fonte" lines={6}>
      {(s) => (
        <Page
          title={s.name}
          subtitle={`${TIER[s.tier]} · limiar ${s.threshold} · ${plural(s.published, "notícia publicada", "notícias publicadas")}`}
          rail={
            <Section title="Estado">
              <div className="flex flex-col gap-4 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <Health s={s} />
                  <ActiveToggle source={s} onSaved={(next) => source.setData(() => next)} />
                </div>
                <CollectNowButton source={s} onDone={() => source.reload()} />
                <Facts>
                  <Fact term="Tipo">{SOURCE_KIND_LABEL[s.kind] ?? s.kind}</Fact>
                  <Fact term="Última tentativa">{s.lastAttemptAt ? formatDateTime(s.lastAttemptAt) : "nunca"}</Fact>
                  <Fact term="Último sucesso">{s.lastSuccessAt ? formatDateTime(s.lastSuccessAt) : "nunca"}</Fact>
                  {s.retryAfterAt && <Fact term="Retomar após">{formatDateTime(s.retryAfterAt)}</Fact>}
                </Facts>
                {s.lastError && <p className="text-destructive">Último erro: {s.lastError}</p>}
                <p className="text-xs text-muted-foreground">
                  Política de conteúdo: título, {s.kind === "rss" ? "trecho do feed" : "descrição da prévia"} e link
                  (texto integral não é armazenado).
                </p>
                {s.kind === "submission" ? (
                  <p className="text-muted-foreground">{SUBMISSIONS}. Não há feed para abrir.</p>
                ) : (
                  <ExternalLink href={s.feedUrl}>
                    {s.kind === "web_list" ? "Abrir a listagem" : "Abrir o feed"}
                  </ExternalLink>
                )}
              </div>
            </Section>
          }
        >
          <Button asChild variant="ghost" size="sm" className="-ml-2 mb-6">
            <Link to="/admin">
              <ArrowLeft data-icon="inline-start" />
              Todas as fontes
            </Link>
          </Button>
          <Section title="Configuração">
            <ConfigForm source={s} canAdmin={me.can.administer} onSaved={(next) => source.setData(() => next)} />
          </Section>
          <Section title="Itens recentes" className="mt-12">
            {s.recent.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {s.kind === "submission"
                  ? "Nenhuma indicação recebida ainda."
                  : `Nada coletado ainda. A próxima execução do worker busca ${s.kind === "web_list" ? "a listagem" : "o feed"}.`}
              </p>
            ) : (
              <RecentItems items={s.recent} />
            )}
          </Section>
        </Page>
      )}
    </Async>
  );
}
