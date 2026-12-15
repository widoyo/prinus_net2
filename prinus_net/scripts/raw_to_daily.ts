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
  contents: Record<string, unknown>[];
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
          contents: [],
        };
        groups.set(key, group);
      }

      // Gunakan spread (...) agar contents selalu flat array of objects
      group.contents.push(...items);
    }

    for (const group of groups.values()) {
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
          ${JSON.stringify(group.contents)}::jsonb
        )
        ON CONFLICT (sn, sampling)
        DO UPDATE SET
          pos_id = EXCLUDED.pos_id,
          content = (
            SELECT COALESCE(
              jsonb_agg(dedup.value ORDER BY dedup.ts),
              '[]'::jsonb
            )
            FROM (
              SELECT DISTINCT ON (item.value->>'sampling')
                item.value,
                (item.value->>'sampling')::numeric AS ts
              FROM jsonb_array_elements(
                CASE
                  WHEN daily.content IS NULL THEN '[]'::jsonb
                  WHEN jsonb_typeof(daily.content) = 'string' THEN (daily.content #>> '{}')::jsonb
                  WHEN jsonb_typeof(daily.content) = 'array' THEN daily.content
                  ELSE jsonb_build_array(daily.content)
                END
                || EXCLUDED.content
              ) AS item(value)
              WHERE jsonb_typeof(item.value) = 'object'
                AND item.value->>'sampling' ~ '^[0-9]+(\\.[0-9]+)?$'
              ORDER BY item.value->>'sampling'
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

async function main() {
  let totalProcessed = 0;

  console.log("Mulai proses raw_to_daily...");

  try {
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