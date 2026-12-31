import assert from 'node:assert/strict';
import test from 'node:test';
import { requireSupportedPlatform } from '../lib/create-app.mjs';
import { npmCommand, unzipCommand } from '../lib/external-programs.mjs';

const NODE = 'C:\\Program Files\\nodejs\\node.exe';
const BESIDE_NODE = 'C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\';
const ON_PATH = 'D:\\tools & more\\node_modules\\npm\\bin\\';
/** A Windows machine that has only these files. */
const windows = (...files) => ({ platform: 'win32', node: NODE, path: 'C:\\Windows;;.;"D:\\tools & more"', exists: (file) => files.includes(file) });

test('macOS and Linux start npm, npx and unzip by name', () => {
    for (const platform of ['darwin', 'linux']) {
        const nowhere = { platform, exists: () => false };
        assert.deepEqual(npmCommand('npm', ['ci'], nowhere), ['npm', ['ci']]);
        assert.deepEqual(npmCommand('npx', ['--yes', 'x'], nowhere), ['npx', ['--yes', 'x']]);
        assert.deepEqual(unzipCommand('/tmp/a.zip', '/tmp/a', { platform }), ['unzip', ['-oq', '/tmp/a.zip', '-d', '/tmp/a']]);
    }
});

test('Windows runs npm\'s and npx\'s own scripts with node, passing arguments on as they are', () => {
    const args = ['run', 'a & calc.exe', '%PATH%', '"quoted" ^'];
    assert.deepEqual(npmCommand('npm', args, windows(`${BESIDE_NODE}npm-cli.js`)), [NODE, [`${BESIDE_NODE}npm-cli.js`, ...args]]);
    assert.deepEqual(npmCommand('npx', ['--yes'], windows(`${BESIDE_NODE}npx-cli.js`)), [NODE, [`${BESIDE_NODE}npx-cli.js`, '--yes']]);
});

test('Windows prefers the npm beside node, falls back to PATH, and never looks in the current folder', () => {
    assert.equal(npmCommand('npm', [], windows(`${BESIDE_NODE}npm-cli.js`, `${ON_PATH}npm-cli.js`))[1][0], `${BESIDE_NODE}npm-cli.js`);
    assert.equal(npmCommand('npm', [], windows(`${ON_PATH}npm-cli.js`))[1][0], `${ON_PATH}npm-cli.js`);
    assert.throws(() => npmCommand('npm', [], windows('node_modules\\npm\\bin\\npm-cli.js')),
        { message: `npm was not found beside ${NODE} or on PATH. Install Node.js with npm from https://nodejs.org, then try again.` });
});

test('Windows extracts archives with its own tar', () => {
    assert.deepEqual(unzipCommand('C:\\t\\a.zip', 'C:\\t\\a', { platform: 'win32', systemRoot: 'D:\\Windows' }),
        ['D:\\Windows\\System32\\tar.exe', ['-xf', 'C:\\t\\a.zip', '-C', 'C:\\t\\a']]);
    assert.equal(unzipCommand('a.zip', 'a', { platform: 'win32', systemRoot: '' })[0], 'C:\\Windows\\System32\\tar.exe');
});

test('creating an app stops on Windows while the published @jotsu/cli can\'t run there', () => {
    assert.throws(() => requireSupportedPlatform('win32'), /@jotsu\/cli@\^0\.3\.0, .* does not run on Windows yet\. .*nothing was created\./);
    for (const platform of ['darwin', 'linux']) requireSupportedPlatform(platform);
});
