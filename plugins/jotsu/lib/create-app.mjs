import { execFile, spawn } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { loginCommand, normalizeJotsuUrl, readApiKey } from './jotsu-credentials.mjs';

/** create-app 1.3.0 is the first that names the app after its title. */
const CREATE_APP_PACKAGE = '@jotsu/create-app@^1.3.0';

export async function main(argv) {
    const { values } = parseArgs({ args: argv, options: {
        title: { type: 'string' }, template: { type: 'string' }, url: { type: 'string' }, dir: { type: 'string' }, app: { type: 'string' },
    } });
    if (!values.app && (!values.title?.trim() || !values.template?.trim())) {
        throw new Error('--title and --template are required (or --app <id> to set up an app that already exists).');
    }
    const jotsuUrl = normalizeJotsuUrl(values.url || process.env.JOTSU_URL);
    const apiKey = readApiKey(jotsuUrl);
    if (!apiKey) throw new Error(`No Jotsu API key for ${jotsuUrl}. The person runs this in their own terminal:\n  ${loginCommand(jotsuUrl)}`);

    const cli = process.env.JOTSU_CREATE_APP_CLI;
    // create-app names the folder after the title; choose it here so it can be checked before Jotsu creates anything.
    const dir = values.dir || (values.app ? '' : directoryName(values.title));
    // Catch the usual local setup failures before creating anything in Jotsu, so they leave no app behind.
    if (cli && !existsSync(cli)) throw new Error(`JOTSU_CREATE_APP_CLI does not exist: ${cli}. Nothing was created.`);
    if (!cli) await requirePublishedCreateApp();
    if (dir) requireEmptyFolder(dir);
    const appId = values.app?.trim() || await createInJotsu(jotsuUrl, apiKey, values.title.trim(), values.template.trim());
    const [command, args] = cli ? [process.execPath, [cli]] : ['npx', ['--yes', CREATE_APP_PACKAGE]];
    // create-app falls back to the app id when the title gives no folder name.
    const folder = dir || (values.app ? '' : appId);
    const setupArgs = [...args, '--url', jotsuUrl, '--app', appId, '--no-dev', ...(folder ? [folder] : [])];
    const code = await new Promise((resolve, reject) => {
        const child = spawn(command, setupArgs, { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, JOTSU_API_KEY: apiKey } });
        child.on('error', reject);
        child.on('exit', (exitCode) => resolve(exitCode ?? 1));
    });
    if (code !== 0) {
        throw new Error(`Local setup failed (exit ${code}). The Jotsu app ${appId} exists; fix the problem, remove the folder setup created${folder ? ` (${resolve(folder)})` : ''}, then rerun with --app ${appId}${folder ? ` --dir ${quote(folder)}` : ''}.`);
    }
    process.stdout.write(`App ID: ${appId}\n`);
}

const quote = (value) => (/^[\w./-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`);

/** The same folder name create-app derives from the title. */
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

async function requirePublishedCreateApp() {
    let version = '';
    try { version = (await promisify(execFile)('npm', ['view', CREATE_APP_PACKAGE, 'version'], { encoding: 'utf8' })).stdout.trim(); }
    catch { version = ''; }
    if (!version) {
        throw new Error(`${CREATE_APP_PACKAGE} could not be found or reached on npm. Set JOTSU_CREATE_APP_CLI to a locally built create-app (dist/cli.js); nothing was created.`);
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
