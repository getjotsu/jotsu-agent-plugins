import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Reads KEY=value pairs, as `jotsu clone` writes them to .dev.vars. */
export function readEnvFile(path) {
    const values = {};
    for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
        const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
        if (!match) continue;
        let value = match[2];
        if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1).replace(/\\n/g, '\n').replace(/\\(["\\])/g, '$1');
        values[match[1]] = value;
    }
    return values;
}

/** The app's APP_ID and local signing secret, from the .dev.vars its dev server reads. */
export function readAppIdentity(appRoot) {
    let env;
    try {
        env = readEnvFile(join(appRoot, '.dev.vars'));
    } catch (error) {
        if (error.code === 'ENOENT') throw new Error(`${appRoot} has no .dev.vars; run this in a Jotsu app folder set up by jotsu-create-app (jotsu clone).`);
        throw error;
    }
    for (const name of ['APP_ID', 'JWT_SECRET']) {
        if (!env[name]) throw new Error(`The app's .dev.vars has no ${name}; set the app up again with @jotsu/cli 0.3.0 or later.`);
    }
    return { appId: env.APP_ID, jwtSecret: env.JWT_SECRET };
}

const base64url = (value) => Buffer.from(value).toString('base64url');

/**
 * A one-hour HS256 session the app accepts as its own (workers/auth.ts validateInternalToken), for a test team member.
 * It works only against this app with its local secret, never as the person's Jotsu sign-in. The organization is a
 * placeholder, since a locally built app doesn't know its Jotsu organization.
 */
export function mintReviewSession({ appId, jwtSecret }) {
    const now = Math.floor(Date.now() / 1000);
    const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const payload = base64url(JSON.stringify({
        sub: 'jotsu-reviewer', userId: 'jotsu-reviewer', orgId: 'jotsu-review-org', appId, aud: appId,
        email: 'reviewer@jotsu.test', name: 'Jotsu Reviewer', roles: ['owner'], iat: now, exp: now + 3600,
    }));
    const signature = createHmac('sha256', jwtSecret).update(`${header}.${payload}`).digest('base64url');
    return `${header}.${payload}.${signature}`;
}
