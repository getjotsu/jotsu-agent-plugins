import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'jotsu-create-app');
const KEY = 'jotsu_test_key_123';

/** A Jotsu site that accepts KEY for POST /api/apps/local, and a create-app stand-in that records how it was run. */
async function fixture(t) {
    const root = mkdtempSync(join(tmpdir(), 'jotsu-create-'));
    t.after(() => rmSync(root, { force: true, recursive: true }));
    const requests = [];
    const server = createServer((request, response) => {
        let body = '';
        request.on('data', (chunk) => { body += chunk; });
        request.on('end', () => {
            requests.push({ method: request.method, path: request.url, key: request.headers['x-api-key'], body: body && JSON.parse(body) });
            const ok = request.headers['x-api-key'] === KEY && request.url === '/api/apps/local';
            response.writeHead(ok ? 201 : 400, { 'content-type': 'application/json' });
            response.end(JSON.stringify(ok ? { ok: true, status: 201, appId: 'app-1' } : { ok: false, error: 'Choose a known application template.' }));
        });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const cli = join(root, 'fake-create-app.mjs');
    writeFileSync(cli, `import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(join(root, 'setup.json'))}, JSON.stringify({ args: process.argv.slice(2), key: process.env.JOTSU_API_KEY }));
process.exit(process.env.FAKE_SETUP_EXIT ? Number(process.env.FAKE_SETUP_EXIT) : 0);\n`);
    const url = `http://127.0.0.1:${server.address().port}`;
    const config = join(root, 'config');
    const run = (args, env = {}) => promisify(execFile)(process.execPath, [BIN, '--url', url, ...args], {
        env: { ...process.env, JOTSU_API_KEY: '', XDG_CONFIG_HOME: config, JOTSU_CREATE_APP_CLI: cli, ...env },
    }).then(({ stdout, stderr }) => ({ code: 0, output: stdout + stderr }), (error) => ({ code: error.code, output: error.stdout + error.stderr }));
    const saveKey = async () => {
        const { saveApiKey } = await import('../lib/jotsu-credentials.mjs');
        const previous = process.env.XDG_CONFIG_HOME;
        process.env.XDG_CONFIG_HOME = config;
        try { saveApiKey(url, KEY); } finally { process.env.XDG_CONFIG_HOME = previous; }
    };
    const setup = () => JSON.parse(readFileSync(join(root, 'setup.json'), 'utf8'));
    return { config, requests, run, saveKey, setup, url };
}

test('creates the app with the saved key, then runs create-app for it without printing the key', async (t) => {
    const f = await fixture(t);
    await f.saveKey();
    assert.equal(statSync(join(f.config, 'jotsu', 'credentials.json')).mode & 0o777, 0o600);
    const result = await f.run(['--title', 'Field Notes', '--template', 'internal-app', '--dir', 'field-notes']);
    assert.equal(result.code, 0, result.output);
    assert.deepEqual(f.requests, [{ method: 'POST', path: '/api/apps/local', key: KEY, body: { templateId: 'internal-app', title: 'Field Notes' } }]);
    assert.deepEqual(f.setup(), { args: ['--url', f.url, '--app', 'app-1', '--no-dev', 'field-notes'], key: KEY });
    assert.match(result.output, /App ID: app-1/);
    assert.ok(!result.output.includes(KEY), 'the API key is never printed');
});

test('without a key it asks for jotsu-login and calls nothing', async (t) => {
    const f = await fixture(t);
    const result = await f.run(['--title', 'Field Notes', '--template', 'internal-app']);
    assert.equal(result.code, 1);
    assert.match(result.output, /run `jotsu-login --url http:\/\/127\.0\.0\.1:\d+` in their own terminal/);
    assert.deepEqual(f.requests, []);
});

test('relays a Jotsu rejection, and a failed setup names the app to set up again with --app', async (t) => {
    const f = await fixture(t);
    await f.saveKey();
    const rejected = await f.run(['--title', 'Field Notes', '--template', 'nope'], { JOTSU_API_KEY: 'wrong' });
    assert.equal(rejected.code, 1);
    assert.match(rejected.output, /Jotsu did not create the app \(400\): Choose a known application template\./);

    const failed = await f.run(['--title', 'Field Notes', '--template', 'internal-app'], { FAKE_SETUP_EXIT: '3' });
    assert.equal(failed.code, 1);
    assert.match(failed.output, /Local setup failed \(exit 3\)\. The Jotsu app app-1 exists; .* rerun with --app app-1\./);

    const again = await f.run(['--app', 'app-1']);
    assert.equal(again.code, 0, again.output);
    assert.equal(f.requests.length, 2, 'setting up an existing app creates nothing in Jotsu');
    assert.deepEqual(f.setup().args, ['--url', f.url, '--app', 'app-1', '--no-dev']);
});
