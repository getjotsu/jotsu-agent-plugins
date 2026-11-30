import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'jotsu-review-session');

function appFolder(t, devVars) {
    const root = mkdtempSync(join(tmpdir(), 'jotsu-review-'));
    t.after(() => rmSync(root, { force: true, recursive: true }));
    if (devVars !== undefined) writeFileSync(join(root, '.dev.vars'), devVars);
    return root;
}

function run(args) {
    try {
        return { stdout: execFileSync(process.execPath, [BIN, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim(), stderr: '' };
    } catch (error) {
        return { stdout: '', stderr: String(error.stderr) };
    }
}

function claimsOf(token, secret) {
    const [header, payload, signature] = token.split('.');
    assert.equal(signature, createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url'));
    assert.deepEqual(JSON.parse(Buffer.from(header, 'base64url')), { alg: 'HS256', typ: 'JWT' });
    return JSON.parse(Buffer.from(payload, 'base64url'));
}

const DEV_VARS = 'ENVIRONMENT=development\nAPP_ID="app-1"\nJWT_SECRET="local-secret"\nJOTSU_API_KEY="key"\n';

test('mints a team-member session for this app, signed with its local JWT_SECRET', (t) => {
    const claims = claimsOf(run([appFolder(t, DEV_VARS)]).stdout, 'local-secret');
    assert.deepEqual([claims.aud, claims.appId, claims.userId, claims.sub, claims.orgId], ['app-1', 'app-1', 'jotsu-reviewer', 'jotsu-reviewer', 'jotsu-review-org']);
    assert.equal(claims.exp - claims.iat, 3600);
});

test('explains a folder that is not a set-up Jotsu app', (t) => {
    assert.match(run([appFolder(t)]).stderr, /has no \.dev\.vars; run this in a Jotsu app folder set up by jotsu-create-app \(jotsu clone\)/);
});

test('names a value .dev.vars is missing', (t) => {
    assert.match(run([appFolder(t, 'APP_ID=app-1\n')]).stderr, /has no JWT_SECRET; set the app up again/);
});
