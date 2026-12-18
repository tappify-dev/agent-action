# Tappify agent action

The workflow Tappify starts in your repository when someone tags an agent, such as `@Claude`, on a piece of
feedback. The agent runs on your GitHub Actions, with your own credential, and Tappify only receives the
files it changed.

You don't use this repository directly. Tappify's setup adds two files to your repository:

- `.github/workflows/tappify-agent.yml`, a short file that calls the workflow here;
- `.tappify/check.sh`, the check a change must pass. Edit it freely. Exit code 0 means pass.

```yaml
name: Tappify code fix
on:
  repository_dispatch:
    types: [tappify-code-fix]
permissions: {}
jobs:
  fix:
    permissions:
      contents: read
      id-token: write
    uses: tappify-dev/agent-action/.github/workflows/code-fix.yml@v1
    with:
      agent: claude
      runner: linux
    secrets:
      agent_token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
```

## What a run does

| Job | Permissions | What it does |
|---|---|---|
| Ask Tappify what to fix | `id-token: write` | Proves to Tappify which run this is, and saves the instruction and the screenshot as an artifact kept for one day. |
| Make the change and check it | `contents: read` | Checks out the commit without credentials, installs packages, runs the agent, runs `.tappify/check.sh`, and saves the changed files as an artifact kept for one day. |
| Tell Tappify the result | `id-token: write` | Sends the changed files, or the reason there are none. |

Tappify, not this workflow, commits the change, to a `tappify/tweaks-…` branch with a draft pull request.
Nothing is merged for you.

## What it can and cannot do

- **Your credential stays with you.** `agent_token` is read from your repository's secrets by the step
  that runs the agent. It is never sent to Tappify.
- **Nothing here can push.** No job has write access to your repository.
- **The agent only gets file tools:** read, edit, write and search. It cannot run commands or reach the
  network through its tools.
- **The check is run by the workflow, not by the agent**, so the agent cannot claim a pass. When the check
  fails, its output goes back to the agent, at most twice. If it still fails, the check runs once more
  without the change, to tell a broken change from a check that was already failing.
- **Changes to `.github/workflows`, `.github/actions` and `.tappify` are undone** before the check runs,
  and Tappify refuses them again when it receives the result.
- **Feedback text is treated as data.** It is written to a file the agent reads. It is never put into a
  shell command, a workflow expression, an environment variable or a job output.
- **Binary files, more than 50 files, or more than 700,000 bytes of changes are refused.**

Use it on private repositories only: the run's logs and artifacts hold your testers' feedback and
screenshots, and on a public repository anyone could read them.

## Inputs

| Name | Meaning |
|---|---|
| `agent` | The agent to run. Only `claude` for now. |
| `runner` | `linux` (the default), or `macos` for projects that only build on a Mac. macOS minutes cost more. |
| `agent_token` (secret) | For Claude: the token printed by `claude setup-token`. A subscription token belongs to the person who made it, so every fix in the repository uses that person's plan. |

## Development

```sh
node --test
```

The scripts in `src` have no dependencies. Third-party actions are pinned to commit hashes.
