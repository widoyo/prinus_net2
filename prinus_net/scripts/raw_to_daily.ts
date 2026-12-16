import "dotenv/config";
import postgres from "postgres";

const DATABASE_URL = process.env.DATABASE_URL;

if (!DATABASE_URL) {
  throw new Error("DATABASE_URL belum diset");
}

const sql = postgres(DATABASE_URL, {
  max: 1,
  idle_timeout: 20,
  connect_timeout: 10,
});

const BATCH_SIZE = 1000;

type RawRow = {
  id: string;
  sn: string;
  content: unknown;
  tenant_id: string;
  pos_id: string | null;
  tz: string;
  local_day: string;
};

type DailyGroup = {
  sn: string;
  pos_id: number | null;
  tz: string;
  local_day: string;
  bySampling: Map<number, Record<string, unknown>>;
};

/**
 * Memastikan payload dari raw.content selalu diekstrak menjadi
 * array datar berisi objek sensor tunggal { sampling, ... }
 */
function extractSensorObjects(rawContent: unknown): Record<string, unknown>[] {
  let parsed = rawContent;

  while (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return [];
    }
  }

  if (Array.isArray(parsed)) {
    const out: Record<string, unknown>[] = [];
    for (const item of parsed) {
      out.push(...extractSensorObjects(item));
    }
    return out;
  }

  if (parsed !== null && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    if ("sampling" in obj || "device" in obj) {
      return [obj];
    }
  }

  return [];
}

/**
 * Normalisasi nilai sampling menjadi angka valid untuk kunci deduplikasi
 */
function parseSampling(obj: Record<string, unknown>): number | null {
  const rawVal = obj.sampling;
  if (typeof rawVal === "number" && Number.isFinite(rawVal)) {
    return rawVal;
  }
  if (typeof rawVal === "string" && /^[0-9]+(\.[0-9]+)?$/.test(rawVal.trim())) {
    const num = Number(rawVal.trim());
    return Number.isFinite(num) ? num : null;
  }
  return null;
}

/**
 * Helper SQL sementara (pg_temp) untuk mengonversi jsonb apa pun
 * (termasuk string JSON ter-encode ganda atau skalar) menjadi jsonb array aman
 */
async function ensureTempHelper() {
  await sql`
    CREATE OR REPLACE FUNCTION pg_temp.safe_jsonb_array(val jsonb)
    RETURNS jsonb
    LANGUAGE plpgsql
    IMMUTABLE
    AS $$
    DECLARE
      v jsonb := val;
      depth int := 0;
    BEGIN
      WHILE v IS NOT NULL AND jsonb_typeof(v) = 'string' AND depth < 5 LOOP
        BEGIN
          v := (v #>> '{}')::jsonb;
        EXCEPTION WHEN OTHERS THEN
          RETURN '[]'::jsonb;
        END;
        depth := depth + 1;
      END LOOP;

      IF v IS NULL THEN
        RETURN '[]'::jsonb;
      ELSIF jsonb_typeof(v) = 'array' THEN
        RETURN v;
      ELSIF jsonb_typeof(v) = 'object' THEN
        RETURN jsonb_build_array(v);
      ELSE
        RETURN '[]'::jsonb;
      END IF;
    END;
    $$;
  `;
}

async function processBatch(): Promise<number> {
  return await sql.begin(async (tx) => {
    const rows = await tx<RawRow[]>`
      SELECT
        r.id,
        r.sn,
        r.content,
        l.tenant_id,
        l.pos_id,
        t.tz,
        (
          to_timestamp(
            (
              CASE
                WHEN jsonb_typeof(r.content) = 'string' THEN (r.content #>> '{}')::jsonb
                ELSE r.content
              END ->> 'sampling'
            )::double precision
          ) AT TIME ZONE t.tz
        )::date::text AS local_day
      FROM raw r
      JOIN logger l ON l.sn = r.sn
      JOIN tenant t ON t.id = l.tenant_id
      WHERE r.to_daily_at IS NULL
        AND (
          CASE
            WHEN jsonb_typeof(r.content) = 'string' THEN (r.content #>> '{}')::jsonb
            ELSE r.content
          END ->> 'sampling'
        ) ~ '^[0-9]+(\\.[0-9]+)?$'
      ORDER BY r.id
      LIMIT ${BATCH_SIZE}
      FOR UPDATE OF r SKIP LOCKED
    `;

    if (rows.length === 0) {
      return 0;
    }

    const groups = new Map<string, DailyGroup>();

    for (const row of rows) {
      const items = extractSensorObjects(row.content);
      if (items.length === 0) continue;

      const key = `${row.sn}|${row.local_day}|${row.tz}`;
      let group = groups.get(key);

      if (!group) {
        group = {
          sn: row.sn,
          pos_id: row.pos_id === null ? null : Number(row.pos_id),
          tz: row.tz,
          local_day: row.local_day,
          bySampling: new Map<number, Record<string, unknown>>(),
        };
        groups.set(key, group);
      }

      for (const item of items) {
        const ts = parseSampling(item);
        if (ts === null) continue;
        group.bySampling.set(ts, item);
      }
    }

    for (const group of groups.values()) {
      const contents = Array.from(group.bySampling.entries())
        .sort(([a], [b]) => a - b)
        .map(([, obj]) => obj);

      if (contents.length === 0) continue;

      await tx`
        INSERT INTO daily (
          sn,
          pos_id,
          sampling,
          content
        )
        VALUES (
          ${group.sn},
          ${group.pos_id},
          (
            ${group.local_day}::date::timestamp
            AT TIME ZONE ${group.tz}
          ),
          ${tx.json(contents as postgres.JSONValue)}
        )
        ON CONFLICT (sn, sampling)
        DO UPDATE SET
          pos_id = EXCLUDED.pos_id,
          content = (
            SELECT COALESCE(
              jsonb_agg(dedup.value ORDER BY dedup.ts ASC),
              '[]'::jsonb
            )
            FROM (
              SELECT DISTINCT ON ((merged.value->>'sampling')::numeric)
                merged.value,
                (merged.value->>'sampling')::numeric AS ts
              FROM (
                SELECT item.value, 1 AS priority
                FROM jsonb_array_elements(pg_temp.safe_jsonb_array(EXCLUDED.content)) AS item(value)
                WHERE jsonb_typeof(item.value) = 'object'
                  AND item.value->>'sampling' ~ '^[0-9]+(\\.[0-9]+)?$'

                UNION ALL

                SELECT item.value, 2 AS priority
                FROM jsonb_array_elements(pg_temp.safe_jsonb_array(daily.content)) AS item(value)
                WHERE jsonb_typeof(item.value) = 'object'
                  AND item.value->>'sampling' ~ '^[0-9]+(\\.[0-9]+)?$'
              ) AS merged
              ORDER BY (merged.value->>'sampling')::numeric ASC, merged.priority ASC
            ) AS dedup
          )
      `;
    }

    const ids = rows.map((row) => row.id);

    await tx`
      UPDATE raw
      SET to_daily_at = NOW()
      WHERE id = ANY(${ids}::bigint[])
    `;

    return rows.length;
  });
}

async function resetForReprocess(localDate: string, sn?: string): Promise<number> {
  const result = sn
    ? await sql`
        UPDATE raw r
        SET to_daily_at = NULL
        FROM logger l
        JOIN tenant t ON t.id = l.tenant_id
        WHERE r.sn = l.sn
          AND r.sn = ${sn}
          AND r.to_daily_at IS NOT NULL
          AND (
            to_timestamp(
              (
                CASE
                  WHEN jsonb_typeof(r.content) = 'string' THEN (r.content #>> '{}')::jsonb
                  ELSE r.content
                END ->> 'sampling'
              )::double precision
            ) AT TIME ZONE t.tz
          )::date = ${localDate}::date
      `
    : await sql`
        UPDATE raw r
        SET to_daily_at = NULL
        FROM logger l
        JOIN tenant t ON t.id = l.tenant_id
        WHERE r.sn = l.sn
          AND r.to_daily_at IS NOT NULL
          AND (
            to_timestamp(
              (
                CASE
                  WHEN jsonb_typeof(r.content) = 'string' THEN (r.content #>> '{}')::jsonb
                  ELSE r.content
                END ->> 'sampling'
              )::double precision
            ) AT TIME ZONE t.tz
          )::date = ${localDate}::date
      `;

  return result.count;
}

async function main() {
  let totalProcessed = 0;

  console.log("Mulai proses raw_to_daily...");

  try {
    await ensureTempHelper();

    const args = process.argv.slice(2);
    const reprocessIdx = args.indexOf("--reprocess");

    if (reprocessIdx !== -1) {
      const targetDate = args[reprocessIdx + 1];
      const targetSn = args[reprocessIdx + 2];

      if (!targetDate || !/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
        throw new Error(
          "Format --reprocess tidak valid. Contoh: --reprocess 2026-12-16 [sn]"
        );
      }

      const resetCount = await resetForReprocess(targetDate, targetSn);
      console.log(
        `Mode reprocess (${targetDate}${targetSn ? `, sn=${targetSn}` : ""}): ${resetCount} record di-reset.`
      );
    }

    while (true) {
      const processed = await processBatch();

      if (processed === 0) {
        break;
      }

      totalProcessed += processed;

      console.log(`Batch: ${processed} record | Total: ${totalProcessed}`);
    }

    const unmatched = await sql`
      SELECT COUNT(*) AS total
      FROM raw r
      LEFT JOIN logger l ON l.sn = r.sn
      WHERE r.to_daily_at IS NULL
        AND l.sn IS NULL
    `;

    console.log("--------------------------------");
    console.log(`Total diproses : ${totalProcessed}`);
    console.log(`SN tanpa logger: ${unmatched[0].total}`);
    console.log("Proses selesai.");
  } catch (error) {
    console.error("Gagal memproses raw_to_daily:", error);
    process.exitCode = 1;
  } finally {
    await sql.end();
  }
}

main();