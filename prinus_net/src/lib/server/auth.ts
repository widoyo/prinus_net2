
import type { RequestEvent } from '@sveltejs/kit';
import { client } from '#lib/server/db';
import {
    randomBytes,
    scrypt as scryptCallback,
    timingSafeEqual
} from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);

const KEY_LENGTH = 64;

export async function createPasswordHash(
    password: string
): Promise<string> {
    const salt = randomBytes(16).toString('base64');

    const hash = await scrypt(
        password,
        Buffer.from(salt, 'base64'),
        KEY_LENGTH
    ) as Buffer;

    return `scrypt$${salt}$${hash.toString('base64')}`;
}

export async function verifyPassword(
    password: string,
    storedHash: string
): Promise<boolean> {
    try {
        const [algorithm, salt, hash] = storedHash.split('$');

        if (algorithm !== 'scrypt' || !salt || !hash) {
            return false;
        }

        const expected = Buffer.from(hash, 'base64');

        if (expected.length !== KEY_LENGTH) return false;

        const actual = await scrypt(
            password,
            Buffer.from(salt, 'base64'),
            KEY_LENGTH
        ) as Buffer;

        return timingSafeEqual(actual, expected);
    } catch {
        return false;
    }
}

export interface AuthUser {
    username: string;
    tenant_id: number;
    tz: string;
}

export async function authenticate(
    event: RequestEvent
): Promise<AuthUser | null> {
    const authorization = event.request.headers.get('authorization');

    if (!authorization?.startsWith('Basic ')) return null;

    let username: string;
    let password: string;

    try {
        const decoded = Buffer.from(
            authorization.slice(6), 'base64'
        ).toString('utf8');

        const separator = decoded.indexOf(':');

        if (separator < 0) return null;

        username = decoded.slice(0, separator);
        password = decoded.slice(separator + 1);

        if (!username || !password) return null;
    } catch {
        return null;
    }

    const [user] = await client`
        SELECT
            u.username,
            u.password_hash,
            u.tenant_id,
            t.tz
        FROM users u
        JOIN tenant t ON t.id = u.tenant_id
        WHERE u.username = ${username}
        LIMIT 1
    `;

    if (!user?.password_hash) return null;

    if (!await verifyPassword(password, user.password_hash)) {
        return null;
    }

    return {
        username: user.username,
        tenant_id: user.tenant_id,
        tz: user.tz || 'Asia/Jakarta'
    };
}

export function unauthorized() {
    return new Response(
        JSON.stringify({ error: 'Unauthorized' }),
        {
            status: 401,
            headers: {
                'Content-Type': 'application/json',
                'WWW-Authenticate': 'Basic realm="Prinus API"'
            }
        }
    );
}
