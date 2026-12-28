import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { parseRepository } from '../lib/import-app.mjs';
import { readEnvFile } from '../lib/review-session.mjs';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'jotsu-import-app');
const KEY = 'jotsu_test_key_123';
const SECRET_VALUE = 'never-shown-value';

/**
 * A Jotsu site with the app app-1, a Git repository of that app (`files` changes what it commits), and stand-ins for
 * npm (records its arguments; fails for FAKE_NPM_FAIL) and gh (signed out unless FAKE_GH names a repository to clone).
 */
async function fixture(t, { files = {}, vars = {} } = {}) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'jotsu-import-')));
    t.after(() => rmSync(root, { force: true, recursive: true }));
    const requests = [];
    const server = createServer((request, response) => {
        let body = '';
        request.on('data', (chunk) => { body += chunk; });
        request.on('end', () => {
            requests.push({ method: request.method, path: request.url });
            const authorized = request.headers['x-api-key'] === KEY;
            const [status, answer] = request.url === '/api/keys/verify'
                ? [200, JSON.parse(body).key === KEY ? { valid: true, organization: { name: 'Acme Inc', slug: 'acme' } } : { valid: false }]
                : !authorized ? [401, {}]
                    : request.url === '/api/apps/app-1' ? [200, { success: true, data: { id: 'app-1', title: 'Field "Notes"' } }]
                        : request.url === '/api/apps/app-1/environment-variables' ? [200, { variables: [
                            { name: 'APP_ID', isSecret: false, value: 'app-1' },
                            { name: 'JWT_SECRET', isSecret: true, value: null },
                            { name: 'JOTSU_DESIGN', isSecret: false, value: 'calm' },
                            { name: 'STRIPE_SECRET_KEY', isSecret: true, value: null },
                            { name: 'SUPPORT_EMAIL', isSecret: false, value: SECRET_VALUE },
                        ] }] : [404, { success: false }];
            response.writeHead(status, { 'content-type': 'application/json' });
            response.end(JSON.stringify(answer));
        });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const url = `http://127.0.0.1:${server.address().port}`;

    const source = join(root, 'remotes', 'field-notes');
    mkdirSync(source, { recursive: true });
    const committed = {
        '.gitignore': '.env\n.dev.vars*\n',
        'package.json': '{}\n',
        'package-lock.json': '{}\n',
        'wrangler.jsonc': `// The app\n${JSON.stringify({ vars: { APP_ID: 'app-1', JOTSU_URL: url, ...vars } })}\n`,
        ...files,
    };
    for (const [name, content] of Object.entries(committed)) if (content !== null) writeFileSync(join(source, name), content);
    const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@jotsu.test', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
    git(source, 'init', '-q', '-b', 'main');
    git(source, 'add', '-Af');
    git(source, 'commit', '-qm', 'The app');

    const stubs = join(root, 'stubs');
    mkdirSync(stubs);
    const npmLog = join(root, 'npm.log');
    writeFileSync(join(stubs, 'npm'), `#!/bin/sh\necho "$*" >> '${npmLog}'\n[ "$*" != "$FAKE_NPM_FAIL" ]\n`, { mode: 0o755 });
    writeFileSync(join(stubs, 'gh'), `#!/bin/sh\n[ -n "$FAKE_GH" ] || exit 1\n[ "$1" = auth ] && exit 0\n[ "$1 $2 $3" = "repo clone $FAKE_GH" ] || { echo 'Could not resolve to a Repository' >&2; exit 1; }\nexec git clone -q '${source}' "$4"\n`, { mode: 0o755 });

    const work = join(root, 'work');
    mkdirSync(work);
    const import_ = (args, env = {}, cwd = work) => promisify(execFile)(process.execPath, [BIN, ...args], {
        cwd,
        env: { ...process.env, PATH: `${stubs}:${process.env.PATH}`, JOTSU_API_KEY: KEY, JOTSU_ORG: '', JOTSU_URL: url, XDG_CONFIG_HOME: join(root, 'config'), FAKE_GH: '', FAKE_NPM_FAIL: '', ...env },
    }).then(({ stdout, stderr }) => ({ code: 0, output: stdout + stderr }), (error) => ({ code: error.code, output: error.stdout + error.stderr }));
    const npm = () => (existsSync(npmLog) ? readFileSync(npmLog, 'utf8').trim().split('\n') : []);
    return { git, import: import_, npm, requests, source, url, work };
}

test('clones the app, connects it to Jotsu and sets it up without changing committed files', async (t) => {
    const f = await fixture(t);
    const result = await f.import([f.source]);
    assert.equal(result.code, 0, result.output);
    const folder = join(f.work, 'acme', 'field-notes');
    assert.match(result.output, /App: Field "Notes"\nApp ID: app-1\n/);
    assert.ok(result.output.includes(`Folder: ${folder}\nBranch: main\n`), result.output);
    assert.match(result.output, /Secrets to set for local use: STRIPE_SECRET_KEY\n/);
    assert.match(result.output, /Plain variables Jotsu has that \.dev\.vars doesn't: SUPPORT_EMAIL\n/);
    assert.ok(!result.output.includes(KEY) && !result.output.includes(SECRET_VALUE), 'neither the key nor a value is printed');

    const env = readEnvFile(join(folder, '.env'));
    const devVars = readEnvFile(join(folder, '.dev.vars'));
    assert.equal(env.JOTSU_API_KEY, KEY);
    assert.match(env.JWT_SECRET, /^[0-9a-f]{32}$/);
    assert.deepEqual(devVars, { ENVIRONMENT: 'development', APP_ID: 'app-1', JWT_SECRET: env.JWT_SECRET, JOTSU_API_KEY: KEY, APP_NAME: "'Field \"Notes\"'", JOTSU_DESIGN: 'calm' });
    for (const name of ['.env', '.dev.vars']) assert.equal(statSync(join(folder, name)).mode & 0o777, 0o600);

    assert.deepEqual(f.npm(), ['ci', 'run db:migrate:local', 'run typecheck', 'run build']);
    assert.equal(f.git(folder, 'status', '--porcelain'), '');
    assert.equal(f.git(folder, 'rev-parse', 'HEAD'), f.git(f.source, 'rev-parse', 'HEAD'));
    assert.deepEqual(readdirSync(join(f.work, 'acme')), ['field-notes'], 'no temporary folder is left');
    assert.ok(f.requests.every(({ method, path }) => method === 'GET' || path === '/api/keys/verify'), 'nothing changes in Jotsu');
});

test('clones owner/name with a signed-in gh, and says how to get access when it cannot', async (t) => {
    const f = await fixture(t);
    const result = await f.import(['acme-gh/field-notes'], { FAKE_GH: 'acme-gh/field-notes' });
    assert.equal(result.code, 0, result.output);
    assert.ok(existsSync(join(f.work, 'acme', 'field-notes', '.dev.vars')));

    const hidden = await f.import(['acme-gh/private'], { FAKE_GH: 'acme-gh/field-notes' });
    assert.equal(hidden.code, 1);
    assert.match(hidden.output, /Couldn't clone acme-gh\/private: Could not resolve to a Repository\nCheck the name, and that this machine's GitHub account can open https:\/\/github\.com\/acme-gh\/private\./);
});

test('--branch and --dir choose the branch and folder; run in the organization folder it adds no other', async (t) => {
    const f = await fixture(t);
    f.git(f.source, 'branch', 'next');
    const chosen = await f.import([f.source, '--branch', 'next', '--dir', 'elsewhere']);
    assert.equal(chosen.code, 0, chosen.output);
    assert.ok(chosen.output.includes(`Folder: ${join(f.work, 'elsewhere')}\nBranch: next\n`), chosen.output);

    mkdirSync(join(f.work, 'acme'));
    const inside = await f.import([f.source], {}, join(f.work, 'acme'));
    assert.ok(inside.output.includes(`Folder: ${join(f.work, 'acme', 'field-notes')}\n`), inside.output);
});

test('ignores the local files itself when the repository does not', async (t) => {
    const f = await fixture(t, { files: { '.gitignore': 'node_modules\n' } });
    const result = await f.import([f.source]);
    assert.equal(result.code, 0, result.output);
    assert.equal(f.git(join(f.work, 'acme', 'field-notes'), 'status', '--porcelain'), '');
});

for (const [name, options, message] of [
    ['a repository that is not a Jotsu app', { files: { 'wrangler.jsonc': null } }, /no wrangler\.jsonc in its top folder, so it is not a Jotsu app/],
    ['an app with no APP_ID', { vars: { APP_ID: undefined } }, /has no APP_ID, so it is not connected to a Jotsu app/],
    ['an app of another organization', { vars: { APP_ID: 'app-2' } }, /The organization acme has no app app-2: .* pass --org <slug>/],
    ['an app of a site the person did not name', { vars: { JOTSU_URL: 'https://jotsu.example' } }, /belongs to the Jotsu site https:\/\/jotsu\.example, not http:\/\/127\.0\.0\.1:\d+\. If that is right, run this again with --url/],
    ['a repository with .env committed', { files: { '.env': `OLD=${SECRET_VALUE}\n` } }, /The repository has \.env committed\. Importing would write your Jotsu API key into it/],
]) {
    test(`refuses ${name}, leaving nothing behind`, async (t) => {
        const f = await fixture(t, options);
        const result = await f.import([f.source]);
        assert.equal(result.code, 1, result.output);
        assert.match(result.output, message);
        assert.ok(!result.output.includes(SECRET_VALUE));
        assert.deepEqual(readdirSync(f.work), []);
        assert.deepEqual(f.npm(), [], 'none of the repository\'s code runs');
    });
}

test('refuses a folder with files and a key Jotsu does not accept, before cloning', async (t) => {
    const f = await fixture(t);
    mkdirSync(join(f.work, 'acme', 'field-notes'), { recursive: true });
    writeFileSync(join(f.work, 'acme', 'field-notes', 'notes.txt'), 'kept');
    const occupied = await f.import([f.source]);
    assert.equal(occupied.code, 1);
    assert.match(occupied.output, /\/acme\/field-notes already exists and is not an empty folder\. Choose another with --dir/);
    assert.equal(readFileSync(join(f.work, 'acme', 'field-notes', 'notes.txt'), 'utf8'), 'kept');

    const refused = await f.import([f.source, '--dir', 'other'], { JOTSU_API_KEY: 'wrong' });
    assert.equal(refused.code, 1);
    assert.match(refused.output, /did not accept the saved API key; nothing was cloned\. Sign in through the browser/);
    assert.ok(!existsSync(join(f.work, 'other')));
});

test('a failed setup step keeps the connected app and names the commands left to run', async (t) => {
    const f = await fixture(t);
    const result = await f.import([f.source], { FAKE_NPM_FAIL: 'run typecheck' });
    assert.equal(result.code, 1);
    assert.match(result.output, /npm run typecheck failed\. The app is cloned and connected at .*\/acme\/field-notes; don't import it again\. .*\n  npm run typecheck && npm run build\n/);
    assert.ok(existsSync(join(f.work, 'acme', 'field-notes', '.dev.vars')));
});

test('reads repository names and addresses, refusing ones that hold a token or run a command', () => {
    for (const address of ['acme/notes', 'https://github.com/acme/notes', 'https://github.com/acme/notes.git', 'https://www.github.com/acme/notes/']) {
        assert.deepEqual(parseRepository(address), { github: 'acme/notes', name: 'notes' }, address);
    }
    assert.deepEqual(parseRepository('git@github.com:acme/notes.git'), { url: 'git@github.com:acme/notes.git', name: 'notes' });
    assert.deepEqual(parseRepository('ssh://git@git.acme.test/team/notes'), { url: 'ssh://git@git.acme.test/team/notes', name: 'notes' });
    for (const address of ['https://ghp_token@github.com/acme/notes', 'https://me:ghp_token@github.com/acme/notes']) {
        assert.throws(() => parseRepository(address), (error) => /contains a user name, password or token/.test(error.message) && !error.message.includes('ghp_token'));
    }
    for (const address of ['--upload-pack=x', 'ext::sh -c x', '..']) assert.throws(() => parseRepository(address), /not a repository address/);
    assert.throws(() => parseRepository(''), /Name the repository/);
});
