import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const DEFAULT_JOTSU_URL = 'https://jotsu.com';

/** The person's Jotsu API keys, one per Jotsu site, kept only on their machine (mode 600). */
export function credentialsPath() {
    return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'jotsu', 'credentials.json');
}

export function normalizeJotsuUrl(value) {
    const url = new URL(value || process.env.JOTSU_URL || DEFAULT_JOTSU_URL);
    return url.origin;
}

function readAll() {
    try { return JSON.parse(readFileSync(credentialsPath(), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
}

/** JOTSU_API_KEY wins; otherwise the key `jotsu-login` saved for this site. */
export function readApiKey(jotsuUrl) {
    const fromEnvironment = process.env.JOTSU_API_KEY?.trim();
    if (fromEnvironment) return fromEnvironment;
    return readAll()[jotsuUrl]?.apiKey;
}

export function saveApiKey(jotsuUrl, apiKey) {
    const path = credentialsPath();
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, `${JSON.stringify({ ...readAll(), [jotsuUrl]: { apiKey } }, null, 4)}\n`, { mode: 0o600 });
    chmodSync(path, 0o600);
}

export async function verifyApiKey(jotsuUrl, apiKey) {
    const response = await fetch(`${jotsuUrl}/api/keys/verify`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: apiKey }),
    });
    const body = await response.json().catch(() => null);
    return Boolean(response.ok && body?.valid);
}
