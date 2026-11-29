import { loginCommand, normalizeJotsuUrl, readApiKey } from './jotsu-credentials.mjs';

/**
 * The headers Claude Code sends to Jotsu's MCP interface: the saved API key for the site it dials
 * (CLAUDE_CODE_MCP_SERVER_URL, which Claude Code sets from .mcp.json's url). Throws, naming jotsu-login, when no key is saved.
 */
export function mcpHeaders(environment = process.env) {
    const dialed = environment.CLAUDE_CODE_MCP_SERVER_URL;
    const jotsuUrl = normalizeJotsuUrl(dialed ? new URL(dialed).origin : environment.JOTSU_URL);
    const apiKey = readApiKey(jotsuUrl);
    if (!apiKey) throw new Error(`No Jotsu API key is saved for ${jotsuUrl}. The person runs this in their own terminal:\n  ${loginCommand(jotsuUrl)}`);
    return { 'x-api-key': apiKey };
}
