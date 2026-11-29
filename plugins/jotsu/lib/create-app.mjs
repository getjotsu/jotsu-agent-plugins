import { execFile, spawn } from 'node:child_process';
import { parseArgs, promisify } from 'node:util';
import { loginCommand, normalizeJotsuUrl, readApiKey } from './jotsu-credentials.mjs';

/** create-app 1.2.0 is the first that reads resource ids from the app itself. */
const CREATE_APP_PACKAGE = '@jotsu/create-app@^1.2.0';

export async function main(argv) {
    const { values } = parseArgs({ args: argv, options: {
        title: { type: 'string' }, template: { type: 'string' }, url: { type: 'string' }, dir: { type: 'string' }, app: { type: 'string' },
    } });
    if (!values.app && (!values.title?.trim() || !values.template?.trim())) {
        throw new Error('--title and --template are required (or --app <id> to set up an app that already exists).');
    }
    const jotsuUrl = normalizeJotsuUrl(values.url);
    const apiKey = readApiKey(jotsuUrl);
    if (!apiKey) throw new Error(`No Jotsu API key for ${jotsuUrl}. The person runs this in their own terminal:\n  ${loginCommand(jotsuUrl)}`);

    const cli = process.env.JOTSU_CREATE_APP_CLI;
    // Check that local setup can run before creating anything in Jotsu, so a failure leaves no app behind.
    if (!cli) await requirePublishedCreateApp();
    const appId = values.app?.trim() || await createInJotsu(jotsuUrl, apiKey, values.title.trim(), values.template.trim());
    const [command, args] = cli ? [process.execPath, [cli]] : ['npx', ['--yes', CREATE_APP_PACKAGE]];
    const setupArgs = [...args, '--url', jotsuUrl, '--app', appId, '--no-dev', ...(values.dir ? [values.dir] : [])];
    const code = await new Promise((resolve, reject) => {
        const child = spawn(command, setupArgs, { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, JOTSU_API_KEY: apiKey } });
        child.on('error', reject);
        child.on('exit', (exitCode) => resolve(exitCode ?? 1));
    });
    if (code !== 0) {
        throw new Error(`Local setup failed (exit ${code}). The Jotsu app ${appId} exists; fix the problem, remove the partly created folder and rerun with --app ${appId}.`);
    }
    process.stdout.write(`App ID: ${appId}\n`);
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
