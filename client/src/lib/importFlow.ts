// importFlow.ts — "Bring history with you".
// A plain file picker takes an AI chat export (ChatGPT, Claude, Gemini) or
// a document; the file is read on the device, sent to the reader proxy for
// extraction, and what comes back is only ever a proposal — nothing saves
// until the user confirms every line. No tester-supplied keys anywhere:
// extraction runs through the same Gemini-via-proxy path as readings.
//
// Pure functions, no React, no network except the extraction call itself
// (which lives in gemini.ts). Tested directly.

export interface ImportPersonProposal {
  /** Blank when the file never names them — never filled with a guess. */
  name: string;
  /** Who they are to the user, in the file's words. Blank when unstated. */
  relationship: string;
  /** Where things stand, in the file's words. Blank when unstated. */
  standing: string;
  signifiers: string[];
  kind: 'person' | 'dog';
}

export interface ImportEventProposal {
  text: string;
  /** Date as stated in the file. Blank when unstated — never guessed. */
  date: string;
  /** Names as stated in the file; resolved to tree people on confirm. */
  people: string[];
}

export interface ImportProposal {
  people: ImportPersonProposal[];
  events: ImportEventProposal[];
}

export const MAX_IMPORT_PEOPLE = 12;
export const MAX_IMPORT_EVENTS = 20;
/** The proxy caps request bodies at 40KB; the document stays well under. */
export const MAX_DOCUMENT_CHARS = 30_000;

function asString(value: unknown, limit: number): string {
  return typeof value === 'string' ? value.trim().slice(0, limit) : '';
}

/** Strict shape check for an extraction result — from the model or from
 * anywhere else. Caps counts, trims and caps strings, drops malformed
 * entries. A proposal with no usable people and no usable events is null:
 * there is nothing to confirm. */
export function validateImportProposal(value: unknown): ImportProposal | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Partial<ImportProposal>;
  if (!Array.isArray(raw.people) || !Array.isArray(raw.events)) return null;
  const people: ImportPersonProposal[] = [];
  for (const item of raw.people.slice(0, MAX_IMPORT_PEOPLE)) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Partial<ImportPersonProposal>;
    const name = asString(p.name, 120);
    const relationship = asString(p.relationship, 240);
    const standing = asString(p.standing, 500);
    // An unnamed person is only usable when the file said something about
    // them (a relationship, or where things stand). A blank row is dropped.
    if (!name && !relationship && !standing) continue;
    const signifiers = Array.isArray(p.signifiers)
      ? p.signifiers.map((s) => asString(s, 120)).filter(Boolean).slice(0, 4)
      : [];
    people.push({
      name,
      relationship,
      standing,
      signifiers,
      kind: p.kind === 'dog' ? 'dog' : 'person',
    });
  }
  const events: ImportEventProposal[] = [];
  for (const item of raw.events.slice(0, MAX_IMPORT_EVENTS)) {
    if (!item || typeof item !== 'object') continue;
    const e = item as Partial<ImportEventProposal>;
    const text = asString(e.text, 500);
    if (!text) continue;
    events.push({
      text,
      date: asString(e.date, 40),
      people: Array.isArray(e.people)
        ? e.people.map((n) => asString(n, 120)).filter(Boolean).slice(0, 6)
        : [],
    });
  }
  if (people.length === 0 && events.length === 0) return null;
  return { people, events };
}

/** A stable signature for a proposed row, so a row the user deleted in
 * this session is never proposed again from the same file. */
export function proposalSignature(kind: 'person' | 'event', value: string): string {
  return `${kind}:${value.trim().toLowerCase()}`;
}

export function filterDeleted(
  proposal: ImportProposal,
  deleted: ReadonlySet<string>,
): ImportProposal {
  return {
    people: proposal.people.filter(
      (p) => !deleted.has(proposalSignature('person', `${p.name}|${p.relationship}`)),
    ),
    events: proposal.events.filter((e) => !deleted.has(proposalSignature('event', e.text))),
  };
}

// --- Reading files ---------------------------------------------------------

export interface ImportFileText {
  text: string;
  /** Plain-words label for the review screen ("your ChatGPT export"). */
  sourceLabel: string;
}

function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function stripHtml(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, MAX_DOCUMENT_CHARS);
}

/** Pull plain conversation text out of a parsed chat export. Knows the
 * ChatGPT conversations.json shape (mapping nodes) and the Claude shape
 * (chat_messages with sender/text); anything else falls back to collecting
 * every user/assistant string in the JSON, depth-limited. */
export function extractChatText(value: unknown): string {
  const lines: string[] = [];
  const push = (role: string, text: string) => {
    const clean = text.trim();
    if (clean) lines.push(`${role}: ${clean}`);
  };
  const walk = (node: unknown, depth: number): void => {
    if (depth > 6 || lines.join('\n').length > MAX_DOCUMENT_CHARS) return;
    if (typeof node === 'string') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
      return;
    }
    if (!node || typeof node !== 'object') return;
    const obj = node as Record<string, unknown>;
    // ChatGPT: mapping node with message.author.role + message.content.parts
    const message = obj.message as Record<string, unknown> | undefined;
    if (message && typeof message === 'object') {
      const author = message.author as Record<string, unknown> | undefined;
      const content = message.content as Record<string, unknown> | undefined;
      const parts = content?.parts;
      const role = typeof author?.role === 'string' ? author.role : '';
      if (Array.isArray(parts) && (role === 'user' || role === 'assistant')) {
        for (const part of parts) if (typeof part === 'string') push(role, part);
        return;
      }
    }
    // Claude: { sender: 'human' | 'assistant', text }
    if (typeof obj.sender === 'string' && typeof obj.text === 'string') {
      push(obj.sender === 'human' ? 'user' : 'assistant', obj.text);
      return;
    }
    if (typeof obj.role === 'string' && typeof obj.text === 'string') {
      push(obj.role, obj.text);
      return;
    }
    for (const value of Object.values(obj)) walk(value, depth + 1);
  };
  walk(value, 0);
  return lines.join('\n').slice(0, MAX_DOCUMENT_CHARS);
}

/** Minimal ZIP reader: find one entry by name (or predicate) via the
 * central directory, falling back to a local-header scan. Stored entries
 * are returned as-is; deflated entries go through DecompressionStream.
 * Enough for .docx (word/document.xml) and chat-export zips
 * (conversations.json). */
export async function readZipEntry(
  bytes: Uint8Array,
  wanted: string | ((name: string) => boolean),
): Promise<Uint8Array | null> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const matches = (name: string) =>
    typeof wanted === 'string' ? name === wanted : wanted(name);
  const inflate = async (data: Uint8Array, method: number): Promise<Uint8Array | null> => {
    if (method === 0) return data.slice();
    if (method === 8) {
      const stream = new DecompressionStream('deflate-raw');
      const out = await new Response(
        new Blob([data as BlobPart]).stream().pipeThrough(stream),
      ).arrayBuffer();
      return new Uint8Array(out);
    }
    return null;
  };
  const readDataAt = async (localOffset: number, compressedSize: number, method: number): Promise<Uint8Array | null> => {
    if (localOffset + 30 > bytes.length) return null;
    if (view.getUint32(localOffset, true) !== 0x04034b50) return null;
    const dataStart = localOffset + 30
      + view.getUint16(localOffset + 26, true) + view.getUint16(localOffset + 28, true);
    return inflate(bytes.subarray(dataStart, dataStart + compressedSize), method);
  };
  // Central directory first: reliable even when entries use data
  // descriptors (local headers with zero sizes).
  const eocdStart = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= eocdStart; i -= 1) {
    if (view.getUint32(i, true) !== 0x06054b50) continue;
    const count = view.getUint16(i + 10, true);
    let offset = view.getUint32(i + 16, true);
    for (let n = 0; n < count && offset + 46 <= bytes.length; n += 1) {
      if (view.getUint32(offset, true) !== 0x02014b50) break;
      const method = view.getUint16(offset + 10, true);
      const compressedSize = view.getUint32(offset + 20, true);
      const nameLength = view.getUint16(offset + 28, true);
      const extraLength = view.getUint16(offset + 30, true);
      const commentLength = view.getUint16(offset + 32, true);
      const localOffset = view.getUint32(offset + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
      if (matches(name)) {
        return readDataAt(localOffset, compressedSize, method);
      }
      offset += 46 + nameLength + extraLength + commentLength;
    }
    break;
  }
  // Fallback: scan local file headers in order.
  let offset = 0;
  while (offset + 30 <= bytes.length) {
    if (view.getUint32(offset, true) !== 0x04034b50) break;
    const method = view.getUint16(offset + 8, true);
    const compressedSize = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLength + extraLength;
    const name = new TextDecoder().decode(bytes.subarray(nameStart, nameStart + nameLength));
    const data = bytes.subarray(dataStart, dataStart + compressedSize);
    if (matches(name)) return inflate(data, method);
    if (compressedSize === 0) break; // data descriptor — sizes live in the central directory
    offset = dataStart + compressedSize;
  }
  return null;
}

/** Plain text out of a .docx: word/document.xml, paragraphs kept as lines. */
export async function docxToText(bytes: Uint8Array): Promise<string> {
  const xml = await readZipEntry(bytes, 'word/document.xml');
  if (!xml) throw new Error('That file doesn’t look like a document I can read.');
  const text = new TextDecoder().decode(xml);
  const lines = text
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.join('\n').slice(0, MAX_DOCUMENT_CHARS);
}

function isChatExportJson(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  return Boolean(value && typeof value === 'object');
}

/** Read whatever the user picked into plain text for extraction. Plain
 * text, Markdown, and HTML read directly; JSON chat exports are flattened
 * to conversation text; .docx and .zip are unzipped on the device. */
export async function readImportFile(file: File): Promise<ImportFileText> {
  const ext = fileExtension(file.name);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (ext === 'docx') {
    const text = await docxToText(bytes);
    if (!text.trim()) throw new Error('That document came out empty.');
    return { text, sourceLabel: 'your document' };
  }
  if (ext === 'zip') {
    const inner = await readZipEntry(bytes, (name) =>
      name === 'conversations.json' || name.endsWith('.txt') || name.endsWith('.md'));
    if (!inner) throw new Error('I couldn’t find a chat export inside that zip.');
    const text = new TextDecoder().decode(inner);
    if (text.trim().startsWith('{') || text.trim().startsWith('[')) {
      try {
        const parsed: unknown = JSON.parse(text);
        const chat = extractChatText(parsed);
        if (chat.trim()) return { text: chat, sourceLabel: 'your chat export' };
      } catch {
        // Fall through to plain text below.
      }
    }
    if (!text.trim()) throw new Error('That zip came out empty.');
    return { text: text.slice(0, MAX_DOCUMENT_CHARS), sourceLabel: 'your chat export' };
  }
  const raw = new TextDecoder().decode(bytes);
  if (ext === 'json') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error('That file doesn’t look like a chat export I can read.');
    }
    if (!isChatExportJson(parsed)) throw new Error('That file doesn’t look like a chat export I can read.');
    const chat = extractChatText(parsed);
    if (!chat.trim()) throw new Error('That export came out empty.');
    return { text: chat, sourceLabel: 'your chat export' };
  }
  if (ext === 'html' || ext === 'htm') {
    const text = stripHtml(raw);
    if (!text.trim()) throw new Error('That file came out empty.');
    return { text, sourceLabel: 'your document' };
  }
  // .txt, .md, and anything else: plain text.
  const text = raw.slice(0, MAX_DOCUMENT_CHARS);
  if (!text.trim()) throw new Error('That file came out empty.');
  return { text, sourceLabel: 'your document' };
}
