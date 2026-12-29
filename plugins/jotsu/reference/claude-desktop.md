# Running a new app in the Claude desktop app

These steps are for Claude Code only. The preview entry is written in every Claude Code session, so the
app has it when it is opened in the desktop app; the rest needs the desktop app's tools.

## The preview entry

Write `.claude/launch.json` in the app folder (skip this if the file exists), naming the entry after the
app's title, and commit it (`git add .claude/launch.json && git commit -m "Add the dev server
preview"`):

```json
{
  "version": "0.0.1",
  "configurations": [
    {
      "name": "<app title>",
      "runtimeExecutable": "sh",
      "runtimeArgs": ["-c", "mkdir -p .jotsu && npm run dev 2>&1 | tee .jotsu/dev.log"],
      "port": 5173
    }
  ]
}
```

## Showing the running app

With the preview tool (`preview_start`), open `http://localhost:5173` (its `url`), so the running app
shows in the Browser pane on the right, and tell the person it is there. Start the server by the
entry's name only in a later session that runs in the app folder: the preview tool reads
`.claude/launch.json` from the session's folder, which is still the old one until the move below.

## Moving the session into the app

- If you can move this session to another folder, move it to the `Folder:` path `jotsu-create-app`
  printed. The move takes effect when your turn ends, so keep using full paths until then.
- If you can rename this session and file it in the sidebar's sections, name it after the app's title
  (the one given to `--title`, or for `--app` the app's name in Jotsu) and file it in the
  app's section, `<organization name> / <app title>`, as `sessions.md` beside this file describes. The organization is the one
  `jotsu-login --check` named.
- If you can't move it, tell the person to open the folder in Claude Code (`cd <folder> && claude`).
