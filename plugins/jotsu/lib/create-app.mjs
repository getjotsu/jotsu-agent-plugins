import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { npmCommand } from './external-programs.mjs';
import { loginCommand, normalizeJotsuUrl, selectApiKey, slugFolder, verifyApiKey } from './jotsu-credentials.mjs';

/** @jotsu/cli 0.3.0 is the first whose `clone` sets up a local app from its template and names it after its title. */
const CLI_PACKAGE = '@jotsu/cli@^0.3.0';

export async function main(argv) {
    const { values } = parseArgs({ args: argv, options: {
        title: { type: 'string' }, template: { type: 'string' }, url: { type: 'string' }, dir: { type: 'string' }, app: { type: 'string' }, org: { type: 'string' },
    } });
    if (!values.app && (!values.title?.trim() || !values.template?.trim())) {
        throw new Error('--title and --template are required (or --app <id> to set up an app that already exists).');
    }
    const jotsuUrl = normalizeJotsuUrl(values.url || process.env.JOTSU_URL);
    // The organization's key: --org, else JOTSU_ORG, else the one whose folder this runs in, else the only one saved.
    const { apiKey } = selectApiKey(jotsuUrl, { org: values.org });

    const cli = process.env.JOTSU_CLI;
    // Without --dir the app goes under a folder named after the key's organization: <organization>/<app>.
    const orgFolder = values.dir ? '' : await organizationFolder(jotsuUrl, apiKey);
    // `jotsu clone` names the folder after the title; choose it here so it can be checked before Jotsu creates anything.
    const appFolder = values.dir || (values.app ? '' : directoryName(values.title));
    // Catch the usual local setup failures before creating anything in Jotsu, so they leave no app behind.
    if (cli && !existsSync(cli)) throw new Error(`JOTSU_CLI does not exist: ${cli}. Nothing was created.`);
    if (!cli) {
        requireSupportedPlatform();
        await requirePublishedCli();
    }
    if (appFolder) requireEmptyFolder(join(orgFolder, appFolder));
    const appId = values.app?.trim() || await createInJotsu(jotsuUrl, apiKey, values.title.trim(), values.template.trim());
    // `jotsu clone` falls back to the app id when the title gives no folder name.
    const folder = appFolder || (values.app ? '' : appId);
    const cloneArgs = ['clone', '--url', jotsuUrl, '--app', appId, '--no-dev', ...(folder ? [folder] : [])];
    const [command, args] = cli ? [process.execPath, [cli, ...cloneArgs]] : npmCommand('npx', ['--yes', CLI_PACKAGE, ...cloneArgs]);
    if (orgFolder) mkdirSync(orgFolder, { recursive: true });
    // The folder to name when setting up again, relative to where this ran.
    const rerunFolder = folder && join(orgFolder, folder);
    const cwd = resolve(orgFolder);
    // Without a folder argument `jotsu clone` names the folder after the app's title: note what is there to find it after.
    const before = folder ? null : new Set(readdirSync(cwd));
    const code = await new Promise((resolve, reject) => {
        const child = spawn(command, args, { cwd, stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, JOTSU_API_KEY: apiKey } });
        child.on('error', reject);
        child.on('exit', (exitCode) => resolve(exitCode ?? 1));
    });
    if (code !== 0) {
        throw new Error(`Local setup failed (exit ${code}). The Jotsu app ${appId} exists; fix the problem, remove the folder setup created${rerunFolder ? ` (${resolve(rerunFolder)})` : ` in ${cwd}`}, then rerun with --app ${appId}${rerunFolder ? ` --dir ${quote(rerunFolder)}` : ''}.`);
    }
    process.stdout.write(`App ID: ${appId}\n`);
    const appPath = folder ? resolve(cwd, folder) : createdFolder(cwd, before);
    if (appPath) process.stdout.write(`Folder: ${appPath}\n`);
}

/** The one folder that appeared in `parent` since `before` was listed, or '' if not exactly one did. */
function createdFolder(parent, before) {
    const added = readdirSync(parent, { withFileTypes: true }).filter((entry) => entry.isDirectory() && !before.has(entry.name));
    return added.length === 1 ? join(parent, added[0].name) : '';
}

const quote = (value) => (/^[\w./-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`);

/**
 * The folder for the key's organization: its slug. Empty when this
 * already runs inside that folder, so running from ~/Projects/acme doesn't make ~/Projects/acme/acme.
 */
async function organizationFolder(jotsuUrl, apiKey) {
    const { valid, organization } = await verifyApiKey(jotsuUrl, apiKey);
    if (!valid) {
        throw new Error(`${jotsuUrl} did not accept the saved API key; nothing was created. Sign in through the browser with:\n  ${loginCommand(jotsuUrl)}`);
    }
    const name = slugFolder(organization?.slug);
    if (!name) throw new Error(`${jotsuUrl} did not give the API key's organization a slug to name its folder. Pass --dir <folder> to choose the folder; nothing was created.`);
    return basename(process.cwd()) === name ? '' : name;
}

/** The same folder name `jotsu clone` derives from the title. */
function directoryName(title) {
    return title.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function requireEmptyFolder(dir) {
    const path = resolve(dir);
    if (!existsSync(path)) return;
    if (!statSync(path).isDirectory() || readdirSync(path).length > 0) {
        throw new Error(`${path} already exists and is not an empty folder. Choose another --dir; nothing was created.`);
    }
}

/**
 * The `jotsu clone` in CLI_PACKAGE starts `npm` and `unzip` by name, which fails on Windows after the app exists in
 * Jotsu. Remove this once CLI_PACKAGE names a version that runs there.
 */
export function requireSupportedPlatform(platform = process.platform) {
    if (platform !== 'win32') return;
    throw new Error(`${CLI_PACKAGE}, which sets up the app's folder, does not run on Windows yet. Create the app on macOS, Linux or WSL, or set JOTSU_CLI to a locally built @jotsu/cli (dist/cli.js) that does; nothing was created.`);
}

async function requirePublishedCli() {
    const [command, args] = npmCommand('npm', ['view', CLI_PACKAGE, 'version']);
    let version = '';
    try { version = (await promisify(execFile)(command, args, { encoding: 'utf8' })).stdout.trim(); }
    catch { version = ''; }
    if (!version) {
        throw new Error(`${CLI_PACKAGE} could not be found or reached on npm. Set JOTSU_CLI to a locally built @jotsu/cli (dist/cli.js); nothing was created.`);
    }
}

async function createInJotsu(jotsuUrl, apiKey, title, templateId) {
    const response = await fetch(`${jotsuUrl}/api/apps/local`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': apiKey },
        body: JSON.stringify({ templateId, title }),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || typeof body?.appId !== 'string') {
        throw new Error(`Jotsu did not create the app (${response.status}): ${typeof body?.error === 'string' ? body.error : 'unexpected response'}`);
    }
    process.stdout.write(`Created Jotsu app ${body.appId}.\n`);
    return body.appId;
}
