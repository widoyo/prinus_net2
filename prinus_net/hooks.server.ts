import { redirect, type Handle } from '@sveltejs/kit';
import { validateSession } from '#lib/server/session';
import { client } from '#lib/server/db';

const PROTECTED_PREFIXES = ['/pos', '/logger', '/user'];

export const handle: Handle = async ({ event, resolve }) => {
	event.locals.user = await validateSession(event.cookies);

	const path = event.url.pathname;
	const isProtected = PROTECTED_PREFIXES.some(
		(prefix) => path === prefix || path.startsWith(`${prefix}/`)
	);

	if (isProtected && !event.locals.user) {
		throw redirect(303, `/login?redirectTo=${encodeURIComponent(path)}`);
	}

	return resolve(event);
};

process.on('sveltekit:shutdown', async () => {
	await client.end({ timeout: 3 });
	process.exit(0);
});

process.on('sveltekit:shutdown', async () => {
	await client.end({ timeout: 3 });
	process.exit(0);
});