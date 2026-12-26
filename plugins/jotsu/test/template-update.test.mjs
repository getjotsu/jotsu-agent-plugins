import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { parseJsonc } from '../lib/template-update.mjs';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'jotsu-template-update');
const KEY = 'jotsu_test_key_123';
const LINES = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const page = (changes = {}) => `${LINES.map((line) => changes[line] ?? line).join('\n')}\n`;

/** The template as published: bindings are placeholders and the name is the template's own. */
const TEMPLATE = {
    'wrangler.jsonc': '{\n    // Bindings\n    "name": "app",\n    "vars": { "JOTSU_URL": "https://jotsu.com", },\n    "d1_databases": [{ "binding": "DATABASE", "database_id": "placeholder" }],\n    /* removed by setup */ "workflows": []\n}\n',
    'lib/config.ts': "export const config = {\n    appName: {\n        value: 'Internal app',\n    },\n};\n",
    '.gitignore': '.dev.vars\n',
    'app/page.tsx': page(),
    'app/old.tsx': 'old\n',
    'migrations/001_base.sql': 'CREATE TABLE base (id TEXT);\n',
};

function write(folder, files) {
    for (const [path, content] of Object.entries(files)) {
        mkdirSync(dirname(join(folder, path)), { recursive: true });
        writeFileSync(join(folder, path), content);
    }
}

/** An app set up from TEMPLATE as `jotsu clone` does, and a Jotsu site that serves whatever `publish` last set. */
async function fixture(t) {
    const root = mkdtempSync(join(tmpdir(), 'jotsu-update-'));
    t.after(() => rmSync(root, { force: true, recursive: true }));
    const site = { archive: null, requests: [] };
    const server = createServer((request, response) => {
        site.requests.push(request.url);
        if (request.headers['x-api-key'] !== KEY) { response.writeHead(401); return response.end(); }
        if (request.url !== '/api/apps/app-1/template') { response.writeHead(404); return response.end(); }
        response.writeHead(200, { 'content-disposition': 'attachment; filename="internal-app.zip"' });
        response.end(site.archive);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const url = `http://127.0.0.1:${server.address().port}`;

    let published = 0;
    const publish = (files) => {
        const folder = join(root, `template-${published += 1}`);
        write(folder, files);
        execFileSync('zip', ['-qr', `${folder}.zip`, '.'], { cwd: folder });
        site.archive = readFileSync(`${folder}.zip`);
    };

    const app = join(root, 'app');
    const env = { ...process.env, JOTSU_API_KEY: KEY, JOTSU_ORG: '', JOTSU_URL: '', XDG_CONFIG_HOME: join(root, 'config'), GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null',
        GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.test', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.test' };
    const git = (...args) => execFileSync('git', args, { cwd: app, encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    const commit = (message, files = {}) => { write(app, files); git('add', '-A'); git('commit', '-qm', message); return git('rev-parse', 'HEAD'); };
    mkdirSync(app);
    git('init', '-q', '-b', 'main');
    const wrangler = { name: 'app', vars: { JOTSU_URL: url, APP_ID: 'app-1' }, d1_databases: [{ binding: 'DATABASE', database_id: 'd1-dev' }],
        kv_namespaces: [{ binding: 'KV', id: 'kv-dev' }], r2_buckets: [{ binding: 'BUCKET', bucket_name: 'r2-dev' }] };
    const first = commit('Initial commit', { ...TEMPLATE, 'wrangler.jsonc': `${JSON.stringify(wrangler, null, 4)}\n`,
        'lib/config.ts': TEMPLATE['lib/config.ts'].replace("'Internal app'", () => '"Bob\'s $& Notes"') });

    const run = (args = [], environment = {}, cwd = app) => promisify(execFile)(process.execPath, [BIN, ...args], { cwd, env: { ...env, ...environment } })
        .then(({ stdout, stderr }) => ({ code: 0, output: stdout + stderr }), (error) => ({ code: error.code, output: error.stdout + error.stderr }));
    const prepared = (output) => /^Update commit: ([0-9a-f]{40})$/m.exec(output)?.[1];
    return { app, commit, first, git, prepared, publish, root, run, site };
}

test('reads JSON with comments and trailing commas without touching strings', () => {
    assert.deepEqual(parseJsonc('{ // note\n "url": "https://a.test/*x*/", "list": [1, 2,], /* gone */ "text": "a, }\\" // b", }'),
        { url: 'https://a.test/*x*/', list: [1, 2], text: 'a, }" // b' });
});

test('an app on the latest template is up to date, its own name and bindings not counting as changes', async (t) => {
    const f = await fixture(t);
    f.publish(TEMPLATE);
    f.commit('Own work', { 'app/own.tsx': 'mine\n' });
    const result = await f.run();
    assert.equal(result.code, 0, result.output);
    assert.match(result.output, /already has the latest internal-app template/);
    assert.throws(() => f.git('rev-parse', '--verify', 'refs/jotsu/template'));
});

test('prepares a commit that merges the template and keeps the app\'s changes, without touching the app', async (t) => {
    const f = await fixture(t);
    const head = f.commit('Own work', { 'app/own.tsx': 'mine\n', 'app/page.tsx': page({ one: 'my one' }), 'migrations/002_own.sql': 'CREATE TABLE own (id TEXT);\n' });
    const { 'app/old.tsx': _removed, ...kept } = TEMPLATE;
    f.publish({ ...kept, 'app/page.tsx': page({ nine: 'new nine' }), 'app/new.tsx': 'new\n', 'migrations/002_more.sql': 'CREATE TABLE more (id TEXT);\n' });
    const result = await f.run();
    assert.equal(result.code, 0, result.output);
    assert.ok(!result.output.includes(KEY));
    assert.match(result.output, /Files: 2 added, 1 changed, 1 removed/);
    assert.match(result.output, /merged automatically \(review these\):\n {2}app\/page\.tsx\n/);
    assert.match(result.output, /New migrations:\n {2}migrations\/002_more\.sql\n/);
    assert.doesNotMatch(result.output, /Conflicts to resolve|EXISTING MIGRATIONS/);
    assert.deepEqual([f.git('rev-parse', 'HEAD'), f.git('status', '--porcelain'), f.git('branch', '--format=%(refname:short)')], [head, '', 'main']);

    const again = await f.run();
    assert.equal(f.prepared(again.output), f.prepared(result.output));

    f.git('merge', '-q', '--no-ff', '-m', 'Update', f.prepared(result.output));
    assert.equal(readFileSync(join(f.app, 'app/page.tsx'), 'utf8'), page({ one: 'my one', nine: 'new nine' }));
    assert.equal(readFileSync(join(f.app, 'app/own.tsx'), 'utf8'), 'mine\n');
    assert.ok(!existsSync(join(f.app, 'app/old.tsx')));
    assert.match(readFileSync(join(f.app, 'lib/config.ts'), 'utf8'), /value: "Bob's \$& Notes"/);
    assert.equal(JSON.parse(readFileSync(join(f.app, 'wrangler.jsonc'), 'utf8')).d1_databases[0].database_id, 'd1-dev');
});

test('reports conflicts and changed migrations', async (t) => {
    const f = await fixture(t);
    f.commit('Own work', { 'app/page.tsx': page({ five: 'my five' }) });
    f.publish({ ...TEMPLATE, 'app/page.tsx': page({ five: 'new five' }), 'migrations/001_base.sql': 'CREATE TABLE base (id TEXT, name TEXT);\n' });
    const { code, output } = await f.run();
    assert.equal(code, 0, output);
    assert.match(output, /Conflicts to resolve:\n {2}app\/page\.tsx\n/);
    assert.doesNotMatch(output, /merged automatically/);
    assert.match(output, /EXISTING MIGRATIONS THE TEMPLATE CHANGED OR REMOVED .*:\n {2}migrations\/001_base\.sql\n/);
});

test('the next update starts from the last one, so a resolved conflict does not come back', async (t) => {
    const f = await fixture(t);
    f.commit('Own work', { 'app/page.tsx': page({ five: 'my five' }) });
    const second = { ...TEMPLATE, 'app/page.tsx': page({ five: 'new five' }) };
    f.publish(second);
    const update = f.prepared((await f.run()).output);
    f.git('merge', '-q', '--no-ff', '-s', 'ours', '-m', 'Update, keeping my five', update);
    assert.match((await f.run()).output, /already has the latest internal-app template/);

    f.publish({ ...second, 'app/new.tsx': 'new\n' });
    const { output } = await f.run();
    assert.match(output, new RegExp(`From: ${update.slice(0, 12)} \\(the last template update\\)`));
    assert.match(output, /Files: 1 added, 0 changed, 0 removed/);
    assert.doesNotMatch(output, /Conflicts to resolve/);
});

test('--base compares from a template version brought in by hand', async (t) => {
    const f = await fixture(t);
    const byHand = f.commit('Update to the template by hand', { 'app/new.tsx': 'new\n' });
    f.publish({ ...TEMPLATE, 'app/new.tsx': 'new\n' });
    assert.match((await f.run()).output, /Files: 1 added/);
    assert.match((await f.run(['--base', byHand])).output, /already has the latest/);
    const unknown = await f.run(['--base', 'nope']);
    assert.deepEqual([unknown.code, /--base nope is not a commit/.test(unknown.output)], [1, true]);
});

test('refuses, before downloading, an app that is not ready', async (t) => {
    const f = await fixture(t);
    f.publish(TEMPLATE);
    const refused = async (pattern, ...args) => {
        const result = await f.run(...args);
        assert.equal(result.code, 1, result.output);
        assert.match(result.output, pattern);
    };
    await refused(/not the top folder of a git repository/, [], {}, join(f.app, 'app'));
    await refused(/No Jotsu API key is saved/, [], { JOTSU_API_KEY: '' });
    write(f.app, { 'app/own.tsx': 'unfinished\n' });
    await refused(/uncommitted changes/);
    assert.deepEqual(f.site.requests, []);
    f.commit('Own work');
    await refused(/refused the saved API key \(401\)/, [], { JOTSU_API_KEY: 'wrong' });
});
