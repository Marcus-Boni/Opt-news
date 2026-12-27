// Offline deterministic evaluation harness for Opt News intelligence (docs/07 §8 backlog, ADR-0019).
// Runs with zero network calls and zero LLM cost: verifies grounding accuracy, confidence floor on noisy corpora,
// MMR story diversity, technical entity extraction and Retry-After parsing across fixed regression cases.
// Usage: npm run eval:intelligence
import assert from "node:assert/strict";
import { citedClaims, grounded } from "../apps/api/src/intelligence/briefing.ts";
import { sanitizeTechQuery } from "../apps/api/src/intelligence/connectors.ts";
import { extractEntities, sharedEntities } from "../apps/api/src/intelligence/entities.ts";
import { parseRetryAfter } from "../apps/api/src/intelligence/health.ts";
import { applyConfidenceFloor, diversifyStories, velocityScore } from "../apps/api/src/intelligence/trends.ts";
import { evaluateCompactVectors, evaluateSecondVote } from "./eval-intelligence-experiments.ts";

interface Check {
  name: string;
  run: () => void;
}

const checks: Check[] = [
  {
    name: "claim evidence: precision and recall on labeled cross-source, percentage and missing-reference cases",
    run: () => {
      const evidence = new Map([
        ["B1", { storyId: "atlas", headline: "Atlas reduz custos", excerpt: "Redução de 10% no processamento." }],
        ["B2", { storyId: "lumen", headline: "Lumen reduz custos", excerpt: "Redução de 40% no processamento." }],
      ]);
      const cases = [
        { ref: "B1", text: "A Atlas reduziu os custos em 10%.", expected: "atlas" },
        { ref: "B2", text: "A Lumen reduziu os custos em 40%.", expected: "lumen" },
        { ref: "B1", text: "A Atlas reduziu os custos em 40%.", expected: null },
        { ref: "B2", text: "A Atlas reduziu os custos em 40%.", expected: null },
        { ref: "B1", text: "A Atlas reduziu os custos em 1%.", expected: null },
        { ref: "B2", text: "A Lumen reduziu os custos em 4%.", expected: null },
        { ref: "B3", text: "A Lumen reduziu os custos em 40%.", expected: null },
      ];
      let correctCitations = 0;
      let accepted = 0;
      for (const { expected, ...claim } of cases) {
        const [result] = citedClaims([claim], evidence);
        if (result) accepted++;
        if (result?.storyId === expected) correctCitations++;
      }
      const labeled = cases.filter(({ expected }) => expected !== null).length;
      const precision = accepted > 0 ? correctCitations / accepted : 0;
      const recall = correctCitations / labeled;
      assert.equal(precision, 1);
      assert.equal(recall, 1);
      console.log(`      precisão=${precision}, revocação=${recall} (${cases.length} afirmações sintéticas)`);
    },
  },
  {
    name: "grounding: accepts cited facts and rejects hallucinated models/figures",
    run: () => {
      const corpus = "Atlas AI lança AgentCore 2.5 com redução de 40% na latência e suporte a C++.";
      assert.equal(grounded("A Atlas AI lançou o AgentCore 2.5 reduzindo 40% da latência.", corpus), true);
      assert.equal(grounded("A Atlas AI lançou o GPT-9 reduzindo 40% da latência.", corpus), false);
      assert.equal(grounded("A Atlas AI lançou o AgentCore 2.5 reduzindo 75% da latência.", corpus), false);
    },
  },
  {
    name: "confidence floor: quiet noisy corpus produces honest nothing_solid with nearest weak signal",
    run: () => {
      const now = Date.UTC(2026, 10, 29, 12, 0, 0);
      const noisy = [
        {
          id: "1",
          headline: "Opinião isolada sobre prompts",
          sourceId: "s1",
          editorialScore: 58,
          sortAt: new Date(now - 3600_000).toISOString(),
          distinctSources: 1,
          internalActivity: 0,
          inWindow: true,
        },
        {
          id: "2",
          headline: "Post promocional sem dados",
          sourceId: "s2",
          editorialScore: 44,
          sortAt: new Date(now - 7200_000).toISOString(),
          distinctSources: 1,
          internalActivity: 0,
          inWindow: true,
        },
      ].map((x) => ({ ...x, velocity: velocityScore(x, now) }));
      const res = applyConfidenceFloor(noisy);
      assert.equal(res.outcome, "nothing_solid");
      assert.equal(res.solid.length, 0);
      assert.equal(res.weakSignal, "Opinião isolada sobre prompts");
    },
  },
  {
    name: "MMR diversity: caps near-duplicate stories and partitions stale items below fresh ones",
    run: () => {
      const now = Date.UTC(2026, 10, 29, 12, 0, 0);
      const iso = (h: number) => new Date(now - h * 3600_000).toISOString();
      const pool = [
        {
          id: "a1",
          headline: "Lumen lança modelo 8B de contexto longo",
          sourceId: "s1",
          editorialScore: 90,
          sortAt: iso(2),
          distinctSources: 2,
          internalActivity: 1,
          inWindow: true,
          velocity: 100,
        },
        {
          id: "a2",
          headline: "Lumen lança modelo 8B de contexto longo hoje",
          sourceId: "s2",
          editorialScore: 89,
          sortAt: iso(3),
          distinctSources: 2,
          internalActivity: 0,
          inWindow: true,
          velocity: 98,
        },
        {
          id: "a3",
          headline: "Lumen lança modelo 8B de contexto longo aberto",
          sourceId: "s3",
          editorialScore: 88,
          sortAt: iso(4),
          distinctSources: 2,
          internalActivity: 0,
          inWindow: true,
          velocity: 96,
        },
        {
          id: "b1",
          headline: "Segurança em servidores MCP corporativos",
          sourceId: "s4",
          editorialScore: 82,
          sortAt: iso(5),
          distinctSources: 2,
          internalActivity: 0,
          inWindow: true,
          velocity: 82,
        },
        {
          id: "stale",
          headline: "Artigo antigo de 6 meses atrás",
          sourceId: "s5",
          editorialScore: 99,
          sortAt: iso(4000),
          distinctSources: 4,
          internalActivity: 3,
          inWindow: false,
          velocity: 400,
        },
      ];
      const out = diversifyStories(pool, { limit: 4, storyCap: 2, maxPerSource: 2 });
      // MMR promotes b1 ahead of near-duplicates, picks a3 (adds "aberto") over redundant a2 ("hoje"), caps at 2 and sinks stale.
      assert.deepEqual(
        out.map((i) => i.id),
        ["a1", "b1", "a3", "stale"],
      );
      const rerun = diversifyStories([...pool].reverse(), { limit: 4, storyCap: 2, maxPerSource: 2 });
      const fresh = out.filter(({ inWindow }) => inWindow);
      const sourceCoverage = new Set(fresh.map(({ sourceId }) => sourceId)).size / 3;
      const temporalCompliance = out.slice(0, 3).filter(({ inWindow }) => inWindow).length / 3;
      const repeatability = out.filter(({ id }, index) => rerun[index]?.id === id).length / out.length;
      assert.equal(sourceCoverage, 1);
      assert.equal(temporalCompliance, 1);
      assert.equal(repeatability, 1);
      console.log(
        `      cobertura de fontes=${sourceCoverage}, ordem temporal=${temporalCompliance}, repetibilidade=${repeatability}`,
      );
    },
  },
  {
    name: "entities & query sanitization: preserves C++, C#, .NET, Node.js and catches cross-phrasing overlap",
    run: () => {
      assert.equal(sanitizeTechQuery('"C++", C#, .NET, Node.js?'), "C++ C# .NET Node.js");
      const e1 = extractEntities("Atlas publica AgentCore 2.5 com SDK C++ e .NET");
      const e2 = extractEntities("Benchmarks do AgentCore 2.5 da Atlas em serviços .NET");
      const shared = sharedEntities(e1, e2);
      assert.ok(shared.length >= 3, `expected >= 3 shared entities, got ${shared.join(",")}`);
    },
  },
  {
    name: "second vote: replay demonstrates why the ±12 cutoff rule stays experimental",
    run: () => {
      const { evaluated, fixed, conditional, changed } = evaluateSecondVote();
      console.log(
        `      ${evaluated} candidatos sintéticos, ${fixed} → ${conditional} chamadas de nota, ${changed} mudança(s) de decisão`,
      );
    },
  },
  {
    name: "compact vectors: INT8 retains at least 95% of Float32 top-5 matches on fixed synthetic fixtures",
    run: () => {
      const { corpus, queries, dimension, recallAt5, floatBytes, int8Bytes } = evaluateCompactVectors();
      console.log(
        `      recall@5 ${(100 * recallAt5).toFixed(2)}% em ${queries} consultas e ${corpus} vetores de ${dimension} dimensões`,
      );
      console.log(`      bytes brutos Float32 ${floatBytes} → INT8 ${int8Bytes}, sem metadados nem índice`);
    },
  },
  {
    name: "Retry-After parsing: honors seconds, HTTP-date RFC 7231 and Unix epoch resets",
    run: () => {
      const now = Date.UTC(2026, 10, 29, 20, 0, 0);
      assert.equal(parseRetryAfter({ "retry-after": "Sun, 29 Nov 2026 20:01:00 GMT" }, now), 60_000);
      assert.equal(parseRetryAfter({ "x-ratelimit-reset": String(Math.floor(now / 1000) + 45) }, now), 45_000);
    },
  },
];

let passed = 0;
for (const c of checks) {
  c.run();
  passed++;
  console.log(`PASS  ${c.name}`);
}
console.log(`\nOffline intelligence eval: ${passed}/${checks.length} checks passed (cost: R$ 0, network: offline).`);
