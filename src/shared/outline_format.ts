import { SerializedBlock } from '../assets/ts/types';

type OutlineNode = {
  text: string;
  children: Array<OutlineNode>;
};

export function cleanLine(text: string): string {
  let cleaned = text.trim();
  while (true) {
    const next = cleaned
      .replace(/^[-*+•◦▪‣·]\s+/, '')
      .replace(/^\d+[.)]\s+/, '')
      .replace(/^\[[ xX]\]\s+/, '')
      .replace(/^\s+/, '');
    if (next === cleaned) {
      break;
    }
    cleaned = next;
  }
  return cleaned.trim();
}

// Keep URLs, Markdown links, inline code and common abbreviations intact.
function splitSentences(text: string): Array<string> {
  const protectedRanges: Array<{ start: number, end: number }> = [];
  const protectedText = /`+[^`]*`+|\[[^\]]*\]\([^)]*\)|(?:https?:\/\/|www\.)\S+|\b(?:e\.g\.|i\.e\.|etc\.|Mr\.|Mrs\.|Ms\.|Dr\.|Prof\.|vs\.)|\b[A-Z]\.(?=\s+[A-Z])/g;
  for (let match = protectedText.exec(text); match !== null; match = protectedText.exec(text)) {
    protectedRanges.push({ start: match.index, end: match.index + match[0].length });
  }
  const parts: Array<string> = [];
  // Missing whitespace is common in pasted prose. An uppercase letter after a
  // period signals a new sentence without splitting decimals or file extensions.
  const boundaries = /[.;](?=\s+\S)|\.(?=[A-Z])|;(?=\S)/g;
  let start = 0;
  for (let match = boundaries.exec(text); match !== null; match = boundaries.exec(text)) {
    const position = match.index;
    if (protectedRanges.some(range => position >= range.start && position < range.end)) {
      continue;
    }
    parts.push(text.slice(start, position + 1).trim());
    start = position + 1;
  }
  parts.push(text.slice(start).trim());
  return parts.filter(Boolean);
}

export function splitOutlineSentences(blocks: Array<SerializedBlock>): Array<SerializedBlock> {
  return blocks.map(block => {
    if (typeof block !== 'string' && 'clone' in block) {
      return block;
    }
    const parts = splitSentences(blockText(block));
    const children = [
      ...parts.slice(1),
      ...splitOutlineSentences(blockChildren(block)),
    ];
    return children.length ? { text: parts[0], children } : parts[0];
  });
}

export function normalizeOutlineText(outline: string): string {
  const lines: Array<string> = [];
  const walk = (blocks: Array<SerializedBlock>, depth: number) => {
    blocks.forEach(block => {
      lines.push(`${'    '.repeat(depth)}* ${blockText(block)}`);
      walk(blockChildren(block), depth + 1);
    });
  };
  walk(parseOutlineReply(outline), 0);
  return lines.join('\n');
}

export function outlineIndent(line: string, includeMarker = false): number {
  // Compare indentation columns directly: Markdown commonly uses either two or four
  // spaces, and numbered markers can produce three-space indentation.
  // Repeated markers such as "-   - Child" encode nesting after an outer
  // Markdown wrapper. Measure the final marker's column before stripping it.
  let remaining = line;
  let level = 0;
  while (true) {
    const whitespace = (remaining.match(/^[ \t]*/) || [''])[0];
    for (const char of whitespace) {
      level += char === '\t' ? 4 - (level % 4) : 1;
    }
    remaining = remaining.slice(whitespace.length);
    const marker = remaining.match(/^(?:[-*+•◦▪‣·]|\d+[.)])([ \t]+)/);
    if (!marker || !/^(?:[-*+•◦▪‣·]|\d+[.)])[ \t]+/.test(remaining.slice(marker[0].length))) {
      break;
    }
    level += marker[0].length;
    remaining = remaining.slice(marker[0].length);
  }

  return level + (includeMarker && /^(?:[-*+•◦▪‣·]|\d+[.)])[ \t]+/.test(remaining) ? 1 : 0);
}

export function parseOutlineReply(reply: string): Array<SerializedBlock> {
  const roots: Array<OutlineNode> = [];
  const stack: Array<{ level: number, node: OutlineNode }> = [];

  reply.replace(/\r/g, '').split('\n').forEach((line) => {
    if (!line.trim()) {
      return;
    }

    const level = outlineIndent(line);

    const text = cleanLine(line);
    if (!text) {
      return;
    }

    const node: OutlineNode = { text, children: [] };

    while (stack.length && stack[stack.length - 1].level >= level) {
      stack.pop();
    }

    if (!stack.length) {
      roots.push(node);
    } else {
      stack[stack.length - 1].node.children.push(node);
    }

    stack.push({ level, node });
  });

  if (!roots.length) {
    return [cleanLine(reply) || '(no response)'];
  }

  const toSerialized = (node: OutlineNode): SerializedBlock => {
    if (!node.children.length) {
      return node.text;
    }
    return {
      text: node.text,
      children: node.children.map(toSerialized),
    };
  };

  return roots.map(toSerialized);
}

export function blockText(block: SerializedBlock): string {
  if (typeof block === 'string') {
    return block;
  }
  if ('clone' in block) {
    return '';
  }
  return block.text;
}

export function blockChildren(block: SerializedBlock): Array<SerializedBlock> {
  if (typeof block === 'string' || ('clone' in block)) {
    return [];
  }
  return block.children || [];
}
