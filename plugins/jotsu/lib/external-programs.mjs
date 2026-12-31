import { existsSync } from 'node:fs';
import { win32 } from 'node:path';

/**
 * How to start the programs that differ on Windows, as `[command, args]` for spawn or execFile, never through a shell.
 */

/**
 * `npm` or `npx`. On Windows those are .cmd files, which only cmd.exe can run, and it would interpret the arguments. So
 * run the JavaScript they start with this node: the npm installed beside it, else the first one on PATH.
 */
export function npmCommand(tool, args, { platform = process.platform, node = process.execPath, path = process.env.PATH, exists = existsSync } = {}) {
    if (platform !== 'win32') return [tool, args];
    const folders = [win32.dirname(node), ...(path ?? '').split(';').map((folder) => folder.replaceAll('"', '').trim())];
    const script = folders.filter((folder) => win32.isAbsolute(folder))
        .map((folder) => win32.join(folder, 'node_modules', 'npm', 'bin', `${tool}-cli.js`)).find((file) => exists(file));
    if (!script) throw new Error(`${tool} was not found beside ${node} or on PATH. Install Node.js with npm from https://nodejs.org, then try again.`);
    return [node, [script, ...args]];
}

/**
 * Extracts a zip archive into an existing folder. Windows has no `unzip`, but its own tar reads zip archives; name it by
 * its full path, because Git for Windows can put a GNU tar, which doesn't, first on PATH.
 */
export function unzipCommand(archive, folder, { platform = process.platform, systemRoot = process.env.SystemRoot } = {}) {
    if (platform !== 'win32') return ['unzip', ['-oq', archive, '-d', folder]];
    return [win32.join(systemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', archive, '-C', folder]];
}
