import type { RequestHandler } from './$types';
import { authenticate, unauthorized } from '#lib/server/auth';
import { client } from '#lib/server/db';
import { formatIsoWithTz } from '#lib/server/date';

interface SensorEntry {
	device?: string;
	sampling?: number | string;
	up_since?: number | string;
	time_set_at?: number | string;
	altitude?: unknown;
	pressure?: unknown;
	temperature?: unknown;
	humidity?: unknown;
	sensor?: unknown;
	[key: string]: unknown;
}

function normalizeContent(rawContent: unknown): SensorEntry[] {
	let parsed = rawContent;

	while (typeof parsed === 'string') {
		try {
			parsed = JSON.parse(parsed);
		} catch {
			return [];
		}
	}

	if (Array.isArray(parsed)) {
		const result: SensorEntry[] = [];
		for (const item of parsed) {
			// Parse rekursif karena tiap elemen di dalam array berupa string JSON '[...]'
			result.push(...normalizeContent(item));
		}
		return result;
	}

	if (parsed !== null && typeof parsed === 'object') {
		const obj = parsed as Record<string, unknown>;
		if ('sampling' in obj || 'device' in obj) {
			return [obj as SensorEntry];
		}
		const result: SensorEntry[] = [];
		for (const val of Object.values(obj)) {
			result.push(...normalizeContent(val));
		}
		return result;
	}

	return [];
}

export const GET: RequestHandler = async (event) => {
	const user = await authenticate(event);
	if (!user) {
		return unauthorized();
	}

	try {
		const nowEpoch = Math.floor(Date.now() / 1000);

		const rows = await client`
			SELECT DISTINCT ON (d.sn)
				d.sn,
				p.nama AS location_name,
				t.tz AS tenant_tz,
				d.content
			FROM daily d
			JOIN logger l ON d.sn = l.sn
			JOIN users u ON l.tenant_id = u.tenant_id
			JOIN tenant t ON u.tenant_id = t.id
			LEFT JOIN pos p ON l.pos_id = p.id
			WHERE u.username = ${user.username}
			ORDER BY d.sn, d.sampling DESC
		`;

		const rst: Record<string, unknown>[] = [];

		for (const r of rows) {
			const entries = normalizeContent(r.content);
			if (entries.length === 0) continue;

			const validEntries = entries.filter((item) => {
				const s = Number(item.sampling ?? 0);
				return !Number.isNaN(s) && s > 0 && s <= nowEpoch;
			});

			const pool = validEntries.length > 0 ? validEntries : entries;

			const latest = pool.reduce((best, curr) => {
				return Number(curr.sampling ?? 0) > Number(best.sampling ?? 0) ? curr : best;
			}, pool[0]);

			const tz = r.tenant_tz || user.tz || 'Asia/Jakarta';

			const {
				device,
				altitude,
				pressure,
				temperature,
				humidity,
				sensor,
				...obj
			} = latest;

			rst.push({
				...obj,
				sn: r.sn,
				sampling: formatIsoWithTz(obj.sampling, tz),
				up_since: formatIsoWithTz(obj.up_since, tz),
				time_set_at: formatIsoWithTz(obj.time_set_at, tz),
				location: r.location_name ?? null
			});
		}

		return Response.json(rst);
	} catch (err) {
		console.error('Error GET /api/sensor:', err);
		return Response.json({ error: 'Internal Server Error' }, { status: 500 });
	}
};