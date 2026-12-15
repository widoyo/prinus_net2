import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { authenticate, unauthorized } from '#lib/server/auth';
import { client } from '#lib/server/db';
import { formatIsoWithTz } from '#lib/server/date';

const SN_PATTERN = /^[0-9]{4}-[0-9]+$/;

export const GET: RequestHandler = async (event) => {
	const user = await authenticate(event);
	if (!user) {
		return unauthorized();
	}

	const { sn } = event.params;

	if (!SN_PATTERN.test(sn)) {
		throw error(404, 'Not Found');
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

	const tz = loggerCheck.tenant_tz || user.tz || 'Asia/Jakarta';
	const sampling = event.url.searchParams.get('s') ?? '';

	const rows =
		sampling === ''
			? await client`
				SELECT content
				FROM daily
				WHERE sn = ${sn}
				ORDER BY id DESC
				LIMIT 1
			`
			: await client`
				SELECT content
				FROM daily
				WHERE sn = ${sn}
				  AND sampling = ${sampling}
			`;

	const rst: Record<string, unknown>[] = [];

	if (rows.length > 0 && rows[0].content) {
		const content =
			typeof rows[0].content === 'string'
				? JSON.parse(rows[0].content)
				: rows[0].content;

		if (Array.isArray(content)) {
			for (const item of content) {
				rst.push({
					...item,
					sampling: formatIsoWithTz(item.sampling, tz),
					up_since: formatIsoWithTz(item.up_since, tz),
					time_set_at: formatIsoWithTz(item.time_set_at, tz)
				});
			}
		}
	}

	rst.push({ sampling });

	return Response.json(rst);
};