import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import * as credentials from '../lib/jotsu-credentials.mjs';

/** A Jotsu site whose /api/keys/verify accepts the keys in `organizations` (key → organization row). */
async function site(t, organizations) {
    const server = createServer((request, response) => {
        let body = '';
        request.on('data', (chunk) => { body += chunk; });
        request.on('end', () => {
            const organization = organizations[JSON.parse(body).key];
            response.writeHead(200, { 'content-type': 'application/json' });
            response.end(JSON.stringify(organization ? { valid: true, error: null, organization } : { valid: false }));
        });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    return `http://127.0.0.1:${server.address().port}`;
}

/** Points the credentials file at a temporary folder for the test. */
function configHome(t) {
    const config = mkdtempSync(join(tmpdir(), 'jotsu-credentials-'));
    const previous = process.env.XDG_CONFIG_HOME;
    process.env.XDG_CONFIG_HOME = config;
    t.after(() => { process.env.XDG_CONFIG_HOME = previous; rmSync(config, { force: true, recursive: true }); });
    return config;
}

const NO_ENV = { JOTSU_API_KEY: '', JOTSU_ORG: '' };

test('keys are saved per organization, readable only by the person, and a new organization\'s key adds to them', (t) => {
    configHome(t);
    credentials.saveApiKey('https://jotsu.com', 'acme', 'acme-key');
    credentials.saveApiKey('https://jotsu.com', 'beta', 'beta-key');
    credentials.saveApiKey('https://jotsu.com', 'acme', 'acme-key-2');
    assert.deepEqual(JSON.parse(readFileSync(credentials.credentialsPath(), 'utf8')), {
        'https://jotsu.com': { organizations: { acme: { apiKey: 'acme-key-2' }, beta: { apiKey: 'beta-key' } } },
    });
    assert.equal(statSync(credentials.credentialsPath()).mode & 0o777, 0o600);
});

test('selects JOTSU_API_KEY, then the organization asked for, then the folder\'s, then the only one', (t) => {
    configHome(t);
    const url = 'https://jotsu.com';
    credentials.saveApiKey(url, 'acme', 'acme-key');
    assert.deepEqual(credentials.selectApiKey(url, { cwd: '/', environment: NO_ENV }), { apiKey: 'acme-key', org: 'acme' });
    credentials.saveApiKey(url, 'beta', 'beta-key');
    const select = (options, environment = NO_ENV) => credentials.selectApiKey(url, { cwd: '/', environment, ...options });
    assert.deepEqual(select({}, { ...NO_ENV, JOTSU_API_KEY: 'env-key' }), { apiKey: 'env-key', org: '' });
    assert.deepEqual(select({ org: 'beta', cwd: '/home/me/acme/app' }), { apiKey: 'beta-key', org: 'beta' });
    assert.deepEqual(select({}, { ...NO_ENV, JOTSU_ORG: 'beta' }), { apiKey: 'beta-key', org: 'beta' });
    assert.deepEqual(select({ cwd: '/home/me/acme/field-notes/src' }), { apiKey: 'acme-key', org: 'acme' });
    assert.deepEqual(select({ cwd: '/home/beta/projects/acme/app' }), { apiKey: 'acme-key', org: 'acme' }, 'the nearest folder wins');
    assert.throws(() => select({ cwd: '/home/me' }), /keys are saved for several organizations at https:\/\/jotsu\.com \(acme, beta\)\. Work inside an organization's folder, pass --org <slug>, or set JOTSU_ORG\./);
    assert.throws(() => select({ org: 'gamma' }), /No Jotsu API key is saved for the organization gamma at https:\/\/jotsu\.com \(saved: acme, beta\)\. Sign in to that organization through the browser with:\n  .*jotsu-login/);
});

test('a key saved before keys were per organization is still used, then moved under its organization\'s slug', async (t) => {
    const config = configHome(t);
    const url = await site(t, { 'old-key': { id: 'org-1', name: 'Acme Inc', slug: 'acme' }, 'beta-key': { id: 'org-2', name: 'Beta', slug: 'beta' } });
    mkdirSync(join(config, 'jotsu'), { recursive: true });
    writeFileSync(credentials.credentialsPath(), JSON.stringify({ [url]: { apiKey: 'old-key' }, 'https://other.example': { apiKey: 'other' } }));
    assert.deepEqual(credentials.selectApiKey(url, { cwd: '/', environment: NO_ENV }), { apiKey: 'old-key', org: '' });
    assert.throws(() => credentials.selectApiKey(url, { org: 'acme', environment: NO_ENV }), /No Jotsu API key is saved for the organization acme/,
        'an old key\'s organization is unknown until it is moved, so it is never used for one asked for by name');

    assert.equal(await credentials.moveLegacyKey(url), 'acme');
    credentials.saveApiKey(url, 'beta', 'beta-key');
    assert.deepEqual(JSON.parse(readFileSync(credentials.credentialsPath(), 'utf8')), {
        [url]: { organizations: { acme: { apiKey: 'old-key' }, beta: { apiKey: 'beta-key' } } },
        'https://other.example': { apiKey: 'other' },
    });
});

test('a saved old key the site no longer accepts is dropped, not moved', async (t) => {
    const config = configHome(t);
    const url = await site(t, {});
    mkdirSync(join(config, 'jotsu'), { recursive: true });
    writeFileSync(credentials.credentialsPath(), JSON.stringify({ [url]: { apiKey: 'revoked' } }));
    assert.equal(await credentials.moveLegacyKey(url), '');
    assert.deepEqual(JSON.parse(readFileSync(credentials.credentialsPath(), 'utf8')), { [url]: { organizations: {} } });
});

test('jotsu-login --check names the organization whose key it checked', async (t) => {
    configHome(t);
    const url = await site(t, { 'acme-key': { slug: 'acme' } });
    credentials.saveApiKey(url, 'acme', 'acme-key');
    credentials.saveApiKey(url, 'beta', 'revoked');
    assert.deepEqual(await credentials.checkLogin(url, { org: 'acme', environment: NO_ENV }),
        { ok: true, message: `A valid Jotsu API key for the organization acme is saved for ${url}.` });
    const revoked = await credentials.checkLogin(url, { org: 'beta', environment: NO_ENV });
    assert.equal(revoked.ok, false);
    assert.match(revoked.message, /no longer accepts the saved API key for beta\./);
    const unclear = await credentials.checkLogin(url, { cwd: '/', environment: NO_ENV });
    assert.equal(unclear.ok, false);
    assert.match(unclear.message, /several organizations/);
});

test('an organization slug is a folder name only when it is one name', () => {
    assert.deepEqual(['acme', 'acme-inc.2', '', '..', 'a/b', null].map(credentials.slugFolder), ['acme', 'acme-inc.2', '', '', '', '']);
});

test('the printed sign-in command runs in any Windows terminal, and is shell-quoted elsewhere', () => {
    const login = 'C:\\Users\\Ann O\'Neil\\jotsu\\cli\\jotsu-login';
    assert.equal(credentials.loginCommand('https://jotsu.com', 'win32', login), `node "${login}"`);
    assert.equal(credentials.loginCommand('http://localhost:5959', 'win32', login), `node "${login}" --url http://localhost:5959`);
    assert.equal(credentials.loginCommand('https://jotsu.com', 'darwin', "/Users/ann/o'neil/jotsu-login"),
        `'${process.execPath}' '/Users/ann/o'\\''neil/jotsu-login'`);
});
