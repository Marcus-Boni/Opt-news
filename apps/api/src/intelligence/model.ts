// Model calls go through receipts, following AIHOT providers/receipts.ts (MIT, see NOTICE): a logical request has a
// stable key (task, subject, exact input, model, prompt version); a placeholder row exists before the call, the raw answer is
// saved before any business write, and a retry reuses a received answer instead of paying again. An answer whose
// outcome is unknown is eligible for a single audited retry after 30 minutes. Limits cover each provider attempt.
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Sql } from "../db/index.ts";
import { BRIEFING, GROUP, PERIOD_BRIEFING, PREFILTER, REPO_BRIEF, SCORE, TRENDING_DIGEST, WRITE } from "./prompts.ts";

export type Task =
  | "prefilter"
  | "score_a"
  | "score_b"
  | "write"
  | "group"
  | "briefing"
  | "period_briefing"
  | "repo_brief"
  | "trending_digest";

export const RELATIONS = ["SAME_OCCURRENCE", "SAME_STORY", "UNRELATED", "ROUNDUP"] as const;

const BriefingClaim = z.strictObject({
  ref: z.string().regex(/^B[1-9]\d?$/),
  text: z.string().trim().min(5).max(240),
});

export const OUTPUTS = {
  prefilter: z.strictObject({ label: z.enum(["PASS", "BLOCK", "UNKNOWN"]), reason: z.string().max(300) }),
  score_a: z.strictObject({ attentionScore: z.int().min(0).max(100) }),
  score_b: z.strictObject({ attentionScore: z.int().min(0).max(100) }),
  write: z.strictObject({
    headline: z.string().min(5).max(160),
    summary: z.string().min(20).max(700),
    reason: z.string().min(5).max(300),
    topic: z.string().nullable(),
    fact: z
      .strictObject({
        subject: z.string().trim().min(2).max(80),
        product: z.string().trim().min(2).max(100),
        action: z.enum(["release", "update", "evaluation", "response", "other"]),
        version: z.string().trim().min(1).max(40).nullable(),
        date: z.iso.date().nullable(),
      })
      .nullable(),
  }),
  group: z.strictObject({
    decisions: z
      .array(
        z.strictObject({
          id: z.string().regex(/^C\d+$/),
          relation: z.enum(RELATIONS),
          confidence: z.number().min(0).max(1),
        }),
      )
      .max(10),
  }),
  briefing: z.strictObject({ overview: z.array(BriefingClaim).max(3) }),
  period_briefing: z.strictObject({
    overview: z.array(BriefingClaim).max(3),
    executiveSummary: z.array(BriefingClaim).max(3),
    technicalHighlights: z.array(BriefingClaim).max(5),
  }),
  repo_brief: z.strictObject({
    headline: z.string().min(8).max(180),
    whatItDoes: z.string().min(15).max(450),
    whyTrending: z.string().min(10).max(320),
    whenToUse: z.string().min(10).max(320),
    bestPractices: z.array(z.string().min(8).max(220)).min(1).max(4),
    categoryTopic: z.string().nullable(),
    tags: z.array(z.string().min(2).max(40)).max(5),
  }),
  trending_digest: z.strictObject({ overview: z.string().min(20).max(650) }),
} as const;

export const SYSTEM: Record<Task, string> = {
  prefilter: PREFILTER,
  score_a: SCORE,
  score_b: SCORE,
  write: WRITE,
  group: GROUP,
  briefing: BRIEFING,
  period_briefing: PERIOD_BRIEFING,
  repo_brief: REPO_BRIEF,
  trending_digest: TRENDING_DIGEST,
};

export interface ModelProvider {
  /** Recorded as provenance (modelVersion) on every story. */
  name: string;
  complete(task: Task, system: string, user: string, trackAttempt?: TrackAttempt): Promise<unknown>;
  /** Providers that retry call trackAttempt separately for each outbound request. */
  tracksAttempts?: true;
}

export type TrackAttempt = <T>(request: () => Promise<T>) => Promise<T>;

export class BudgetExceeded extends Error {
  override name = "BudgetExceeded";
}
export class ReceiptBusy extends Error {
  override name = "ReceiptBusy";
}
export class InvalidModelOutput extends Error {
  override name = "InvalidModelOutput";
}
/** The provider cannot serve anyone right now (permission, missing deployment, quota, outage): items wait, unharmed. */
export class ProviderUnavailable extends Error {
  override name = "ProviderUnavailable";
}
export class UnknownModelOutcome extends ProviderUnavailable {
  override name = "UnknownModelOutcome";
}
export class ReceiptQuarantined extends ReceiptBusy {
  override name = "ReceiptQuarantined";
}

const UNKNOWN_RELEASE_MS = 30 * 60_000;

export interface CallContext {
  sql: Sql;
  provider: ModelProvider;
  promptVersion: string;
  dailyLimit: number;
  minuteLimit?: number | undefined;
  hourlyLimit?: number | undefined;
}

export async function callModel<T extends Task>(
  ctx: CallContext,
  subjectId: string,
  task: T,
  user: string,
): Promise<z.infer<(typeof OUTPUTS)[T]>> {
  const { sql, provider } = ctx;
  // The input itself is part of the key: a changed item (or new grouping candidates) is a new request.
  const key = createHash("sha256")
    .update([task, subjectId, provider.name, ctx.promptVersion, user].join("|"))
    .digest("hex");
  const runId = randomUUID();
  const claim = await sql.begin(async (tx) => {
    const [prev] = await tx<
      { status: string; response: unknown; recovering: boolean; since: string; fresh: boolean }[]
    >`SELECT status, response, auto_released_at IS NOT NULL AS recovering,
         coalesce(completed_at, claimed_at, created_at) AS since,
         coalesce(completed_at, claimed_at, created_at) > clock_timestamp() - ${UNKNOWN_RELEASE_MS} * interval '1 ms' AS fresh
       FROM content.model_receipts WHERE key = ${key} FOR UPDATE`;
    if (prev?.status === "done") return { type: "cached", response: prev.response } as const;

    const recovery = prev?.status === "pending" || prev?.status === "unknown";
    if (recovery && prev.fresh && (prev.status === "pending" || !prev.recovering)) {
      throw new ReceiptBusy(`chamada ${task} em andamento ou aguardando recuperação`);
    }
    if (recovery) {
      await tx`UPDATE content.model_attempts SET status = 'unknown', finished_at = now()
               WHERE receipt_key = ${key} AND status = 'pending'`;
      if (prev.recovering) {
        await tx`UPDATE content.model_receipts SET status = 'unknown', run_id = NULL, completed_at = coalesce(completed_at, now())
                 WHERE key = ${key}`;
        return { type: "quarantined" } as const;
      }
    }
    const inserted = await tx`
      INSERT INTO content.model_receipts (key, subject_id, task, model, prompt_version, status, run_id, claimed_at)
      VALUES (${key}, ${subjectId}, ${task}, ${provider.name}, ${ctx.promptVersion}, 'pending', ${runId}, now())
      ON CONFLICT (key) DO NOTHING`;
    if (prev) {
      await tx`UPDATE content.model_receipts SET status = 'pending', run_id = ${runId}, claimed_at = now(), completed_at = NULL, error = NULL
               WHERE key = ${key}`;
    } else if (!inserted.count) {
      throw new ReceiptBusy(`chamada ${task} já reservada por outra execução`);
    }
    return { type: "reserved", recoverySince: recovery ? prev.since : null } as const;
  });
  if (claim.type === "quarantined") throw new ReceiptQuarantined(`recibo ${key} requer verificação de cobrança`);

  let response: unknown;
  if (claim.type === "cached") {
    response = claim.response;
  } else {
    let recoveryReserved = false;
    const trackAttempt: TrackAttempt = async (request) => {
      const recoveryAttempt = claim.recoverySince !== null && !recoveryReserved;
      const attemptId = await sql.begin(async (tx) => {
        // The global cap covers all providers and workers sharing this database.
        await tx`SELECT pg_advisory_xact_lock(hashtext('optnews.model-attempt-budget'))`;
        const owned = await tx`SELECT 1 FROM content.model_receipts
          WHERE key = ${key} AND status = 'pending' AND run_id = ${runId} FOR UPDATE`;
        if (!owned.count) throw new ReceiptBusy(`reserva da chamada ${task} expirou`);
        const [counts] = await tx<{ minute: number; hour: number; day: number }[]>`
          SELECT count(*) FILTER (WHERE started_at >= statement_timestamp() - interval '1 minute')::int AS minute,
                 count(*) FILTER (WHERE started_at >= statement_timestamp() - interval '1 hour')::int AS hour,
                 count(*) FILTER (WHERE started_at >= date_trunc('day', statement_timestamp()))::int AS day
          FROM content.model_attempts
          WHERE started_at >= least(date_trunc('day', statement_timestamp()), statement_timestamp() - interval '1 hour')`;
        if (!counts) throw new Error("falha ao consultar orçamento de IA");
        const limits = [
          [counts.minute, ctx.minuteLimit, "por minuto"],
          [counts.hour, ctx.hourlyLimit, "por hora"],
          [counts.day, ctx.dailyLimit, "diário"],
        ] as const;
        for (const [count, limit, window] of limits) {
          if (limit !== undefined && count >= limit)
            throw new BudgetExceeded(`limite ${window} de ${limit} tentativas de modelo atingido`);
        }
        await tx`UPDATE content.model_receipts SET claimed_at = clock_timestamp(),
          auto_released_at = CASE WHEN ${recoveryAttempt} THEN clock_timestamp() ELSE auto_released_at END WHERE key = ${key}`;
        if (recoveryAttempt) {
          await tx`INSERT INTO ops.audit (action, target_type, target_id, detail)
            VALUES ('model.receipt.auto_release', 'model_receipt', ${key}, jsonb_build_object('task', ${task}::text))`;
        }
        const [attempt] = await tx<{ id: string }[]>`
          INSERT INTO content.model_attempts (receipt_key, run_id, started_at, status)
          VALUES (${key}, ${runId}, clock_timestamp(), 'pending') RETURNING id`;
        if (!attempt) throw new Error("falha ao registrar tentativa de IA");
        return attempt.id;
      });
      recoveryReserved ||= recoveryAttempt;
      let result: Awaited<ReturnType<typeof request>>;
      try {
        result = await request();
      } catch (error) {
        const status = error instanceof UnknownModelOutcome ? "unknown" : "failed";
        await sql`UPDATE content.model_attempts SET status = ${status}, finished_at = now()
                  WHERE id = ${attemptId} AND status = 'pending'`;
        throw error;
      }
      const httpStatus = result instanceof Response ? result.status : null;
      const outcome =
        httpStatus === 408 || (httpStatus !== null && httpStatus >= 500)
          ? "unknown"
          : httpStatus !== null && httpStatus >= 400
            ? "failed"
            : "received";
      await sql`UPDATE content.model_attempts SET status = ${outcome}, http_status = ${httpStatus}, finished_at = now()
                WHERE id = ${attemptId} AND status = 'pending'`;
      return result;
    };
    try {
      response = provider.tracksAttempts
        ? await provider.complete(task, SYSTEM[task], user, trackAttempt)
        : await trackAttempt(() => provider.complete(task, SYSTEM[task], user));
    } catch (error) {
      const restoreSince = recoveryReserved ? null : claim.recoverySince;
      const unknown = error instanceof UnknownModelOutcome || restoreSince !== null;
      await sql`UPDATE content.model_receipts SET status = ${unknown ? "unknown" : "failed"}, run_id = NULL,
          error = ${String((error as Error).message).slice(0, 500)},
          completed_at = coalesce(${restoreSince}::timestamptz, now())
        WHERE key = ${key} AND run_id = ${runId}`;
      throw error;
    }
    const saved = await sql`UPDATE content.model_receipts SET status = 'done', run_id = NULL,
        response = ${sql.json(response as never)}, completed_at = now() WHERE key = ${key} AND run_id = ${runId}`;
    if (!saved.count) throw new ReceiptBusy(`reserva da chamada ${task} expirou antes da resposta`);
  }
  const parsed = OUTPUTS[task].safeParse(response);
  if (!parsed.success) throw new InvalidModelOutput(`saída de ${task} fora do formato esperado`);
  return parsed.data as z.infer<(typeof OUTPUTS)[T]>;
}

// Deterministic stand-in used while no provider is approved (Q-03): keyword rules, zero cost, no network.
const AI_TERMS =
  /\b(ia|ai|llms?|modelos?|agentes?|gpus?|rag|embeddings?|machine learning|aprendizado|dados|benchmark|prompt)\b/gi;

export const heuristicProvider: ModelProvider = {
  name: "simulado-heuristico@1",
  async complete(task, _system, user) {
    const title = /Título: (.*)/.exec(user)?.[1] ?? "";
    const excerpt = /Trecho do feed: (.*)/.exec(user)?.[1] ?? "";
    const hits = (`${title} ${excerpt}`.match(AI_TERMS) ?? []).length;
    if (task === "prefilter")
      return { label: hits > 0 ? "PASS" : "BLOCK", reason: hits > 0 ? "menciona IA" : "sem relação com IA" };
    if (task === "score_a") return { attentionScore: Math.min(90, 55 + hits * 5) };
    if (task === "score_b") return { attentionScore: Math.min(88, 52 + hits * 5) };
    // Rules cannot judge identity: every candidate stays apart until a real model is approved.
    if (task === "group")
      return {
        decisions: [...user.matchAll(/^(C\d+) \|/gm)].map((m) => ({
          id: m[1],
          relation: "UNRELATED",
          confidence: 0.5,
        })),
      };
    if (task === "briefing") return { overview: briefingFromHeadlines(user) };
    if (task === "period_briefing") return periodBriefingFromHeadlines(user);
    if (task === "repo_brief") return repoBriefFromMaterial(user);
    if (task === "trending_digest") return { overview: trendingDigestFromList(user) };
    return {
      headline: title.slice(0, 120) || "Sem título",
      summary: (excerpt.length >= 20 ? excerpt : `${title}. Resumo simulado, sem chamada a provedor.`).slice(0, 600),
      reason: "Avaliação simulada por regras, sem chamada a provedor de IA.",
      topic: null,
      fact: null,
    };
  },
};

export function briefingFromHeadlines(user: string): z.infer<typeof BriefingClaim>[] {
  return [...user.matchAll(/^- (B[1-9]\d?) \| (.*?) \|/gm)]
    .flatMap((match) => {
      const [, ref, text] = match;
      return ref && text && text.length >= 5 && text.length <= 240 ? [{ ref, text }] : [];
    })
    .slice(0, 3);
}

/** Deterministic weekly/monthly synthesis from listed headlines: grounded by construction. */
export function periodBriefingFromHeadlines(user: string): z.infer<typeof OUTPUTS.period_briefing> {
  const claims = briefingFromHeadlines(user);
  return { overview: claims, executiveSummary: claims.slice(0, 2), technicalHighlights: claims };
}

/** Deterministic pt-BR repository dossier (simulated provider, zero cost, grounded in metadata). */
export function repoBriefFromMaterial(user: string): z.infer<typeof OUTPUTS.repo_brief> {
  const fullName = /Repositório: (.*)/.exec(user)?.[1]?.trim() || "repositório";
  const repoName = fullName.split("/")[1] ?? fullName;
  const desc = /Descrição original: (.*)/.exec(user)?.[1]?.trim() ?? "";
  const lang = /Linguagem: (.*)/.exec(user)?.[1]?.trim() ?? "";
  const license = /Licença: (.*)/.exec(user)?.[1]?.trim() ?? "";
  const starsPeriod = /Estrelas no período: (.*)/.exec(user)?.[1]?.trim() ?? "";
  const cleanDesc = desc && desc !== "(sem descrição)" ? desc : "";
  const lower = `${fullName} ${cleanDesc} ${lang}`.toLowerCase();

  const categoryTopic = /\b(agent|agente|mcp|orchestr|workflow)\b/.test(lower)
    ? "agentes"
    : /\b(rag|vector|embedding|search|sqlite|busca)\b/.test(lower)
      ? "dados-rag"
      : /\b(llm|model|inference|quantiz|transformer|ollama|vllm)\b/.test(lower)
        ? "modelos-llm"
        : /\b(security|guard|sandbox|audit|auth|policy|segur)\b/.test(lower)
          ? "seguranca-governanca"
          : /\b(infra|gpu|k8s|docker|cloud|runtime|proxy|gateway)\b/.test(lower)
            ? "infraestrutura"
            : "ferramentas-dev";

  const tags = [
    lang && lang !== "não informada" ? lang.toLowerCase().replace(/\s+/g, "-") : null,
    categoryTopic === "agentes" ? "agentes" : null,
    /\bmcp\b/.test(lower) ? "mcp" : null,
    /\b(rag|vector|search)\b/.test(lower) ? "busca" : null,
    /\b(cli|sdk|profiler|eval)\b/.test(lower) ? "dev-tools" : null,
    "open-source",
  ]
    .filter((t): t is string => Boolean(t))
    .slice(0, 3);

  const stackSuffix = lang && lang !== "não informada" ? ` em ${lang}` : "";
  const headline = (
    cleanDesc ? `${repoName}: ${cleanDesc}` : `${repoName}: projeto open source${stackSuffix} em alta no GitHub`
  ).slice(0, 175);

  const whatItDoes = (
    cleanDesc
      ? `${fullName} é um projeto open source${stackSuffix} descrito oficialmente como: "${cleanDesc}". Resumo estruturado no modo simulado a partir dos metadados públicos.`
      : `${fullName} é um repositório open source${stackSuffix} listado no GitHub Trending sem descrição estendida nos metadados públicos.`
  ).slice(0, 440);

  const whyTrending = (
    starsPeriod
      ? `Ganhou tração rápida no ranking do GitHub com ${starsPeriod} no período monitorado${stackSuffix ? `, destacando-se no ecossistema${stackSuffix}` : ""}.`
      : `Entrou entre os repositórios mais estrelados do período no GitHub${stackSuffix ? ` no ecossistema${stackSuffix}` : ""}.`
  ).slice(0, 310);

  const whenToUse = (
    categoryTopic === "agentes"
      ? "Indicado para times de engenharia que avaliam orquestração, execução isolada ou governança de agentes de IA."
      : categoryTopic === "dados-rag"
        ? "Útil para squads de dados e engenharia que comparam arquiteturas de busca híbrida, indexação e recuperação."
        : categoryTopic === "seguranca-governanca"
          ? "Relevante para arquitetura e segurança ao definir controles, sandboxes e auditoria em fluxos de IA."
          : `Recomendado para validação rápida em POC técnica por equipes que já operam${stackSuffix || " com ferramentas open source"}.`
  ).slice(0, 310);

  const bestPractices = [
    license && license !== "não informada"
      ? `Validar a licença ${license} e as dependências transitivas antes de incorporar em produtos internos ou de clientes.`
      : "Verificar licença oficial, política de manutenção e histórico de releases antes de adotar em produção.",
    "Fixar versão ou commit SHA em ambiente isolado (POC) e medir desempenho com dados sintéticos antes de integrar.",
    "Conferir o código-fonte e as permissões exigidas; tratar projetos recém-viralizados como experimentais até estabilizarem.",
  ];

  return { headline, whatItDoes, whyTrending, whenToUse, bestPractices, categoryTopic, tags };
}

/** Deterministic edition overview from listed trending repos: grounded by construction. */
export function trendingDigestFromList(user: string): string {
  const repos = [...user.matchAll(/^- ([^\s|]+)\s*\|/gm)]
    .map((m) => m[1])
    .filter((r): r is string => Boolean(r))
    .slice(0, 3);
  if (repos.length === 0) return "Edição do GitHub Trending registrada com os repositórios em ascensão do período.";
  return `Destaques de código em alta nesta edição: ${repos.join(", ")}, puxando o ritmo de estrelas do período.`.slice(
    0,
    600,
  );
}
