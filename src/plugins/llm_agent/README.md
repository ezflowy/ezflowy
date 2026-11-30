# LLM Agent

LLM Agent runs a local coding-agent CLI from the current outline node. It supports Codex, Cursor, and Hermes through the provider-neutral WebSocket bridge in `server/agent_server.ts`.

## Setup

Start the bridge before using the plugin:

```sh
npm run agent-server
```

The bridge listens only on `127.0.0.1` by default and prints a generated access token. In ezflowy's plugin settings, enable **LLM Agent**, run **Configure the LLM Agent bridge and provider**, and paste that token and the agent working directory. Set `EZFLOWY_AGENT_TOKEN` when starting the bridge if the token should remain stable across restarts.

To change the listen address, set `EZFLOWY_AGENT_PORT` (default `7331`) and `EZFLOWY_AGENT_HOST` (default `127.0.0.1`) when starting the bridge, for example `EZFLOWY_AGENT_PORT=8080 npm run agent-server`. Update the plugin's bridge URL to match, e.g. `ws://127.0.0.1:8080`.

Put a prompt in a node and press Ctrl-Shift-A (Cmd-Shift-A on macOS). The prompt includes the selected node and all descendants, including collapsed descendants, as nested list items. If any descendant is an `Agent resume` or `Agent status` node, only the selected node’s text is sent; all descendants are excluded. Output is streamed as children of the prompt node: a status line (`Agent status [running · provider]`) followed by the reply lines. When the turn completes, the streamed reply is run through the shared `outline_format.ts` logic (`parseOutlineReply` + `splitOutlineSentences`, as used by LLM Chat and the format-outline shortcut) and rewritten as a nested outline — the same structure the format shortcut would produce. When the turn completes, ezflowy removes the status line, merges the final status into the resume line, and appends the resume line (`Agent resume [provider:SESSION_ID] · done|error`) as a plain child of the prompt, with an editable `Next prompt:` line as its child — the `Agent resume` wrapper node is removed and its children are moved up one level, so nothing is lost. The parent resume line is removed only after the new resume line has been written, so the session ID is never lost in between. Edit the `Next prompt:` child (or add descendants beneath it) and use the same shortcut to continue the conversation.

The per-run configuration dialog prefills Agent from the resume node and Working directory from the saved conversation settings. Older resume nodes without saved settings use the current working directory setting. Bridge URL and token use the latest settings. While resuming, the Agent field is read-only: the saved session belongs to the provider that created it, so the resume always uses that provider. Saving a resume does not overwrite the configured default provider.

## Provider history and resume

The outline's `Agent resume [provider:SESSION_ID]` node stores the provider's
session ID. Follow-ups continue that session through the same bridge. History
visibility also depends on the provider's own filters; a missing picker entry
does not necessarily mean the conversation was not saved. Use the same local
account and provider configuration as the bridge when looking for a session.

### Codex

The bridge starts `codex exec --dangerously-bypass-approvals-and-sandbox --json`
without `--ephemeral`, so sessions are persisted by default. Follow-ups use
`codex exec --dangerously-bypass-approvals-and-sandbox resume --json SESSION_ID`.

Both paths disable Codex sandboxing and approval prompts. Bridge-launched Codex
can run commands with the bridge user's filesystem and network permissions,
including git commit and push when credentials and host permissions allow.
`workspace-write` can still protect `.git`, so it does not guarantee that git
can create `.git/index.lock`. Restart `npm run agent-server` after updating.
An external sandbox or operating system restriction still applies to child processes.

The interactive resume picker normally excludes these non-interactive runs.
To include them across working directories:

```sh
codex resume --include-non-interactive --all
```

`--include-non-interactive` includes exec sessions; `--all` removes the
working-directory filter. To open a known session directly:

```sh
codex resume SESSION_ID
```

These options were checked against the installed CLI help. See the
[Codex CLI reference](https://learn.chatgpt.com/docs/cli/reference).

### Cursor

The bridge starts `cursor-agent -p --output-format stream-json`. Follow-ups
add `--resume SESSION_ID`. The installed CLI (2026.11.22) has no `--name` or
`--title` option, so fresh chats are always titled "New Agent" by the app —
the flag is silently ignored, not honored. Cursor documents history and direct
resume commands:

```sh
cursor-agent ls
cursor-agent --resume SESSION_ID
```

The installed CLI lives at `/Users/ivo.sele/.local/bin/cursor-agent` and is not
on the bridge's `PATH` (the bridge resolves `cursor-agent` through its own
`PATH`, which does not include that directory). Local persistence and history
visibility remain unverified; if the bridge is meant to use Cursor, the binary
must be on its `PATH`. This describes CLI history; visibility in the Cursor
editor was not verified.

### Hermes

New conversations explicitly use `--source cli` so Hermes does not classify
them as `oneshot` automation hidden from human history pickers. Restart the
bridge after updating it. Browse conversations with `/resume` in Hermes, or
open a known session using `/resume SESSION_ID` or `hermes --resume SESSION_ID`.
The recent list shows only 10 sessions at a time.

Older one-shot sessions keep their original source when resumed and can remain
hidden. The plugin does not import or relabel existing provider history.
Source classification and titles are separate: a saved session can have no
title. See the [Hermes quickstart](QUICKSTART.md) for setup and recovery by ID.

## Questions and permissions

The selected node itself does not trigger descendant exclusion: selecting an `Agent resume` node includes its descendants unless another `Agent resume` node appears beneath it.

The bridge deliberately does not auto-approve commands. It runs each turn in the agent's structured, non-interactive mode and then exits the CLI process. If an agent needs information or a permission its policy does not grant, its request or refusal remains in the outline. Answer it in `Next prompt:` and resume the saved conversation.

Native mid-turn approval controls are a future protocol extension: Hermes gateway requests, Codex app-server requests, and Cursor ACP requests should be normalized to a bridge `request` event. The plugin can then add an `Agent request [...]` node with an editable `Answer:` child and send a matching `respond` event. Until that exists, use each provider's configured safe policy; do not run the bridge with blanket approval or force flags merely to avoid a prompt.

Each run only updates the status and response rows it created. It does not replace the prompt subtree, so editing other parts of the outline remains safe while an agent is running.
