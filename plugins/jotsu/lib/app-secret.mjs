import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { agentName } from './agent-name.mjs';
import { escapeHtml, openInBrowser } from './browser-login.mjs';
import { normalizeJotsuUrl, readHiddenLine } from './jotsu-credentials.mjs';
import { readEnvFile } from './review-session.mjs';

/**
 * jotsu-secret: the person enters a secret's development and production values in a page served on 127.0.0.1 (or,
 * with --paste, hidden in their own terminal). The development value goes to the app's .dev.vars, the production
 * value to Jotsu as a secret. Neither is printed, logged or put in an error message, so the coding agent never sees
 * them.
 */

/** A refusal or cancellation: nothing was saved, and the message says what to do (exit 1). */
export class SecretRefused extends Error {}

/** How long the page waits for the person. */
const FORM_TIMEOUT_MS = 10 * 60_000;
/** Jotsu's own limits on a variable's name and value. */
const MAX_NAME_LENGTH = 128;
const MAX_VALUE_LENGTH = 64 * 1024;
const MAX_FORM_BYTES = 4 * MAX_VALUE_LENGTH;

/** Names Jotsu or the plugin manage; a secret with one of these names would break the app or its tooling. */
export const RESERVED_NAMES = {
    APP_ID: 'is managed by Jotsu',
    JOTSU_URL: 'is managed by Jotsu',
    ENVIRONMENT: 'is managed by Jotsu',
    JWT_SECRET: "is the app's signing secret, set up by jotsu-create-app; change it in the Jotsu Dashboard if you must",
    JOTSU_API_KEY: 'is your Jotsu API key; save a new one with jotsu-login',
    BUCKET: "is the app's storage binding",
    DATABASE: "is the app's database binding",
    KV: "is the app's key-value binding",
};

/** The variable name as Jotsu stores it (upper case), or a refusal saying why it can't be one. */
export function secretName(input) {
    const name = String(input ?? '').trim().toUpperCase();
    if (!name) throw new SecretRefused('Name the secret, for example: jotsu-secret STRIPE_SECRET_KEY');
    if (name.length > MAX_NAME_LENGTH || !/^[A-Z_][A-Z0-9_]*$/.test(name)) {
        throw new SecretRefused(`${name}: a name uses only letters, digits and underscores, doesn't start with a digit, and is at most ${MAX_NAME_LENGTH} characters.`);
    }
    if (RESERVED_NAMES[name]) throw new SecretRefused(`${name} ${RESERVED_NAMES[name]}; choose another name.`);
    return name;
}

/** The app's ID (APP_ID in .dev.vars) and its Jotsu site: --url, else wrangler.jsonc's JOTSU_URL, else JOTSU_URL, else jotsu.com. */
export function appContext(appRoot, { url, environment = process.env } = {}) {
    const devVars = join(appRoot, '.dev.vars');
    if (!existsSync(devVars)) throw new SecretRefused(`${appRoot} has no .dev.vars; run jotsu-secret in a Jotsu app folder set up by jotsu-create-app.`);
    const appId = readEnvFile(devVars).APP_ID;
    if (!appId) throw new SecretRefused("The app's .dev.vars has no APP_ID; set the app up again with jotsu-create-app.");
    let configured = '';
    try { configured = /"JOTSU_URL"\s*:\s*"([^"]+)"/.exec(readFileSync(join(appRoot, 'wrangler.jsonc'), 'utf8'))?.[1] ?? ''; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    return { appId, devVars, jotsuUrl: normalizeJotsuUrl(url || configured || environment.JOTSU_URL) };
}

/**
 * A value in the form `jotsu clone` writes: double-quoted, or single- or backtick-quoted when it holds `"` or `\`,
 * which dotenv (Wrangler's .dev.vars reader) would otherwise read as escapes.
 */
export function formatEnvValue(value) {
    if (!/["\\]/.test(value)) return `"${value.replace(/\r?\n/g, '\\n')}"`;
    const quote = ["'", '`'].find((candidate) => !value.includes(candidate)) ?? "'";
    return `${quote}${value}${quote}`;
}

/** The index after the entry starting at line `index`, counting the lines of a quoted value that spans several. */
function entryEnd(lines, index) {
    const value = /=\s*(.*)$/.exec(lines[index])?.[1] ?? '';
    const quote = value[0];
    if (!['"', "'", '`'].includes(quote) || value.slice(1).includes(quote)) return index + 1;
    let end = index + 1;
    while (end < lines.length && !lines[end].includes(quote)) end += 1;
    return Math.min(end + 1, lines.length);
}

/**
 * Sets NAME in a .dev.vars file, keeping every other line: replaces the first entry (dropping any repeats) or appends
 * one. Writes a temporary file readable only by the person and renames it over the old one. Returns 'added' or 'replaced'.
 */
export function setDevVar(path, name, value) {
    const lines = readFileSync(path, 'utf8').split('\n');
    const entry = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=`);
    const kept = [];
    let replaced = false;
    for (let index = 0; index < lines.length;) {
        if (!entry.test(lines[index])) { kept.push(lines[index]); index += 1; continue; }
        if (!replaced) kept.push(`${name}=${formatEnvValue(value)}`);
        replaced = true;
        index = entryEnd(lines, index);
    }
    if (!replaced) {
        if (kept.length && kept[kept.length - 1] === '') kept.pop();
        kept.push(`${name}=${formatEnvValue(value)}`, '');
    }
    const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`;
    try {
        writeFileSync(temporary, kept.join('\n'), { mode: 0o600, flag: 'wx' });
        chmodSync(temporary, 0o600);
        renameSync(temporary, path);
    } catch (error) {
        rmSync(temporary, { force: true });
        throw error;
    }
    return replaced ? 'replaced' : 'added';
}

/** Jotsu's refusal message, which never carries the value. */
async function refusal(response, fallback) {
    const body = await response.json().catch(() => null);
    if (response.status === 409 && body?.error?.code === 'environment_setting_stale') {
        return new SecretRefused('The app\'s environment variables changed while you were entering the value. Nothing was saved; run jotsu-secret again.');
    }
    if (response.status === 401 || response.status === 403) {
        return new SecretRefused(`${response.url ? new URL(response.url).origin : 'Jotsu'} refused the saved API key (${response.status}). Nothing was saved; check it with jotsu-login --check.`);
    }
    const message = typeof body?.error?.message === 'string' ? body.error.message : typeof body?.error === 'string' ? body.error : '';
    return new SecretRefused(`${fallback} (${response.status}${message ? `: ${message}` : ''}). Nothing was saved.`);
}

const environmentUrl = (jotsuUrl, appId) => `${jotsuUrl}/api/apps/${encodeURIComponent(appId)}/environment-variables`;

/**
 * The app's environment as Jotsu has it: the version a change must name, whether a change redeploys the live app, and
 * the named variable when it exists (`{ isSecret }`, never a value).
 */
export async function readProductionEnvironment(jotsuUrl, apiKey, appId, name) {
    const response = await fetch(environmentUrl(jotsuUrl, appId), { headers: { 'x-api-key': apiKey }, redirect: 'manual' });
    if (!response.ok) throw await refusal(response, `Jotsu could not read app ${appId}'s environment variables`);
    const body = await response.json();
    const existing = (body.variables ?? []).find((variable) => variable.name === name);
    if (existing && !existing.isSecret) {
        throw new SecretRefused(`${name} is a plain (not secret) variable in Jotsu, and a variable's type can't change. Delete it in Jotsu first, or choose another name.`);
    }
    return {
        existing: Boolean(existing),
        redeploysProduction: body.redeploysProduction === true,
        version: typeof body.version === 'number' ? body.version : undefined,
    };
}

/** Saves the production value in Jotsu as a secret. */
async function setProductionSecret(jotsuUrl, apiKey, appId, name, value, production) {
    const response = await fetch(environmentUrl(jotsuUrl, appId), {
        method: 'PUT',
        headers: { 'x-api-key': apiKey, 'content-type': 'application/json' },
        redirect: 'manual',
        body: JSON.stringify({
            name, value, isSecret: true,
            ...(production.version === undefined ? {} : { expectedVersion: production.version }),
            ...(production.redeploysProduction ? { impactAcknowledged: true } : {}),
        }),
    });
    if (!response.ok) throw await refusal(response, `Jotsu did not save ${name}`);
}

/**
 * Saves what the person entered: production first, so a refusal there leaves .dev.vars as it was, then .dev.vars.
 * `values` is `{ development, production }`; production is null when the person chose not to set it there.
 * Returns the lines to report, which name the variable and never a value.
 */
export async function saveSecret({ apiKey, appId, devVars, jotsuUrl, name, production, values }) {
    const report = [];
    if (values.production !== null) {
        await setProductionSecret(jotsuUrl, apiKey, appId, name, values.production, production);
        report.push(`${name}: ${production.existing ? 'replaced' : 'saved'} as a secret in Jotsu for app ${appId}; `
            + (production.redeploysProduction ? 'the live app is being redeployed with it.' : 'the deployed app picks it up at its next deploy.'));
    } else {
        report.push(`${name}: not set in Jotsu (production), as chosen.`);
    }
    report.push(`${name}: ${setDevVar(devVars, name, values.development)} in .dev.vars. If the dev server is running, restart it to load the new value.`);
    return report;
}

/** Checks one submission; returns { values } or { problem } to show on the form again. */
function readSubmission(fields, { redeploysProduction }) {
    const development = fields.get('development') ?? '';
    const choice = fields.get('production_choice') ?? 'different';
    if (!development.trim()) return { problem: 'Enter the development value.' };
    if (!['different', 'same', 'skip'].includes(choice)) return { problem: 'Choose what to set in production.' };
    const production = choice === 'same' ? development : choice === 'skip' ? null : fields.get('production') ?? '';
    if (production !== null && !production.trim()) return { problem: 'Enter the production value, or choose another option for production.' };
    if ([development, production ?? ''].some((value) => value.length > MAX_VALUE_LENGTH)) return { problem: `A value can be at most ${MAX_VALUE_LENGTH / 1024} KB.` };
    if (production !== null && redeploysProduction && fields.get('acknowledge') !== 'yes') {
        return { problem: 'Setting it in production redeploys the live app: tick the box to go ahead, or choose not to set it in production.' };
    }
    return { values: { development: development.trim(), production: production === null ? null : production.trim() } };
}

const STYLE = 'body{font-family:system-ui,sans-serif;max-width:34rem;margin:3rem auto;padding:0 1rem;line-height:1.5}'
    + 'label{display:block;margin:.9rem 0 .3rem;font-weight:600}input[type=password]{width:100%;padding:.5rem;font:inherit;box-sizing:border-box}'
    + 'fieldset{border:1px solid #ccc;border-radius:6px;margin:1rem 0}fieldset label{font-weight:400;margin:.3rem 0}'
    + '.note{background:#f3f6ff;border-radius:6px;padding:.75rem 1rem}.problem{background:#fff0f0;border-radius:6px;padding:.75rem 1rem}'
    + 'button{font:inherit;padding:.5rem 1.2rem;margin:1rem .5rem 0 0}';

const page = (title, body) => `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">`
    + `<title>${escapeHtml(title)}</title><style>${STYLE}</style></head><body><h1>${escapeHtml(title)}</h1>${body}</body></html>`;

function formPage({ name, appId, action, redeploysProduction, existing, problem }) {
    const field = (id, label) => `<label for="${id}">${label}</label>`
        + `<input id="${id}" name="${id}" type="password" autocomplete="off" autocapitalize="off" spellcheck="false">`;
    return page(`Set ${name}`, `<p class="note">What you enter here goes only to <code>jotsu-secret</code> on this computer. It writes the `
        + 'development value to the app\'s <code>.dev.vars</code> and sends the production value to Jotsu as a secret. '
        + '<strong>The values are never sent to the AI.</strong></p>'
        + `${problem ? `<p class="problem">${escapeHtml(problem)}</p>` : ''}`
        + `<form method="post" action="${action}">`
        + `${field('development', `Development value <small>(for this computer's dev server)</small>`)}`
        + `<fieldset><legend>Production, for app ${escapeHtml(appId)}${existing ? ' (replaces the secret Jotsu has)' : ''}</legend>`
        + '<label><input type="radio" name="production_choice" value="different" checked> A different value:</label>'
        + `${field('production', 'Production value')}`
        + '<label><input type="radio" name="production_choice" value="same"> The same value as development</label>'
        + '<label><input type="radio" name="production_choice" value="skip"> Don\'t set it in production</label>'
        + `${redeploysProduction ? '<label><input type="checkbox" name="acknowledge" value="yes"> Setting it in production redeploys the live app now</label>' : ''}`
        + '</fieldset><button type="submit" name="action" value="save">Save</button>'
        + '<button type="submit" name="action" value="cancel" formnovalidate>Cancel</button></form>');
}

/**
 * Serves the form on 127.0.0.1 at a random path, opens it in the person's browser, and waits for one submission.
 * `apply(values)` saves it; its report (or refusal) is shown on the page and returned (or thrown). Any request for
 * another path or host, a second form after the first is handled, or a cross-site post, is refused.
 */
export async function collectInBrowser({ name, appId, production, apply, log = (line) => process.stdout.write(`${line}\n`), timeoutMs = FORM_TIMEOUT_MS }) {
    const path = `/${randomBytes(24).toString('base64url')}`;
    let settle;
    let done = false;
    const result = new Promise((resolve, reject) => { settle = { resolve, reject }; });
    const server = createServer((request, response) => {
        const origin = `http://127.0.0.1:${server.address().port}`;
        const answer = (status, html) => {
            // same-origin, not no-referrer: under no-referrer browsers post the form with `Origin: null`, which is refused below.
            response.writeHead(status, {
                'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'same-origin',
                'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
            });
            response.end(html);
        };
        const url = new URL(request.url, origin);
        if (request.headers.host !== origin.slice('http://'.length) || url.pathname !== path) {
            return answer(404, page('Not found', '<p>This address only serves jotsu-secret\'s form.</p>'));
        }
        if (done) return answer(410, page('Already handled', '<p>This form was already used. Run jotsu-secret again to set another value.</p>'));
        const form = (problem) => formPage({ name, appId, action: path, ...production, problem });
        if (request.method === 'GET') return answer(200, form());
        if (request.method !== 'POST' || (request.headers.origin && request.headers.origin !== origin)
            || !String(request.headers['content-type']).startsWith('application/x-www-form-urlencoded')) {
            return answer(403, page('Refused', '<p>This form only accepts its own page\'s submission.</p>'));
        }
        let body = '';
        let size = 0;
        request.setEncoding('utf8');
        request.on('data', (chunk) => {
            size += Buffer.byteLength(chunk);
            if (size > MAX_FORM_BYTES) { request.destroy(); return; }
            body += chunk;
        });
        request.on('end', () => {
            const fields = new URLSearchParams(body);
            body = '';
            if (fields.get('action') === 'cancel') {
                done = true;
                answer(200, page('Cancelled', '<p>Nothing was saved. You can close this tab.</p>'));
                return settle.reject(new SecretRefused('Cancelled in the browser; nothing was saved.'));
            }
            const submission = readSubmission(fields, production);
            if (submission.problem) return answer(400, form(submission.problem));
            done = true;
            apply(submission.values).then((report) => {
                answer(200, page(`${name} saved`, `${report.map((line) => `<p>${escapeHtml(line)}</p>`).join('')}<p>You can close this tab.</p>`));
                settle.resolve(report);
            }, (error) => {
                const message = error instanceof SecretRefused ? error.message : `jotsu-secret failed: ${error.message}`;
                answer(error instanceof SecretRefused ? 409 : 500, page('Not saved', `<p class="problem">${escapeHtml(message)}</p><p>Close this tab and try again from ${agentName()}.</p>`));
                settle.reject(error);
            });
        });
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const address = `http://127.0.0.1:${server.address().port}${path}`;
    const timer = setTimeout(() => {
        done = true;
        settle.reject(new SecretRefused(`No values arrived within ${Math.round(timeoutMs / 60_000)} minutes; nothing was saved. Run jotsu-secret again, or use jotsu-secret --paste in your own terminal.`));
    }, timeoutMs);
    log(`Enter ${name}'s values in the page that opens in your browser. They go from that page to this command only, never to the AI. If it doesn't open, visit:\n  ${address}`);
    openInBrowser(address, () => log('Couldn\'t open a browser on this machine. Open the address above in a browser here, or run jotsu-secret --paste in your own terminal.'));
    try { return await result; }
    finally { clearTimeout(timer); server.closeAllConnections?.(); server.close(); }
}

/** --paste: the same questions, hidden, in the person's own terminal. */
export async function collectInTerminal({ name, appId, production, stdin = process.stdin, stdout = process.stdout }) {
    if (!stdin.isTTY) throw new SecretRefused('Run jotsu-secret --paste in your own terminal, so the values are typed there and never passed to the AI.');
    stdout.write(`Setting ${name} for app ${appId}. What you type is hidden and never sent to the AI.\n`);
    const hidden = async (question) => { stdout.write(question); const value = await readHiddenLine(stdin); stdout.write('\n'); return value; };
    const development = await hidden('Development value (for .dev.vars): ');
    if (!development) throw new SecretRefused('No development value was entered; nothing was saved.');
    stdout.write(`Production${production.existing ? ' (replaces the secret Jotsu has)' : ''}: [d]ifferent value, [s]ame as development, or [n]ot in production? [d] `);
    const choice = (await readHiddenLine(stdin)).toLowerCase() || 'd';
    stdout.write(`${choice}\n`);
    if (!['d', 's', 'n'].includes(choice)) throw new SecretRefused('Answer d, s or n; nothing was saved.');
    let productionValue = choice === 's' ? development : null;
    if (choice === 'd') {
        productionValue = await hidden('Production value: ');
        if (!productionValue) throw new SecretRefused('No production value was entered; nothing was saved.');
    }
    if (productionValue !== null && production.redeploysProduction) {
        stdout.write('Setting it in production redeploys the live app now. Continue? [y/N] ');
        const confirmed = (await readHiddenLine(stdin)).toLowerCase();
        stdout.write(`${confirmed}\n`);
        if (confirmed !== 'y' && confirmed !== 'yes') throw new SecretRefused('Cancelled; nothing was saved.');
    }
    if ([development, productionValue ?? ''].some((value) => value.length > MAX_VALUE_LENGTH)) throw new SecretRefused(`A value can be at most ${MAX_VALUE_LENGTH / 1024} KB; nothing was saved.`);
    return { development, production: productionValue };
}
