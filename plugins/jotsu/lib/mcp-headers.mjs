import { normalizeJotsuUrl, selectApiKey } from './jotsu-credentials.mjs';

/**
 * The headers Claude Code or Codex sends to Jotsu's MCP interface: the API key selectApiKey chooses for the site it dials
 * (CLAUDE_CODE_MCP_SERVER_URL, which Claude Code sets from .mcp.json's url): JOTSU_API_KEY, else JOTSU_ORG's key, else
 * that of the organization whose folder the session runs in, else the only one saved. Throws, saying what to do, when
 * none of those settles it. Codex passes the helper none of these variables, so there it is always https://jotsu.com
 * and the folder or the only saved key that decide.
 */
export function mcpHeaders(environment = process.env, cwd = process.cwd()) {
    const dialed = environment.CLAUDE_CODE_MCP_SERVER_URL;
    const jotsuUrl = normalizeJotsuUrl(dialed ? new URL(dialed).origin : environment.JOTSU_URL);
    return { 'x-api-key': selectApiKey(jotsuUrl, { cwd, environment }).apiKey };
}
