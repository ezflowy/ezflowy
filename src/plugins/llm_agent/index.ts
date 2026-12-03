import { agentResponseLines } from '../../shared/agent_output';
import { parseOutlineReply, splitOutlineSentences } from '../../shared/outline_format';
import Path from '../../assets/ts/path';
import { PluginApi, registerPlugin } from '../../assets/ts/plugins';
import { SerializedBlock } from '../../assets/ts/types';
import { MoveBlock } from '../../assets/ts/mutations';
import logger from '../../shared/utils/logger';
import './index.sass';

export type Provider = 'codex' | 'grok' | 'hermes';
export type Settings = { provider: Provider, bridgeUrl: string, bridgeToken: string, cwd: string };
export type ResumeInfo = { provider: Provider, sessionId: string };

function resumeSettingsKey(resume: ResumeInfo): string {
  return `resume:${resume.provider}:${resume.sessionId}`;
}

function normalizeProvider(provider: string): Provider {
  return provider === 'cursor' ? 'grok' : provider as Provider;
}

export function resolveResume(resume: ResumeInfo | null, provider: Provider): ResumeInfo | null {
  if (!resume) { return null; }
  const normalized = normalizeProvider(resume.provider);
  return normalized === provider ? {...resume, provider: normalized} : null;
}

export async function agentRunSettings(api: PluginApi, resume: ResumeInfo | null): Promise<Settings> {
  const settings = await getSettings(api);
  if (!resume) { return settings; }
  const normalized = normalizeProvider(resume.provider);
  const saved = await api.getData(resumeSettingsKey({provider: normalized, sessionId: resume.sessionId}))
    || await api.getData(`resume:cursor:${resume.sessionId}`);
  return {...settings, provider: normalized, cwd: saved ? saved.cwd : settings.cwd};
}

const pluginName = 'LLM Agent';
// 'cursor' is accepted for legacy resume lines; new lines are written as 'grok'.
export const resumePattern = /^Agent resume \[(codex|grok|cursor|hermes):(.+?)\](?: · (done|error))?$/;
export const llmAgentMappings = {'llm-agent-run': [['ctrl+A'], ['meta+A']]};

export function agentResumeLine(provider: Provider, sessionId: string, code: number): string {
  return `Agent resume [${provider}:${sessionId}] · ${code === 0 ? 'done' : 'error'}`;
}

export type AgentCompletion = {
  response: string,
  canResume: boolean,
  followUp: string,
};

// The streamed response is a flat transcript; run it through the shared
// outline_format logic so the outline shows the same structure the chat
// reply and the format-outline shortcut would produce.
export function formatAgentResponse(response: string): Array<SerializedBlock> {
  return splitOutlineSentences(parseOutlineReply(response));
}

export function agentCompletion(response: string, code: number, error: string, sessionId: string = ''): AgentCompletion {
  if (code === 0) {
    return {
      response: response.trim() ? response : '(no response)',
      canResume: true,
      followUp: 'Next prompt: ',
    };
  }
  const detail = error.replace(/^\s*session_id:\s*\S+\s*$/gmi, '').trim();
  const errorText = `Agent error: ${detail || `exit ${code}`}`;
  return {
    response: response ? `${response.replace(/\s+$/, '')}\n\n${errorText}` : errorText,
    canResume: Boolean(sessionId),
    followUp: 'Next prompt: ',
  };
}

async function getSettings(api: PluginApi): Promise<Settings> {
  const settings = await api.getData('settings', {
    provider: 'codex', bridgeUrl: 'ws://127.0.0.1:7331', bridgeToken: '', cwd: '',
  });
  const saved = settings.provider;
  return {
    provider: ['codex', 'grok', 'hermes'].includes(saved) ? saved : normalizeProvider(saved) === 'grok' ? 'grok' : 'codex',
    bridgeUrl: settings.bridgeUrl || 'ws://127.0.0.1:7331',
    bridgeToken: settings.bridgeToken || '',
    cwd: settings.cwd || '',
  };
}

export function settingsDialog(settings: Settings, options: {disableProvider?: boolean} = {}): Promise<Settings | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'llm-agent-settings__overlay';
    const dialog = document.createElement('div');
    dialog.className = 'llm-agent-settings';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    const title = document.createElement('h2');
    title.textContent = 'Configure LLM Agent';
    dialog.appendChild(title);
    const form = document.createElement('form');
    const addField = (labelText: string, input: HTMLInputElement | HTMLSelectElement) => {
      const label = document.createElement('label');
      label.textContent = labelText;
      form.appendChild(label);
      form.appendChild(input);
    };
    const provider = document.createElement('select');
    ['codex', 'grok', 'hermes'].forEach((name) => {
      const option = document.createElement('option');
      option.value = name; option.textContent = `${name[0].toUpperCase()}${name.slice(1)}`;
      provider.appendChild(option);
    });
    provider.value = settings.provider;
    if (options.disableProvider) {
      provider.disabled = true;
      const hint = document.createElement('p');
      hint.className = 'llm-agent-settings__hint';
      hint.textContent = 'Agent is fixed while resuming a saved session.';
      addField('Agent', provider);
      form.appendChild(hint);
    } else {
      addField('Agent', provider);
    }
    const bridge = document.createElement('input');
    bridge.type = 'url'; bridge.value = settings.bridgeUrl;
    addField('Agent bridge WebSocket', bridge);
    const bridgeToken = document.createElement('input');
    bridgeToken.type = 'password'; bridgeToken.value = settings.bridgeToken;
    bridgeToken.autocomplete = 'off';
    addField('Agent bridge token', bridgeToken);
    const cwd = document.createElement('input');
    cwd.type = 'text'; cwd.value = settings.cwd; cwd.placeholder = '/path/to/project';
    addField('Working directory', cwd);
    const actions = document.createElement('div');
    actions.className = 'llm-agent-settings__actions';
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Cancel';
    const save = document.createElement('button'); save.type = 'submit'; save.textContent = 'Save';
    actions.appendChild(cancel); actions.appendChild(save); form.appendChild(actions);
    dialog.appendChild(form); overlay.appendChild(dialog); document.body.appendChild(overlay);
    const close = (value: Settings | null) => { overlay.remove(); resolve(value); };
    cancel.onclick = () => close(null);
    overlay.onmousedown = (event) => { if (event.target === overlay) { close(null); } };
    overlay.onkeydown = (event) => { event.stopPropagation(); if (event.key === 'Escape') { close(null); } };
    overlay.onpaste = (event) => event.stopPropagation();
    dialog.onclick = (event) => event.stopPropagation();
    form.onsubmit = (event) => {
      event.preventDefault();
      close({
        provider: provider.value as Provider, bridgeUrl: bridge.value.trim(),
        bridgeToken: bridgeToken.value.trim(), cwd: cwd.value.trim(),
      });
    };
    if (options.disableProvider) {
      bridge.focus();
    } else {
      provider.focus();
    }
  });
}

async function findResumePath(path: Path, api: PluginApi): Promise<Path | null> {
  // The resume line is an ancestor of the selected node (the follow-up),
  // wrapping it.
  let current: Path | null = path;
  while (current && !current.isRoot()) {
    if (resumePattern.test(await api.session.document.getText(current.row))) { return current; }
    current = current.parent;
  }
  return null;
}

async function resumeFromPath(path: Path, api: PluginApi): Promise<ResumeInfo | null> {
  const match = (await api.session.document.getText(path.row)).match(resumePattern);
  return match ? {provider: normalizeProvider(match[1]), sessionId: match[2]} : null;
}

function promptText(text: string): string {
  return text.replace(/^Next prompt:\s*/, '').replace(/^Answer:\s*/, '').trim();
}

export async function buildAgentPrompt(path: Path, document: PluginApi['session']['document']): Promise<string> {
  const lines: Array<string> = [];
  const ancestors = new Set<number>();
  let hasResume = false;
  async function walk(current: Path, depth: number): Promise<void> {
    const text = await document.getText(current.row);
    // The status line and the reply rows are streamed artifacts, not prompt
    // content: if any descendant is one of them, send only the selected node's text.
    if (depth > 0 && (/^Agent resume\b/.test(text.trim()) || /^Agent status\b/.test(text.trim()))) { hasResume = true; return; }
    if (ancestors.has(current.row)) { return; }
    lines.push(depth === 0 ? promptText(text) : `${'  '.repeat(depth - 1)}- ${text}`);
    ancestors.add(current.row);
    for (const child of await document.getChildren(current)) {
      await walk(child, depth + 1);
    }
    ancestors.delete(current.row);
  }
  await walk(path, 0);
  return hasResume ? promptText(await document.getText(path.row)) : lines.join('\n').trim();
}

async function setText(api: PluginApi, path: Path, text: string): Promise<void> {
  if (await api.session.document.isValidPath(path)) {
    await api.session.document.setLine(path.row, text.split(''));
  }
}

registerPlugin({
  name: pluginName,
  author: 'Ivo Sele',
  description: 'Run Codex, Grok, or Hermes on the current node with resumable, streaming conversations. Keybind: Ctrl/Cmd-Shift-A.',
}, async (api) => {
  api.registerAction('llm-agent-configure', 'Configure the LLM Agent bridge and provider', async ({session}) => {
    const next = await settingsDialog(await getSettings(api));
    if (next) { await api.setData('settings', next); session.showMessage('LLM Agent settings saved', {text_class: 'success'}); }
  });
  api.registerAction('llm-agent-run', 'Run or resume an agent using the current node as the prompt', async ({session}) => {
    const sourcePath = session.cursor.path;
    if (!(await session.document.isValidPath(sourcePath))) { return; }
    const source = await buildAgentPrompt(sourcePath, session.document);
    if (!source) { session.showMessage('Enter an agent prompt in this node first', {text_class: 'error'}); return; }
    const staleResumePath = await findResumePath(sourcePath, api);
    const resume = staleResumePath ? await resumeFromPath(staleResumePath, api) : null;
    const configured = await settingsDialog(await agentRunSettings(api, resume), {disableProvider: Boolean(resume)});
    if (!configured) { return; }
    // Saving a resume must not overwrite the user's preferred default provider.
    const savedSettings = await getSettings(api);
    const settingsToSave = resume ? {...configured, provider: savedSettings.provider} : configured;
    await api.setData('settings', settingsToSave);
    const settings = configured;
    const provider = settings.provider;
    // A resume session belongs to the provider that created it; the dialog
    // disables Agent while resuming, so this only guards against stale paths.
    const resumeSession = resolveResume(resume, provider);
    // The status line and the response lines are children of the trigger
    // node (same subtree, below it); no Agent response wrapper node exists.
    const statusIndex = (await session.document.getChildren(sourcePath)).length;
    const rows = await session.addBlocks(sourcePath, statusIndex, [
      {text: `Agent status [starting · ${provider}]`},
      '…',
    ]);
    const statusPath = rows[0];
    const responseRows: Array<Path> = [rows[1]];
    const outputLock = session.acquireEditLock([
      ...(await session.document.getSubtreeRows(statusPath.row)),
      ...responseRows.map(path => path.row),
    ]);
    let outputLocked = true;
    const releaseOutputLock = () => {
      if (outputLocked) {
        session.releaseEditLock(outputLock);
        outputLocked = false;
      }
    };
    if (await session.document.collapsed(sourcePath.row)) { await session.document.setCollapsed(sourcePath.row, false); }
    const socket = new WebSocket(settings.bridgeUrl);
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    let response = '';
    let sessionId = resumeSession ? resumeSession.sessionId : '';
    let finished = false;
    // Incremental render state: only rows whose text actually changed are
    // written per repaint, so long responses don't re-write every row on
    // every streamed chunk. At most one render runs at a time; a render
    // requested while one is in flight is coalesced into a single re-render
    // of the latest text when the in-flight one settles.
    const renderedLines: Array<string> = ['…'];
    let lastRender = 0;
    let pendingRender: number | null = null;
    let renderInFlight = false;
    let renderPending = false;
    let renderPromise: Promise<void> = Promise.resolve();
    const render = () => {
      if (renderInFlight) { renderPending = true; return; }
      pendingRender = null;
      lastRender = Date.now();
      renderInFlight = true;
      const snapshot = response;
      renderPromise = (async () => {
        try {
          const content = agentResponseLines(snapshot);
          const lines = content.length ? content : ['…'];
          if (responseRows.length > lines.length) {
            await session.bypassEditLocks(async () => {
              const statusIdx = await session.document.indexInParent(statusPath);
              await session.delBlocks(sourcePath.row, statusIdx + 1 + lines.length, responseRows.length - lines.length, {noSave: true});
            });
            responseRows.splice(lines.length);
            renderedLines.splice(lines.length);
          }
          while (responseRows.length < lines.length) {
            const added = await session.bypassEditLocks(async () => {
              const statusIdx = await session.document.indexInParent(statusPath);
              return await session.addBlocks(sourcePath, statusIdx + 1 + responseRows.length, ['']);
            });
            responseRows.push(added[0]);
            renderedLines.push('');
            if (outputLocked) { session.extendEditLock(outputLock, added.map(path => path.row)); }
          }
          for (let i = 0; i < lines.length; i++) {
            if (lines[i] !== renderedLines[i]) {
              await setText(api, responseRows[i], lines[i]);
              renderedLines[i] = lines[i];
            }
          }
        } catch (error) {
          logger.error('LLM Agent render failed', error);
        } finally {
          renderInFlight = false;
          if (renderPending && !finished) {
            renderPending = false;
            scheduleRender();
          }
        }
      })();
    };
    const scheduleRender = () => {
      if (finished) { return; }
      if (renderInFlight) { renderPending = true; return; }
      // Hidden tabs throttle setTimeout, which starved the outline of updates.
      // Render immediately there instead; each render is cheap now because only
      // changed rows are written.
      if (document.visibilityState === 'hidden' || Date.now() - lastRender > 75) {
        render();
      } else if (pendingRender == null) {
        pendingRender = window.setTimeout(render, 75);
      }
    };
    const flushRender = () => {
      if (pendingRender != null) {
        window.clearTimeout(pendingRender);
        pendingRender = null;
      }
      render();
    };
    // Keep the outline fresh when the tab is about to freeze or vanish.
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') { flushRender(); }
    };
    const onPageHide = () => { flushRender(); };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    const removeFlushListeners = () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
    };
    socket.onopen = () => socket.send(JSON.stringify({
      type: 'run', requestId, provider, prompt: source, cwd: settings.cwd, token: settings.bridgeToken,
      resumeId: resumeSession ? resumeSession.sessionId : undefined,
    }));
    const finish = async (code: number, error: string) => {
      if (finished) { return; }
      finished = true;
      try {
        if (pendingRender != null) { window.clearTimeout(pendingRender); pendingRender = null; }
        const completion = agentCompletion(response, code, error, sessionId);
        response = completion.response;
        // Wait for any in-flight render, then write the final state.
        if (renderInFlight) { await renderPromise; }
        render();
        await renderPromise;
        // The streamed rows are a flat transcript; run the finished response
        // through the shared outline_format logic (parseOutlineReply +
        // splitOutlineSentences, as used by LLM Chat and the format-outline
        // shortcut) and rewrite the response rows as a formatted outline.
        try {
          const formattedBlocks = formatAgentResponse(response);
          await session.bypassEditLocks(async () => {
            const statusIdx = await session.document.indexInParent(statusPath);
            const responseStart = statusIdx + 1;
            await session.delBlocks(sourcePath.row, responseStart, responseRows.length, {noSave: true});
            if (formattedBlocks.length) {
              await session.addBlocks(sourcePath, responseStart, formattedBlocks);
            }
          });
        } catch (error) {
          logger.error('LLM Agent formatting failed', error);
        }
        // Remove the status line; the final status is merged into the resume line.
        await session.bypassEditLocks(async () => {
          await session.delBlocks(sourcePath.row, await session.document.indexInParent(statusPath), 1, {noSave: true});
        });
        if (sessionId) {
          await api.setData(resumeSettingsKey({provider, sessionId}), {cwd: settings.cwd});
        }
        // Append the merged resume line as a plain child of the prompt and
        // the follow-up as a child of the resume line: the Agent resume wrapper
        // node is removed and its children are moved up one level, so nothing
        // is lost.
        if (completion.canResume && sessionId) {
          await session.bypassEditLocks(async () => {
            const resumeIndex = (await session.document.getChildren(sourcePath)).length;
            const blocks: Array<SerializedBlock> = [{text: agentResumeLine(provider, sessionId, code)}];
            const [resumeRow] = await session.addBlocks(sourcePath, resumeIndex, blocks);
            await session.addBlocks(resumeRow, 0, [{text: completion.followUp}]);
          });
        }
        // Remove the parent resume line only after the new resume line has
        // been written: the session ID is never lost in between.
        if (completion.canResume && sessionId && staleResumePath) {
          await session.bypassEditLocks(async () => {
            const staleParent = staleResumePath.parent;
            if (staleParent) {
              // The resume line is the parent of the follow-up: move its
              // children up one level (so nothing is lost), then delete it.
              const staleIndex = await session.document.indexInParent(staleResumePath);
              const staleChildren = await session.document.getChildren(staleResumePath);
              let moved = true;
              for (let i = 0; i < staleChildren.length; i++) {
                moved = (await session.do(new MoveBlock(staleChildren[i], staleParent, staleIndex + i))) && moved;
              }
              if (!moved) { return; }  // keep the stale resume line intact
              await session.delBlocks(staleParent.row, await session.document.indexInParent(staleResumePath), 1, {noSave: true});
            }
          });
        }
      } catch (error) {
        logger.error('LLM Agent finalize failed', error);
      } finally {
        removeFlushListeners();
        releaseOutputLock();
        socket.close();
      }
    };
    socket.onmessage = async (event) => {
      const message = JSON.parse(event.data);
      if (finished || (message.requestId && message.requestId !== requestId)) { return; }
      if (message.type === 'text') { response += message.text; scheduleRender(); }
      if (message.type === 'session') { sessionId = message.sessionId; }
      if (message.type === 'status') { await setText(api, statusPath, `Agent status [running · ${provider}] ${message.status}`); }
      if (message.type === 'error') { await finish(1, message.message); }
      if (message.type === 'done') { await finish(message.code, message.error || ''); }
    };
    socket.onerror = async () => {
      await finish(1, `cannot connect to ${settings.bridgeUrl}. Run npm run agent-server.`);
    };
    socket.onclose = () => {
      if (!finished) {
        void finish(1, 'Agent bridge connection closed before completion');
      }
      releaseOutputLock();
    };
  });
  api.registerDefaultMappings('NORMAL', llmAgentMappings);
  api.registerDefaultMappings('INSERT', llmAgentMappings);
}, (api) => api.deregisterAll());
