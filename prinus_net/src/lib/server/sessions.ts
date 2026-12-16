import crypto from 'node:crypto';
import type { Cookies } from '@sveltejs/kit';
import { client } from '$lib/server/db';

const SESSION_COOKIE = 'prinus_session';
const SESSION_TTL_DAYS = 7;

export interface SessionUser {
	id: string;
	tenant_id: string;
	username: string;
	email: string | null;
	nama: string | null;
	role: string;
	tz: string;
}

export async function createSession(cookies: Cookies, userId: string | number) {
	const token = crypto.randomBytes(32).toString('hex');
	const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);

	await client`
		INSERT INTO sessions (id, user_id, expires_at)
		VALUES (${token}, ${userId}, ${expiresAt.toISOString()})
	`;

	cookies.set(SESSION_COOKIE, token, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		secure: process.env.NODE_ENV === 'production',
		expires: expiresAt
	});
}

export async function validateSession(cookies: Cookies): Promise<SessionUser | null> {
	const token = cookies.get(SESSION_COOKIE);
	if (!token) return null;

	const [row] = await client<SessionUser[]>`
		SELECT
			u.id::text,
			u.tenant_id::text,
			u.username,
			u.email,
			u.nama,
			u.role,
			u.tz
		FROM sessions s
		JOIN users u ON s.user_id = u.id
		WHERE s.id = ${token}
		  AND s.expires_at > NOW()
		  AND u.is_active = true
		LIMIT 1
	`;

	if (!row) {
		cookies.delete(SESSION_COOKIE, { path: '/' });
		return null;
	}

	return row;
}

export async function destroySession(cookies: Cookies) {
	const token = cookies.get(SESSION_COOKIE);
	if (token) {
		await client`DELETE FROM sessions WHERE id = ${token}`;
	}
	cookies.delete(SESSION_COOKIE, { path: '/' });
}