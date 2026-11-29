# LLM Chat

Enable the **LLM Chat** plugin and press **Cmd-Shift-Enter** or
**Ctrl-Shift-Enter** in Normal or Insert mode to send the selected node and its
descendants to an OpenAI-compatible Chat Completions endpoint. Collapsed
descendants are included.

## Provider settings

Each invocation opens the provider settings dialog. Enter a complete Chat
Completions URL, model name, API key if required, and a reasoning effort (Default
sends no explicit reasoning effort). Clicking the model field
retrieves the provider's model list; manual entry is also supported. Canceling the
dialog cancels the request. Leaving the key blank preserves a previously saved
key.

The defaults are `https://api.openai.com/v1/chat/completions` and `gpt-5.4`.
Ollama and oMLX can use their `/v1/chat/completions` endpoints. Model discovery
also recognizes native Ollama `/api/tags`, but generation uses the Chat
Completions request and response format; configure the compatible endpoint.

## Formatting and generation

The outline is normalized through the shared Markdown parser before sending.
The prompt uses real newlines and focuses on answering the question or task in
the first line: reformatting or analyzing the outline, text, or data as asked.
It tells the model to keep child nodes as-is by default, to return raw Markdown
bullets with four spaces per nesting level, no headings or code fences, and
exact URL preservation. It does not ask the model to drop the first line; when
the reply repeats the selected node's text, it is removed in code after parsing.

Requests leave temperature and reasoning_effort to the provider/model defaults.
The chat configuration dialog includes a Reasoning effort setting (Default, None,
Minimal, Low, Medium, High); when a non-Default value is chosen, it is sent as
`reasoning_effort`. Leaving it on Default sends neither parameter. The plugin does
not set an output token limit or the other sampling parameters.

After receiving the response, the plugin:

1. Parses indentation and list markers into outline nodes.
2. Removes a repeated first node matching the selected node's text, retaining
   its children and any remaining response roots.
3. Splits periods and semicolons into child nodes using the shared formatter.
4. Replaces the selected node's existing children with the response nodes and
   expands the selected node if it was collapsed.

The selected node's own text is retained. Its subtree is locked while the request
runs; unrelated rows remain editable. The lock is released on completion or
failure. Empty responses and provider errors are displayed without replacing
the children.

## Local formatting

For cleanup without an LLM, use **Cmd-Shift-F** or **Ctrl-Shift-F**. This is a core
action available even when LLM Chat is disabled. It repairs indentation across
existing rows and applies the same sentence splitting rules.

See [Outline formatting](../../../docs/formatting.md) for examples, shortcut
scope, supported indentation, punctuation rules, undo behavior, and limitations.
The LLM remains useful for repairs requiring interpretation, such as joining
fragments or recovering text whose separators are missing. Its output may still
reinterpret hierarchy; it is not constrained to the original tree.

## Development

The plugin is implemented in `index.ts`, with dialog styles in `index.sass`.
Shared formatting lives in `src/shared/outline_format.ts`; request and parser
regressions are covered in `test/tests/llm_chat.ts`, and local shortcut behavior
in `test/tests/outline_format.ts`.

Run `npm run verify` under Node 22 and ESLint on changed TypeScript files.
Production servers require `npm run build` followed by a browser reload to use
updated code.
