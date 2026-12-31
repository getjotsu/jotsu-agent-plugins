import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_JOTSU_URL = 'https://jotsu.com';

/** The absolute path of a plugin CLI, runnable from anywhere (the plugin's cli/ is on no PATH). */
export function pluginBin(name) {
    return join(dirname(fileURLToPath(import.meta.url)), '..', 'cli', name);
}

/** The person's Jotsu API keys, one per Jotsu site, kept only on their machine (mode 600). */
export function credentialsPath() {
    return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'jotsu', 'credentials.json');
}

export function normalizeJotsuUrl(value) {
    return new URL(value || DEFAULT_JOTSU_URL).origin;
}

/**
 * The command a person runs to save their key for this site. On Windows it must work in PowerShell, cmd and Git Bash:
 * PowerShell prints a quoted program path instead of running it, and cmd doesn't know single quotes, so it is a plain
 * `node` with the script in double quotes (which a Windows path can't contain).
 */
export function loginCommand(jotsuUrl, platform = process.platform, login = pluginBin('jotsu-login')) {
    const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;
    const command = platform === 'win32' ? `node "${login}"` : `${quote(process.execPath)} ${quote(login)}`;
    return `${command}${jotsuUrl === DEFAULT_JOTSU_URL ? '' : ` --url ${jotsuUrl}`}`;
}

function readAll() {
    try { return JSON.parse(readFileSync(credentialsPath(), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
}

function writeAll(all) {
    const path = credentialsPath();
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, `${JSON.stringify(all, null, 4)}\n`, { mode: 0o600 });
    chmodSync(path, 0o600);
}

/**
 * The keys saved for one site, by organization slug: `{ "<site>": { "organizations": { "<slug>": { "apiKey" } } } }`.
 * A key saved before keys were kept per organization sits at `{ "<site>": { "apiKey" } }` until jotsu-login moves it.
 */
function siteKeys(jotsuUrl) {
    const site = readAll()[jotsuUrl] ?? {};
    return { organizations: site.organizations ?? {}, legacy: site.apiKey };
}

/** An organization slug as a folder name, or '' when it can't be one (missing, or a path rather than one name). */
export function slugFolder(slug) {
    return typeof slug === 'string' && /^[\w.-]+$/.test(slug) && !/^\.+$/.test(slug) ? slug : '';
}

/** The saved organization whose folder `cwd` is in (its nearest folder named after one), or ''. */
function organizationAt(cwd, organizations) {
    return resolve(cwd).split(sep).reverse().find((name) => Object.hasOwn(organizations, name)) ?? '';
}

/**
 * The API key to use for a site, and its organization when known. In order: JOTSU_API_KEY; the organization asked for
 * (`org`, else JOTSU_ORG); the organization whose folder `cwd` is in; the one key saved. Throws, saying what to do,
 * when none of those settles it, so one organization's key is never used for another.
 */
export function selectApiKey(jotsuUrl, { org, cwd = process.cwd(), environment = process.env } = {}) {
    const fromEnvironment = environment.JOTSU_API_KEY?.trim();
    if (fromEnvironment) return { apiKey: fromEnvironment, org: '' };
    const { organizations, legacy } = siteKeys(jotsuUrl);
    const saved = Object.keys(organizations).sort();
    const login = `Sign in to that organization through the browser with:\n  ${loginCommand(jotsuUrl)}`;
    const asked = org?.trim() || environment.JOTSU_ORG?.trim();
    if (asked) {
        if (organizations[asked]?.apiKey) return { apiKey: organizations[asked].apiKey, org: asked };
        throw new Error(`No Jotsu API key is saved for the organization ${asked} at ${jotsuUrl}${saved.length ? ` (saved: ${saved.join(', ')})` : ''}. ${login}`);
    }
    const here = organizationAt(cwd, organizations);
    if (here) return { apiKey: organizations[here].apiKey, org: here };
    if (saved.length === 1) return { apiKey: organizations[saved[0]].apiKey, org: saved[0] };
    if (saved.length > 1) {
        throw new Error(`Jotsu API keys are saved for several organizations at ${jotsuUrl} (${saved.join(', ')}). Work inside an organization's folder, pass --org <slug>, or set JOTSU_ORG.`);
    }
    if (legacy) return { apiKey: legacy, org: '' };
    throw new Error(`No Jotsu API key is saved for ${jotsuUrl}. Sign in through the browser with:\n  ${loginCommand(jotsuUrl)}`);
}

/** Saves a key under its organization's slug, replacing that organization's earlier key and any key saved before keys were kept per organization. */
export function saveApiKey(jotsuUrl, org, apiKey) {
    const all = readAll();
    const site = all[jotsuUrl] ?? {};
    all[jotsuUrl] = { organizations: { ...site.organizations, [org]: { apiKey } } };
    writeAll(all);
}

/** Whether the site accepts the key, and the organization it belongs to (`{ name, slug, ... }`, or null). */
export async function verifyApiKey(jotsuUrl, apiKey) {
    const response = await fetch(`${jotsuUrl}/api/keys/verify`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: apiKey }),
    });
    const body = await response.json().catch(() => null);
    const valid = Boolean(response.ok && body?.valid);
    return { valid, organization: valid && body?.organization && typeof body.organization === 'object' ? body.organization : null };
}

/**
 * Moves a key saved before keys were kept per organization under its organization's slug, so a new organization's key
 * doesn't replace it. A key the site no longer accepts, or whose organization has no slug, is dropped.
 */
export async function moveLegacyKey(jotsuUrl) {
    const { organizations, legacy } = siteKeys(jotsuUrl);
    if (!legacy) return '';
    const { valid, organization } = await verifyApiKey(jotsuUrl, legacy);
    const slug = valid ? slugFolder(organization?.slug) : '';
    const all = readAll();
    all[jotsuUrl] = { organizations: slug && !organizations[slug] ? { ...organizations, [slug]: { apiKey: legacy } } : organizations };
    writeAll(all);
    return slug;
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
 * `jotsu-login --check`: whether a usable key is saved for the site (and organization, as selectApiKey chooses it),
 * without asking for one. Returns the message and whether it is usable; the key itself is never part of the result.
 */
export async function checkLogin(jotsuUrl, options = {}) {
    let selected;
    try { selected = selectApiKey(jotsuUrl, options); }
    catch (error) { return { ok: false, message: error.message }; }
    const { valid, organization } = await verifyApiKey(jotsuUrl, selected.apiKey);
    const org = selected.org || slugFolder(organization?.slug);
    if (!valid) return { ok: false, message: `${jotsuUrl} no longer accepts the saved API key${org ? ` for ${org}` : ''}. Sign in through the browser with:\n  ${loginCommand(jotsuUrl)}` };
    // "Acme Inc (acme)": the name starts its apps' sidebar sections, the slug its folder.
    const name = typeof organization?.name === 'string' ? organization.name.trim() : '';
    const label = org && name && name !== org ? `${name} (${org})` : org || name;
    return { ok: true, message: `A valid Jotsu API key${label ? ` for the organization ${label}` : ''} is saved for ${jotsuUrl}.` };
}
