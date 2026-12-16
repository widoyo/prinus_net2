import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { authenticate, unauthorized } from '#lib/server/auth';
import { client } from '#lib/server/db';
import { formatIsoWithTz } from '#lib/server/date';

const SN_PATTERN = /^[0-9]{4}-[0-9]+$/;
const DATE_PARAM_PATTERN = /^(\d{4})[-/](\d{2})[-/](\d{2})$/;

interface SensorEntry {
	device?: string;
	sampling?: number | string;
	up_since?: number | string;
	time_set_at?: number | string;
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

function parseDateParam(searchParams: URLSearchParams): string | null | 'INVALID' {
	const raw = (
		searchParams.get('s') ??
		searchParams.get('t') ??
		searchParams.get('d') ??
		''
	).trim();

	if (raw === '') {
		return null;
	}

	const match = DATE_PARAM_PATTERN.exec(raw);
	if (!match) {
		return 'INVALID';
	}

	const [, year, month, day] = match;
	const isoDate = `${year}-${month}-${day}`;

	// Validasi kalender (menolak tanggal tidak valid seperti 2026-02-30)
	const check = new Date(`${isoDate}T00:00:00Z`);
	if (Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== isoDate) {
		return 'INVALID';
	}

	return isoDate;
}

export const GET: RequestHandler = async (event) => {
	const user = await authenticate(event);
	if (!user) {
		return unauthorized();
	}

	const { sn } = event.params;

	if (!SN_PATTERN.test(sn)) {
		throw error(404, 'Not Found');
	}

	const targetDate = parseDateParam(event.url.searchParams);
	if (targetDate === 'INVALID') {
		throw error(400, 'Format tanggal tidak valid. Gunakan YYYY-MM-DD atau YYYY/MM/DD');
	}

	// Validasi SN milik tenant user sekaligus ambil `tenant.tz`
	const [loggerCheck] = await client`
		SELECT t.tz AS tenant_tz
		FROM logger l
		JOIN users u ON l.tenant_id = u.tenant_id
		JOIN tenant t ON l.tenant_id = t.id
		WHERE u.username = ${user.username}
		  AND l.sn = ${sn}
		LIMIT 1
	`;

	if (!loggerCheck) {
		throw error(404, 'Not Found');
	}

	try {
		const tz = loggerCheck.tenant_tz || user.tz || 'Asia/Jakarta';

		const rows =
			targetDate === null
				? await client`
					SELECT content
					FROM daily
					WHERE sn = ${sn}
					ORDER BY sampling DESC
					LIMIT 1
				`
				: await client`
					SELECT content
					FROM daily
					WHERE sn = ${sn}
					  AND (sampling AT TIME ZONE ${tz})::date = ${targetDate}::date
					LIMIT 1
				`;

		if (rows.length === 0 || !rows[0].content) {
			return Response.json([]);
		}

		const entries = normalizeContent(rows[0].content);

		// Urutkan kronologis dari terlama ke terbaru
		entries.sort((a, b) => Number(a.sampling ?? 0) - Number(b.sampling ?? 0));

		const rst = entries.map((item) => ({
			...item,
			sampling: formatIsoWithTz(item.sampling, tz),
			up_since: formatIsoWithTz(item.up_since, tz),
			time_set_at: formatIsoWithTz(item.time_set_at, tz)
		}));

		return Response.json(rst);
	} catch (err) {
		console.error(`Error GET /api/sensor/${sn}:`, err);
		return Response.json({ error: 'Internal Server Error' }, { status: 500 });
	}
};