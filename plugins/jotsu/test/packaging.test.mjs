import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..');

test('the plugin has no top-level bin/, which claude.ai refuses to install', () => {
    assert.ok(!existsSync(join(PLUGIN, 'bin')), 'keep commands in cli/');
});

test('every skill and agent says how to run the commands, and names only ones that exist', () => {
    const commands = readdirSync(join(PLUGIN, 'cli'));
    const files = [
        ...readdirSync(join(PLUGIN, 'skills')).map((name) => join('skills', name, 'SKILL.md')),
        ...readdirSync(join(PLUGIN, 'agents')).map((name) => join('agents', name)),
    ];
    for (const file of files) {
        const text = readFileSync(join(PLUGIN, file), 'utf8');
        assert.ok(text.includes('`node "${CLAUDE_PLUGIN_ROOT}/cli/<command>"`'), `${file} says how to run the commands`);
        assert.doesNotMatch(text, /^jotsu-/m, `${file} runs a command without its path`);
        for (const [, name] of text.matchAll(/\/cli\/(jotsu-[\w-]+)/g)) assert.ok(commands.includes(name), `${file} runs ${name}`);
    }
});

test('every skill starts by checking that it runs on the person\'s computer, in the same words', () => {
    const openings = readdirSync(join(PLUGIN, 'skills')).map((name) => {
        const text = readFileSync(join(PLUGIN, 'skills', name, 'SKILL.md'), 'utf8');
        const [, opening] = text.match(/^---\n[^]*?\n---\n\n# .+\n\n(\*\*Check where you are running first\.\*\*[^]*?)\n\n/) ?? [];
        assert.ok(opening, `${name} starts with the check`);
        return opening;
    });
    assert.equal(new Set(openings).size, 1);
});

test('commands that need the person\'s computer refuse a cloud session', () => {
    for (const command of ['jotsu-create-app', 'jotsu-import-app', 'jotsu-login', 'jotsu-secret', 'jotsu-template-update']) {
        const { status, stderr } = spawnSync(process.execPath, [join(PLUGIN, 'cli', command)], {
            encoding: 'utf8', env: { ...process.env, CLAUDE_CODE_REMOTE: 'true' }, timeout: 20_000,
        });
        assert.notEqual(status, 0, command);
        assert.match(stderr, new RegExp(`^${command}: The Jotsu plugin doesn't work in a cloud session`), command);
    }
});
