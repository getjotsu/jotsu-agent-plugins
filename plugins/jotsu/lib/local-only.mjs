/**
 * Refuses to run in a Claude Code cloud session: the browser sign-in, the app's files and its dev server all have to be
 * on the person's computer. The skills say the same where no command runs, such as Claude's chat and Cowork.
 */
export function requireLocalSession(environment = process.env) {
    if (environment.CLAUDE_CODE_REMOTE !== 'true') return;
    throw new Error('The Jotsu plugin doesn\'t work in a cloud session: it creates and runs the app on the person\'s own computer. '
        + 'Ask them to start a local session, in the Claude desktop app\'s Code tab (with a folder on their computer) or by running claude in a terminal, and ask again there.');
}
