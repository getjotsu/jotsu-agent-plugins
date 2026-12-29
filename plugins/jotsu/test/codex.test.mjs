import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (...path) => JSON.parse(readFileSync(join(PLUGIN, ...path), 'utf8'));
const codex = readJson('.codex-plugin', 'plugin.json');
const claude = readJson('.claude-plugin', 'plugin.json');
const marketplace = readJson('..', '..', '.claude-plugin', 'marketplace.json');
const server = readJson('.codex-plugin', 'mcp.json').mcpServers.jotsu;
/** Where Codex installs the plugin, under the person's home folder. */
const INSTALLED = join('.codex', 'plugins', 'cache', marketplace.name, codex.name, codex.version);

test('the Codex and Claude Code manifests describe the same plugin and version', () => {
    for (const field of ['name', 'version', 'description', 'license']) assert.equal(codex[field], claude[field], field);
    assert.equal(marketplace.plugins[0].description, codex.description);
    assert.equal(codex.interface.displayName, claude.displayName);
    for (const path of [codex.skills, codex.mcpServers, codex.interface.logo, codex.interface.composerIcon]) {
        assert.ok(existsSync(join(PLUGIN, path)), path);
    }
});

test('Codex\'s MCP file names the headers helper at this version\'s install path', () => {
    assert.deepEqual(server, {
        type: 'http', url: 'https://jotsu.com/mcp', http_headers_helper: `"$HOME/${INSTALLED}/scripts/jotsu-mcp-headers"`,
    });
});

test('Codex\'s headers helper command finds the key with only HOME and PATH, by the session\'s folder', async (t) => {
    const home = mkdtempSync(join(tmpdir(), 'jotsu codex-'));
    t.after(() => rmSync(home, { force: true, recursive: true }));
    mkdirSync(dirname(join(home, INSTALLED)), { recursive: true });
    symlinkSync(PLUGIN, join(home, INSTALLED));
    mkdirSync(join(home, '.config', 'jotsu'), { recursive: true });
    writeFileSync(join(home, '.config', 'jotsu', 'credentials.json'), JSON.stringify({
        'https://jotsu.com': { organizations: { acme: { apiKey: 'acme-key' }, beta: { apiKey: 'beta-key' } } },
    }));
    const app = join(home, 'projects', 'beta', 'field-notes');
    mkdirSync(app, { recursive: true });
    const env = { HOME: home, PATH: `${dirname(process.execPath)}:/usr/bin:/bin` };
    const { stdout } = await promisify(execFile)('sh', ['-c', server.http_headers_helper], { cwd: app, env });
    assert.deepEqual(JSON.parse(stdout), { 'x-api-key': 'beta-key' });
});

test('every skill sends Codex to its guide and names plugin files by paths both tools resolve', () => {
    for (const name of readdirSync(join(PLUGIN, 'skills'))) {
        const folder = join(PLUGIN, 'skills', name);
        const text = readFileSync(join(folder, 'SKILL.md'), 'utf8');
        // Codex doesn't expand the variable; its guide explains this one use.
        assert.doesNotMatch(text.replaceAll('node "${CLAUDE_PLUGIN_ROOT}/cli/', ''), /PLUGIN_ROOT/, name);
        assert.match(text, /^In Codex, read `\.\.\/\.\.\/reference\/codex\.md` before anything else here\./m, name);
        for (const [path] of text.matchAll(/\.\.\/\.\.\/[\w./-]*\w/g)) assert.ok(existsSync(join(folder, path)), `${name}: ${path}`);
    }
});

test('the Codex guide names every command in cli/', () => {
    const guide = readFileSync(join(PLUGIN, 'reference', 'codex.md'), 'utf8');
    for (const command of readdirSync(join(PLUGIN, 'cli'))) assert.ok(guide.includes(`\`${command}\``), command);
});

test('text for the person names the agent that ran the command', async () => {
    const { agentName } = await import('../lib/agent-name.mjs');
    assert.deepEqual([agentName({ CLAUDECODE: '1' }), agentName({ CODEX_THREAD_ID: 'thread' }), agentName({})],
        ['Claude Code', 'Codex', 'your coding agent']);
});
