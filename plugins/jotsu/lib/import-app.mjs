import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { RESERVED_NAMES, formatEnvValue } from './app-secret.mjs';
import { npmCommand } from './external-programs.mjs';
import { loginCommand, normalizeJotsuUrl, selectApiKey, slugFolder, verifyApiKey } from './jotsu-credentials.mjs';
import { parseJsonc } from './template-update.mjs';

/**
 * jotsu-import-app: clones the Git repository of an app that already exists in Jotsu and connects the clone to it,
 * writing the git-ignored files `jotsu clone` writes for a new app. It changes no committed file and nothing in Jotsu.
 */

/** The app can't be imported as asked; the message says what to do (exit 1). */
export class ImportRefused extends Error {}

const run = promisify(execFile);
/** Stored settings a local run reads from .dev.vars, as `jotsu clone` writes them. */
const CREATION_SETTINGS = ['JOTSU_DESIGN', 'JOTSU_ICON_PACK'];
/** Both hold the person's API key, so Git must never track them. */
const LOCAL_FILES = ['.env', '.dev.vars'];

/**
 * What to clone: `{ github: 'owner/name', name }` for a GitHub repository given as owner/name or its https address,
 * else `{ url, name }` for any other address git accepts.
 */
export function parseRepository(input) {
    const value = String(input ?? '').trim();
    if (!value) throw new ImportRefused('Name the repository, for example: jotsu-import-app acme/field-notes');
    // `ext::` and similar addresses run a command; a leading dash would be read as an option.
    if (value.startsWith('-') || /^[\w+.-]+::/.test(value)) throw new ImportRefused('That is not a repository address. Give owner/name, or an https or ssh address.');
    const parsed = URL.canParse(value) ? new URL(value) : null;
    // The address isn't repeated here: it holds a password or token.
    if (parsed?.password || (/^https?:$/.test(parsed?.protocol ?? '') && parsed.username)) {
        throw new ImportRefused('The repository address contains a user name, password or token. Give it without them; git uses the access already set up on this machine.');
    }
    const github = /^(?:https:\/\/(?:www\.)?github\.com\/)?([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(value);
    const name = github ? github[2] : value.replace(/[\\/]+$/, '').split(/[\\/:]/).pop().replace(/\.git$/, '');
    if (!slugFolder(name)) throw new ImportRefused('That is not a repository address. Give owner/name, or an https or ssh address.');
    return github ? { github: `${github[1]}/${name}`, name } : { url: value, name };
}

async function git(cwd, args) {
    return (await run('git', args, { cwd, encoding: 'utf8' })).stdout.trimEnd();
}

/** Clones with the access the person already has: GitHub's CLI when it is signed in, else git's own credentials. */
async function cloneRepository({ github, url }, folder, branch) {
    const options = branch ? ['--branch', branch] : [];
    const useGh = github && await run('gh', ['auth', 'status', '--hostname', 'github.com']).then(() => true, () => false);
    const [command, args] = useGh
        ? ['gh', ['repo', 'clone', github, folder, '--', ...options]]
        : ['git', ['clone', ...options, '--', url ?? `https://github.com/${github}.git`, folder]];
    try { await run(command, args, { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, maxBuffer: 64 * 1024 * 1024 }); }
    catch (error) {
        if (error.code === 'ENOENT') throw new Error('git is not available on this machine.');
        const access = github ? `\nCheck the name, and that this machine's GitHub account can open https://github.com/${github}${useGh ? '' : ' (`gh auth login` signs in)'}.` : '';
        throw new ImportRefused(`Couldn't clone ${github ?? url}: ${String(error.stderr || error.message).trim()}${access}`);
    }
}

/** The app's ID, from the wrangler.jsonc committed in the clone, once its Jotsu site is the one the key is for. */
function appIdentity(folder, jotsuUrl) {
    const path = join(folder, 'wrangler.jsonc');
    if (!existsSync(path)) throw new ImportRefused('The repository has no wrangler.jsonc in its top folder, so it is not a Jotsu app.');
    let vars;
    try { ({ vars } = parseJsonc(readFileSync(path, 'utf8'))); }
    catch (error) { throw new ImportRefused(`The repository's wrangler.jsonc can't be read: ${error.message}`); }
    if (typeof vars?.APP_ID !== 'string' || !vars.APP_ID) throw new ImportRefused("The repository's wrangler.jsonc has no APP_ID, so it is not connected to a Jotsu app. If the app is on another branch, name it with --branch.");
    // The repository doesn't choose where the key is sent: the person has to name another site themselves.
    let site;
    try { site = normalizeJotsuUrl(vars.JOTSU_URL); }
    catch { throw new ImportRefused("The repository's wrangler.jsonc has a JOTSU_URL that is not an address."); }
    if (site !== jotsuUrl) throw new ImportRefused(`The app belongs to the Jotsu site ${site}, not ${jotsuUrl}. If that is right, run this again with --url ${site}.`);
    return vars.APP_ID;
}

async function requireUntrackedLocalFiles(folder) {
    const tracked = await git(folder, ['ls-files', '--', ...LOCAL_FILES]);
    if (tracked) {
        throw new ImportRefused(`The repository has ${tracked.split('\n').join(' and ')} committed. Importing would write your Jotsu API key into it, where the next commit could publish it. Have it removed from the repository first (git rm --cached), and replace any key it holds.`);
    }
}

async function getJson(jotsuUrl, apiKey, path, what) {
    const response = await fetch(`${jotsuUrl}${path}`, { headers: { 'x-api-key': apiKey }, redirect: 'manual' });
    if (response.status === 401 || response.status === 403) throw new ImportRefused(`${jotsuUrl} refused to let the saved API key read ${what} (${response.status}). Check the key with jotsu-login --check.`);
    if (response.status === 404) return null;
    const body = await response.json().catch(() => null);
    if (!response.ok || !body) throw new Error(`Reading ${what} from ${jotsuUrl} failed (${response.status}).`);
    return body;
}

/** The app's title, its creation settings, and the names of its other variables, which a local run won't have. */
async function readApp(jotsuUrl, apiKey, appId, organization) {
    const path = `/api/apps/${encodeURIComponent(appId)}`;
    const app = (await getJson(jotsuUrl, apiKey, path, `the app ${appId}`))?.data;
    if (!app) throw new ImportRefused(`The organization ${organization} has no app ${appId}: it was deleted, or belongs to another organization. If you are a member of that one, sign in to it with jotsu-login and pass --org <slug>.`);
    const variables = (await getJson(jotsuUrl, apiKey, `${path}/environment-variables`, "the app's environment variables"))?.variables ?? [];
    const settings = Object.fromEntries(variables.filter(({ isSecret, name, value }) => !isSecret && typeof value === 'string' && CREATION_SETTINGS.includes(name))
        .map(({ name, value }) => [name, value]));
    const missing = variables.filter(({ name }) => !Object.hasOwn(RESERVED_NAMES, name) && !CREATION_SETTINGS.includes(name) && name !== 'APP_NAME');
    const names = (secret) => missing.filter(({ isSecret }) => Boolean(isSecret) === secret).map(({ name }) => name).sort();
    return { title: String(app.title || appId), settings, secrets: names(true), plain: names(false) };
}

/** Writes .env and .dev.vars as `jotsu clone` does, readable only by the person, and makes sure Git ignores them. */
async function writeLocalFiles(folder, { apiKey, appId, title, settings }) {
    const ignored = await Promise.all([...LOCAL_FILES, '.jotsu/'].map((name) => git(folder, ['check-ignore', '-q', name]).then(() => '', () => `${name}\n`)));
    mkdirSync(join(folder, '.git', 'info'), { recursive: true });
    appendFileSync(join(folder, '.git', 'info', 'exclude'), `\n${ignored.join('')}`);
    const jwtSecret = randomBytes(16).toString('hex');
    const write = (name, values) => writeFileSync(join(folder, name),
        Object.entries(values).map(([key, value]) => `${key}=${key === 'ENVIRONMENT' ? value : formatEnvValue(value)}\n`).join(''), { flag: 'wx', mode: 0o600 });
    write('.env', { JOTSU_API_KEY: apiKey, JWT_SECRET: jwtSecret });
    write('.dev.vars', { ENVIRONMENT: 'development', APP_ID: appId, JWT_SECRET: jwtSecret, JOTSU_API_KEY: apiKey, APP_NAME: title, ...settings });
}

function runVisibly(command, args, cwd) {
    return new Promise((done, reject) => {
        const child = spawn(command, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, CI: 'true' } });
        child.on('error', reject);
        child.on('exit', (code) => done(code === 0));
    });
}

/** Installs, creates the local database and checks the app, leaving package-lock.json as committed. */
async function setUp(folder) {
    const steps = [
        [existsSync(join(folder, 'package-lock.json')) ? 'ci' : 'install'],
        ['run', 'db:migrate:local'], ['run', 'typecheck'], ['run', 'build'],
    ];
    for (const [index, args] of steps.entries()) {
        process.stdout.write(`Running npm ${args.join(' ')}...\n`);
        if (await runVisibly(...npmCommand('npm', args), folder)) continue;
        const rest = steps.slice(index).map((step) => `npm ${step.join(' ')}`).join(' && ');
        throw new ImportRefused(`npm ${args.join(' ')} failed. The app is cloned and connected at ${folder}; don't import it again. Fix the problem, then run there:\n  ${rest}`);
    }
}

function requireEmptyFolder(folder) {
    if (!existsSync(folder)) return;
    if (!statSync(folder).isDirectory() || readdirSync(folder).length > 0) {
        throw new ImportRefused(`${folder} already exists and is not an empty folder. Choose another with --dir; nothing was changed.`);
    }
}

export async function importApp(repository, { branch, dir, org, url } = {}) {
    const source = parseRepository(repository);
    if (branch?.startsWith('-')) throw new ImportRefused(`${branch} is not a branch name.`);
    const jotsuUrl = normalizeJotsuUrl(url || process.env.JOTSU_URL);
    let selected;
    try { selected = selectApiKey(jotsuUrl, { org }); }
    catch (error) { throw new ImportRefused(error.message); }
    const { apiKey } = selected;
    const { valid, organization } = await verifyApiKey(jotsuUrl, apiKey);
    if (!valid) throw new ImportRefused(`${jotsuUrl} did not accept the saved API key; nothing was cloned. Sign in through the browser with:\n  ${loginCommand(jotsuUrl)}`);

    // As jotsu-create-app does: <organization>/<app>, or <app> when this already runs in the organization's folder.
    const slug = slugFolder(organization?.slug);
    if (!dir && !slug) throw new ImportRefused(`${jotsuUrl} did not give the API key's organization a slug to name its folder. Pass --dir <folder> to choose the folder; nothing was cloned.`);
    const folder = resolve(dir || (basename(process.cwd()) === slug ? source.name : join(slug, source.name)));
    requireEmptyFolder(folder);
    // On Windows this throws when npm is missing: find out before cloning.
    npmCommand('npm', []);

    // Clone beside the final folder and move it there once it is known to be this organization's app.
    const parent = dirname(folder);
    const createdParent = mkdirSync(parent, { recursive: true });
    const temporary = mkdtempSync(join(parent, '.jotsu-import-'));
    let app;
    let appId;
    try {
        const clone = join(temporary, 'app');
        await cloneRepository(source, clone, branch);
        appId = appIdentity(clone, jotsuUrl);
        await requireUntrackedLocalFiles(clone);
        app = await readApp(jotsuUrl, apiKey, appId, slug || selected.org || 'the API key belongs to');
        await writeLocalFiles(clone, { apiKey, appId, ...app });
        if (existsSync(folder)) rmdirSync(folder);
        renameSync(clone, folder);
    } finally {
        rmSync(temporary, { recursive: true, force: true });
        if (createdParent && readdirSync(parent).length === 0) rmdirSync(parent);
    }

    await setUp(folder);
    const changed = await git(folder, ['status', '--porcelain']);
    return { appId, folder, branch: await git(folder, ['branch', '--show-current']), changed, ...app };
}

export function describeImport({ appId, branch, changed, folder, plain, secrets, title }) {
    return [
        `App: ${title}`,
        `App ID: ${appId}`,
        `Folder: ${folder}`,
        `Branch: ${branch || '(none checked out)'}`,
        ...(secrets.length ? [`Secrets to set for local use: ${secrets.join(', ')}`] : []),
        ...(plain.length ? [`Plain variables Jotsu has that .dev.vars doesn't: ${plain.join(', ')}`] : []),
        ...(changed ? ['Setup changed committed files:', changed] : []),
    ].join('\n');
}
