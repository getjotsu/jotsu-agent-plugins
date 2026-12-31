import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { hostname } from 'node:os';
import { agentName } from './agent-name.mjs';
import { slugFolder } from './jotsu-credentials.mjs';

/** How long to wait for the person to approve in the browser. */
const APPROVAL_TIMEOUT_MS = 5 * 60_000;
/**
 * Jotsu names the key "<client_name> <YYYY-MM-DD>" within 64 characters, shortening a longer client_name (it accepts up
 * to 100), so 53 is the longest name kept whole.
 */
const MAX_CLIENT_NAME_LENGTH = 53;

const base64Url = (bytes) => Buffer.from(bytes).toString('base64url');

/** RFC 7636's S256 code challenge: base64url(SHA-256(verifier)), unpadded (43 characters). */
export function codeChallenge(verifier) {
    return base64Url(createHash('sha256').update(verifier).digest());
}

/** What to do when the browser sign-in can't finish: paste a key in the person's own terminal instead. */
const PASTE_FALLBACK = 'use jotsu-login --paste in your own terminal to paste a key created under Settings → API keys';

/** "Claude Code on <host>" (or Codex, or Jotsu plugin), the host cut to fit Jotsu's limit, so the person can tell their machines' keys apart. */
export function clientName(host = hostname(), environment = process.env) {
    const agent = agentName(environment, 'Jotsu plugin');
    const prefix = `${agent} on `;
    const short = host.split('.')[0].replace(/[^\w-]/g, '').slice(0, MAX_CLIENT_NAME_LENGTH - prefix.length).replace(/-+$/, '');
    return short ? `${prefix}${short}` : agent;
}

/**
 * The command that opens a URL: $BROWSER when set, else the platform's opener. Windows' runs without a shell, because
 * `cmd /c start` ends the address at its first `&`. rundll32 may exit 0 without opening anything.
 */
export function browserCommand(url, platform = process.platform, environment = process.env) {
    if (environment.BROWSER) return [environment.BROWSER, [url]];
    if (platform === 'darwin') return ['open', [url]];
    if (platform === 'win32') return ['rundll32', ['url.dll,FileProtocolHandler', url]];
    return ['xdg-open', [url]];
}

/**
 * Opens a URL in the person's browser, as browserCommand chooses. Calls `failed` when no browser
 * could be started (none installed, a headless machine); the printed address may still work, so it isn't fatal.
 */
export function openInBrowser(url, failed) {
    const [command, args] = browserCommand(url);
    try {
        const child = spawn(command, args, { detached: true, stdio: 'ignore' });
        child.on('error', failed);
        child.on('exit', (code) => { if (code) failed(); });
        child.unref();
    } catch { failed(); }
}

const page = (title, message) => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${title}</title></head>`
    + `<body style="font-family: system-ui, sans-serif; max-width: 32rem; margin: 4rem auto; line-height: 1.5"><h1>${title}</h1><p>${message}</p></body></html>`;

/**
 * Signs in through the browser (Jotsu's loopback authorization with PKCE): listens on 127.0.0.1, opens
 * <site>/cli/authorize, waits for the person to approve, and exchanges the one-time code at POST /api/cli/token.
 * Resolves to { apiKey, organization }. The key comes only from that response body and is never printed.
 */
export async function browserLogin(jotsuUrl, { org, log = (line) => process.stdout.write(`${line}\n`), timeoutMs = APPROVAL_TIMEOUT_MS } = {}) {
    const verifier = base64Url(randomBytes(32));
    const challenge = codeChallenge(verifier);
    const state = base64Url(randomBytes(16));
    let settle;
    let received = false;
    const result = new Promise((resolve, reject) => { settle = { resolve, reject }; });

    const server = createServer((request, response) => {
        const url = new URL(request.url, 'http://127.0.0.1');
        const answer = (status, title, message) => {
            response.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
            response.end(page(title, message));
        };
        // Anything else (a favicon, a stray request, another state, a second callback) is refused, so it can't end
        // the sign-in or exchange a code twice: the listener takes exactly one valid callback.
        if (received || request.method !== 'GET' || url.pathname !== '/callback' || url.searchParams.get('state') !== state) {
            return answer(404, 'Not found', 'This address only receives Jotsu\'s sign-in.');
        }
        received = true;
        const error = url.searchParams.get('error');
        if (error) {
            answer(200, 'Sign-in cancelled', 'Cancelled. Nothing was saved. You can close this tab.');
            return settle.reject(new Error(error === 'access_denied' ? 'The sign-in was cancelled in the browser; nothing was saved.' : `Jotsu refused the sign-in (${error}); nothing was saved.`));
        }
        exchange(jotsuUrl, url.searchParams.get('code') ?? '', verifier, redirectUri).then((signedIn) => {
            answer(200, 'Signed in to Jotsu', `Signed in to ${escapeHtml(signedIn.organization.name || signedIn.organization.slug)}. You can close this tab and go back to ${agentName()}.`);
            settle.resolve(signedIn);
        }, (exchangeError) => {
            answer(400, 'Sign-in failed', `${escapeHtml(exchangeError.message)} Close this tab and try again from ${agentName()}.`);
            settle.reject(exchangeError);
        });
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const redirectUri = `http://127.0.0.1:${server.address().port}/callback`;
    const timer = setTimeout(() => settle.reject(new Error(`No approval arrived within ${Math.round(timeoutMs / 60_000)} minutes; nothing was saved. Run jotsu-login again, or ${PASTE_FALLBACK}.`)), timeoutMs);

    const authorize = new URL('/cli/authorize', jotsuUrl);
    const params = { redirect_uri: redirectUri, state, code_challenge: challenge, code_challenge_method: 'S256', client_name: clientName(), ...(org ? { org } : {}) };
    for (const [name, value] of Object.entries(params)) authorize.searchParams.set(name, value);
    log(`Approve the sign-in in your browser. If it doesn't open, visit:\n  ${authorize.href}`);
    openInBrowser(authorize.href, () => log(`Couldn't open a browser on this machine. Open the address above in a browser here, or ${PASTE_FALLBACK}.`));

    try { return await result; }
    finally { clearTimeout(timer); server.closeAllConnections?.(); server.close(); }
}

export const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

/**
 * Exchanges the one-time code for a key, once: Jotsu uses up a code even when it refuses the exchange, so a failure
 * means starting over. Redirects aren't followed, so the code and verifier go only to this site's token endpoint.
 * Error messages name the status, never the code, verifier or key.
 */
async function exchange(jotsuUrl, code, verifier, redirectUri) {
    const response = await fetch(`${jotsuUrl}/api/cli/token`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, redirect: 'manual',
        body: JSON.stringify({ code, code_verifier: verifier, redirect_uri: redirectUri }),
    });
    const body = await response.json().catch(() => null);
    if (response.status === 429) throw new Error(`${jotsuUrl} is limiting sign-ins right now; nothing was saved. Wait a minute, then run jotsu-login again.`);
    if (response.status === 400 && body?.error === 'invalid_grant') {
        throw new Error(`${jotsuUrl} refused the sign-in (invalid_grant: the approval expired, was already used, or can no longer create keys); nothing was saved. Run jotsu-login again to start over.`);
    }
    if (!response.ok || typeof body?.key !== 'string' || !body.key) {
        throw new Error(`${jotsuUrl} did not complete the sign-in (${response.status}${typeof body?.error === 'string' ? `: ${body.error}` : ''}); nothing was saved.`);
    }
    const organization = body.organization ?? {};
    if (!slugFolder(organization.slug)) throw new Error(`${jotsuUrl} did not give the organization a slug to save its key under; nothing was saved.`);
    return { apiKey: body.key, organization };
}
