import type { Db } from "../db/index.ts";

/**
 * Cadence uses the configured interval as its lower bound. Slow eligible quiet sources after two
 * weeks and poll at least at their configured cadence if it is already longer than one day.
 */
export function effectiveInterval(db: Db, now: string) {
  return db`CASE
    WHEN kind NOT IN ('rss', 'web_list') OR tier = 'T1' OR config->'adaptiveCadence' IS DISTINCT FROM 'true'::jsonb
      THEN interval_minutes
    WHEN adaptive_idle_since <= ${now}::timestamptz - interval '30 days'
      THEN greatest(interval_minutes, 1440)
    WHEN adaptive_idle_since <= ${now}::timestamptz - interval '14 days'
      THEN greatest(interval_minutes, least(interval_minutes * 3, 1440))
    ELSE interval_minutes
  END`;
}

/** Only a successful, completely processed source with no new material counts as quiet. */
export function adaptiveIdleSince(db: Db, now: string, idle: boolean) {
  return db`CASE WHEN ${idle} AND kind IN ('rss', 'web_list') AND tier <> 'T1' AND config->'adaptiveCadence' = 'true'::jsonb
    THEN coalesce(adaptive_idle_since, ${now}::timestamptz)
    ELSE NULL
  END`;
}
