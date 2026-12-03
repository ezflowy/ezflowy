# ezflowy Project Memory

## LLM Chat provider settings dialog

- The LLM Chat plugin is implemented in `src/plugins/llm_chat/index.ts`.
- On 2026-11-19, changed the request status label from `Sending to ChatGPT` to `Sending to LLM`, preserving the configured model name and ellipsis.
- Provider URL, model name, and API key are configured together in one form dialog rather than three sequential `window.prompt` calls.
- Dialog styles live in `src/plugins/llm_chat/index.sass`.
- Defaults remain `https://api.openai.com/v1/chat/completions` and `gpt-5.4`.
- Leaving the API key field blank preserves the currently stored key.
- Clicking the model-name field retrieves a fresh model list from the configured provider while keeping manual model entry available.
- Model discovery derives OpenAI-compatible `/models` endpoints from chat-completions, completions, and responses URLs; Ollama `/api/chat` and `/api/generate` URLs use `/api/tags`.
- Model discovery sends the entered or stored API key as a Bearer token and accepts both OpenAI-style `data` arrays and Ollama-style `models` arrays.
- The model picker shows loading and provider-error states, sorts and deduplicates returned model names, and closes after a selection or an outside click.
- The dialog supports Save, Cancel, Escape, backdrop cancellation, initial focus, and focus restoration.
- The editor's document-level Safari paste workaround normally focuses the hidden `#paste-hack` element after clicks; this caused dialog inputs to gain focus briefly and then lose it.
- The paste workaround now ignores form controls, editable elements, labels, and dialogs, while the LLM dialog also stops its internal clicks from bubbling to document-level handlers.
- Keyboard tabbing and initial dialog focus were unaffected; the fix targets mouse-click focus retention.
- On 2026-11-19, applied the existing LLM Agent configuration paste fix to Chat: the dialog overlay stops `paste` event propagation without preventing the default action, preserving native input paste while keeping the outline's global paste handler from intercepting it.
- Paste fix verification: `npm run verify` passed under Node 22 (TSLint, TypeScript, all 279 tests), targeted ESLint passed, and `git diff --check` was clean. Live browser paste behavior was not independently tested.
- Verification completed on 2026-11-11: TypeScript typecheck passed, all 259 tests passed, and the production build completed with existing warnings.
- Initial implementation was committed as `4ab9eb4 Combine LLM settings prompts into dialog` and pushed to `origin/master`.
- `ezflowy.iml` (IntelliJ module file) is now tracked; committed as `dd23bed Add IntelliJ IDEA module file` on 2026-11-17.

## LLM Agent plugin

- The LLM Agent plugin is implemented in `src/plugins/llm_agent/` and registered from `src/plugins/index.ts`.
- Ctrl/Cmd-Shift-A sends the current node to Codex, Grok, or Hermes through the local bridge in `server/agent_server.ts`.
- The bridge uses each CLI's structured streaming mode, binds to `127.0.0.1:7331` by default, and requires the token printed at startup or supplied through `EZFLOWY_AGENT_TOKEN`.
- Agent status and response lines are updated incrementally in rows owned by the run, so edits elsewhere in the outline remain independent.
- The run's output nodes are children of the trigger node (as of 2026-11-29): `Agent status` and the reply rows are nested under the prompt, and the final `Agent resume [provider:session-id] · done|error` line is appended as a plain child line after the reply, with an editable `Next prompt:` line as its child (no `Agent response` or `Agent resume` wrapper node), so streamed replies no longer render with double indentation. The edit lock covers both the status and response rows.
- Successful turns with a session ID leave a visible `Agent resume [provider:session-id] · done|error` line as a child of the prompt, with an editable `Next prompt:` line as its child; triggering the `Next prompt:` line resumes the same provider session (`findResume` matches the resume line among the follow-up's ancestors).
- Failed turns never create a resume node, even if the provider emitted a session ID before exiting. The plugin displays stderr as `Agent error:` in the response area and in a follow-up child; if the agent streamed partial output first, that output is preserved ahead of the error.
- Completion behavior is centralized in the exported `agentCompletion` helper and covered in `test/tests/llm_agent.ts`, including empty failures, partial-output failures, and successful resumability.
- Prompt serialization uses `buildAgentPrompt`: include the selected node and all descendants in outline order as nested list items, including collapsed descendants. Strip `Next prompt:` or `Answer:` from the selected node's text.
- If any descendant starts with `Agent resume` or `Agent status`, send only the selected node's text and exclude all descendants. The selected node itself does not trigger this rule: selecting the only `Agent resume` node includes all its descendants. Follow-ups still use the selected node's or nearest ancestor's saved provider session.
- Verification on 2026-11-16: `npm run verify` passed with 270 tests and targeted ESLint passed for prompt serialization. An additional selected-resume regression test subsequently passed with all 6 LLM Agent tests.
- Codex runs bypass sandboxing and approval prompts; Grok runs use `--always-approve` (see the 2026-12-03 section). Hermes does not auto-approve. Native mid-turn request/response support requires provider-specific adapters.
- Start the bridge with `npm run agent-server`; configure its URL, token, working directory, and default provider through the LLM Agent plugin action.
- The settings dialog now opens on every run, not just when the working directory or token was missing (first-run-only dialog removed on 2026-11-17): the run action always shows the prefilled dialog before running, canceling aborts the run, and submitted values are saved. `QUICKSTART.md` was updated to describe the per-run dialog.
- The original leading-blank fix (2026-11-17) was incomplete: metadata events and split whitespace chunks could consume its one-shot state. Superseded by the per-run streaming filter and renderer filtering described below; restart the bridge after updating.
- Verification on 2026-11-11: TypeScript typecheck passed, all 259 tests passed, and the production build completed with the repository's existing warnings. Live socket binding was blocked by the execution sandbox and was not browser-tested.
- Failure-display fix verification on 2026-11-15: `npm run verify` passed (TSLint, TypeScript, and all 267 tests), targeted ESLint passed, and `git diff --check` was clean.

## Codex permissions and line-based output filtering (2026-11-19)

- Correction after review: `workspace-write` can still protect `.git`; the earlier claim that it grants writes to `.git/index.lock` was incorrect. The bridge now uses `--dangerously-bypass-approvals-and-sandbox` for fresh and resumed Codex runs, disabling Codex sandboxing and approval prompts as requested. Host permissions, credentials and any external sandbox still apply. Restart `npm run agent-server` after updating.
- The exported `commandFor` in `server/agent_server.ts` has a regression test asserting the complete fresh and resume arguments, including the bypass flag.
- Bypass correction verification on 2026-11-19: `npm run verify` passed with Node 22 (TSLint, TypeScript and 277 Mocha tests); targeted ESLint for `server/agent_server.ts` and `test/tests/llm_agent.ts` and `git diff --check` passed. Installed Codex CLI help accepts the bypass flag for fresh and resumed runs. Live bridge commit/push behavior has not been tested; the running bridge must be restarted to use the new arguments.
- Blank-line filtering moved from `stripLeadingBlankLines` to the shared module `src/shared/agent_output.ts`, which the bridge and the plugin both import. `filterAgentText(text, state)` removes leading, interior and trailing blank lines independently of chunk boundaries (separators and indentation are held in `state.pending` until a nonblank line arrives, even across chunk splits) while preserving content indentation. Empty metadata text does not advance the state; a fresh state is created for every run. `agentResponseLines(text)` splits agent output into nonblank lines only.
- The bridge streams `filterAgentText` over JSON text events, the non-JSON fallback, and the close-time stdout flush; `stripLeadingBlankLines` remains exported but now only marks the run `started` once nonblank text arrives, so metadata and split blank chunks no longer disable leading stripping early.
- The plugin renders response output as nonblank outline rows via `agentResponseLines`, deleting surplus rows when a repaint has fewer lines than before instead of leaving blank rows.
- `test/tests/llm_agent.ts` uses `assert` (strict) for the new tests: `commandFor` sandbox args, `filterAgentText` across every chunk split and char-by-char, `agentResponseLines` nonblank filtering, and `stripLeadingBlankLines` staying unstarted through blank chunks.
- Verification on 2026-11-19: `npm run verify` passed (TSLint, TypeScript, 277 Mocha tests). Committed as `3d885c0 Run Codex in workspace-write sandbox and filter agent output by line` and pushed to `origin/master`.

## Agent response placement (2026-11-19)

- LLM Agent appends `Agent status` followed by the reply rows after the triggering node's existing children, using the explicit child count as the insertion index.
- Passing `-1` to `Session.addBlocks` with multiple rows appends the first row but increments the next insertion index to `0`, placing the response before existing children. Use an explicit insertion index when appending this pair.
- Validation under Node 22.22.2: `npm run verify` passed (TSLint, TypeScript, 277 Mocha tests), targeted ESLint passed, and `git diff --check` passed. Live browser placement was not independently verified.

## Hermes history visibility (2026-11-17)

- Hermes defaults finite `chat -q` runs to source `oneshot`, which human history pickers hide. Read-only inspection of the installed Hermes implementation and local state database confirmed this source exists for saved runs; a missing picker entry does not mean the transcript was lost.
- `server/agent_server.ts` now adds `--source cli` for new Hermes conversations, making outline conversations eligible for `/resume` history. Resumed runs retain their original source and receive no creation-source override. Restart `npm run agent-server` after updating.
- Existing hidden conversations can be opened directly using `/resume SESSION_ID` in Hermes or `hermes --resume SESSION_ID` in a terminal. Copy the ID from the outline's `Agent resume [hermes:SESSION_ID]` node. This fix does not migrate existing session records.
- `src/plugins/llm_agent/QUICKSTART.md` documents the source selection, bridge restart, and older-session recovery.
- Validation under Node 22.22.2: `npm run verify` passed (TSLint, TypeScript, 271 Mocha tests), targeted ESLint on the bridge passed, fresh/resumed Hermes argument checks passed, and `git diff --check` was clean. Live conversation creation and picker visibility were not tested.

## LLM response edit locks

- LLM Chat no longer blocks the global key queue while awaiting `fetch`; the submitted node and its descendants are locked while the rest of the outline remains editable.
- LLM Chat replaces the submitted node's children when the response arrives, so its lock protects that entire subtree and is bypassed only for the plugin-owned replacement.
- LLM Agent locks the generated status and response sibling subtrees while streaming. Newly generated response rows are added to the active lock, while the source prompt and unrelated outline rows remain editable.
- LLM Agent releases its output lock on completion, bridge failure, or socket closure. The final resume and `Next prompt:` rows are editable after completion.
- Edit locks are enforced at the mutation layer, including structural edits, undo, and redo. Mutations report their affected rows so operations that would indirectly alter a locked descendant are also rejected.
- Locked rows receive a shared visual cue: shaded background, reduced opacity, lock glyph, `not-allowed` cursor, tooltip, and `aria-readonly` state.
- `Session` emits `editLocksChanged`; the visible `SessionComponent` subscribes directly and refreshes immediately when rows are locked or unlocked, without requiring a click.
- Verification on 2026-11-12: `npm run verify` passed with 260 tests, and the production build succeeded with the existing Firebase source-map and LLM Chat ESLint warnings.
- `ezflowy.iml` (IntelliJ module file) is now tracked; committed as `dd23bed Add IntelliJ IDEA module file` on 2026-11-17.

## Chat subtree lock repaint regression (2026-11-19)

- The shared `editLocksVersion` repaint fix in `5fd3499` also covers LLM Chat: lock acquisition and release invalidate every nested block, including visible descendants whose cached text and cursor state are unchanged.
- Added a regression in `test/tests/line_repaint.ts` that simulates mounted block updates through `shouldComponentUpdate` and checks the rendered lock class and `aria-readonly` state on a Chat prompt, child, and grandchild. It verifies that an unrelated sibling stays unlocked and that release alone clears all visible lock cues.
- No additional runtime change was needed in this checkout. Live browser behavior has not been independently verified; reload the running app to pick up the shared repaint fix.
- Validation under Node 22.22.2: `npm run verify` passed (TSLint, TypeScript, 280 Mocha tests), targeted ESLint on the regression test passed, and `git diff --check` passed.

## Agent completion lock repaint (2026-11-19)

- Agent completion released edit locks and emitted `editLocksChanged`, but `BlockComponent.shouldComponentUpdate` skipped unchanged cached blocks, leaving their lock cues visible until another update.
- `SessionComponent` now increments `editLocksVersion` on lock notifications and passes it through every nested `BlockComponent`. A revision change forces blocks to repaint even when their cached rows and cursor state are unchanged.
- `test/tests/line_repaint.ts` covers invalidation on lock acquisition and release, propagation to nested blocks, and retained render skipping when the revision is unchanged.
- Validation under Node 22.22.2: `npm run verify` passed (TSLint, TypeScript, 278 Mocha tests); targeted ESLint and `git diff --check` passed. Live browser behavior was not independently verified.

## Agent status and streaming repaint (2026-11-17)

- Replacing existing Agent status or response text updated the document cache without notifying the outline to render. New response rows triggered lock-change notifications, so repaint appeared to depend on adding lines or clicking in the outline.
- `Document.setLine()` now emits `lineChanged` after updating the cache and persisting the text. `SessionComponent` subscribes through its existing promise-debounced update function and removes the listener on unmount. This covers status replacements and character streaming within existing rows.
- Regression coverage in `test/tests/line_repaint.ts` checks notifications with current cached text, unchanged row structure, and listener cleanup. Live browser repaint has not been independently verified.
- Validation under Node 22.22.2: `npm run verify` passed (TSLint, TypeScript, 272 Mocha tests), targeted ESLint passed, and `git diff --check` passed. `npm run build` succeeded with the existing Firebase source-map warnings and outdated Browserslist-data notice.

## Lint gotcha (upstream vimflowy)

- `src/assets/ts/components/settings/backendSettings.tsx` builds a Firebase console URL with a *literal* `'${firebaseProjectId}'` placeholder string (not interpolation). That trips ESLint `no-template-curly-in-string`; inlining it or concatenating the pieces just shifts the warning (e.g. `no-useless-concat`). Fixed with an inline `eslint-disable-next-line` comment documenting the placeholder.

## Selected-subtree Markdown export (2026-11-14)

- `Ctrl+M` copies the selected node and all of its descendants to the system clipboard as Markdown. The selected node is plain top-level text; its children use Markdown list syntax, with deeper descendants represented as nested list items. The command works in both NORMAL and INSERT modes, preserves inline Markdown in node text, and includes children even when the selected node is collapsed. Cmd+M is intentionally not mapped because macOS reserves it for minimizing the front window, so browsers may not deliver it to vimflowy.
- The core action is `copy-selected-as-markdown`. Its default mappings live in `src/assets/ts/configurations/vim.ts`; the action is registered in `src/assets/ts/definitions/meta.ts`.
- `Session.exportSelectedMarkdown()` serializes from `session.cursor.row`, emits the selected node text without a list marker, and formats descendants with two-space nested-list indentation. The action emits the `copyToClipboard` session event, which `src/assets/ts/app.tsx` handles through the asynchronous Clipboard API with the legacy `execCommand('copy')` method as a fallback. The async API is required because subtree serialization completes after the original keyboard event, when browsers can reject the legacy copy operation. The UI reports whether the copy succeeded. This explicit export is independent of the yank register and the `copyToClipboard` client setting.
- Regression coverage is in `test/tests/export.ts` and exercises both Ctrl in NORMAL mode and Cmd in INSERT mode. The implementation and clipboard fix passed `npm run verify` (TSLint, TypeScript, and the full Mocha suite) plus ESLint on the changed source files.
- Keep this feature in core unless it grows into a configurable export suite. Plugins can register actions and mappings, but the browser clipboard bridge is a core UI concern and plugins are disabled by default.

## Search responsiveness (2026-11-15)

- Global (`/`) and local (`Ctrl:/`) search retain the existing case-insensitive, whitespace-separated substring semantics. The default result cap is 50 rows.
- `Menu` debounces queries by 120 ms, assigns a generation to each query, ignores stale full and partial results, exposes a `searching` state, and emits `updated` when progressive or final results arrive. It also tracks which query generation produced the visible results: `Ctrl+J`, `Ctrl+K`, and Enter act immediately once the current scan has published progressive results, but still flush a pending debounced query when no current results exist. This allows jumping to matches before a long scan finishes without selecting stale results. Disposing a menu cancels pending work.
- `Document.search()` accepts candidate paths, cancellation and progress callbacks. It yields to the browser event loop every 250 visited rows. Extended queries reuse previous candidates only when the earlier result set was exhaustive; never refine from a capped result set because matching rows beyond the cap would be lost.
- The search UI publishes matches progressively and displays `Searching...` while a scan is active. Each loaded `CachedRowInfo` stores normalized lowercase text for case-insensitive search. Structural, collapsed-state and plugin-data cache updates preserve that string; `setLine()` rebuilds it when row text changes. Case-sensitive search continues to read the original line.
- These changes improve perceived responsiveness but do not change the remote-search architecture: socket-server and direct Firebase searches still traverse document rows through the client. A future backend search RPC and persistent index are documented as scaling directions in `docs/search.md`, not as implemented behavior.
- Regression coverage is in `test/tests/menu_responsiveness.ts` and `test/tests/search_cache.ts`, with existing behavior covered by `test/tests/search.ts`. The progressive-navigation implementation passed `npm run verify` with 264 Mocha tests, ESLint on changed files, and `git diff --check`.

## Search result breadcrumbs (2026-11-16)

- Global and local search results show a breadcrumb trail above each matching row, from the document root (home icon) through the row's parent. The matching row remains directly below the trail.
- Search reuses `BreadcrumbsComponent` and its line-rendering hooks. Its optional `compact` prop uses 12px text and a 3px bottom margin; normal page headers retain 20px text and a 10px margin. Search breadcrumbs are informational, with no click handler.
- `definitions/menu.tsx` loads ancestor text when preparing results and supplies an optional `MenuResult.breadcrumbs` node, rendered by the menu component. Other menu results are unaffected.
- Validation: `npm run verify` passed with 264 Mocha tests; ESLint on all four changed source files and `git diff --check` passed. Browser appearance has not been independently verified.

## Lint cleanup (2026-11-16)

- Removed the redundant `/* globals describe, it */` (and `afterEach` in `test/testcase.ts`) headers: ESLint's `react-app/jest` preset already provides the mocha globals, so the JSDoc `globals` comment made ESLint report `@typescript-eslint/no-redeclare` for every test file. 66 ESLint warnings across 33 files dropped to 0.
- Also fixed the remaining warnings: unnecessary `\\.` / `\\'` escapes (`src/plugins/llm_chat/index.ts`, `src/plugins/examples/index.ts`) and the mixed `&&`/`||` in the LLM chat reply extraction, parenthesized to `(message && message.content) || ''`.
- Verified: `npm run verify` (tslint + tsc + 269 tests) passed, ESLint is clean, `npm run build` completed with only the pre-existing Firebase source-map warnings, and `git diff --check` is clean.

## Agent error output and cleanup (2026-11-19)

- Failed LLM Agent runs keep the error and any partial output under `Agent response`, remove standalone `session_id:` metadata from the error, and no longer append a duplicate error under the source prompt.
- When a failed run has a session ID, its `Agent resume [provider:session-id]` row and editable `Next prompt:` child are added under `Agent status [error · provider]`. Successful runs retain their existing resume placement; failures without a session ID do not offer resume.
- Completion, bridge error messages, connection errors and premature socket closure use one guarded finalizer. It cancels pending render timers, finishes rendering, and releases output edit locks and closes the socket in `finally`; later terminal messages cannot duplicate completion output. Rendered rows extend the lock only while it is active.
- Regression coverage in `test/tests/llm_agent.ts` includes session-only errors and both single-line and multiline Hermes input-required/detached messages, preserving the error text while removing redundant session metadata and allowing resume with a known session ID.
- Validation under Node 22.22.2: `npm run verify` passed (TSLint, TypeScript, 279 Mocha tests); targeted ESLint and `git diff --check` passed. Live Hermes and browser behavior were not independently tested.

## Agent resume configuration defaults (2026-11-19)

- The run action resolves the nearest `Agent resume [provider:session-id]` node before opening the configuration dialog. Agent is prefilled from that session's provider.
- Conversation working directories are saved in plugin data under `resume:provider:session-id` on completion whenever a session ID is available, including failed turns. Resuming restores that conversation's working directory instead of the latest global directory; older sessions without saved data fall back to the current directory setting.
- Bridge URL and token continue to use the latest settings. Fresh runs use the current global defaults; canceling the dialog aborts the run.
- Regression coverage in `test/tests/llm_agent.ts` checks fresh defaults, session-specific provider and directory, an explicitly empty saved directory, current bridge credentials, and legacy-session fallback.
- Validation under Node 22.22.2: `npm run verify` passed (TSLint, TypeScript, 281 Mocha tests); targeted ESLint and `git diff --check` passed. Live browser behavior was not independently tested.

## Build warning cleanup (2026-11-19)

- Firebase 8.2.1 Auth ships source maps with six Closure compiler synthetic source entries whose `sourcesContent` values are null. They are virtual sources, not missing project files. The `postinstall` hook runs `scripts/fix-firebase-source-maps.cjs` to embed empty content only for those entries in Auth's `.js.map` files. Real source content, mappings, application source maps, and warning reporting remain enabled. The repair is idempotent and reapplies on normal npm installs.
- Refreshed `caniuse-lite` and `baseline-browser-mapping` in `package-lock.json` with `npx update-browserslist-db@latest`, removing the stale Browserslist data notice. Repeat that command when the data becomes outdated again.
- Verified on Node 22.22.2: `CI=true npm run build` compiled successfully without warnings; `npm run verify` passed TSLint, TypeScript, and all 264 tests. ESLint on the new script, install-hook idempotence, and `git diff --check` also passed.

## System appearance and dark mode (2026-11-19)

- Settings → Visual theme → Appearance provides Light, Dark, Auto (system), and Custom colors. New clients default to Auto, which follows `prefers-color-scheme: dark` and repaints immediately when the operating system appearance changes. The selected `themeMode` persists in the client store, independently of document storage.
- `datastore.ts` resolves Light and Dark using the existing Default and Dark palettes. Clients with previously saved theme colors migrate to Custom colors to preserve their appearance. Editing a color snapshots the visible palette before switching to Custom colors; switching between modes retains the custom palette. Existing presets, theme import/export, and the color editor remain available.
- `AppComponent` subscribes to system appearance changes and removes its listener on unmount. It also updates page colors, native control color scheme, and CSS variables for form controls. `BlockComponent` compares a palette signature so its render optimization does not leave existing rows in the previous theme.
- Regression coverage in `test/tests/themes.ts` checks system preference changes, explicit overrides, persistence, legacy palette preservation, and custom edits across mode switches. On Node 22.22.2, `npm run verify` passed TSLint, TypeScript, and all 268 tests; ESLint on changed TypeScript files and `git diff --check` passed; `CI=true npm run build` compiled successfully. Visual browser verification remains unconfirmed because the browser access host was unavailable.

## Strikethrough keybinding fix (2026-11-28)

- The Todo plugin now toggles strikethrough with Ctrl+Enter or Cmd+Enter (meta+enter) in NORMAL, INSERT, and VISUAL_LINE modes.
- Previously NORMAL mode had only ctrl+enter, and the INSERT binding was written as `[['ctrl+enter', 'meta+enter']]`, which actually registered a two-key sequence (ctrl+enter then meta+enter) and hung the key handler waiting for the second key. Binding format is one array per key sequence: `[['ctrl+enter'], ['meta+enter']]`.
- Regression coverage in `test/tests/todo.ts` exercises meta+enter in NORMAL and INSERT and in VISUAL_LINE. `npm run verify` passed (TSLint, TypeScript, 269 Mocha tests).

## Page breadcrumbs in edit mode (2026-11-28)

- Page-top ancestor breadcrumbs, including Home, now navigate in INSERT (edit) mode as well as NORMAL mode. `SessionComponent` supplies its existing `onCrumbClick` handler in both modes; navigation continues to use `session.zoomInto()`, save, and rerender.
- Search-result breadcrumbs remain informational and non-clickable.
- Verified on Node 22.22.2: `npm run verify` passed TSLint, TypeScript, and all 269 Mocha tests; ESLint on the changed component and `git diff --check` passed. Browser interaction was not independently checked.

## Grok session titles (2026-11-28)

- Fresh Grok (formerly Cursor) chats are titled "New Agent" by the Grok app. A `--name` flag was briefly added for fresh invocations, based on third-party docs; the installed CLI (2026.11.22, at `/Users/ivo.sele/.local/bin/cursor-agent`, now invoked as `grok`) has no such flag — it is silently ignored — so the flag was removed. Chat titles cannot be set from the bridge today.
- The bridge spawns `grok` via its own `PATH`; ensure the Grok Build installation is available there. The Grok chat path in the bridge was unverified at the time. Regression test in `test/tests/llm_agent.ts` asserts fresh invocations carry no title flag.

## LLM Agent streaming render fix (2026-11-28)

- Long agent responses burned CPU because every repaint rewrote every response row on every streamed chunk; the plugin kept rendering after the LLM finished; hidden tabs got starved (setTimeout throttling); and fresh data was lost when the tab froze or crashed.
- The render loop in `src/plugins/llm_agent/index.ts` now tracks `renderedLines` and writes only rows whose text actually changed per repaint, so long responses no longer re-write every row per chunk.
- At most one render runs at a time; a render requested while one is in flight sets `renderPending` and collapses into a single re-render of the latest text when the in-flight one settles, replacing the unbounded `renderQueue` chain.
- `scheduleRender` returns early once the run is finished, so the plugin stops streaming work when the bridge sends `done`. `finish()` clears the pending timer, waits for any in-flight render, then writes the final state (response, status line, resume node) directly.
- In hidden tabs, `scheduleRender` renders immediately instead of waiting on a throttled `setTimeout`; each render is cheap now, so background tabs keep the outline fresh.
- `visibilitychange` (hidden) and `pagehide` handlers flush pending renders so the last known state is written before the tab freezes or dies. Listeners are removed in `finish()`. A real crash cannot be caught client-side; the last written state is the durable part.
- Render and finalize errors are logged via `src/shared/utils/logger.ts` instead of being silently swallowed.
- Validation under Node 22.22.2: `npm run verify` passed (TSLint, TypeScript, 286 Mocha tests — one pre-existing unrelated line_repaint failure, also failing on the clean tree); targeted ESLint clean; `git diff --check` clean. Live browser streaming and crash behavior were not independently tested.

## LLM Agent provider selection and resume dialog (2026-11-28)

- The per-run dialog pick is now authoritative for new sessions: `provider` comes from `settings.provider` (the dialog's pick), and resume is only applied when `resume.provider === provider` (exported `resolveResume`, also guards stale paths).
- While resuming, the Agent combo is read-only (`settingsDialog(settings, {disableProvider: true})`): disabled select plus a hint line, focus moves to the bridge URL field, and the saved session always uses the provider that created it. Saving a resume no longer overwrites the configured default provider — the saved settings keep the previously configured default while the runtime resume uses the session provider.
- `getSettings` now validates the saved provider: values outside `['codex','grok','hermes']` fall back to `codex` instead of submitting an empty provider to the bridge (legacy `cursor` values normalize to `grok`).
- `settingsDialog` and the `Provider`/`Settings`/`ResumeInfo` types are exported; regression coverage in `test/tests/llm_agent.ts` uses jsdom (no type declarations — required via `require` with a tslint disable) for a fresh-session pick (hermes → codex) and the read-only resumed-provider case, plus `resolveResume` unit tests.
- Validation under Node 22.22.2: `npm run verify` passed (TSLint, TypeScript, 289 Mocha tests — one pre-existing unrelated line_repaint failure, also failing on the clean tree); targeted ESLint clean; `git diff --check` clean. Live browser behavior was not independently tested.

## Line repaint tests super-set and fix (2026-11-28)

- `test/tests/line_repaint.ts` now covers both the original palette/identity block repaint tests and the outline streaming/edit-lock suites. The three original tests were ported from the vimflowy variant (same names), adapted to ezflowy's `BlockProps` (adds `editLocksVersion`) and shared `assertEqual`/`InMemorySession` helpers.
- Fixed a pre-existing failure in the "invalidates unchanged blocks on lock acquisition and release" test: freshly constructed `BlockComponent`s were asserted via `shouldComponentUpdate` without first calling `render()`, leaving `renderedTheme` as `''` so the first check always returned true. The test now calls `render()` before each assertion, matching the convention used by the palette tests. The failure pre-dated this change (verified on the clean tree).
- `docs/rendering.md` documents the three suites: block repaint (palette/identity), outline text repaint notifications (`lineChanged`), and outline edit lock repaint (`editLocksChanged`, cue clearing on release, `editLocksVersion` propagation).
- Verified under Node 22.22.2: `npm test` passed (293 Mocha tests, up from 289 with one failing), `npm run typecheck` clean.
## TSLint upgrade (2026-11-28)

- TSLint was upgraded 4.5.1 → 6.1.3 (last release). 4.5.1 built its language-service host without `fileExists`, which TypeScript 5.9 requires, so every typed rule threw and was silently swallowed into one `Warning: host.fileExists is not a function` — typed checks never ran. 6.1.3 has no language-service host, so the `scripts/fix-tslint-file-exists.cjs` node_modules patch (and its `postinstall` wiring) was removed; lint is clean by design.
- The lint script now uses `--project tsconfig.lint.json`. The new `tsconfig.lint.json` extends `tsconfig.json` and adds `test` to the include so lint covers src and test as before; `tsconfig.json` itself still covers only `src`, so `npm run typecheck` is unchanged.
- `tslint.json`: removed `no-use-before-declare` (deprecated in 6.x in favor of the compiler's own checks). Replaced the direct string `member-ordering` options with the explicit `{"order": [...]}` object form — the 4 groups (static field, instance field, static method, instance method, with accessor categories) match the previous effective semantics; note that the old `private-before-public` string was already silently ignored in 4.5.1 (only `public-before-private` is recognized), so behavior is unchanged.
- The upgrade surfaced 22 latent findings that typed rules had been skipping. Fixed properly rather than silenced: 6 no-shadowed-variable (renamed shadowed locals in line.tsx, block.tsx, menu.ts, session.ts), 5 unnecessary semicolons after declarations (keyDefinitions, modes, functional, token_unfolder x2), 3 missing radix in parseInt calls (daily_notes).
- Verified on Node 22.22.2: `npm run lint` zero warnings/findings; `npm run verify` passed TSLint, TypeScript, and all 269 Mocha tests; `npm run build` compiled successfully (493.58 kB JS, 12 kB CSS, no warnings).

## Build tooling migration plan (2026-11-28)

- `npm audit fix` was run: 86 -> 39 vulnerabilities. Remaining findings are all in react-scripts' pinned dev stack (webpack-dev-server/sockjs/uuid/webpack-dev-middleware); the only `--force` fix is `react-scripts@0.0.0` (broken stub) — do not run it.
- Roadmap documented in `docs/roadmap.md`: Phase 1 migrates react-scripts -> Vite (keep `build/` outDir so Dockerfile/prod.ts unchanged; move index.html to root; `REACT_APP_SERVER_CONFIG` -> `VITE_SERVER_CONFIG` in `src/assets/ts/constants.ts` and Dockerfile; `react-app-env.d.ts` -> `vite-env.d.ts`; scripts `start`->`vite`, `build`->`vite build`). Phase 2 is a separate React 17 -> 18/19 bump (react-color is React-17-only and unmaintained — needs a deliberate replace/override decision; React 19 removes defaultProps on function components).
- Mocha tests, TSLint, tsc do NOT depend on react-scripts; they survive Phase 1 untouched.

## Upstream pull (2026-11-28)

- Merged `upstream/master` (42462c4 "Document Vite migration roadmap and audit fix state") with `git pull --no-rebase upstream master`; no rebase used.
- Conflict in `MEMORY.md` (HEAD side empty at the hunk): kept local master's more complete ezflowy-adapted line repaint section and upstream's non-overlapping "Build tooling migration plan" section; upstream's redundant vimflowy-variant "Line repaint tests" section was dropped.
- `package-lock.json` auto-merged cleanly (3879-line lockfile churn, 86 -> 39 audit findings); `docs/roadmap.md` added.
- After merge: `npm install --legacy-peer-deps` (51 added / 167 removed / 151 changed), `npm run build` compiled successfully (518.31 kB gzip JS, 12.6 kB CSS), `npm test` 293 passing.
- Merged and pushed to `origin/master` as `33c5906`.

## Deterministic outline formatting and LLM Chat (2026-11-29)

- Shared parsing/formatting was extracted to `src/shared/outline_format.ts`: bullet/numbered-marker cleanup, indentation parsing, outline normalization, and sentence splitting. Both local formatting and LLM Chat response processing use it. See `docs/formatting.md` and `src/plugins/llm_chat/README.md`.
- Core action `format-outline` invokes `Session.formatSelectedOutline()` without the LLM Chat plugin or a network request. Default shortcuts are Cmd-Shift-F / Ctrl-Shift-F in Normal and Insert modes. Internal bindings are `meta+F` / `ctrl+F` because `keyEmitter.ts` encodes Shift on letters as uppercase; do not replace them with `meta+shift+f`. Ctrl-F and Ctrl-/ remain Normal-mode local search shortcuts.
- Local formatting considers sibling indentation before stripping markers, including repeated wrappers such as `-   - Child` and remaining markers after paste removes an outer `- `. Starting at a parent also includes contiguous following sibling rows with deeper encoded indentation, stopping at the first same/shallow row. Existing rows are moved to preserve metadata, collapse state and clone links. Generated sentence children precede existing children; collapsed descendants are processed without changing their collapse state. Edit locks are checked across affected subtrees, and one undo reverses an invocation.
- Sentence splitting keeps the first sentence in the original node and creates sibling children for later segments. Periods/semicolons split before whitespace plus text; without spaces, a period splits before an uppercase ASCII letter (`home.Now`) and a semicolon before any non-whitespace character (`rest;then`). Punctuation stays attached. HTTP(S)/www URLs, Markdown links, inline code and common abbreviations are protected. This is heuristic: lowercase missing-space sentence starts and missing hierarchy/delimiters are not inferred.
- LLM Chat prompt separators now use actual newlines; the obsolete example was removed. The prompt asks the LLM to join fragments but leave multiple sentences/semicolon clauses in their original item for deterministic postprocessing. Requests no longer set temperature; both temperature and reasoning_effort default to the provider/model, and reasoning effort is configurable in the chat config UI (Default sends no explicit reasoning_effort).
- LLM Chat still parses responses, removes a repeated selected-node title, splits sentences/clauses, then replaces the selected node's children. It retains the selected node's own text. Local sibling-row repair is additional document-level behavior, not an extra pass over LLM response rows.
- bby comparison: Gemma 4 under Ollama reported NVFP4, while oMLX used affine 4-bit. Default Ollama requests generated reasoning whereas oMLX answered directly. With temperature zero and thinking disabled, a small sample produced identical correct results with a clearer prompt. The larger supplied linter comparison still showed hierarchy differences between engines; do not claim engine equivalence or a proven template defect.
- Regression coverage: `test/tests/llm_chat.ts`, `test/tests/outline_format.ts`, and `test/fixtures/outline-format-linters.md`. Latest code verification under Node 22.22.2 passed `npm run verify` (317 tests), targeted ESLint, `git diff --check`, and `npm run build`. Keyboard actions were exercised through the test harness; native browser shortcut handling was not independently exercised.
- The running local production servers serve `build/`, not TypeScript source. A stale bundle initially omitted the formatter entirely. After the final change, all three local servers were verified serving `main.3508c811.js`; future edits require rebuilding and reloading. This bundle name is historical evidence, not a permanent expectation.

## Agent response auto-format on completion (2026-11-29)

- Layout: the status line (`Agent status [running · provider]`) and the reply rows are children of the trigger node, appended below its existing children (explicit child count as the insertion index); there is no `Agent response` wrapper node. The edit lock covers the status and response rows (extended as new reply rows are added).
- On completion, the status line is removed and its final status is merged into the `Agent resume [provider:session-id] · done|error` line, which is appended as a plain child line after the reply, with an editable `Next prompt:` line as its child. The `Agent resume` wrapper node is removed and its children are moved up one level, so nothing is lost. The parent resume line is removed only after the new resume line has been written, so the session ID is never lost in between. `resumePattern` tolerates an optional legacy `· done|error` suffix for previously created outlines; `findResume` still extracts provider and session ID from the ancestor resume line.
- The reply is never re-created or moved at completion; streaming renders into child rows via explicit insertion indices, so the status line's index is recomputed before each insert/delete.
- Completion-time auto-format (2026-11-29): after the final render, the finished response is run through the shared `outline_format.ts` logic (`parseOutlineReply` + `splitOutlineSentences`, the same pair LLM Chat and the format-outline shortcut use) via the exported `formatAgentResponse()` helper, and the flat streamed reply rows are deleted and re-added as a nested outline in the same position (inside `session.bypassEditLocks`, deletes with `{noSave: true}`, wrapped in try/catch so a formatting failure never aborts the finalize — it is only logged). The streamed display during the run is unchanged. `cleanLine` strips only list/checkbox markers, never bold, inline code, links or headings; regression coverage in `test/tests/llm_agent.ts` (`formatAgentResponse` output shape plus a bold/italic/code/links/headings preservation test).
- Verification: `npm run verify` passed (TSLint, TypeScript, 322 Mocha tests), including `resumePattern` legacy/merged-suffix regression tests and the new formatting tests. Live browser streaming was not independently exercised.

## Expanded-outline rendering (2026-11-29)

- `BlockComponent` in `src/assets/ts/components/block.tsx` caches child React elements by immutable `CachedRowInfo` identity. Unselected, unchanged siblings reuse their elements; an unchanged child list with no descendant selections can reuse its entire children container. Cursor and selection paths remain eligible for rendering, including when the cursor stays put, to preserve active-row plugin hooks.
- `RowComponent.shouldComponentUpdate()` skips ancestor text rendering when only the cached descendants change. Row-info, cursor/selection, palette, path, interaction, and relevant row-style changes still invalidate the text render.
- `CursorsInfoTree.sameSelection()` and `sameChildSelections()` in `src/assets/ts/cursor.ts` compare selection values across rebuilt cursor trees. Rendering can reuse empty cursor branches across updates, reducing allocations for large outlines. Child-element reuse also checks session, path, cursor placement mode, click handlers, palette signature, and session mode. Collapsed branches release their cached element trees; loading placeholders are retried rather than retained as completed children.
- Plugin changes affecting inactive rows must refresh their cached render data through `PluginApi.updatedDataForRender(row)`; cached row objects and row-info objects must retain their immutable update semantics. See [Rendering](docs/rendering.md) for the rendering flow, cache rules, and remaining costs.
- Added seven regression tests in `test/tests/render_performance.ts`: moving within one of 2,000 visible rows reuses 1,999 sibling elements; other cases cover cursor transitions, editing, theme/handler/path invalidation, parent editing, collapse/re-expansion, active-row refresh, ancestor text, and selection paths involving clones.
- Validation on Node 22.22.2: `npm run verify` passed TSLint, TypeScript, and all 279 Mocha tests; ESLint on changed source/test files and `git diff --check` passed. `CI=true npm run build` succeeded with six Firebase Auth synthetic-source-map warnings. These tests inspect component output and element identity without a browser DOM; browser frame rate and interaction latency have not been measured. This change reduces update work but does not virtualize the outline or reduce its initial DOM size.

## Edit-lock repaint and promise-debounce hardening (2026-11-29)

- Row-level repaint fix: `RowComponent.shouldComponentUpdate()` previously compared `session.isRowEditLocked()` read from the live session on both sides of the comparison — always equal, so rows never re-rendered when the lock was acquired and only the cursor row painted the locked cue (`node-text--locked` / `aria-readonly`). `editLocksVersion` is now threaded through `RowProps` and compared directly, so every locked row repaints. Regression test in `test/tests/line_repaint.ts`; `render_performance.ts`'s direct `RowComponent` construction passes `editLocksVersion: 0`.
- `promiseDebounce()` in `src/assets/ts/utils/functional.ts` had no rejection handler: a rejected async `fn` (the SessionComponent `update()` it wraps) left `running` stuck `true` and every later call silently swallowed. A rejection handler now logs via the shared logger and resets `running` / `pending`; regression test in `test/tests/functional.ts`.
- Verification on Node 22.22.2: `npm run verify` passed TSLint, TypeScript, and 331 Mocha tests (including both regression tests). Live browser check on a dev server: locking the subtree of the `Features` row painted locked cues on exactly the visible subtree rows (15 of them) and released back to 0; rows outside the subtree stayed unlocked. The stale static build on port 3000 predates this fix — use a fresh dev server (e.g. `PORT=3100 npm start`) for live checks.

Upstream (phaze9/vimflowy PR #3, merged as f4b2d3a) carries the same promiseDebounce hardening — the fork's section subsumes it; the row-level edit-lock fix remains fork-only.

## Grok session titles

- Same as above (2026-11-28 section): the `--name` flag was removed because the installed CLI (2026.11.22) does not support it; chat titles cannot be set from the bridge. See that section for the full history.

## Grok headless approval interruption (2026-12-03)

- Applied `/Users/Shared/ezflowy-cursor-always-approve.patch` from the other macOS account, with corrections described below. The installed `cursor-agent` (now invoked as `grok`) reports Grok Build 2.0.7.
- The user supplied the other account's analysis of session `b26db9d7-eb7d-49ca-910c-371bb78ee409`: headless tool approval was refused, the session stopped mid-call, and the process exited zero without a final result. Keeping stdin open did not help; `--always-approve` allowed completion. Those private session logs were not independently accessible from this account.
- Fresh and resumed Grok invocations now include `--always-approve`. Deny rules and administrator restrictions still apply. Stdin handling is unchanged.
- `turnFinished` recognizes `result` and `end`; `settleRun` turns a zero exit without completion into a failure, using stderr or `Agent exited before answering`. The completion requirement is scoped to Grok so successful Codex and Hermes turns are not rejected. The shared line parser also handles a final JSON event without a trailing newline.
- Updated plugin README and quickstart with provider approval behavior, Grok history commands, completion handling, and bridge restart instructions. Removed obsolete machine-specific PATH claims from the README.
- Verified under Node 22.22.2: `npm run verify` passed (332 tests), targeted ESLint passed, and `git diff --check` passed. Regression tests cover fresh/resumed Grok flags and early-exit settlement. A live Grok tool run was not repeated in this account. Restart `npm run agent-server` to load the updated bridge.

## Cursor → Grok rename (2026-12-03)

- Provider `cursor` was renamed to `grok` throughout the LLM Agent plugin and bridge: `Provider` type, resume pattern (new lines emit `grok`; legacy `cursor` lines still parse and normalize to `grok`), settings validation, dialog options, and the bridge's command construction. The Grok Build CLI is invoked as `grok` (was `cursor-agent`); `-p --always-approve --output-format stream-json` and `--resume SESSION_ID` are unchanged.
- Legacy saved sessions keep working: `resume:cursor:<id>` settings keys are still read as a fallback, and `resume:cursor:<id>` resume lines resolve to `grok`. Legacy `cursor` settings values normalize to `grok`.
- Restart `npm run agent-server` to load the renamed bridge; verify the `grok` binary is on the bridge's `PATH`.
