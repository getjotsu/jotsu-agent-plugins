import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..');
const BIN = join(PLUGIN, 'scripts', 'jotsu-mcp-headers');

function run(config, env = {}, cwd = config) {
    return promisify(execFile)(process.execPath, [BIN], { cwd, env: { ...process.env, JOTSU_API_KEY: '', JOTSU_ORG: '', JOTSU_URL: '', CLAUDE_CODE_MCP_SERVER_URL: '', XDG_CONFIG_HOME: config, ...env } })
        .then(({ stdout, stderr }) => ({ code: 0, stdout, stderr }), (error) => ({ code: error.code, stdout: error.stdout, stderr: error.stderr }));
}

async function saveKey(config, url, key, org = 'acme') {
    const { saveApiKey } = await import('../lib/jotsu-credentials.mjs');
    const previous = process.env.XDG_CONFIG_HOME;
    process.env.XDG_CONFIG_HOME = config;
    try { saveApiKey(url, org, key); } finally { process.env.XDG_CONFIG_HOME = previous; }
}

test('the headers helper sends the saved key for the site Claude Code dials, and only on stdout', async (t) => {
    const config = mkdtempSync(join(tmpdir(), 'jotsu-mcp-'));
    t.after(() => rmSync(config, { force: true, recursive: true }));
    await saveKey(config, 'https://jotsu.com', 'production-key');
    await saveKey(config, 'http://localhost:5959', 'local-key');

    const production = await run(config);
    assert.deepEqual([production.code, JSON.parse(production.stdout), production.stderr], [0, { 'x-api-key': 'production-key' }, '']);
    const local = await run(config, { CLAUDE_CODE_MCP_SERVER_URL: 'http://localhost:5959/mcp' });
    assert.deepEqual(JSON.parse(local.stdout), { 'x-api-key': 'local-key' });
});

test('without a saved key the helper fails with the jotsu-login command and prints no headers', async (t) => {
    const config = mkdtempSync(join(tmpdir(), 'jotsu-mcp-'));
    t.after(() => rmSync(config, { force: true, recursive: true }));
    const missing = await run(config, { CLAUDE_CODE_MCP_SERVER_URL: 'http://localhost:5959/mcp' });
    assert.equal(missing.code, 1);
    assert.equal(missing.stdout, '');
    assert.match(missing.stderr, /No Jotsu API key is saved for http:\/\/localhost:5959\. The person runs this in their own terminal:\n  '\/\S+node' '\/\S+\/bin\/jotsu-login' --url http:\/\/localhost:5959/);
});

test('with keys for several organizations the helper sends the one for the folder it runs in, or JOTSU_ORG\'s', async (t) => {
    const config = mkdtempSync(join(tmpdir(), 'jotsu-mcp-'));
    t.after(() => rmSync(config, { force: true, recursive: true }));
    await saveKey(config, 'https://jotsu.com', 'acme-key', 'acme');
    await saveKey(config, 'https://jotsu.com', 'beta-key', 'beta');
    mkdirSync(join(config, 'projects', 'beta', 'field-notes', 'src'), { recursive: true });

    const inApp = await run(config, {}, join(config, 'projects', 'beta', 'field-notes', 'src'));
    assert.deepEqual(JSON.parse(inApp.stdout), { 'x-api-key': 'beta-key' });
    const chosen = await run(config, { JOTSU_ORG: 'acme' }, join(config, 'projects', 'beta'));
    assert.deepEqual(JSON.parse(chosen.stdout), { 'x-api-key': 'acme-key' });

    const unclear = await run(config, {}, join(config, 'projects'));
    assert.equal(unclear.code, 1);
    assert.equal(unclear.stdout, '');
    assert.match(unclear.stderr, /Jotsu API keys are saved for several organizations at https:\/\/jotsu\.com \(acme, beta\)\. Work inside an organization's folder, pass --org <slug>, or set JOTSU_ORG\./);
    const unknown = await run(config, { JOTSU_ORG: 'gamma' });
    assert.match(unknown.stderr, /No Jotsu API key is saved for the organization gamma at https:\/\/jotsu\.com \(saved: acme, beta\)\./);
});

test('.mcp.json points Claude Code at the site JOTSU_URL names and uses the headers helper', () => {
    const config = JSON.parse(readFileSync(join(PLUGIN, '.mcp.json'), 'utf8'));
    assert.deepEqual(config.mcpServers.jotsu, {
        type: 'http', url: '${JOTSU_URL:-https://jotsu.com}/mcp', headersHelper: '${CLAUDE_PLUGIN_ROOT}/scripts/jotsu-mcp-headers',
    });
});
