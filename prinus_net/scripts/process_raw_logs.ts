import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { isNull, asc, inArray } from 'drizzle-orm';
import * as schema from '../src/lib/server/db/schema';

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  throw new Error('DATABASE_URL is not set');
}

const client = postgres(DATABASE_URL, { max: 1 });
const db = drizzle(client, { schema });

const { raw, observations, logger } = schema;

interface PrinusPayload {
  sampling?: string | number;
  battery?: number | string;
  signal?: number;
  sq?: number;
  temp?: number | string;
  temperature?: number | string;
  hum?: number | string;
  humidity?: number | string;
  press?: number | string;
  pressure?: number | string;
  ws?: number | string;
  wind_speed?: number | string;
  wd?: number | string;
  wind_dir?: number | string;
  distance?: number;
  distance_raw?: number;
  wlevel?: number | string;
  water_level?: number | string;
  rain?: number | string;
  rainfall?: number | string;
  up_since?: string | number;
  [key: string]: any;
}

function toNumericString(val: any): string | null {
  if (val === undefined || val === null || val === '') return null;
  const num = Number(val);
  return isNaN(num) ? null : num.toString();
}

function toInt(val: any): number | null {
  if (val === undefined || val === null || val === '') return null;
  const num = parseInt(String(val), 10);
  return isNaN(num) ? null : num;
}

function parseTimestamp(val: any, fallback: string): string {
  if (!val) return fallback;
  if (typeof val === 'number' && val < 10000000000) {
    return new Date(val * 1000).toISOString();
  }
  const d = new Date(val);
  return isNaN(d.getTime()) ? fallback : d.toISOString();
}

async function processRawLogs() {
  try {
    const BATCH_SIZE = 500;
    const rawLogs = await db
      .select()
      .from(raw)
      .where(isNull(raw.processedAt))
      .orderBy(asc(raw.id))
      .limit(BATCH_SIZE);

    if (rawLogs.length === 0) {
      return;
    }

    const allLoggers = await db.select().from(logger);
    const loggerMap = new Map(
      allLoggers.map((l) => [l.sn, { tenantId: l.tenantId, lokasiId: l.lokasiId }])
    );

    const observationsToInsert: (typeof observations.$inferInsert)[] = [];
    const processedRawIds: number[] = [];

    for (const row of rawLogs) {
      const deviceInfo = loggerMap.get(row.sn);
      if (!deviceInfo) {
        console.warn(`[SKIP] SN '${row.sn}' (raw.id=${row.id}) belum terdaftar di tabel logger.`);
        continue;
      }

      const payload = (typeof row.content === 'string'
        ? JSON.parse(row.content)
        : row.content) as PrinusPayload;

      const {
        sampling, battery, signal, sq,
        temp, temperature, hum, humidity,
        press, pressure, ws, wind_speed,
        wd, wind_dir, distance, distance_raw,
        wlevel, water_level, rain, rainfall,
        up_since,
        ...restExtraData
      } = payload;

      observationsToInsert.push({
        posId: deviceInfo.lokasiId ?? null,
        tenantId: deviceInfo.tenantId,
        deviceId: row.sn,
        sampling: parseTimestamp(sampling, row.createdAt),
        received: row.createdAt,
        sensorType: 'prinus',
        battery: toNumericString(battery),
        signalQuality: toInt(signal ?? sq),
        temperature: toNumericString(temperature ?? temp),
        humidity: toNumericString(humidity ?? hum),
        pressure: toNumericString(pressure ?? press),
        windSpeed: toNumericString(wind_speed ?? ws),
        windDir: toNumericString(wind_dir ?? wd),
        distanceRaw: toInt(distance_raw ?? distance),
        waterLevel: toNumericString(water_level ?? wlevel),
        rainfall: toNumericString(rainfall ?? rain),
        upSince: up_since ? parseTimestamp(up_since, row.createdAt) : null,
        extraData: Object.keys(restExtraData).length > 0 ? restExtraData : null,
      });

      processedRawIds.push(row.id);
    }

    if (observationsToInsert.length > 0) {
      const nowIso = new Date().toISOString();

      await db.transaction(async (tx) => {
        await tx.insert(observations).values(observationsToInsert);
        await tx
          .update(raw)
          .set({ processedAt: nowIso })
          .where(inArray(raw.id, processedRawIds));
      });
    }

    console.log(
      `[${new Date().toISOString()}] Diproses: ${observationsToInsert.length}/${rawLogs.length} baris.`
    );
  } catch (error) {
    console.error('Terjadi kesalahan saat memproses raw logs:', error);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}

processRawLogs();