ALTER TABLE content.model_receipts DROP CONSTRAINT model_receipts_status_check;
ALTER TABLE content.model_receipts ADD CONSTRAINT model_receipts_status_check
  CHECK (status IN ('pending', 'done', 'failed', 'unknown'));
ALTER TABLE content.model_receipts
  ADD COLUMN run_id uuid,
  ADD COLUMN claimed_at timestamptz,
  ADD COLUMN auto_released_at timestamptz;

CREATE TABLE content.model_attempts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  receipt_key text NOT NULL REFERENCES content.model_receipts (key) ON DELETE CASCADE,
  run_id uuid,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status text NOT NULL CHECK (status IN ('pending', 'received', 'failed', 'unknown')),
  http_status int
);
CREATE INDEX model_attempts_started_at ON content.model_attempts (started_at);
CREATE INDEX model_attempts_receipt_key ON content.model_attempts (receipt_key);

-- Preserve known activity at deployment. Legacy receipts recorded only the latest logical call.
INSERT INTO content.model_attempts (receipt_key, started_at, finished_at, status)
SELECT key, created_at, completed_at, CASE WHEN status = 'done' THEN 'received' ELSE status END
FROM content.model_receipts
WHERE created_at >= date_trunc('day', now()) OR created_at >= now() - interval '1 hour' OR status = 'pending';
