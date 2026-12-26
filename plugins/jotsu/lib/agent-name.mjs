/**
 * The coding agent running this command, for text the person reads: Claude Code and Codex each mark the shells they
 * start. Neither mark means the person's own terminal, or an agent this doesn't know.
 */
export function agentName(environment = process.env, fallback = 'your coding agent') {
    if (environment.CLAUDECODE) return 'Claude Code';
    if (environment.CODEX_THREAD_ID) return 'Codex';
    return fallback;
}
