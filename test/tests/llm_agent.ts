import { strict as assert } from 'assert';
import { agentResponseLines, filterAgentText, AgentTextState } from '../../src/shared/agent_output';
import { DocumentStore } from '../../src/assets/ts/datastore';
import Document from '../../src/assets/ts/document';
import Path from '../../src/assets/ts/path';
import { PluginApi } from '../../src/assets/ts/plugins';
import { InMemory } from '../../src/shared/data_backend';
import {
  agentCompletion, agentResumeLine, agentRunSettings, buildAgentPrompt, formatAgentResponse, llmAgentMappings,
  resolveResume, resumePattern, settingsDialog,
} from '../../src/plugins/llm_agent';
import { blockText } from '../../src/shared/outline_format';
import { commandFor, settleRun, stripLeadingBlankLines, turnFinished } from '../../server/agent_server';

// jsdom ships no type declarations; use it loosely.
// tslint:disable-next-line:no-var-requires
const { JSDOM } = require('jsdom');

describe('LLM Agent plugin', function() {
  it('prefills resume settings from the session while retaining current bridge credentials', async function() {
    const settings = {provider: 'codex', cwd: '/current', bridgeUrl: 'ws://localhost:7331', bridgeToken: 'current-token'};
    const data: {[key: string]: any} = {
      settings,
      'resume:hermes:older-session': {cwd: '/original'},
      'resume:grok:older-session': {cwd: ''},
    };
    const api = {getData: async (key: string) => data[key]} as PluginApi;
    assert.deepEqual(await agentRunSettings(api, null), settings);
    assert.deepEqual(await agentRunSettings(api, {provider: 'hermes', sessionId: 'older-session'}), {
      ...settings, provider: 'hermes', cwd: '/original',
    });
    assert.deepEqual(await agentRunSettings(api, {provider: 'grok', sessionId: 'older-session'}), {
      ...settings, provider: 'grok', cwd: '',
    });
    assert.deepEqual(await agentRunSettings(api, {provider: 'hermes', sessionId: 'legacy-session'}), {
      ...settings, provider: 'hermes',
    });
  });

  it('reads legacy cursor resume settings when no grok key exists', async function() {
    const settings = {provider: 'codex', cwd: '/current', bridgeUrl: 'ws://localhost:7331', bridgeToken: 'current-token'};
    const data: {[key: string]: any} = {
      settings,
      'resume:cursor:legacy-session': {cwd: '/original-legacy'},
    };
    const api = {getData: async (key: string) => data[key]} as PluginApi;
    assert.deepEqual(await agentRunSettings(api, {provider: 'cursor' as any, sessionId: 'legacy-session'}), {
      ...settings, provider: 'grok', cwd: '/original-legacy',
    });
  });

  it('keeps the resume only when the dialog provider matches it', function() {
    const resume = {provider: 'hermes' as const, sessionId: 'saved-session'};
    assert.deepEqual(resolveResume(resume, 'hermes'), resume);
    assert.equal(resolveResume(resume, 'codex'), null);
    assert.equal(resolveResume(resume, 'grok'), null);
    assert.equal(resolveResume(null, 'codex'), null);
  });

  it('migrates legacy cursor resume lines and settings to grok', function() {
    const line = 'Agent resume [cursor:legacy-session] · done';
    const match = line.match(resumePattern);
    assert.ok(match);
    assert.equal(match![1], 'cursor');
    const legacy = {provider: 'cursor' as any, sessionId: 'legacy-session'};
    assert.deepEqual(resolveResume(legacy, 'grok'), {provider: 'grok', sessionId: 'legacy-session'});
    assert.equal(resolveResume(legacy, 'codex'), null);
  });

  it('includes descendants when only the selected node is an Agent resume node', async function() {
    const document = new Document(new DocumentStore(new InMemory()));
    await document.load([{text: 'Agent resume [hermes:saved-session]', children: [
      {text: 'Next prompt: Continue', children: ['More details']},
    ]}]);
    const path = (await document.getChildren(Path.root()))[0];
    const prompt = await buildAgentPrompt(path, document);
    if (prompt !== 'Agent resume [hermes:saved-session]\n- Next prompt: Continue\n  - More details') {
      throw new Error(`Unexpected resume subtree prompt: ${prompt}`);
    }
  });

  it('includes descendants in follow-up prompts unless any descendant is an Agent resume node', async function() {
    const document = new Document(new DocumentStore(new InMemory()));
    await document.load([{text: 'Next prompt: Do this', children: [
      {text: 'Details', children: ['Nested detail']}, 'Other detail',
    ]}]);
    const path = (await document.getChildren(Path.root()))[0];
    await document.setCollapsed(path.row, true);
    const prompt = await buildAgentPrompt(path, document);
    if (prompt !== 'Do this\n- Details\n  - Nested detail\n- Other detail') {
      throw new Error(`Unexpected subtree prompt: ${prompt}`);
    }
    const details = (await document.getChildren(path))[0];
    const nested = (await document.getChildren(details))[0];
    await document.setLine(nested.row, 'Agent resume [hermes:saved-session]'.split(''));
    const resumedPrompt = await buildAgentPrompt(path, document);
    if (resumedPrompt !== 'Do this') {
      throw new Error(`Expected only the selected node: ${resumedPrompt}`);
    }
  });

  it('uses the normalized key tokens for shifted letter shortcuts', function() {
    const expected = [
      ['ctrl+A'],
      ['meta+A'],
    ];
    if (JSON.stringify(llmAgentMappings['llm-agent-run']) !== JSON.stringify(expected)) {
      throw new Error('Unexpected LLM Agent shortcut mappings');
    }
  });

  it('shows an agent failure instead of offering a resume', function() {
    const completion = agentCompletion('', 1, 'Hermes failed');
    if (completion.response !== 'Agent error: Hermes failed') {
      throw new Error(`Unexpected failure response: ${completion.response}`);
    }
    if (completion.canResume) {
      throw new Error('Failed agent runs must not offer a resume');
    }
    if (completion.followUp !== 'Next prompt: ') {
      throw new Error(`Unexpected failure follow-up: ${completion.followUp}`);
    }
  });

  it('keeps detached errors resumable without redundant session metadata', function() {
    for (const detail of [
      'Input required; detached without cancelling. Resume this session interactively.',
      'Input required; detached without cancelling.\n  Resume this session interactively.',
      '',
    ]) {
      const error = `Session: local-123\n${detail}\n  session_id: local-123`;
      const completion = agentCompletion('', 1, error, 'local-123');
      assert.equal(completion.response, `Agent error: Session: local-123${detail ? '\n' + detail : ''}`);
      assert.equal(completion.canResume, true);
      assert.equal(completion.followUp, 'Next prompt: ');
    }
  });

  it('preserves partial output and appends the agent failure', function() {
    const completion = agentCompletion('Partial response\n', 2, 'provider disconnected');
    const expected = 'Partial response\n\nAgent error: provider disconnected';
    if (completion.response !== expected) {
      throw new Error(`Unexpected partial failure response: ${completion.response}`);
    }
  });

  it('keeps successful sessions resumable', function() {
    const completion = agentCompletion('', 0, 'ignored stderr');
    if (completion.response !== '(no response)' || !completion.canResume || completion.followUp !== 'Next prompt: ') {
      throw new Error('Successful completion behavior changed');
    }
  });

  it('merges the final status into the resume line', function() {
    assert.equal(agentResumeLine('hermes', 'saved-session', 0), 'Agent resume [hermes:saved-session] · done');
    assert.equal(agentResumeLine('codex', 'sess-9', 1), 'Agent resume [codex:sess-9] · error');
    assert.equal(agentResumeLine('grok', 'sess-2', 7), 'Agent resume [grok:sess-2] · error');
    const line = agentResumeLine('hermes', 'saved-session', 0);
    const match = line.match(resumePattern);
    assert.ok(match);
    assert.equal(match![1], 'hermes');
    assert.equal(match![2], 'saved-session');
    assert.equal(match![3], 'done');
  });

  it('matches legacy and status-merged resume lines', function() {
    const legacy = 'Agent resume [hermes:saved-session]'.match(resumePattern);
    assert.ok(legacy);
    assert.equal(legacy![1], 'hermes');
    assert.equal(legacy![2], 'saved-session');
    const merged = 'Agent resume [hermes:saved-session] · done'.match(resumePattern);
    assert.ok(merged);
    assert.equal(merged![1], 'hermes');
    assert.equal(merged![2], 'saved-session');
    assert.equal(merged![3], 'done');
    const mergedError = 'Agent resume [codex:sess-9] · error'.match(resumePattern);
    assert.ok(mergedError);
    assert.equal(mergedError![2], 'sess-9');
    assert.equal(mergedError![3], 'error');
    assert.equal('Agent resume [hermes:sess-1] · running'.match(resumePattern), null);
    assert.equal('Agent resume [hermes:sess-1] extra'.match(resumePattern), null);
  });

  it('runs a finished response through the outline_format logic', function() {
    const formatted = formatAgentResponse('- **Do the thing**\n  - Check https://example.com/a?x=1&y=2\n\nPlain line. Second sentence.');
    assert.deepEqual(formatted, [
      {text: '**Do the thing**', children: ['Check https://example.com/a?x=1&y=2']},
      {text: 'Plain line.', children: ['Second sentence.']},
    ]);
    assert.deepEqual(formatAgentResponse(''), ['(no response)']);
  });

  it('preserves bold, italic, code, links and headings instead of stripping them', function() {
    const formatted = formatAgentResponse([
      '**Bold** summary with `inline code` and [a link](https://example.com).',
      '- *italic* and `code` again.',
      '- # Heading-ish line',
    ].join('\n'));
    const texts = formatted.map((block) => blockText(block));
    assert.equal(texts[0], '**Bold** summary with `inline code` and [a link](https://example.com).');
    assert.equal(texts[1], '*italic* and `code` again.');
    assert.equal(texts[2], '# Heading-ish line');
  });

  it('drops only the leading blank lines an agent streams before its reply', function() {
    const state = {started: false};
    if (stripLeadingBlankLines('\n\n', state) !== '') {
      throw new Error('Leading blank lines were not stripped');
    }
    if (stripLeadingBlankLines('Hello\n\nWorld', state) !== 'Hello\n\nWorld') {
      throw new Error('Interior blank lines must stay');
    }
    if (stripLeadingBlankLines('Second paragraph', state) !== 'Second paragraph') {
      throw new Error('Only the leading blank lines of a run may be stripped');
    }
    const fresh = {started: false};
    if (stripLeadingBlankLines('No leading blanks', fresh) !== 'No leading blanks') {
      throw new Error('Clean first text was modified');
    }
  });

  it('keeps leading stripping active through metadata and split blank chunks', function() {
    const state = {started: false};
    for (const text of ['', '\n', ' \t', '\r\n', '']) {
      assert.equal(stripLeadingBlankLines(text, state), '');
      assert.equal(state.started, false);
    }
    assert.equal(stripLeadingBlankLines('Hello', state), 'Hello');
    assert.equal(state.started, true);
  });

  it('filters blank lines independently of stream chunk boundaries', function() {
    const input = '\r\n \t\r\n  Hello\r\n\r\n \t\n    World\n\n';
    const expected = '  Hello\n    World';
    for (let split = 0; split <= input.length; split++) {
      const chunkState: AgentTextState = {started: false, lineStarted: false, pending: ''};
      const chunks = ['', input.slice(0, split), '', input.slice(split), ''];
      assert.equal(chunks.map(chunk => filterAgentText(chunk, chunkState)).join(''), expected);
    }
    const state: AgentTextState = {started: false, lineStarted: false, pending: ''};
    assert.equal(input.split('').map(char => filterAgentText(char, state)).join(''), expected);
    assert.equal(filterAgentText('Fresh run', {started: false, lineStarted: false, pending: ''}), 'Fresh run');
  });

  it('renders only nonblank outline rows while preserving content indentation', function() {
    assert.deepEqual(agentResponseLines('\n \t\r\nHello\n\n  World\n'), ['Hello', '  World']);
    assert.deepEqual(agentResponseLines('\n \t\r\n'), []);
    assert.deepEqual(agentResponseLines('Partial response\n\nAgent error: failed'),
      ['Partial response', 'Agent error: failed']);
  });

  it('runs fresh and resumed Codex sessions without sandbox or approval prompts', function() {
    const fresh = commandFor({
      type: 'run', requestId: 'r1', provider: 'codex', prompt: 'do it', cwd: '/tmp/repo', token: 't',
    });
    assert.equal(fresh.command, 'codex');
    assert.deepEqual(fresh.args, [
      'exec', '--dangerously-bypass-approvals-and-sandbox', '--json', '-C', '/tmp/repo', '-',
    ]);
    const resume = commandFor({
      type: 'run', requestId: 'r2', provider: 'codex', prompt: 'again', cwd: '/tmp/repo',
      resumeId: 'session-123', token: 't',
    });
    assert.equal(resume.command, 'codex');
    assert.deepEqual(resume.args, [
      'exec', '--dangerously-bypass-approvals-and-sandbox', 'resume', '--json', 'session-123', '-',
    ]);
  });

  it('passes fresh Grok sessions without a title flag and resumed sessions unchanged', function() {
    // The Grok Build CLI is invoked as `grok` and has no --name/--title option. Fresh chats are titled
    // by the app. --always-approve is required: a headless approval refusal closes
    // the session before the model answers.
    const fresh = commandFor({
      type: 'run', requestId: 'r1', provider: 'grok',
      prompt: 'Fix the failing tests\n- more details', cwd: '/tmp/repo', token: 't',
    });
    assert.equal(fresh.command, 'grok');
    assert.deepEqual(fresh.args, [
      '-p', '--always-approve', '--output-format', 'stream-json',
      'Fix the failing tests\n- more details',
    ]);
    const resume = commandFor({
      type: 'run', requestId: 'r2', provider: 'grok', prompt: 'again', cwd: '/tmp/repo',
      resumeId: 'session-123', token: 't',
    });
    assert.deepEqual(resume.args, [
      '-p', '--always-approve', '--output-format', 'stream-json', '--resume', 'session-123', 'again',
    ]);
  });

  it('treats a headless exit with no final result as a failure', function() {
    assert.equal(turnFinished({type: 'result', subtype: 'success'}), true);
    assert.equal(turnFinished({type: 'end', stopReason: 'end_turn'}), true);
    assert.equal(turnFinished({type: 'assistant'}), false);
    assert.deepEqual(
      settleRun(0, 'permission required: folder list was not run\n', false),
      {code: 1, error: 'permission required: folder list was not run'},
    );
    assert.deepEqual(settleRun(0, '', false), {code: 1, error: 'Agent exited before answering'});
    assert.deepEqual(settleRun(0, 'ignored', true), {code: 0, error: ''});
    assert.deepEqual(settleRun(2, 'boom', true), {code: 2, error: 'boom'});
    assert.deepEqual(settleRun(null, '', true), {code: 1, error: ''});
  });
});

describe('LLM Agent settings dialog', function() {
  let savedGlobals: {document: any, window: any};
  let dom: any;

  beforeEach(function() {
    savedGlobals = {document: (global as any).document, window: (global as any).window};
    dom = new JSDOM('<!doctype html><html><body></body></html>');
    (global as any).document = dom.window.document;
    (global as any).window = dom.window;
  });

  afterEach(function() {
    (global as any).document = savedGlobals.document;
    (global as any).window = savedGlobals.window;
  });

  function submit(): void {
    const form = dom.window.document.querySelector('form') as HTMLFormElement;
    form.dispatchEvent(new dom.window.Event('submit', {bubbles: true, cancelable: true}));
  }

  it('lets a new-session user pick the provider', async function() {
    const result = settingsDialog({provider: 'hermes', bridgeUrl: 'ws://127.0.0.1:7331', bridgeToken: 't', cwd: '/tmp/repo'});
    const doc = dom.window.document;
    const select = doc.querySelector('select') as HTMLSelectElement;
    assert.equal(select.value, 'hermes');
    assert.equal(select.disabled, false);
    select.value = 'codex';
    submit();
    const settings = await result;
    assert.equal(settings!.provider, 'codex');
  });

  it('keeps the resumed provider read-only while resuming', async function() {
    const result = settingsDialog(
      {provider: 'hermes', bridgeUrl: 'ws://127.0.0.1:7331', bridgeToken: 't', cwd: '/tmp/repo'},
      {disableProvider: true});
    const doc = dom.window.document;
    const select = doc.querySelector('select') as HTMLSelectElement;
    assert.equal(select.disabled, true);
    assert.equal(select.value, 'hermes');
    assert.ok(doc.querySelector('.llm-agent-settings__hint'));
    submit();
    const settings = await result;
    assert.equal(settings!.provider, 'hermes');
  });
});
