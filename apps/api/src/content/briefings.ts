// Reading a briefing applies each story's current state: a retracted or hidden story leaves the briefing, and the
// machine-written overview, executive summary and technical highlights go with it.
import { type BriefingKind, BriefingMeta } from "@optnews/contracts";
import type { Db } from "../db/index.ts";
import { notFound } from "../http/problem.ts";
import type { Actor } from "../identity/policy.ts";
import { cardsByIds } from "./stories.ts";

interface Row {
  kind: BriefingKind;
  periodKey: string;
  generatedAt: string;
  overview: string | null;
  items: { storyId: string; section: string }[];
  meta: unknown;
  modelVersion: string | null;
  policyVersion: string;
}

function resolveKind(date: string, requested: BriefingKind): BriefingKind {
  if (/^\d{4}-W\d{2}$/.test(date)) return "weekly";
  if (/^\d{4}-\d{2}$/.test(date)) return "monthly";
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return "daily";
  return requested;
}

export async function listBriefings(db: Db, kind: BriefingKind = "daily") {
  const rows = await db<{ kind: BriefingKind; periodKey: string; generatedAt: string; items: number }[]>`
    SELECT kind, period_key, generated_at, jsonb_array_length(items) AS items FROM content.briefings
    WHERE kind = ${kind} ORDER BY period_key DESC LIMIT 30`;
  return rows.map((r) => ({ kind: r.kind, date: r.periodKey, generatedAt: r.generatedAt, items: r.items }));
}

export async function getBriefing(db: Db, actor: Actor, date: string, requestedKind: BriefingKind = "daily") {
  const kind = resolveKind(date, requestedKind);
  const [b] = await db<Row[]>`
    SELECT kind, period_key, generated_at, overview, items, meta, model_version, policy_version FROM content.briefings
    WHERE kind = ${kind} ${date === "latest" ? db`` : db`AND period_key = ${date}`}
    ORDER BY period_key DESC LIMIT 1`;
  if (!b) throw notFound();
  const cards = await cardsByIds(
    db,
    actor,
    b.items.map((i) => i.storyId),
  );
  const shown = new Map(cards.map((c) => [c.id, c]));
  const withdrawn = b.items.some((i) => shown.get(i.storyId)?.status !== "published");
  const sections = [...new Set(b.items.map((i) => i.section))]
    .map((label) => ({
      label,
      stories: b.items
        .filter((i) => i.section === label)
        .flatMap((i) => {
          const c = shown.get(i.storyId);
          return c?.status === "published" ? [c] : [];
        }),
    }))
    .filter((s) => s.stories.length > 0);
  const parsedMeta = BriefingMeta.safeParse(b.meta ?? {});
  const baseMeta = parsedMeta.success
    ? parsedMeta.data
    : BriefingMeta.parse({ windowDays: kind === "monthly" ? 30 : kind === "weekly" ? 7 : 1 });
  const meta = withdrawn ? { ...baseMeta, executiveSummary: null, technicalHighlights: [] } : baseMeta;

  return {
    kind: b.kind,
    date: b.periodKey,
    generatedAt: b.generatedAt,
    overview: withdrawn ? null : b.overview,
    overviewWithdrawn: withdrawn && (b.overview !== null || baseMeta.executiveSummary !== null),
    sections,
    meta,
    modelVersion: b.modelVersion,
    policyVersion: b.policyVersion,
  };
}
