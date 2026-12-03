import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'jotsu-create-app');
const KEY = 'jotsu_test_key_123';

/**
 * A Jotsu site that accepts KEY for POST /api/apps/local and names its organization (`f.organization`) when verifying it,
 * and a `jotsu` CLI stand-in that records how and where it was run.
 */
async function fixture(t) {
    const root = mkdtempSync(join(tmpdir(), 'jotsu-create-'));
    t.after(() => rmSync(root, { force: true, recursive: true }));
    const requests = [];
    const organization = { id: 'org-1', name: 'Acme Inc', slug: 'acme' };
    const server = createServer((request, response) => {
        let body = '';
        request.on('data', (chunk) => { body += chunk; });
        request.on('end', () => {
            requests.push({ method: request.method, path: request.url, key: request.headers['x-api-key'], body: body && JSON.parse(body) });
            const parsed = body ? JSON.parse(body) : {};
            const [status, answer] = request.url === '/api/keys/verify' ? [200, parsed.key === KEY ? { valid: true, organization } : { valid: false }]
                : request.headers['x-api-key'] !== KEY ? [401, { error: 'Invalid API key.' }]
                    : parsed.templateId !== 'internal-app' ? [400, { ok: false, error: 'Choose a known application template.' }]
                        : [201, { ok: true, status: 201, appId: 'app-1' }];
            response.writeHead(status, { 'content-type': 'application/json' });
            response.end(JSON.stringify(answer));
        });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const cli = join(root, 'fake-jotsu-cli.mjs');
    // Like `jotsu clone`, it creates the folder it is given, or one named after the title ("field-notes") without one.
    writeFileSync(cli, `import { mkdirSync, writeFileSync } from 'node:fs';
const folder = process.argv.slice(2).find((arg, index, args) => index > 0 && !arg.startsWith('--') && !args[index - 1].startsWith('--'));
if (!process.env.FAKE_SETUP_EXIT) mkdirSync(folder ?? 'field-notes', { recursive: true });
writeFileSync(${JSON.stringify(join(root, 'setup.json'))}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), key: process.env.JOTSU_API_KEY }));
process.exit(process.env.FAKE_SETUP_EXIT ? Number(process.env.FAKE_SETUP_EXIT) : 0);\n`);
    const url = `http://127.0.0.1:${server.address().port}`;
    const config = join(root, 'config');
    const run = (args, env = {}, cwd = root) => promisify(execFile)(process.execPath, [BIN, '--url', url, ...args], {
        cwd,
        env: { ...process.env, JOTSU_API_KEY: '', JOTSU_ORG: '', XDG_CONFIG_HOME: config, JOTSU_CLI: cli, ...env },
    }).then(({ stdout, stderr }) => ({ code: 0, output: stdout + stderr }), (error) => ({ code: error.code, output: error.stdout + error.stderr }));
    const saveKey = async (org = 'acme', key = KEY) => {
        const { saveApiKey } = await import('../lib/jotsu-credentials.mjs');
        const previous = process.env.XDG_CONFIG_HOME;
        process.env.XDG_CONFIG_HOME = config;
        try { saveApiKey(url, org, key); } finally { process.env.XDG_CONFIG_HOME = previous; }
    };
    const setup = () => JSON.parse(readFileSync(join(root, 'setup.json'), 'utf8'));
    const created = () => requests.filter((request) => request.path === '/api/apps/local');
    return { config, created, organization, requests, root, run, saveKey, setup, url };
}

test('creates the app with the saved key, then runs `jotsu clone` for it without printing the key', async (t) => {
    const f = await fixture(t);
    await f.saveKey();
    assert.equal(statSync(join(f.config, 'jotsu', 'credentials.json')).mode & 0o777, 0o600);
    const result = await f.run(['--title', 'Field Notes', '--template', 'internal-app', '--dir', 'field-notes']);
    assert.equal(result.code, 0, result.output);
    assert.deepEqual(f.requests, [{ method: 'POST', path: '/api/apps/local', key: KEY, body: { templateId: 'internal-app', title: 'Field Notes' } }]);
    assert.deepEqual(f.setup(), { args: ['clone', '--url', f.url, '--app', 'app-1', '--no-dev', 'field-notes'], cwd: realpathSync(f.root), key: KEY });
    assert.match(result.output, /App ID: app-1/);
    assert.match(result.output, new RegExp(`Folder: ${join(realpathSync(f.root), 'field-notes').replaceAll('/', '\\/')}\\n`));
    assert.ok(!result.output.includes(KEY), 'the API key is never printed');
});

test('without a key it asks for jotsu-login and calls nothing', async (t) => {
    const f = await fixture(t);
    const result = await f.run(['--title', 'Field Notes', '--template', 'internal-app']);
    assert.equal(result.code, 1);
    assert.match(result.output, /The person runs this in their own terminal:\n  '\/\S+node' '\/\S+\/bin\/jotsu-login' --url http:\/\/127\.0\.0\.1:\d+/);
    assert.deepEqual(f.requests, []);
});

test('relays a Jotsu rejection, and a failed setup names the app to set up again with --app', async (t) => {
    const f = await fixture(t);
    await f.saveKey();
    const rejected = await f.run(['--title', 'Field Notes', '--template', 'nope']);
    assert.equal(rejected.code, 1);
    assert.match(rejected.output, /Jotsu did not create the app \(400\): Choose a known application template\./);

    const failed = await f.run(['--title', 'Field Notes', '--template', 'internal-app'], { FAKE_SETUP_EXIT: '3' });
    assert.equal(failed.code, 1);
    assert.match(failed.output, /Local setup failed \(exit 3\)\. The Jotsu app app-1 exists; .*\/acme\/field-notes\), then rerun with --app app-1 --dir acme\/field-notes\./);
    assert.deepEqual(f.setup().args, ['clone', '--url', f.url, '--app', 'app-1', '--no-dev', 'field-notes']);

    const again = await f.run(['--app', 'app-1']);
    assert.equal(again.code, 0, again.output);
    assert.equal(f.created().length, 2, 'setting up an existing app creates nothing in Jotsu');
    assert.deepEqual(f.setup().args, ['clone', '--url', f.url, '--app', 'app-1', '--no-dev']);
    assert.equal(f.setup().cwd, realpathSync(join(f.root, 'acme')), '`jotsu clone` names the app folder inside the organization\'s');
    assert.match(again.output, /Folder: \S+\/acme\/field-notes\n/, 'it reports the folder `jotsu clone` named');
});

test('jotsu-login --check reports a saved valid key without printing it', async (t) => {
    const f = await fixture(t);
    const LOGIN = join(dirname(BIN), 'jotsu-login');
    const check = () => promisify(execFile)(process.execPath, [LOGIN, '--check', '--url', f.url], { env: { ...process.env, JOTSU_API_KEY: '', JOTSU_ORG: '', XDG_CONFIG_HOME: f.config } })
        .then(({ stdout }) => ({ code: 0, output: stdout }), (error) => ({ code: error.code, output: error.stderr }));
    const missing = await check();
    assert.equal(missing.code, 1);
    assert.match(missing.output, /No Jotsu API key is saved for http:\/\/127\.0\.0\.1:\d+\. The person runs this in their own terminal:\n  '\/\S+node' '\/\S+\/bin\/jotsu-login' --url/);
    await f.saveKey();
    const saved = await check();
    assert.deepEqual([saved.code, saved.output.includes(KEY)], [0, false]);
    assert.match(saved.output, /A valid Jotsu API key for the organization acme is saved/);
});

test('without @jotsu/cli available it stops before creating anything in Jotsu', async (t) => {
    const f = await fixture(t);
    await f.saveKey();
    // A stub npm that finds no such package, ahead of the real one on PATH.
    const stubs = mkdtempSync(join(tmpdir(), 'jotsu-npm-'));
    t.after(() => rmSync(stubs, { force: true, recursive: true }));
    writeFileSync(join(stubs, 'npm'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const result = await f.run(['--title', 'Field Notes', '--template', 'internal-app'],
        { JOTSU_CLI: '', PATH: `${stubs}:${process.env.PATH}` });
    assert.equal(result.code, 1);
    assert.match(result.output, /@jotsu\/cli@\^0\.3\.0 could not be found or reached on npm\. Set JOTSU_CLI .*nothing was created\./);
    assert.deepEqual(f.created(), []);
});

test('a non-empty folder or missing local CLI stops before Jotsu creates anything; a failed setup names its folder', async (t) => {
    const f = await fixture(t);
    await f.saveKey();
    mkdirSync(join(f.root, 'acme', 'field-notes'), { recursive: true });
    writeFileSync(join(f.root, 'acme', 'field-notes', 'notes.txt'), 'kept');
    const occupied = await f.run(['--title', 'Field Notes', '--template', 'internal-app']);
    assert.equal(occupied.code, 1);
    assert.match(occupied.output, /\/acme\/field-notes already exists and is not an empty folder\. Choose another --dir; nothing was created\./);
    const missing = await f.run(['--title', 'Field Notes', '--template', 'internal-app', '--dir', 'elsewhere'],
        { JOTSU_CLI: join(f.root, 'missing.mjs') });
    assert.equal(missing.code, 1);
    assert.match(missing.output, /JOTSU_CLI does not exist: .*missing\.mjs\. Nothing was created\./);
    assert.deepEqual(f.created(), []);
    assert.equal(readFileSync(join(f.root, 'acme', 'field-notes', 'notes.txt'), 'utf8'), 'kept');

    const spaced = await f.run(['--title', 'Field Notes', '--template', 'internal-app', '--dir', "Bob's App"], { FAKE_SETUP_EXIT: '2' });
    assert.match(spaced.output, /rerun with --app app-1 --dir 'Bob'\\''s App'\./);
    const symbols = await f.run(['--title', '🚀', '--template', 'internal-app'], { FAKE_SETUP_EXIT: '2' });
    assert.match(symbols.output, /\/acme\/app-1\), then rerun with --app app-1 --dir acme\/app-1\./);
    assert.deepEqual(f.setup().args, ['clone', '--url', f.url, '--app', 'app-1', '--no-dev', 'app-1']);
});

test('without --dir the app goes under a folder named after its organization\'s slug', async (t) => {
    const f = await fixture(t);
    await f.saveKey();
    const result = await f.run(['--title', 'Field Notes', '--template', 'internal-app']);
    assert.equal(result.code, 0, result.output);
    assert.deepEqual(f.requests.map((request) => request.path), ['/api/keys/verify', '/api/apps/local']);
    assert.deepEqual(f.setup().args, ['clone', '--url', f.url, '--app', 'app-1', '--no-dev', 'field-notes']);
    assert.equal(f.setup().cwd, realpathSync(join(f.root, 'acme')));
});

test('run inside the organization\'s folder, it doesn\'t nest another one', async (t) => {
    const f = await fixture(t);
    await f.saveKey();
    mkdirSync(join(f.root, 'acme'));
    const result = await f.run(['--title', 'Field Notes', '--template', 'internal-app'], {}, join(f.root, 'acme'));
    assert.equal(result.code, 0, result.output);
    assert.equal(f.setup().cwd, realpathSync(join(f.root, 'acme')));
    assert.ok(!existsSync(join(f.root, 'acme', 'acme')));
});

test('with keys for several organizations it uses --org\'s, or the one whose folder it runs in, and asks otherwise', async (t) => {
    const f = await fixture(t);
    await f.saveKey('acme', KEY);
    await f.saveKey('beta', 'beta-key');
    const unclear = await f.run(['--title', 'Field Notes', '--template', 'internal-app']);
    assert.equal(unclear.code, 1);
    assert.match(unclear.output, /keys are saved for several organizations at .* \(acme, beta\)\. Work inside an organization's folder, pass --org <slug>, or set JOTSU_ORG\./);
    assert.deepEqual(f.requests, []);

    const chosen = await f.run(['--title', 'Field Notes', '--template', 'internal-app', '--org', 'acme']);
    assert.equal(chosen.code, 0, chosen.output);
    assert.equal(f.created()[0].key, KEY);
    assert.equal(f.setup().cwd, realpathSync(join(f.root, 'acme')));

    const inside = await f.run(['--title', 'Other', '--template', 'internal-app'], {}, join(f.root, 'acme'));
    assert.equal(inside.code, 0, inside.output);
    assert.deepEqual([f.created()[1].key, f.setup().cwd], [KEY, realpathSync(join(f.root, 'acme'))]);
});

test('a key Jotsu rejects, or an organization without a slug, stops before Jotsu creates anything', async (t) => {
    const f = await fixture(t);
    const rejected = await f.run(['--title', 'Field Notes', '--template', 'internal-app'], { JOTSU_API_KEY: 'wrong' });
    assert.equal(rejected.code, 1);
    assert.match(rejected.output, /did not accept the saved API key; nothing was created\. The person runs this in their own terminal:\n  .*jotsu-login/);
    assert.ok(!rejected.output.includes('wrong'), 'the key is never printed');

    await f.saveKey();
    f.organization.slug = null;
    const unnamed = await f.run(['--title', 'Field Notes', '--template', 'internal-app']);
    assert.equal(unnamed.code, 1);
    assert.match(unnamed.output, /did not give the API key's organization a slug to name its folder\. Pass --dir <folder>/);
    assert.deepEqual(f.created(), []);
});

test('reads a hidden line: backspace edits, enter ends, nothing is echoed', async () => {
    const { readHiddenLine } = await import('../lib/jotsu-credentials.mjs');
    const { PassThrough } = await import('node:stream');
    const stdin = Object.assign(new PassThrough(), { setRawMode() {} });
    const line = readHiddenLine(stdin);
    stdin.write('abx\u007fc\r');
    assert.equal(await line, 'abc');
});
