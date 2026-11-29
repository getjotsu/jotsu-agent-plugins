import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_JOTSU_URL = 'https://jotsu.com';

/** The absolute path of a plugin CLI, for a person to run in their own terminal (plugin bin/ is on Claude's PATH only). */
export function pluginBin(name) {
    return join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', name);
}

/** The person's Jotsu API keys, one per Jotsu site, kept only on their machine (mode 600). */
export function credentialsPath() {
    return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'jotsu', 'credentials.json');
}

export function normalizeJotsuUrl(value) {
    return new URL(value || DEFAULT_JOTSU_URL).origin;
}

/** The command a person runs to save their key for this site. */
export function loginCommand(jotsuUrl) {
    const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;
    return `${quote(process.execPath)} ${quote(pluginBin('jotsu-login'))}${jotsuUrl === DEFAULT_JOTSU_URL ? '' : ` --url ${jotsuUrl}`}`;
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

/** Reads one line from a raw-mode terminal without echoing it. Ctrl-C rejects; backspace deletes. */
export function readHiddenLine(stdin) {
    return new Promise((resolve, reject) => {
        let value = '';
        const finish = (callback) => { stdin.setRawMode(false); stdin.pause(); stdin.removeListener('data', onData); callback(); };
        const onData = (chunk) => {
            for (const character of String(chunk)) {
                if (character === '\r' || character === '\n') return finish(() => resolve(value.trim()));
                if (character === '\u0003') return finish(() => reject(new Error('Cancelled.')));
                value = character === '\u007f' ? value.slice(0, -1) : value + character;
            }
        };
        stdin.setRawMode(true);
        stdin.setEncoding?.('utf8');
        stdin.on('data', onData);
        stdin.resume();
    });
}

/**
 * `jotsu-login --check`: whether a usable key is saved for the site, without asking for one. Returns the message and
 * whether it is usable; the key itself is never part of the result.
 */
export async function checkLogin(jotsuUrl) {
    const apiKey = readApiKey(jotsuUrl);
    if (!apiKey) return { ok: false, message: `No Jotsu API key is saved for ${jotsuUrl}. The person runs this in their own terminal:\n  ${loginCommand(jotsuUrl)}` };
    if (!await verifyApiKey(jotsuUrl, apiKey)) return { ok: false, message: `${jotsuUrl} no longer accepts the saved API key. The person runs this in their own terminal:\n  ${loginCommand(jotsuUrl)}` };
    return { ok: true, message: `A valid Jotsu API key is saved for ${jotsuUrl}.` };
}
