import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..');
const BIN = join(PLUGIN, 'scripts', 'jotsu-mcp-headers');

function run(config, env = {}) {
    return promisify(execFile)(process.execPath, [BIN], { env: { ...process.env, JOTSU_API_KEY: '', JOTSU_URL: '', CLAUDE_CODE_MCP_SERVER_URL: '', XDG_CONFIG_HOME: config, ...env } })
        .then(({ stdout, stderr }) => ({ code: 0, stdout, stderr }), (error) => ({ code: error.code, stdout: error.stdout, stderr: error.stderr }));
}

async function saveKey(config, url, key) {
    const { saveApiKey } = await import('../lib/jotsu-credentials.mjs');
    const previous = process.env.XDG_CONFIG_HOME;
    process.env.XDG_CONFIG_HOME = config;
    try { saveApiKey(url, key); } finally { process.env.XDG_CONFIG_HOME = previous; }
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

test('.mcp.json points Claude Code at the site JOTSU_URL names and uses the headers helper', () => {
    const config = JSON.parse(readFileSync(join(PLUGIN, '.mcp.json'), 'utf8'));
    assert.deepEqual(config.mcpServers.jotsu, {
        type: 'http', url: '${JOTSU_URL:-https://jotsu.com}/mcp', headersHelper: '${CLAUDE_PLUGIN_ROOT}/scripts/jotsu-mcp-headers',
    });
});
