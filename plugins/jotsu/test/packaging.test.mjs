import assert from 'node:assert/strict';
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
