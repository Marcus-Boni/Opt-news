import assert from "node:assert/strict";
import { test } from "node:test";
import type { TrendingRepoItem, TrendingResponse } from "@optnews/contracts";
import {
  buildRepoMarkdown,
  buildTrendingEditionMarkdown,
  formatCompactCount,
  insightPrefillHref,
  languageShares,
  meetupPrefillHref,
  rankMovement,
  velocityPercent,
} from "../src/trending-format.ts";

const sampleRepo: TrendingRepoItem = {
  id: "00000000-0000-4000-8000-000000000101",
  fullName: "atlas-labs/agent-sandbox",
  owner: "atlas-labs",
  name: "agent-sandbox",
  url: "https://github.com/atlas-labs/agent-sandbox",
  githubDescription: "Deterministic execution sandbox for AI agents.",
  language: "TypeScript",
  languageColor: "#3178c6",
  license: "MIT",
  repoTopics: ["agents"],
  rank: 1,
  previousRank: 3,
  rankDelta: 2,
  isNew: false,
  streakDays: 3,
  appearances30d: 4,
  starsTotal: 14820,
  starsInPeriod: 1420,
  forksTotal: 1140,
  builtBy: ["mcosta"],
  firstSeenAt: "2026-12-10T12:00:00.000Z",
  capturedAt: "2026-12-13T15:00:00.000Z",
  dossier: {
    headline: "Sandbox determinístico para agentes com aprovação humana.",
    whatItDoes: "Isola a execução de ferramentas de agentes com log auditável.",
    whyTrending: "Ganhou +1.420 estrelas hoje por atacar governança de agentes.",
    whenToUse: "Pilotos de agentes corporativos.",
    bestPractices: ["Definir allowlist de ferramentas.", "Testar primeiro em ambiente sem segredos."],
    categoryTopic: "agentes",
    tags: ["agentes", "typescript"],
    aiGenerated: true,
    modelVersion: "simulado-heuristico@1",
    policyVersion: "pt-BR-trending@test",
    summarizedAt: "2026-12-13T15:01:00.000Z",
  },
  linkedStory: null,
};

test("formats compact counts, rank movements, velocity bars and language shares", () => {
  assert.equal(formatCompactCount(860), "860");
  assert.equal(formatCompactCount(14820), "14,8 mil");
  assert.equal(formatCompactCount(125000), "125 mil");

  assert.deepEqual(rankMovement({ isNew: true, rankDelta: null }), { kind: "new", label: "Novo", delta: 0 });
  assert.deepEqual(rankMovement({ isNew: false, rankDelta: 3 }), { kind: "up", label: "+3", delta: 3 });
  assert.deepEqual(rankMovement({ isNew: false, rankDelta: -2 }), { kind: "down", label: "-2", delta: -2 });
  assert.deepEqual(rankMovement({ isNew: false, rankDelta: 0 }), { kind: "steady", label: "Estável", delta: 0 });

  assert.equal(velocityPercent(1420, 1420), 100);
  assert.equal(velocityPercent(710, 1420), 50);
  assert.equal(velocityPercent(10, 1420), 8);

  const shares = languageShares([
    { language: "TypeScript", color: "#3178c6", count: 3, totalStarsInPeriod: 2000 },
    { language: "Python", color: "#3572a5", count: 1, totalStarsInPeriod: 900 },
  ]);
  assert.equal(shares[0]?.sharePct, 75);
  assert.equal(shares[1]?.sharePct, 25);
});

test("builds prefill links for Meetups and Knowledge and grounded Markdown exports", () => {
  const meetupHref = meetupPrefillHref(sampleRepo);
  assert.ok(meetupHref.startsWith("/meetups?"));
  assert.ok(meetupHref.includes("nova=1"));
  assert.ok(meetupHref.includes("agent-sandbox"));

  const insightHref = insightPrefillHref(sampleRepo);
  assert.ok(insightHref.startsWith("/conhecimento/novo?"));
  assert.ok(insightHref.includes("atlas-labs"));

  const cardMd = buildRepoMarkdown(sampleRepo, "daily");
  assert.ok(cardMd.includes("### atlas-labs/agent-sandbox"));
  assert.ok(cardMd.includes("**Descrição original (GitHub):**"));
  assert.ok(cardMd.includes("**Resumo (IA):**"));
  assert.ok(cardMd.includes("Definir allowlist de ferramentas."));

  const edition: TrendingResponse = {
    period: "daily",
    date: "2026-12-13",
    capturedAt: "2026-12-13T15:00:00.000Z",
    overview: "Destaques de código em alta nesta edição: atlas-labs/agent-sandbox.",
    overviewModelVersion: "simulado-heuristico@1",
    overviewPolicyVersion: "pt-BR-trending@test",
    summary: {
      totalRepos: 1,
      totalStarsInPeriod: 1420,
      newEntries: 0,
      topLanguage: "TypeScript",
      leaderStarsInPeriod: 1420,
    },
    languages: [{ language: "TypeScript", color: "#3178c6", count: 1, totalStarsInPeriod: 1420 }],
    items: [sampleRepo],
    persistentRepos: [],
    relatedInternal: [],
    availableDates: [{ date: "2026-12-13", repoCount: 1, capturedAt: "2026-12-13T15:00:00.000Z" }],
  };
  const digestMd = buildTrendingEditionMarkdown(edition, { language: "TypeScript" });
  assert.ok(digestMd.includes("# Opt News — Código em alta"));
  assert.ok(digestMd.includes("**[Resumo gerado por IA]**"));
  assert.ok(digestMd.includes("linguagem: TypeScript"));
});
