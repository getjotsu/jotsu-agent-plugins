# Jotsu agent plugins

This repository holds Jotsu's plugins for AI coding agents. It currently
contains the Claude Code marketplace and plugin for building Jotsu applications
locally. Claude Code runs the product, goal and build loops on the
user's machine. Jotsu provides accounts, environment variables, deployment and
the app runtime.

## Install

In Claude Code:

```text
/plugin marketplace add getjotsu/jotsu-agent-plugins
/plugin install jotsu@jotsu
```

In the Claude desktop app's Code tab, use **+ → Add plugins** after adding the
marketplace.

## Layout

- `.claude-plugin/marketplace.json`: the marketplace definition.
- `plugins/jotsu/`: the plugin (skills, agents, hooks and MCP configuration).
