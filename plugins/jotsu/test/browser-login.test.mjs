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

const LOGIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'jotsu-login');
const KEY = 'jotsu_browser_key_456';

/**
 * A Jotsu site with the plugin's browser sign-in: GET /cli/authorize answers as the person would (`site.answer`:
 * approve or cancel), and POST /api/cli/token checks the code, redirect_uri and PKCE verifier as Jotsu does.
 * A fake browser ($BROWSER) opens the authorize address, first poking the callback with a wrong state.
 */
async function fixture(t) {
    const root = mkdtempSync(join(tmpdir(), 'jotsu-browser-'));
    t.after(() => rmSync(root, { force: true, recursive: true }));
    const site = { answer: 'approve', token: 'ok', authorize: null, exchanges: [] };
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
                const challenge = createHash('sha256').update(exchange.code_verifier).digest('base64url');
                const valid = site.token === 'ok' && exchange.code === 'code-1' && exchange.redirect_uri === site.authorize.redirect_uri
                    && challenge === site.authorize.code_challenge;
                response.writeHead(valid ? 200 : 400, { 'content-type': 'application/json' });
                return response.end(JSON.stringify(valid ? { key: KEY, organization: { id: 'org-1', name: 'Acme Inc', slug: 'acme' } } : { error: 'invalid_grant' }));
            }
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
        env: { ...process.env, BROWSER: browser, JOTSU_API_KEY: '', JOTSU_ORG: '', XDG_CONFIG_HOME: config, ...env },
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
    assert.ok(!result.output.includes(KEY), 'the key is never printed');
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
    assert.match(refused.output, /did not complete the sign-in \(400: invalid_grant\); nothing was saved\./);
    assert.match((await f.browsed()).page, /Sign-in failed/);
    assert.ok(!existsSync(join(f.config, 'jotsu', 'credentials.json')));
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
    process.env.BROWSER = 'true';
    const lines = [];
    try {
        await assert.rejects(browserLogin('http://127.0.0.1:9', { log: (line) => lines.push(line), timeoutMs: 50 }),
            /No approval arrived within 0 minutes; nothing was saved\. Run jotsu-login again, or use jotsu-login --paste/);
    } finally { process.env.BROWSER = previous ?? ''; if (previous === undefined) delete process.env.BROWSER; }
    const callback = new URL(new URL(lines[0].split('\n  ')[1]).searchParams.get('redirect_uri'));
    await assert.rejects(fetch(callback), 'the listener is closed');
});

test('the key is named after the host, within Jotsu\'s 53 characters', async () => {
    const { clientName } = await import('../lib/browser-login.mjs');
    const long = 'build-agent-with-a-hostname-far-longer-than-anyone-would-pick';
    assert.deepEqual([clientName('matts-mbp.local'), clientName(long), clientName('...')],
        ['Claude Code on matts-mbp', `Claude Code on ${long.slice(0, 38)}`, 'Claude Code']);
    assert.equal(clientName(long).length, 53);
});
