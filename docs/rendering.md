# Rendering

## LLM Agent streaming

Long agent responses are rendered incrementally into the outline as the bridge
streams them. The render path is deliberately kept cheap: a long response is
many rows, and it is repainted on every streamed chunk, so naive full re-writes
burn CPU, lag the tab, and starve background tabs.

### The flow

The bridge streams JSON text events over a WebSocket. The plugin accumulates
the response, and a throttled repaint writes the response rows. `setLine`
persists the row and emits `lineChanged`, which triggers the outline repaint.

### Problems this design fixes

- **CPU burn**: the original repaint rewrote every response row on every tick.
  Now only rows whose text actually changed since the last repaint are
  written, tracked in a `renderedLines` snapshot.
- **Work after the LLM is done**: repaints were chained on an unbounded
  promise queue, and completion awaited the whole chain, so the plugin kept
  doing full-row writes long after the bridge sent `done`. Now at most one
  render runs at a time; a render requested while one is in flight is
  coalesced into a single re-render of the latest text when the in-flight one
  settles. Scheduling is cancelled once the run is finished, and the final
  render waits for the in-flight render before writing the last state (response,
  status line, resume node).
- **Slow visible tab, starved hidden tab**: in a visible tab the throttle
  still batches rapid chunks (75 ms), but each repaint is now cheap. In a
  hidden tab, `setTimeout` is throttled to about a second, which starved the
  outline of updates; hidden tabs render immediately instead, which is safe
  because each render only touches changed rows.
- **Lost data when the tab freezes or crashes**: pending timers and in-flight
  state were lost when the tab went away. `visibilitychange` (to hidden) and
  `pagehide` listeners now flush pending renders, so the last known state is
  written before the tab freezes or vanishes. They are removed when the run
  completes.

### Limits

A real crash (tab killed, OS reclaim) cannot be caught client-side — no
JavaScript runs. The flush guarantees the last known state is written before
the tab goes away, but anything in flight beyond that is lost; the durable part
is the state persisted before the flush.

### Completion-time outline formatting

During a run the reply is rendered as a flat transcript — one row per
nonblank streamed line — because the outline must stay responsive on every
chunk. Once the run completes, the finished response is run through the
shared outline-formatting logic (`parseOutlineReply` + `splitOutlineSentences`
from `src/shared/outline_format.ts` — the same pair the LLM Chat plugin and the
format-outline shortcut use) via the exported `formatAgentResponse()` helper.
The flat reply rows are deleted and re-added in place as a nested outline, so
the final view is the same shape the format shortcut would produce.

Implementation details:

- The streamed display is untouched during the run; formatting happens once,
  after the final render, inside `session.bypassEditLocks` (deletes use
  `{noSave: true}`). The edit lock is released at the end of finalize as
  before.
- A formatting failure is logged and never aborts the finalize path — the
  flat streamed rows are still in place if it throws.
- Only list/checkbox markers are stripped and indentation re-parsed; bold,
  italic, headings, inline code and Markdown links in the reply text are
  preserved.
- After formatting, the status line is removed and its final status is merged
  into the `Agent resume` line, as before.

## Test coverage: test/tests/line_repaint.ts

The repaint path is covered by three suites in `test/tests/line_repaint.ts`.
They drive the real session/document/component code without a browser DOM:
`InMemorySession` provides a document with an in-memory cache, and the
component's `update()` is stubbed to observe the cache the way the outline
would render it, instead of mounting a React tree into a document.

### Block repaint (palette / identity)

The three original tests pin the `BlockComponent.shouldComponentUpdate`
contract: a block repaints when the palette changes (`themeMode` flips the
resolved palette, which `themeSignature` reads), and skips when nothing
changed or when only unrelated props (a fresh `CursorsInfoTree`, a fresh
`fetchData` closure) change identity. Identity checks are deliberately
insensitive to props the render path ignores.

### Outline text repaint notifications

`session.document.setLine()` persists the row and emits `lineChanged`; the
SessionComponent subscribes to that event and repaints. This test asserts that
replacement and incremental streaming (`'H'` → `'Hi'`) both trigger repaints of
existing rows, that the children list is reused rather than re-created, and
that after unmount the listener is removed — a late `setLine` does not reach
the component.

### Outline edit lock repaint

While an agent run holds an edit lock, the affected rows render with a
locked cue (`node-text--locked` class and `aria-readonly`) and the blocks
must not update. The three tests here pin the lock lifecycle:

- Acquiring a lock flips the cue on every locked row (including nested rows)
  while unrelated siblings stay unlocked; releasing the lock repaints every
  mounted row even though no text or cursor changed.
- The lock revision (`editLocksVersion`) must reach nested blocks even when
  their cached rows are unchanged: `shouldComponentUpdate` returns true after
  acquisition and release, stays referentially stable on the cached object
  across release, and settles back to false once the component has re-rendered
  against the released props.
- `RowComponent.shouldComponentUpdate()` must also compare `editLocksVersion`.
  Previously it compared `session.isRowEditLocked()` read from the live session
  on both sides of the comparison, which was always equal, so every row skipped
  re-render when the lock was acquired and only the cursor row painted the cue.
  The revision is now threaded through `RowProps` and compared directly, so
  every locked row repaints.

Together the suites cover the two notification paths the outline depends on —
`lineChanged` for text, `editLocksChanged` for lock state — and the memoization
rules that keep unchanged rows cheap while still guaranteeing a repaint when
anything visible changes.
---

## Outline rendering (expanded-outline cache)

Vimflowy reuses unchanged parts of the expanded outline during cursor movement
and editing. This reduces repeated React element construction and line-token
rendering when many rows are visible. All expanded rows still participate in
the rendered outline; viewport virtualization is not implemented.

## Rendering flow

`SessionComponent` prepares the current cursor and selection tree, loads
breadcrumb text, and passes the cached document subtree to `BlockComponent`.
Each block renders its own row and, when expanded, its children. The view root
shows its children even if its stored collapsed flag is set.

The session's `update()` is wrapped in `promiseDebounce`
(`src/assets/ts/utils/functional.ts`): at most one update runs at a time and
calls made while one is in flight coalesce into a single re-run. A rejected
update logs through the shared logger and resets the debounce's `running` /
`pending` flags, so a failure no longer wedges the repaint loop — the next
trigger repaints normally.

`CachedRowInfo` represents a row and its cached descendants. Document updates
replace affected cached objects and propagate changes to ancestors. An ancestor
whose descendants changed can retain the same `info` object for its own row.
This distinction lets the renderer update a subtree without tokenizing and
rendering every ancestor's text again.

The implementation lives in:

- [Session component](../src/assets/ts/components/session.tsx)
- [Block and row components](../src/assets/ts/components/block.tsx)
- [Document cache](../src/assets/ts/document.ts)
- [Cursor and selection tree](../src/assets/ts/cursor.ts)
- [Line tokenizer and character rendering](../src/assets/ts/components/line.tsx)

## Reusing children

Each block retains its child elements in a map keyed by `CachedRowInfo` objects.
When a child is unchanged and neither its old nor new cursor subtree contains
a selection, its existing wrapper, bullet, and nested block element are reused.
Moving between rows refreshes both the row losing the cursor and the row gaining
it. Rows on the active cursor or selection path remain eligible for rendering,
even when their selection values have not changed.

If the child array is unchanged and there are no old or new descendant
selections, the whole children container can be reused. For example, moving the
cursor within a parent row can retain all of that row's expanded children.

Child reuse also requires the same session, parent path, cursor placement mode,
character/line/bullet click handlers, theme signature, and session mode. Changes
to these inputs rebuild the affected elements. Theme and mode values are saved
separately because they can change within the existing session object.

Empty cursor branches from earlier renders can be reused instead of allocating
a fresh branch for every unchanged sibling. `sameSelection()` and
`sameChildSelections()` compare cursor positions, selected columns, and visual
selections across cursor trees, preserving the distinction between different
paths to cloned rows.

When a non-root branch collapses, its retained child elements are released.
Expanding it constructs its children again. Incomplete child data triggers a
fetch and spinner; a loading placeholder is not cached as a completed child list.

## Skipping row text work

`RowComponent.shouldComponentUpdate()` skips its text render when only the
descendant cache changes. It checks the row's own `info` identity, path, session,
cursor and selection state, cursor placement mode, palette, click handlers, and
the font size and bottom margin supplied by its parent block.

A row with the cursor in either the previous or next props remains eligible for
rendering. This preserves active-row plugin rendering even when the cursor
position stays unchanged. Changed row text or plugin data replaces row info and
invalidates the text render.

## Maintaining cache correctness

Preserve the immutable update semantics of cached row objects, their child
arrays, and row-info objects. Mutating them in place can hide a change from the
identity checks.

Plugins that change the appearance of inactive rows should call
`PluginApi.updatedDataForRender(row)` for each affected row as part of their
update flow. This refreshes cached plugin data and replaces the cached row so
its rendering can be invalidated. Render hooks on unchanged inactive siblings
may be skipped; they should not depend on being called for every keypress.

## Validation and remaining costs

[Rendering regression tests](../test/tests/render_performance.ts) exercise
component output directly without mounting a browser DOM. A 2,000-row case
verifies that moving within one row reuses the other 1,999 sibling elements.
Additional cases cover editing, cursor transitions, theme/interaction/path
changes, parent editing, collapse and expansion, active-row refresh, ancestor
text, and selection paths involving clones. Existing palette repaint tests are
in [line_repaint.ts](../test/tests/line_repaint.ts).

Validation on Node 22.22.2 on 2026-11-29 passed `npm run verify` (TSLint,
TypeScript, and 279 Mocha tests), ESLint on changed source/test files, and
`git diff --check`. `CI=true npm run build` succeeded with six Firebase Auth
synthetic-source-map warnings.

Element reuse is a structural regression check, not a measured browser speedup.
Browser frame rate, layout time, and input latency have not been measured.
Initial rendering still creates all expanded rows and the line renderer still
generates character elements. Updates involving a selected descendant can still
scan sibling lists, and broad selections or theme changes can refresh many rows.

Further optimization should start with browser profiling of a representative
large outline, separating initial mount, keyboard updates, scrolling, and broad
selection changes. Viewport virtualization and reducing character-element count
remain possible future work, requiring care around variable row heights,
character clicks, plugin output, selection, and cursor visibility.
