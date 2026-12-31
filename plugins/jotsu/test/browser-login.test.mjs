import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const LOGIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'cli', 'jotsu-login');
const KEY = 'jotsu_browser_key_456';

/**
 * A Jotsu site with the plugin's browser sign-in: GET /cli/authorize answers as the person would (`site.answer`:
 * approve or cancel), and POST /api/cli/token checks the code, redirect_uri and PKCE verifier as Jotsu does.
 * A fake browser ($BROWSER) opens the authorize address, first poking the callback with a wrong state.
 */
async function fixture(t) {
    const root = mkdtempSync(join(tmpdir(), 'jotsu-browser-'));
    t.after(() => rmSync(root, { force: true, recursive: true }));
    const site = { answer: 'approve', token: 'ok', authorize: null, exchanges: [], redirected: false };
    const server = createServer((request, response) => {
        let body = '';
        request.on('data', (chunk) => { body += chunk; });
        request.on('end', () => {
            const url = new URL(request.url, 'http://jotsu.test');
            if (url.pathname === '/cli/authorize') {
                site.authorize = Object.fromEntries(url.searchParams);
                const callback = new URL(site.authorize.redirect_uri);
                callback.searchParams.set('state', site.authorize.state);
                callback.searchParams.set(...(site.answer === 'approve' ? ['code', 'code-1'] : ['error', 'access_denied']));
                response.writeHead(302, { location: callback.href });
                return response.end();
            }
            if (url.pathname === '/api/cli/token') {
                const exchange = JSON.parse(body);
                site.exchanges.push(exchange);
                if (site.token === 'limit') {
                    response.writeHead(429, { 'content-type': 'application/json' });
                    return response.end(JSON.stringify({ error: 'rate_limited' }));
                }
                if (site.token === 'redirect') {
                    response.writeHead(307, { location: '/elsewhere' });
                    return response.end();
                }
                const challenge = createHash('sha256').update(exchange.code_verifier).digest('base64url');
                const valid = site.token === 'ok' && exchange.code === 'code-1' && exchange.redirect_uri === site.authorize.redirect_uri
                    && challenge === site.authorize.code_challenge;
                response.writeHead(valid ? 200 : 400, { 'content-type': 'application/json' });
                return response.end(JSON.stringify(valid ? { key: KEY, organization: { id: 'org-1', name: 'Acme Inc', slug: 'acme' } } : { error: 'invalid_grant' }));
            }
            if (url.pathname === '/api/keys/verify') {
                const valid = JSON.parse(body).key === KEY;
                response.writeHead(200, { 'content-type': 'application/json' });
                return response.end(JSON.stringify(valid ? { valid, organization: { id: 'org-1', name: 'Acme Inc', slug: 'acme' } } : { valid }));
            }
            if (url.pathname === '/elsewhere') site.redirected = true;
            response.writeHead(404);
            response.end();
        });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const browser = join(root, 'browser.mjs');
    writeFileSync(browser, `#!${process.execPath}
const authorize = new URL(process.argv[2]);
const callback = new URL(authorize.searchParams.get('redirect_uri'));
callback.searchParams.set('state', 'not-the-state');
callback.searchParams.set('code', 'stolen');
const stray = await fetch(callback);
const page = await (await fetch(authorize)).text();
await import('node:fs').then(({ writeFileSync }) => writeFileSync(${JSON.stringify(join(root, 'browser.json'))}, JSON.stringify({ stray: stray.status, page })));
`, { mode: 0o755 });
    const config = join(root, 'config');
    const url = `http://127.0.0.1:${server.address().port}`;
    const run = (args, env = {}) => promisify(execFile)(process.execPath, [LOGIN, '--url', url, ...args], {
        env: { ...process.env, BROWSER: browser, CLAUDECODE: '1', JOTSU_API_KEY: '', JOTSU_ORG: '', XDG_CONFIG_HOME: config, ...env },
    }).then(({ stdout, stderr }) => ({ code: 0, output: stdout + stderr }), (error) => ({ code: error.code, output: error.stdout + error.stderr }));
    const saved = () => JSON.parse(readFileSync(join(config, 'jotsu', 'credentials.json'), 'utf8'));
    // The browser runs apart from jotsu-login and may finish just after it: wait for what it saw.
    const browsed = async () => {
        const file = join(root, 'browser.json');
        for (let tries = 0; !existsSync(file) && tries < 100; tries += 1) await new Promise((resolve) => setTimeout(resolve, 20));
        const seen = JSON.parse(readFileSync(file, 'utf8'));
        rmSync(file);
        return seen;
    };
    return { browsed, config, run, saved, site, url };
}

test('approving in the browser saves the key under its organization without printing it', async (t) => {
    const f = await fixture(t);
    const result = await f.run(['--org', 'acme']);
    assert.equal(result.code, 0, result.output);
    assert.match(result.output, /Approve the sign-in in your browser\. If it doesn't open, visit:\n  http:\/\/127\.0\.0\.1:\d+\/cli\/authorize\?/);
    assert.match(result.output, /Saved the key for Acme Inc \(acme\) at http:\/\/127\.0\.0\.1:\d+ in /);
    for (const secret of [KEY, 'code-1', f.site.exchanges[0].code_verifier]) {
        assert.ok(!result.output.includes(secret), `no key, code or verifier in the output (${secret.slice(0, 6)}…)`);
    }
    assert.equal(f.site.exchanges.length, 1);
    assert.deepEqual(f.saved(), { [f.url]: { organizations: { acme: { apiKey: KEY } } } });

    const { redirect_uri: redirectUri, code_challenge: challenge, ...rest } = f.site.authorize;
    assert.match(redirectUri, /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    assert.match(challenge, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(rest.code_challenge_method, 'S256');
    assert.equal(rest.org, 'acme');
    assert.ok(rest.client_name.length <= 53 && rest.client_name.startsWith('Claude Code'), rest.client_name);
    assert.match(f.site.exchanges[0].code_verifier, /^[A-Za-z0-9_-]{43,128}$/);

    const browsed = await f.browsed();
    assert.equal(browsed.stray, 404, 'a callback with another state is ignored');
    assert.match(browsed.page, /Signed in to Jotsu/);
    assert.ok(!browsed.page.includes(KEY), 'the page never shows the key');
});

test('cancelling in the browser, or a refused exchange, saves nothing', async (t) => {
    const f = await fixture(t);
    f.site.answer = 'cancel';
    const cancelled = await f.run([]);
    assert.equal(cancelled.code, 2);
    assert.match(cancelled.output, /jotsu-login: The sign-in was cancelled in the browser; nothing was saved\./);
    assert.match((await f.browsed()).page, /Sign-in cancelled/);

    f.site.answer = 'approve';
    f.site.token = 'refuse';
    const refused = await f.run([]);
    assert.equal(refused.code, 2);
    assert.match(refused.output, /refused the sign-in \(invalid_grant: .*\); nothing was saved\. Run jotsu-login again to start over\./);
    assert.equal(f.site.exchanges.length, 1, 'a refused code is never retried');
    assert.match((await f.browsed()).page, /Sign-in failed/);
    for (const secret of ['code-1', f.site.exchanges[0].code_verifier]) assert.ok(!refused.output.includes(secret));
    assert.ok(!existsSync(join(f.config, 'jotsu', 'credentials.json')));
});

test('a rate-limited exchange says to wait, and a redirected one is not followed', async (t) => {
    const f = await fixture(t);
    f.site.token = 'limit';
    const limited = await f.run([]);
    assert.equal(limited.code, 2);
    assert.match(limited.output, /is limiting sign-ins right now; nothing was saved\. Wait a minute, then run jotsu-login again\./);
    await f.browsed();

    f.site.token = 'redirect';
    const redirected = await f.run([]);
    assert.equal(redirected.code, 2);
    assert.match(redirected.output, /did not complete the sign-in \(307\); nothing was saved\./);
    await f.browsed();
    assert.equal(f.site.redirected, false, 'the code and verifier never follow a redirect');
    assert.ok(!existsSync(join(f.config, 'jotsu', 'credentials.json')));
});

test('each platform\'s opener gets the whole address as one argument, without a shell', async () => {
    const { browserCommand } = await import('../lib/browser-login.mjs');
    const url = 'https://jotsu.com/cli/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A5000%2Fcallback&state=s&code_challenge=c&code_challenge_method=S256';
    assert.deepEqual(browserCommand(url, 'win32', {}), ['rundll32', ['url.dll,FileProtocolHandler', url]]);
    assert.deepEqual(browserCommand(url, 'darwin', {}), ['open', [url]]);
    assert.deepEqual(browserCommand(url, 'linux', {}), ['xdg-open', [url]]);
    for (const platform of ['win32', 'darwin', 'linux']) {
        assert.deepEqual(browserCommand(url, platform, { BROWSER: 'my-browser' }), ['my-browser', [url]], platform);
    }
});

test('--paste needs the person\'s own terminal', async (t) => {
    const f = await fixture(t);
    const result = await f.run(['--paste']);
    assert.equal(result.code, 2);
    assert.match(result.output, /Run jotsu-login --paste in your own terminal so the key is typed, not passed in\./);
    assert.equal(f.site.authorize, null, 'it never opens the browser');
});

test('without an approval it gives up after the timeout and closes its listener', async () => {
    const { browserLogin } = await import('../lib/browser-login.mjs');
    const previous = process.env.BROWSER;
    process.env.BROWSER = 'false';
    const lines = [];
    try {
        await assert.rejects(browserLogin('http://127.0.0.1:9', { log: (line) => lines.push(line), timeoutMs: 50 }),
            /No approval arrived within 0 minutes; nothing was saved\. Run jotsu-login again, or use jotsu-login --paste/);
    } finally { process.env.BROWSER = previous ?? ''; if (previous === undefined) delete process.env.BROWSER; }
    assert.match(lines[1], /Couldn't open a browser on this machine\. .*jotsu-login --paste in your own terminal/);
    const callback = new URL(new URL(lines[0].split('\n  ')[1]).searchParams.get('redirect_uri'));
    assert.equal(callback.href, `http://127.0.0.1:${callback.port}/callback`, 'the redirect_uri has exactly this form');
    await assert.rejects(fetch(callback), 'the listener is closed');
});

test('the listener exchanges only the first valid callback', async (t) => {
    const { browserLogin } = await import('../lib/browser-login.mjs');
    let exchanges = 0;
    let release;
    const token = createServer((request, response) => {
        exchanges += 1;
        // Hold the first exchange open so a second callback arrives while it runs.
        release = () => { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ key: KEY, organization: { name: 'Acme Inc', slug: 'acme' } })); };
    });
    await new Promise((resolve) => token.listen(0, '127.0.0.1', resolve));
    t.after(() => token.close());
    const previous = process.env.BROWSER;
    process.env.BROWSER = 'true';
    const lines = [];
    try {
        const login = browserLogin(`http://127.0.0.1:${token.address().port}`, { log: (line) => lines.push(line), timeoutMs: 5000 });
        await new Promise((resolve) => setTimeout(resolve, 50));
        const authorize = new URL(lines[0].split('\n  ')[1]);
        const callback = new URL(authorize.searchParams.get('redirect_uri'));
        callback.searchParams.set('state', authorize.searchParams.get('state'));
        callback.searchParams.set('code', 'code-1');
        const first = fetch(callback);
        while (!release) await new Promise((resolve) => setTimeout(resolve, 10));
        assert.equal((await fetch(callback)).status, 404, 'a second callback is refused');
        release();
        assert.equal((await first).status, 200);
        assert.deepEqual(await login, { apiKey: KEY, organization: { name: 'Acme Inc', slug: 'acme' } });
        assert.equal(exchanges, 1);
    } finally { process.env.BROWSER = previous ?? ''; if (previous === undefined) delete process.env.BROWSER; }
});

test('the code challenge matches RFC 7636\'s S256 test vector', async () => {
    const { codeChallenge } = await import('../lib/browser-login.mjs');
    assert.equal(codeChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

test('the key is named after the agent and the host, within Jotsu\'s 53 characters', async () => {
    const { clientName } = await import('../lib/browser-login.mjs');
    const long = 'build-agent-with-a-hostname-far-longer-than-anyone-would-pick';
    const claude = { CLAUDECODE: '1' };
    assert.deepEqual([clientName('matts-mbp.local', claude), clientName(long, claude), clientName('...', claude)],
        ['Claude Code on matts-mbp', `Claude Code on ${long.slice(0, 38)}`, 'Claude Code']);
    assert.equal(clientName(long, claude).length, 53);
    assert.deepEqual([clientName('matts-mbp', { CODEX_THREAD_ID: 'thread' }), clientName('matts-mbp', {})],
        ['Codex on matts-mbp', 'Jotsu plugin on matts-mbp']);
});
