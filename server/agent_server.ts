import { filterAgentText, AgentTextState } from '../src/shared/agent_output';
import * as http from 'http';
import { spawn, ChildProcessWithoutNullStreams } from 'child_process';
import { randomBytes, timingSafeEqual } from 'crypto';
import * as WebSocket from 'ws';

type Provider = 'codex' | 'cursor' | 'hermes';
type RunMessage = {
  type: 'run',
  requestId: string,
  provider: Provider,
  prompt: string,
  cwd: string,
  resumeId?: string,
  token?: string,
};

const port = Number(process.env.EZFLOWY_AGENT_PORT || 7331);
const host = process.env.EZFLOWY_AGENT_HOST || '127.0.0.1';
const token = process.env.EZFLOWY_AGENT_TOKEN || randomBytes(24).toString('base64url');
const server = http.createServer((_request, response) => {
  response.writeHead(200, {'Content-Type': 'text/plain'});
  response.end('ezflowy LLM Agent bridge\n');
});
const wss = new WebSocket.Server({server});

export function commandFor(message: RunMessage): {command: string, args: Array<string>} {
  if (message.provider === 'codex') {
    if (message.resumeId) {
      return {command: 'codex', args: ['exec', '--dangerously-bypass-approvals-and-sandbox', 'resume', '--json', message.resumeId, '-']};
    }
    // The bridge runs unattended with full access as requested.
    // workspace-write can still protect .git and block commits.
    return {command: 'codex', args: ['exec', '--dangerously-bypass-approvals-and-sandbox', '--json', '-C', message.cwd, '-']};
  }
  if (message.provider === 'cursor') {
    // cursor-agent is Grok. A headless run that must ask for approval refuses the
    // tool and then closes the session ("stopped serving") before the model answers,
    // so the in-flight call is left interrupted. --always-approve lets the turn finish.
    // Deny rules and an admin lock on this mode still apply.
    const cursorArgs = ['-p', '--always-approve', '--output-format', 'stream-json'];
    if (message.resumeId) {
      cursorArgs.push('--resume', message.resumeId);
    }
    cursorArgs.push(message.prompt);
    return {command: 'cursor-agent', args: cursorArgs};
  }
  const args = message.resumeId ? ['--resume', message.resumeId] : [];
  args.push('chat', '-q', message.prompt, '--format', 'stream-json');
  if (!message.resumeId) {
    // These are user conversations: Hermes hides its default oneshot source from /resume.
    args.push('--source', 'cli');
  }
  return {command: 'hermes', args};
}

function textFromEvent(provider: Provider, event: any): string {
  if (provider === 'hermes' && event.type === 'text') {
    return event.text || '';
  }
  if (provider === 'cursor' && event.type === 'assistant') {
    const content = event.message && event.message.content;
    if (Array.isArray(content)) {
      return content.filter((part: any) => part.type === 'text').map((part: any) => part.text || '').join('');
    }
  }
  if (provider === 'codex' && event.type === 'item.completed' && event.item && event.item.type === 'agent_message') {
    return event.item.text || '';
  }
  return '';
}

function progressFromEvent(event: any): string {
  if (event.type === 'tool_use') {
    return `Using ${event.name || 'tool'}`;
  }
  if (event.type === 'tool_result') {
    return `${event.name || 'Tool'} finished`;
  }
  if (event.type === 'item.started' && event.item) {
    return event.item.type === 'command_execution' ? 'Running command' : '';
  }
  if (event.type === 'item.completed' && event.item && event.item.type === 'command_execution') {
    return `Command finished (${event.item.exit_code})`;
  }
  return '';
}

function sessionFromEvent(event: any): string {
  return event.session_id || event.thread_id ||
    (event.type === 'thread.started' ? event.thread_id : '') || '';
}

// Grok's stream-json run ends with `result`. A headless approval refusal exits 0
// without that line, after shutting the session down mid-tool.
export function turnFinished(event: any): boolean {
  return Boolean(event) && (event.type === 'result' || event.type === 'end');
}

export function settleRun(code: number | null, stderr: string, finished: boolean): {code: number, error: string} {
  const exitCode = code == null ? 1 : code;
  if (exitCode === 0 && !finished) {
    return {code: 1, error: stderr.trim() || 'Agent exited before answering'};
  }
  return {code: exitCode, error: exitCode === 0 ? '' : stderr.trim()};
}

// Agents often start their reply with blank lines; an outline does not need them.
// Drop the leading blank lines once; interior blank lines stay untouched.
export function stripLeadingBlankLines(text: string, state: {started: boolean}): string {
  if (state.started) { return text; }
  const stripped = text.replace(/^[ \t\r\n]+/, '');
  state.started = stripped.length > 0;
  return stripped;
}

wss.on('connection', (socket) => {
  let child: ChildProcessWithoutNullStreams | null = null;
  const send = (payload: object) => {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(payload));
    }
  };
  socket.on('message', (raw) => {
    let message: RunMessage;
    try {
      message = JSON.parse(raw.toString());
    } catch (_error) {
      send({type: 'error', message: 'Invalid JSON request'});
      return;
    }
    if (message.type !== 'run' || !['codex', 'cursor', 'hermes'].includes(message.provider)) {
      send({type: 'error', requestId: message.requestId, message: 'Unsupported agent request'});
      return;
    }
    const supplied = Buffer.from(message.token || '');
    const expected = Buffer.from(token);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      send({type: 'error', requestId: message.requestId, message: 'Agent bridge token rejected'});
      socket.close();
      return;
    }
    if (child) {
      send({type: 'error', requestId: message.requestId, message: 'This connection is already running an agent'});
      return;
    }
    const invocation = commandFor(message);
    const textState: AgentTextState = {started: false, lineStarted: false, pending: ''};
    send({type: 'status', requestId: message.requestId, status: 'starting'});
    child = spawn(invocation.command, invocation.args, {
      cwd: message.cwd,
      env: process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    if (message.provider === 'codex') {
      child.stdin.end(message.prompt);
    } else {
      child.stdin.end();
    }
    let stdout = '';
    let stderr = '';
    let finished = message.provider !== 'cursor';
    const processLine = (line: string) => {
      if (!line.trim()) { return; }
      try {
        const event = JSON.parse(line);
        if (turnFinished(event)) { finished = true; }
        const sessionId = sessionFromEvent(event);
        if (sessionId) { send({type: 'session', requestId: message.requestId, sessionId}); }
        const text = filterAgentText(textFromEvent(message.provider, event), textState);
        if (text) { send({type: 'text', requestId: message.requestId, text}); }
        const progress = progressFromEvent(event);
        if (progress) { send({type: 'status', requestId: message.requestId, status: progress}); }
        send({type: 'raw', requestId: message.requestId, event});
      } catch (_error) {
        const text = filterAgentText(`${line}\n`, textState);
        if (text) { send({type: 'text', requestId: message.requestId, text}); }
      }
    };
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      const lines = stdout.split('\n');
      stdout = lines.pop() || '';
      lines.forEach(processLine);
    });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    child.on('error', (error) => {
      send({type: 'error', requestId: message.requestId, message: error.message});
    });
    child.on('close', (code) => {
      const match = stderr.match(/session_id:\s*([^\s]+)/i);
      if (match) { send({type: 'session', requestId: message.requestId, sessionId: match[1]}); }
      processLine(stdout);
      const settled = settleRun(code, stderr, finished);
      send({
        type: 'done', requestId: message.requestId, code: settled.code, error: settled.error,
      });
      child = null;
    });
  });
  socket.on('close', () => {
    if (child) { child.kill('SIGTERM'); }
  });
});

if (require.main === module) {
  server.listen(port, host, () => {
    process.stdout.write(`LLM Agent bridge listening on ws://${host}:${port}\n`);
    process.stdout.write(`LLM Agent bridge token: ${token}\n`);
  });
}
