# Outline formatting

Press **Cmd-Shift-F** or **Ctrl-Shift-F** to format the selected node and its
subtree locally. The shortcut works in Normal and Insert modes and does not
require the LLM Chat plugin, a provider, or network access. Local search remains
on **Ctrl-F** or **Ctrl-/** in Normal mode.

## Scope and hierarchy

The formatter repairs Markdown embedded in node text and indentation encoded
across sibling rows. It recognizes spaces, tabs, numbered markers, common bullet
markers, and repeated markers such as `-   - Child`. Paste can remove an outer
bullet; the remaining marker is also used as a nesting cue.

When starting on a parent line, the formatter also includes immediately following
sibling rows whose encoded indentation is deeper than that line. It stops at the
first row at the same or a shallower level. For example, select the first line:

```markdown
- Repairs requiring interpretation:
- - Joining sentence fragments.
- - Recovering missing breaks.
```

The result is:

```markdown
Repairs requiring interpretation:
    - Joining sentence fragments.
    - Recovering missing breaks.
```

The formatter compares indentation columns rather than requiring a fixed number
of spaces. Two-, three-, and four-space nesting are supported. Existing rows are
moved rather than recreated, preserving their metadata, collapse state, and clone
links. Sentence children are inserted before existing children. Collapsed
descendants are included; their collapse state is retained.

One undo reverses a formatting invocation. The formatter checks the affected
subtrees for active edit locks before making changes.

## Sentence and clause splitting

The first sentence stays in the original node. Each later sentence or clause
becomes a separate child, in order:

```text
Go home.Now rest;then continue.
```

becomes:

```markdown
Go home.
    - Now rest;
    - then continue.
```

Periods and semicolons split when followed by whitespace and more text.
Without whitespace, periods split before an uppercase ASCII letter (`home.Now`),
and semicolons split before any non-whitespace character (`rest;then`). Delimiters
stay attached to the preceding text. Question marks and exclamation marks are
not currently splitting delimiters.

URLs beginning with `http://`, `https://`, or `www.`, Markdown links, inline code,
and a set of common abbreviations are protected. Missing-space period splitting
leaves ordinary decimals, version numbers, and lowercase file extensions intact.
These are text heuristics, not a complete Markdown or language parser: ambiguous
abbreviations, unusual link/code syntax, and lowercase missing-space sentence
starts may need manual editing. Unmarked hierarchy and missing delimiters cannot
be recovered reliably. Rerun from the original text if a previous operation
already removed its indentation cues.

## LLM Chat

LLM Chat normalizes the submitted outline before sending it. Its prompt focuses
on answering the question or task in the first line — reformatting or analyzing
the outline, text, or data as asked — and tells the model to keep child nodes
as-is by default unless the task asks to change them. It does not ask the model
to drop the first line; when the reply's first node repeats the line that sent
the request, it is removed in code. Responses are still parsed and split into
child nodes after the request completes.

The local shortcut additionally repairs indentation across existing document
rows; LLM responses are parsed as a single Markdown string. The LLM can still
change hierarchy or wording, so the local formatter is preferable when only
mechanical cleanup is needed. Joining fragments, recovering merged text, and
inferring missing hierarchy require interpretation.

See the [LLM Chat documentation](../src/plugins/llm_chat/README.md) for request
settings and response replacement behavior.

## Implementation and verification

- Shared parsing and sentence rules: `src/shared/outline_format.ts`.
- Local document edits: `Session.formatSelectedOutline()` in `src/assets/ts/session.ts`.
- Action: `format-outline`, registered in `src/assets/ts/definitions/meta.ts`.
- Default bindings: `src/assets/ts/configurations/vim.ts`. Internal key tokens are
  `meta+F` and `ctrl+F`; uppercase `F` encodes Shift.
- Tests: `test/tests/outline_format.ts`, `test/tests/llm_chat.ts`, and the supplied
  linter comparison fixture in `test/fixtures/outline-format-linters.md`.

Production servers serve `build/`. After source changes, run `npm run build` and
reload the browser to load the new bundle.
