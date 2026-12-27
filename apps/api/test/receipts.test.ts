import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Sql } from "../src/db/index.ts";
import { foundryProvider } from "../src/intelligence/foundry.ts";
import {
  BudgetExceeded,
  type CallContext,
  callModel,
  ReceiptBusy,
  ReceiptQuarantined,
  UnknownModelOutcome,
} from "../src/intelligence/model.ts";
import { releaseReceipt } from "../../../tools/release-receipt.ts";
import { ANA, EVA, freshDb } from "./helpers.ts";

let sql: Sql;
before(async () => {
  sql = await freshDb();
});
after(() => sql.end());

test("concurrent calls reserve a single receipt and respect the shared budget", async () => {
  let sent = 0;
  const sending = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const ctx: CallContext = {
    sql,
    promptVersion: "test",
    dailyLimit: 1,
    provider: {
      name: "receipt-test",
      async complete() {
        sent++;
        sending.resolve();
        await release.promise;
        return { attentionScore: 85 };
      },
    },
  };
  const first = callModel(ctx, "race", "score_a", "fixture");
  void first.catch(sending.reject);
  try {
    await sending.promise;
    await assert.rejects(callModel(ctx, "race", "score_a", "fixture"), ReceiptBusy);
    await assert.rejects(callModel(ctx, "other", "score_a", "fixture"), BudgetExceeded);
  } finally {
    release.resolve();
  }
  assert.deepEqual(await first, { attentionScore: 85 });
  assert.deepEqual(await callModel({ ...ctx, dailyLimit: 0 }, "race", "score_a", "fixture"), { attentionScore: 85 });
  assert.equal(sent, 1);
});

test("a Foundry HTTP retry reserves another attempt and stops at the per-minute cap", async () => {
  let sent = 0;
  const ctx: CallContext = {
    sql,
    promptVersion: "test",
    dailyLimit: 100,
    minuteLimit: 2,
    provider: foundryProvider({
      endpoint: "https://fake.example.test",
      deployment: "receipt-test",
      credential: { getToken: async () => ({ token: "fixture", expiresOnTimestamp: Date.now() + 600_000 }) },
      fetch: async () => {
        sent++;
        return new Response(null, { status: 429 });
      },
      sleep: async () => {},
    }),
  };
  // Leave exactly one attempt available in the minute window.
  await assert.rejects(callModel(ctx, "foundry-retry", "score_a", "fixture"), BudgetExceeded);
  assert.equal(sent, 1);
  const rows = await sql`SELECT a.status, a.http_status FROM content.model_attempts a
    JOIN content.model_receipts r ON r.key = a.receipt_key WHERE r.subject_id = 'foundry-retry'`;
  assert.deepEqual([...rows], [{ status: "failed", httpStatus: 429 }]);
  await assert.rejects(
    callModel({ ...ctx, minuteLimit: undefined, hourlyLimit: 2 }, "hourly", "score_a", "fixture"),
    BudgetExceeded,
  );
});

test("unknown outcomes wait, are released once with an audit record, then require investigation", async () => {
  let sent = 0;
  const ctx: CallContext = {
    sql,
    promptVersion: "test",
    dailyLimit: 100,
    provider: {
      name: "receipt-test",
      async complete() {
        sent++;
        throw new UnknownModelOutcome("fixture: resposta perdida");
      },
    },
  };
  const run = () => callModel(ctx, "ambiguous", "score_a", "fixture");
  await assert.rejects(run(), UnknownModelOutcome);
  await assert.rejects(run(), ReceiptBusy);
  await sql`UPDATE content.model_receipts SET completed_at = now() - interval '31 minutes' WHERE subject_id = 'ambiguous'`;
  await assert.rejects(callModel({ ...ctx, dailyLimit: 0 }, "ambiguous", "score_a", "fixture"), BudgetExceeded);
  assert.equal(sent, 1);
  await assert.rejects(run(), UnknownModelOutcome);
  await assert.rejects(run(), ReceiptQuarantined);
  assert.equal(sent, 2);
  const [{ n } = { n: 0 }] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM ops.audit a
    JOIN content.model_receipts r ON r.key = a.target_id
    WHERE r.subject_id = 'ambiguous' AND a.action = 'model.receipt.auto_release'`;
  assert.equal(n, 1);
});

test("a lost worker's late answer cannot replace the result of recovery", async () => {
  let sent = 0;
  const sending = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const ctx: CallContext = {
    sql,
    promptVersion: "test",
    dailyLimit: 100,
    provider: {
      name: "receipt-test",
      async complete() {
        if (++sent === 1) {
          sending.resolve();
          await release.promise;
          return { attentionScore: 10 };
        }
        return { attentionScore: 90 };
      },
    },
  };
  const run = () => callModel(ctx, "lost-worker", "score_a", "fixture");
  const original = run();
  void original.catch(sending.reject);
  try {
    await sending.promise;
    await sql`UPDATE content.model_receipts SET claimed_at = now() - interval '31 minutes' WHERE subject_id = 'lost-worker'`;
    assert.deepEqual(await run(), { attentionScore: 90 });
  } finally {
    release.resolve();
  }
  await assert.rejects(original, ReceiptBusy);
  assert.deepEqual(await run(), { attentionScore: 90 });
  assert.equal(sent, 2);
});

test("manual release requires a named active admin, verified billing and a quarantined receipt", async () => {
  const key = "a".repeat(64);
  await sql`INSERT INTO content.model_receipts
    (key, subject_id, task, model, prompt_version, status, completed_at, auto_released_at)
    VALUES (${key}, 'manual-release', 'score_a', 'test', 'test', 'unknown', now(), NULL)`;
  const input = { key, operator: EVA, billing: "not-charged", reason: "Conferi o registro de cobrança" };
  await assert.rejects(releaseReceipt(sql, input), /indisponível/);
  await sql`UPDATE content.model_receipts SET auto_released_at = now() WHERE key = ${key}`;
  await assert.rejects(releaseReceipt(sql, { ...input, operator: ANA }), /administrador ativo/);
  await sql`UPDATE identity.members SET status = 'disabled' WHERE id = ${EVA}`;
  await assert.rejects(releaseReceipt(sql, input), /administrador ativo/);
  await sql`UPDATE identity.members SET status = 'active' WHERE id = ${EVA}`;
  await assert.rejects(releaseReceipt(sql, { ...input, billing: "unknown" }), /Verifique a cobrança/);
  await assert.rejects(releaseReceipt(sql, { ...input, reason: " " }), /motivo/);
  const concurrent = await Promise.allSettled([releaseReceipt(sql, input), releaseReceipt(sql, input)]);
  assert.deepEqual(concurrent.map((result) => result.status).sort(), ["fulfilled", "rejected"]);
  const [receipt] = await sql`SELECT status, auto_released_at FROM content.model_receipts WHERE key = ${key}`;
  assert.equal(receipt?.status, "failed");
  assert.ok(receipt?.autoReleasedAt);
  const audit = await sql`
    SELECT actor_id, detail FROM ops.audit WHERE target_id = ${key} AND action = 'model.receipt.manual_release'`;
  assert.equal(audit.length, 1);
  assert.equal(audit[0]?.actorId, EVA);
  assert.equal(audit[0]?.detail.billing, input.billing);
  assert.equal(audit[0]?.detail.reason, input.reason);
  assert.ok(audit[0]?.detail.databaseOperator);
});
