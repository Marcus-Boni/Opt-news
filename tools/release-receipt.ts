// Operator-only CLI. DATABASE_URL must be provided by the operator's own shell or secret manager.
import { parseArgs } from "node:util";
import { loadConfig } from "../apps/api/src/config.ts";
import { connect, type Sql } from "../apps/api/src/db/index.ts";

type Billing = "charged" | "not-charged";

interface ReleaseInput {
  key: string;
  operator: string;
  billing: string;
  reason: string;
}

function verifiedBilling(billing: string): Billing {
  if (billing !== "charged" && billing !== "not-charged")
    throw new Error("Verifique a cobrança e informe --billing charged ou --billing not-charged.");
  return billing;
}

export async function releaseReceipt(sql: Sql, input: ReleaseInput): Promise<void> {
  if (!/^[0-9a-f]{64}$/.test(input.key)) throw new Error("Chave do recibo inválida.");
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(input.operator))
    throw new Error("Informe o UUID do administrador.");
  const billing = verifiedBilling(input.billing);
  const reason = input.reason.trim();
  if (!reason || reason.length > 500) throw new Error("Informe um motivo de até 500 caracteres.");

  await sql.begin(async (tx) => {
    const [admin] = await tx`
      SELECT m.id
      FROM identity.members m
      JOIN identity.role_assignments r ON r.member_id = m.id AND r.role = 'admin'
      WHERE m.id = ${input.operator} AND m.status = 'active'
      FOR SHARE OF m, r`;
    if (!admin) throw new Error("Apenas um administrador ativo pode autorizar a liberação.");

    const [receipt] = await tx<{ completedAt: string; autoReleasedAt: string }[]>`
      UPDATE content.model_receipts SET status = 'failed', error = 'reenvio autorizado após verificação da cobrança'
      WHERE key = ${input.key} AND status = 'unknown' AND auto_released_at IS NOT NULL AND run_id IS NULL
      RETURNING completed_at, auto_released_at`;
    if (!receipt) throw new Error("Recibo indisponível para liberação manual.");

    await tx`
      INSERT INTO ops.audit (actor_id, action, target_type, target_id, detail)
      VALUES (${input.operator}, 'model.receipt.manual_release', 'model_receipt', ${input.key},
        jsonb_build_object(
          'billing', ${billing}::text,
          'reason', ${reason}::text,
          'databaseOperator', session_user,
          'previousStatus', 'unknown',
          'previousCompletedAt', ${receipt.completedAt}::timestamptz,
          'autoReleasedAt', ${receipt.autoReleasedAt}::timestamptz
        ))`;
  });
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      key: { type: "string" },
      operator: { type: "string" },
      billing: { type: "string" },
      reason: { type: "string" },
    },
  });
  if (!values.key || !values.operator || !values.billing || !values.reason)
    throw new Error(
      "Uso: node tools/release-receipt.ts --key RECIBO --operator UUID_ADMIN --billing charged|not-charged --reason MOTIVO",
    );
  const { DATABASE_URL } = loadConfig({ DATABASE_URL: process.env.DATABASE_URL });
  const sql = connect(DATABASE_URL, 1);
  try {
    await releaseReceipt(sql, {
      key: values.key,
      operator: values.operator,
      billing: values.billing,
      reason: values.reason,
    });
    console.log("Liberação registrada. O próximo processamento poderá solicitar uma nova tentativa.");
  } finally {
    await sql.end();
  }
}
