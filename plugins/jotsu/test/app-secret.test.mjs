import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PassThrough } from 'node:stream';
import { collectInTerminal, formatEnvValue, secretName, setDevVar } from '../lib/app-secret.mjs';
import { readEnvFile } from '../lib/review-session.mjs';

const SECRET = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'jotsu-secret');
const KEY = 'jotsu_secret_test_key';
const DEV = 'sk_test_dev_value_123';
const PROD = 'sk_live_prod_value_456';
const DEV_VARS = 'ENVIRONMENT=development\nAPP_ID="app-1"\nJWT_SECRET="local-jwt"\nJOTSU_API_KEY="key"\n';

/**
 * An app folder, a Jotsu site that serves the app's environment variables (GET and PUT, checking the API key and
 * version as Jotsu does), and a fake browser ($BROWSER) that fills the form with `form` (JSON in JOTSU_TEST_FORM).
 */
async function fixture(t, { variables = [], redeploysProduction = false } = {}) {
    const root = mkdtempSync(join(tmpdir(), 'jotsu-secret-'));
    t.after(() => rmSync(root, { force: true, recursive: true }));
    const app = join(root, 'app');
    await import('node:fs').then(({ mkdirSync }) => mkdirSync(app));
    writeFileSync(join(app, '.dev.vars'), DEV_VARS, { mode: 0o600 });
    const site = { version: 3, puts: [], lists: 0, stale: false, variables, redeploysProduction };
    const server = createServer((request, response) => {
        let body = '';
        request.on('data', (chunk) => { body += chunk; });
        request.on('end', () => {
            const json = (status, value) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(value)); };
            if (request.headers['x-api-key'] !== KEY) return json(401, { error: { message: 'Unauthorized' } });
            if (request.url !== '/api/apps/app-1/environment-variables') return json(404, { error: { message: 'App not found.' } });
            if (request.method === 'GET') {
                site.lists += 1;
                return json(200, { success: true, variables: site.variables, version: site.version, redeploysProduction: site.redeploysProduction });
            }
            const change = JSON.parse(body);
            site.puts.push(change);
            if (site.stale || change.expectedVersion !== site.version) return json(409, { error: { code: 'environment_setting_stale', message: 'changed' } });
            site.version += 1;
            return json(200, { success: true, version: site.version, variable: { name: change.name, isSecret: true } });
        });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const url = `http://127.0.0.1:${server.address().port}`;
    const browser = join(root, 'browser.mjs');
    writeFileSync(browser, `#!${process.execPath}
import { writeFileSync } from 'node:fs';
const address = new URL(process.argv[2]);
const seen = {};
seen.wrongPath = (await fetch(new URL('/elsewhere', address))).status;
const formResponse = await fetch(address);
seen.referrerPolicy = formResponse.headers.get('referrer-policy');
seen.form = await formResponse.text();
seen.crossSite = (await fetch(address, { method: 'POST', headers: { origin: 'https://evil.test', 'content-type': 'application/x-www-form-urlencoded' }, body: 'action=save' })).status;
const pages = [];
for (const form of JSON.parse(process.env.JOTSU_TEST_FORM)) {
    const response = await fetch(address, { method: 'POST', headers: { origin: address.origin, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form) });
    pages.push({ status: response.status, text: await response.text() });
}
seen.pages = pages;
writeFileSync(${JSON.stringify(join(root, 'browser.json'))}, JSON.stringify(seen));
`, { mode: 0o755 });
    const run = (args, forms = []) => promisify(execFile)(process.execPath, [SECRET, '--url', url, ...args], {
        cwd: app,
        env: { ...process.env, BROWSER: browser, JOTSU_API_KEY: KEY, JOTSU_ORG: '', JOTSU_TEST_FORM: JSON.stringify(forms) },
    }).then(({ stdout, stderr }) => ({ code: 0, output: stdout + stderr }), (error) => ({ code: error.code, output: error.stdout + error.stderr }));
    const browsed = async () => {
        const file = join(root, 'browser.json');
        for (let tries = 0; !existsSync(file) && tries < 100; tries += 1) await new Promise((resolve) => setTimeout(resolve, 20));
        const seen = JSON.parse(readFileSync(file, 'utf8'));
        rmSync(file);
        return seen;
    };
    const devVars = () => readFileSync(join(app, '.dev.vars'), 'utf8');
    return { app, browsed, devVars, run, site, url };
}

const assertNoValues = (text) => { for (const value of [DEV, PROD, KEY]) assert.ok(!text.includes(value), `no value in the output (${value.slice(0, 8)}…)`); };

test('the browser form writes the development value to .dev.vars and saves the production value in Jotsu as a secret', async (t) => {
    const f = await fixture(t);
    const result = await f.run(['stripe_secret_key'], [{ action: 'save', development: DEV, production_choice: 'different', production: PROD }]);
    assert.equal(result.code, 0, result.output);
    assertNoValues(result.output);
    assert.match(result.output, /Enter STRIPE_SECRET_KEY's values in the page that opens in your browser\. They go from that page to this command only, never to Claude\./);
    assert.match(result.output, /STRIPE_SECRET_KEY: saved as a secret in Jotsu for app app-1; the deployed app picks it up at its next deploy\./);
    assert.match(result.output, /STRIPE_SECRET_KEY: added in \.dev\.vars\./);
    assert.deepEqual(f.site.puts, [{ name: 'STRIPE_SECRET_KEY', value: PROD, isSecret: true, expectedVersion: 3 }]);
    assert.equal(f.devVars(), `${DEV_VARS}STRIPE_SECRET_KEY="${DEV}"\n`);
    assert.equal(statSync(join(f.app, '.dev.vars')).mode & 0o777, 0o600);

    const seen = await f.browsed();
    assert.equal(seen.wrongPath, 404);
    assert.equal(seen.crossSite, 403, 'a post from another site is refused');
    assert.match(seen.form, /The values are never sent to Claude\./);
    assert.equal(seen.referrerPolicy, 'same-origin', 'no-referrer would make browsers post the form with Origin: null');
    assert.match(seen.form, /type="password"/);
    assert.equal(seen.pages[0].status, 200);
    assert.match(seen.pages[0].text, /STRIPE_SECRET_KEY saved/);
    assertNoValues(seen.pages[0].text);
});

test('"same as development" sends the development value to Jotsu; "don\'t set it in production" sends nothing', async (t) => {
    const f = await fixture(t);
    const same = await f.run(['API_TOKEN'], [{ action: 'save', development: DEV, production_choice: 'same', production: '' }]);
    assert.equal(same.code, 0, same.output);
    assert.equal(f.site.puts[0].value, DEV);
    await f.browsed();

    const skipped = await f.run(['OTHER_TOKEN'], [{ action: 'save', development: DEV, production_choice: 'skip', production: PROD }]);
    assert.equal(skipped.code, 0, skipped.output);
    assert.match(skipped.output, /OTHER_TOKEN: not set in Jotsu \(production\), as chosen\./);
    assert.equal(f.site.puts.length, 1);
    assert.equal(readEnvFile(join(f.app, '.dev.vars')).OTHER_TOKEN, DEV);
    await f.browsed();
});

test('a form missing a value is shown again; cancelling saves nothing', async (t) => {
    const f = await fixture(t);
    const result = await f.run(['API_TOKEN'], [
        { action: 'save', development: DEV, production_choice: 'different', production: '' },
        { action: 'cancel' },
    ]);
    assert.equal(result.code, 1);
    assert.match(result.output, /jotsu-secret: Cancelled in the browser; nothing was saved\./);
    const seen = await f.browsed();
    assert.equal(seen.pages[0].status, 400);
    assert.match(seen.pages[0].text, /Enter the production value, or choose another option for production\./);
    assertNoValues(seen.pages[0].text);
    assert.equal(f.site.puts.length, 0);
    assert.equal(f.devVars(), DEV_VARS);
});

test('when Jotsu refuses the change, .dev.vars is left as it was', async (t) => {
    const f = await fixture(t);
    f.site.stale = true;
    const result = await f.run(['API_TOKEN'], [{ action: 'save', development: DEV, production_choice: 'different', production: PROD }]);
    assert.equal(result.code, 1);
    assert.match(result.output, /changed while you were entering the value\. Nothing was saved; run jotsu-secret again\./);
    assertNoValues(result.output);
    assert.equal(f.devVars(), DEV_VARS);
    const seen = await f.browsed();
    assert.match(seen.pages[0].text, /Not saved/);
});

test('a change that redeploys production needs the box ticked, and acknowledges the impact', async (t) => {
    const f = await fixture(t, { redeploysProduction: true });
    const result = await f.run(['API_TOKEN'], [
        { action: 'save', development: DEV, production_choice: 'different', production: PROD },
        { action: 'save', development: DEV, production_choice: 'different', production: PROD, acknowledge: 'yes' },
    ]);
    assert.equal(result.code, 0, result.output);
    assert.match(result.output, /the live app is being redeployed with it\./);
    assert.deepEqual(f.site.puts, [{ name: 'API_TOKEN', value: PROD, isSecret: true, expectedVersion: 3, impactAcknowledged: true }]);
    const seen = await f.browsed();
    assert.match(seen.pages[0].text, /tick the box to go ahead/);
});

test('reserved names, plain variables, values on the command line and --paste without a terminal are refused before anything is saved', async (t) => {
    const f = await fixture(t, { variables: [{ name: 'PLAIN', isSecret: false, value: 'x' }] });
    for (const [args, message] of [
        [['JWT_SECRET'], /JWT_SECRET is the app's signing secret/],
        [['APP_ID'], /APP_ID is managed by Jotsu; choose another name\./],
        [['bad-name'], /BAD-NAME: a name uses only letters, digits and underscores/],
        [['API_TOKEN', DEV], /Give only the secret's name\. Its values are entered in the browser/],
        [['PLAIN'], /PLAIN is a plain \(not secret\) variable in Jotsu/],
        [['API_TOKEN', '--paste'], /Run jotsu-secret --paste in your own terminal/],
    ]) {
        const result = await f.run(args);
        assert.equal(result.code, 1, `${args.join(' ')}: ${result.output}`);
        assert.match(result.output, message);
        assertNoValues(result.output);
    }
    assert.equal(f.site.puts.length, 0);
    assert.equal(f.devVars(), DEV_VARS);
});

test('a folder that is not a Jotsu app, or a key Jotsu refuses, is reported', async (t) => {
    const f = await fixture(t);
    rmSync(join(f.app, '.dev.vars'));
    const noApp = await f.run(['API_TOKEN']);
    assert.equal(noApp.code, 1);
    assert.match(noApp.output, /has no \.dev\.vars; run jotsu-secret in a Jotsu app folder set up by jotsu-create-app\./);

    writeFileSync(join(f.app, '.dev.vars'), DEV_VARS);
    const refused = await promisify(execFile)(process.execPath, [SECRET, '--url', f.url, 'API_TOKEN'], {
        cwd: f.app, env: { ...process.env, JOTSU_API_KEY: 'wrong', JOTSU_ORG: '' },
    }).catch((error) => error);
    assert.equal(refused.code, 1);
    assert.match(refused.stderr, /refused the saved API key \(401\)\. Nothing was saved; check it with jotsu-login --check\./);
});

test('setDevVar replaces an entry in place, drops repeats and multi-line values, and keeps the other lines', (t) => {
    const root = mkdtempSync(join(tmpdir(), 'jotsu-secret-file-'));
    t.after(() => rmSync(root, { force: true, recursive: true }));
    const path = join(root, '.dev.vars');
    writeFileSync(path, 'A="1"\nTOKEN="old"\n# note\nexport TOKEN=\'multi\nline\'\nB=2\n');
    assert.equal(setDevVar(path, 'TOKEN', 'new"value'), 'replaced');
    assert.equal(readFileSync(path, 'utf8'), 'A="1"\nTOKEN=\'new"value\'\n# note\nB=2\n');
    writeFileSync(path, 'A="1"');
    assert.equal(setDevVar(path, 'TOKEN', 'v'), 'added');
    assert.equal(readFileSync(path, 'utf8'), 'A="1"\nTOKEN="v"\n');
    assert.equal(formatEnvValue('a\nb'), '"a\\nb"');
    assert.equal(formatEnvValue('it\'s "x"'), '`it\'s "x"`');
    assert.equal(secretName(' stripe_key '), 'STRIPE_KEY');
});

/** A terminal that types each answer in turn, once the prompt before it has been written. */
function terminal(answers) {
    const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode() {} });
    let written = '';
    const stdout = { write(text) {
        written += text;
        if (/(: |\] )$/.test(text) && answers.length) setImmediate(() => stdin.write(`${answers.shift()}\r`));
    } };
    return { stdin, stdout, written: () => written };
}

test('--paste asks for both values, hidden, and the production choice', async () => {
    const production = { existing: true, redeploysProduction: false };
    const different = terminal([DEV, 'd', PROD]);
    assert.deepEqual(await collectInTerminal({ name: 'API_TOKEN', appId: 'app-1', production, ...different }), { development: DEV, production: PROD });
    assert.match(different.written(), /What you type is hidden and never sent to Claude\./);
    assert.match(different.written(), /Production \(replaces the secret Jotsu has\): \[d\]ifferent value/);
    assertNoValues(different.written());

    assert.deepEqual(await collectInTerminal({ name: 'API_TOKEN', appId: 'app-1', production, ...terminal([DEV, 's']) }), { development: DEV, production: DEV });
    assert.deepEqual(await collectInTerminal({ name: 'API_TOKEN', appId: 'app-1', production, ...terminal([DEV, 'n']) }), { development: DEV, production: null });
    await assert.rejects(collectInTerminal({ name: 'API_TOKEN', appId: 'app-1', production: { redeploysProduction: true }, ...terminal([DEV, 's', 'n']) }), /Cancelled; nothing was saved\./);
});
