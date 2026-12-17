import "dotenv/config";
import postgres from "postgres";

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  throw new Error("DATABASE_URL belum diset");
}

const sql = postgres(DATABASE_URL, {
  max: 1,
  prepare: false,
});

const BATCH_SIZE = 500;

/** Ambil tanggal lokal YYYY-MM-DD dari epoch detik sesuai timezone tenant */
function getLocalDate(epochSec: number, tz: string): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz || "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(new Date(epochSec * 1000)); // format: YYYY-MM-DD
}

async function processBatch(): Promise<number> {
  return await sql.begin(async (tx) => {
    const rows = await tx`
      SELECT r.id, r.sn, r.content
      FROM raw r
      WHERE r.to_daily_at IS NULL
      ORDER BY r.id ASC
      LIMIT ${BATCH_SIZE}
      FOR UPDATE OF r SKIP LOCKED
    `;

    if (rows.length === 0) return 0;

    for (const row of rows) {
      let msg: Record<string, unknown>;
      try {
        msg = typeof row.content === "string" ? JSON.parse(row.content) : row.content;
      } catch {
        continue; // lewati jika JSON rusak
      }

      if (!msg || typeof msg !== "object" || !msg.sampling) continue;

      // 1. Cari logger & timezone tenant (seperti Logger.get(sn=sn))
      const [logger] = await tx`
        SELECT l.sn, l.pos_id, COALESCE(t.tz, 'Asia/Jakarta') AS tz
        FROM logger l
        JOIN tenant t ON t.id = l.tenant_id
        WHERE l.sn = ${row.sn}
        LIMIT 1
      `;

      if (!logger) continue;

      const samplingSec = Number(msg.sampling);
      if (!Number.isFinite(samplingSec)) continue;

      const localDay = getLocalDate(samplingSec, logger.tz);

      // 2. Get or Create daily & append jika sampling belum ada
      const [existing] = await tx`
        SELECT id, content
        FROM daily
        WHERE sn = ${logger.sn} AND sampling = ${localDay}::date
        LIMIT 1
      `;

      if (!existing) {
        await tx`
          INSERT INTO daily (pos_id, sn, sampling, content)
          VALUES (${logger.pos_id}, ${logger.sn}, ${localDay}::date, ${tx.json([msg])})
        `;
      } else {
        const content: Record<string, unknown>[] = Array.isArray(existing.content)
          ? existing.content
          : [];

        const exists = content.some((c) => Number(c?.sampling) === samplingSec);
        if (!exists) {
          content.push(msg);
          content.sort((a, b) => Number(a.sampling) - Number(b.sampling));

          await tx`
            UPDATE daily
            SET content = ${tx.json(content)},
                pos_id = COALESCE(${logger.pos_id}, pos_id)
            WHERE id = ${existing.id}
          `;
        }
      }
    }

    // 3. Tandai semua baris dalam batch sudah selesai diproses
    const ids = rows.map((r) => r.id);
    await tx`
      UPDATE raw
      SET to_daily_at = NOW()
      WHERE id = ANY(${ids}::bigint[])
    `;

    return rows.length;
  });
}

async function main() {
  let total = 0;
  try {
    while (true) {
      const n = await processBatch();
      if (n === 0) break;
      total += n;
      console.log(`Batch: ${n} | Total: ${total}`);
    }
    console.log("Selesai.");
  } finally {
    await sql.end();
  }
}

main();