import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipCommand } from './external-programs.mjs';
import { normalizeJotsuUrl, selectApiKey } from './jotsu-credentials.mjs';

/**
 * jotsu-template-update: records the latest version of an app's template as a commit whose parent is the template
 * version the app has now, so merging it is an ordinary three-way merge that keeps the app's own changes. It touches
 * neither the branch, the index nor the files.
 */

/** The app isn't in a state to update; the message says what to do (exit 1). */
export class UpdateRefused extends Error {}

/** Keeps the prepared commit from being garbage-collected before it is merged. */
const TEMPLATE_REF = 'refs/jotsu/template';
/** A template commit's subject and trailer. Both are checked, so a squash that quotes them isn't taken for one. */
const SUBJECT = 'Jotsu template: ';
const TRAILER = 'Jotsu-Template-Archive: ';
/** The app's name in lib/config.ts, as `jotsu clone` finds it. Group 2 is the quoted name. */
const APP_NAME = /(appName:\s*\{\s*value:\s*)('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*")/;

function git(cwd, args, options = {}) {
    try { return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'], ...options }).trimEnd(); }
    catch (error) {
        if (error.code === 'ENOENT') throw new Error('git is not available on this machine.');
        throw new Error(`git ${args[0]} failed: ${String(error.stderr || error.message).trim()}`);
    }
}

function tryGit(cwd, args) {
    try { return git(cwd, args); } catch { return null; }
}

/** Parses JSON with comments and trailing commas (wrangler.jsonc), leaving string contents alone. */
export function parseJsonc(source) {
    const string = '"(?:\\\\.|[^"\\\\])*"';
    const bare = source.replace(new RegExp(`(${string})|//[^\\n]*|/\\*[\\s\\S]*?\\*/`, 'g'), (_match, text) => text ?? ' ');
    return JSON.parse(bare.replace(new RegExp(`(${string})|,(?=\\s*[}\\]])`, 'g'), (_match, text) => text ?? ''));
}

function parseWrangler(source, where) {
    try { return parseJsonc(source); }
    catch (error) { throw new UpdateRefused(`${where} can't be read: ${error.message}`); }
}

/** Windows' native lookup also settles letter case and short names, which git and the shell can give differently. */
const realPath = process.platform === 'win32' ? realpathSync.native : realpathSync;

/** The app's ID and Jotsu site, from its wrangler.jsonc. */
function appIdentity(appRoot, url) {
    const path = join(appRoot, 'wrangler.jsonc');
    const vars = existsSync(path) ? parseWrangler(readFileSync(path, 'utf8'), 'wrangler.jsonc').vars : null;
    if (!vars?.APP_ID) throw new UpdateRefused(`${appRoot} has no wrangler.jsonc with an APP_ID; run this in a Jotsu app folder set up by jotsu-create-app.`);
    return { appId: vars.APP_ID, jotsuUrl: normalizeJotsuUrl(url || vars.JOTSU_URL || process.env.JOTSU_URL) };
}

function requireUpdatableRepository(appRoot) {
    const top = tryGit(appRoot, ['rev-parse', '--show-toplevel']);
    if (!top || realPath(top) !== realPath(appRoot)) throw new UpdateRefused(`${appRoot} is not the top folder of a git repository; run this in the app's own repository.`);
    if (!tryGit(appRoot, ['rev-parse', '--verify', '--quiet', 'HEAD'])) throw new UpdateRefused('The app has no commits yet, so there is no version to update from.');
    if (git(appRoot, ['rev-parse', '--is-shallow-repository']) === 'true') throw new UpdateRefused('This is a shallow clone, so the template version the app started from is missing. Run `git fetch --unshallow`, then try again.');
    if (git(appRoot, ['status', '--porcelain'])) throw new UpdateRefused('The app has uncommitted changes. Commit or stash them, then try again.');
}

/**
 * The commit holding the template version the app has now: `asked`, else the last template commit merged into HEAD,
 * else the app's first commit, which `jotsu clone` makes from the template before anyone changes it.
 */
function findBase(appRoot, asked) {
    if (asked) {
        const commit = tryGit(appRoot, ['rev-parse', '--verify', '--quiet', `${asked}^{commit}`]);
        if (!commit) throw new UpdateRefused(`--base ${asked} is not a commit in this repository.`);
        if (tryGit(appRoot, ['merge-base', '--is-ancestor', commit, 'HEAD']) === null) throw new UpdateRefused(`--base ${asked} is not part of the current branch's history.`);
        return { commit, source: 'given with --base' };
    }
    const merged = git(appRoot, ['log', '--topo-order', '--format=%H %s', `--grep=^${TRAILER}`, 'HEAD']).split('\n')
        .find((line) => line.slice(41).startsWith(SUBJECT));
    if (merged) return { commit: merged.slice(0, 40), source: 'the last template update' };
    const roots = git(appRoot, ['rev-list', '--max-parents=0', 'HEAD']).split('\n');
    if (roots.length > 1) throw new UpdateRefused(`The app's history has ${roots.length} first commits. Pass --base <commit>, the commit that holds the template version the app started from.`);
    return { commit: roots[0], source: "the app's first commit" };
}

/** What `jotsu clone` changed in the template for this app: its Cloudflare resources, ID and site, and its name. */
function baseSettings(appRoot, base) {
    const source = tryGit(appRoot, ['show', `${base}:wrangler.jsonc`]);
    const wrangler = source === null ? null : parseWrangler(source, `wrangler.jsonc in ${base.slice(0, 8)}`);
    if (!wrangler?.vars?.APP_ID) {
        throw new UpdateRefused(`Commit ${base.slice(0, 8)} doesn't look like the app as Jotsu set it up (its wrangler.jsonc has no APP_ID). Pass --base <commit>, the commit that holds the template version the app started from.`);
    }
    return { wrangler, appName: APP_NAME.exec(tryGit(appRoot, ['show', `${base}:lib/config.ts`]) ?? '')?.[2] ?? '' };
}

/**
 * Applies those settings to the new template exactly as `jotsu clone` does, so they are the same in both template
 * versions and the merge sees only what the template changed.
 */
function applySettings(folder, { wrangler, appName }) {
    const path = join(folder, 'wrangler.jsonc');
    if (!existsSync(path)) throw new Error('The downloaded template has no wrangler.jsonc.');
    const config = parseJsonc(readFileSync(path, 'utf8'));
    for (const key of ['d1_database', 'kv_namespace', 'workflows']) delete config[key];
    config.vars = { ...config.vars, APP_ID: wrangler.vars.APP_ID, ...(wrangler.vars.JOTSU_URL && { JOTSU_URL: wrangler.vars.JOTSU_URL }) };
    for (const key of ['d1_databases', 'kv_namespaces', 'r2_buckets']) if (wrangler[key]) config[key] = wrangler[key];
    writeFileSync(path, `${JSON.stringify(config, null, 4)}\n`);

    const configPath = join(folder, 'lib', 'config.ts');
    if (!appName || !existsSync(configPath)) return;
    writeFileSync(configPath, readFileSync(configPath, 'utf8').replace(APP_NAME, (_match, prefix) => `${prefix}${appName}`));
}

async function downloadTemplate(jotsuUrl, apiKey, appId) {
    const response = await fetch(`${jotsuUrl}/api/apps/${encodeURIComponent(appId)}/template`, { headers: { 'x-api-key': apiKey } });
    if (response.status === 401 || response.status === 403) throw new UpdateRefused(`${jotsuUrl} refused the saved API key (${response.status}). Check it with jotsu-login --check.`);
    if (response.status === 404) throw new UpdateRefused(`${jotsuUrl} has no template for the app ${appId}: it was deleted, or belongs to another organization than the saved API key's (pass --org <slug>).`);
    if (!response.ok) throw new Error(`Downloading the template from ${jotsuUrl} failed (${response.status}).`);
    const name = /filename="([\w.-]+?)(?:\.zip)?"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'app';
    return { name, archive: Buffer.from(await response.arrayBuffer()) };
}

/** Writes the prepared template folder into the app's object database, through an index of its own, and returns the tree. */
function writeTemplateTree(appRoot, folder, index) {
    const env = { ...process.env, GIT_DIR: git(appRoot, ['rev-parse', '--absolute-git-dir']), GIT_WORK_TREE: folder, GIT_INDEX_FILE: index };
    git(folder, ['add', '-A'], { env });
    return git(folder, ['write-tree'], { env });
}

function commitTemplate(appRoot, { base, tree, name, digest }) {
    // Preparing the same update twice gives the same commit, so a merge already started from it stays valid.
    const prepared = tryGit(appRoot, ['log', '-1', '--format=%H %T %P', TEMPLATE_REF])?.split(' ');
    if (prepared?.[1] === tree && prepared[2] === base) return prepared[0];
    const commit = git(appRoot, ['commit-tree', tree, '-p', base, '-m', `${SUBJECT}${name} ${digest.slice(0, 12)}`, '-m', `${TRAILER}${digest}`]);
    git(appRoot, ['update-ref', TEMPLATE_REF, commit]);
    return commit;
}

/** Files that differ between two commits, as [{ status: 'A' | 'M' | 'D' | 'T', path }]. */
function changedFiles(appRoot, from, to) {
    const fields = git(appRoot, ['diff', '--name-status', '--no-renames', '-z', from, to]).split('\0').filter(Boolean);
    return Array.from({ length: fields.length / 2 }, (_, index) => ({ status: fields[index * 2], path: fields[index * 2 + 1] }));
}

/** The files a merge of `commit` into HEAD would leave in conflict, worked out without touching the app's files. */
function mergeConflicts(appRoot, commit) {
    const result = spawnSync('git', ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', 'HEAD', commit], { cwd: appRoot, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    if (result.status !== 0 && result.status !== 1) throw new Error(`git merge-tree failed (it needs git 2.38 or newer): ${String(result.stderr).trim()}`);
    return [...new Set(result.stdout.split('\0').slice(1).filter(Boolean))];
}

/** Prepares the update and returns what it changes; `commit` is null when the app already has the latest template. */
export async function prepareUpdate(appRoot, { url, org, base: askedBase } = {}) {
    requireUpdatableRepository(appRoot);
    const { appId, jotsuUrl } = appIdentity(appRoot, url);
    const base = findBase(appRoot, askedBase);
    const settings = baseSettings(appRoot, base.commit);
    let apiKey;
    try { ({ apiKey } = selectApiKey(jotsuUrl, { org, cwd: appRoot })); }
    catch (error) { throw new UpdateRefused(error.message); }
    const { name, archive } = await downloadTemplate(jotsuUrl, apiKey, appId);
    const digest = createHash('sha256').update(archive).digest('hex');

    const temporary = mkdtempSync(join(tmpdir(), 'jotsu-template-'));
    let tree;
    try {
        const zip = join(temporary, 'template.zip');
        const folder = join(temporary, 'template');
        mkdirSync(folder);
        writeFileSync(zip, archive);
        const [command, args] = unzipCommand(zip, folder);
        try { execFileSync(command, args, { stdio: 'pipe' }); }
        catch (error) { throw new Error(error.code === 'ENOENT' ? `The \`${command}\` command is not available on this machine.` : 'The downloaded template is not a valid archive.'); }
        applySettings(folder, settings);
        tree = writeTemplateTree(appRoot, folder, join(temporary, 'index'));
    } finally { rmSync(temporary, { recursive: true, force: true }); }

    if (tree === git(appRoot, ['rev-parse', `${base.commit}^{tree}`])) return { name, base, commit: null };
    const commit = commitTemplate(appRoot, { base: base.commit, tree, name, digest });
    const changes = changedFiles(appRoot, base.commit, commit);
    const own = new Set(changedFiles(appRoot, base.commit, 'HEAD').map(({ path }) => path));
    const conflicts = mergeConflicts(appRoot, commit);
    return { name, base, commit, changes, conflicts, both: changes.map(({ path }) => path).filter((path) => own.has(path) && !conflicts.includes(path)) };
}

const list = (title, items) => (items.length ? ['', title, ...items.map((item) => `  ${item}`)] : []);

export function describeUpdate({ name, base, commit, changes, conflicts, both }) {
    const from = `${base.commit.slice(0, 12)} (${base.source})`;
    if (!commit) return `The app already has the latest ${name} template. Compared with ${from}.`;
    const count = (status) => changes.filter((change) => change.status === status).length;
    const migrations = changes.filter(({ path }) => path.startsWith('migrations/'));
    const paths = (matches) => migrations.filter(({ status }) => matches(status)).map(({ path }) => path);
    return [
        `Template: ${name}`,
        `From: ${from}`,
        `Update commit: ${commit}`,
        `Files: ${count('A')} added, ${changes.length - count('A') - count('D')} changed, ${count('D')} removed`,
        ...list('Conflicts to resolve:', conflicts),
        ...list('Changed by both the app and the template, merged automatically (review these):', both),
        ...list('New migrations:', paths((status) => status === 'A')),
        ...list('EXISTING MIGRATIONS THE TEMPLATE CHANGED OR REMOVED (keep the app\'s versions; a deploy fails if a migration changed after it ran):', paths((status) => status !== 'A')),
        '',
        "Nothing in the app's branch or files has changed.",
        `See the changes: git diff ${base.commit.slice(0, 12)} ${commit.slice(0, 12)}`,
    ].join('\n');
}
