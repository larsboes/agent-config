---
name: agent-browser
description: Drive an isolated, signed-out Chrome for Testing with the agent-browser CLI. Use for a public web page that needs JavaScript or interaction, for exploratory testing of a web app, or for an Electron app. Do not use it for signed-in browser work or native macOS apps.
allowed-tools: Bash(agent-browser:*)
---

# agent-browser

This skill is a stub. The usage guide comes from the installed CLI, so it always matches the
installed version. Before you run any other `agent-browser` command, run:

```sh
agent-browser skills get core
```

The guide ends with a table of references. Load one with `--ref <name>`. Run
`agent-browser skills list` for the specialized guides, for example `electron` or `dogfood`.

## Rules

- Use `--config ~/.agent-browser/config.json` if that file exists. Always use a unique `--session` and task-specific
  `--allowed-domains`.
- Do not attach to a daily browser, load saved state or sign in.
- Close the session only if its action policy allows it. Otherwise report the session name.
  Do not disable the policy.
- For signed-in browser work or native apps, use another tool and ask the user first.

If `skills get core` reports a missing skills directory, the guide does not match the CLI
version. [SOURCE.md](SOURCE.md#update-the-guide) has the fix.

Based on the upstream stub in
[vercel-labs/agent-browser](https://github.com/vercel-labs/agent-browser/tree/main/skills/agent-browser)
([Apache-2.0](LICENSE)), with changes listed in [SOURCE.md](SOURCE.md).
