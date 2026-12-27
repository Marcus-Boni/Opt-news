DROP TABLE content.model_attempts;
UPDATE content.model_receipts SET status = 'pending' WHERE status = 'unknown';
ALTER TABLE content.model_receipts DROP COLUMN auto_released_at, DROP COLUMN claimed_at, DROP COLUMN run_id;
ALTER TABLE content.model_receipts DROP CONSTRAINT model_receipts_status_check;
ALTER TABLE content.model_receipts ADD CONSTRAINT model_receipts_status_check
  CHECK (status IN ('pending', 'done', 'failed'));
