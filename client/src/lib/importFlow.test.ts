import { describe, expect, it } from 'vitest';
import {
  docxToText,
  extractChatText,
  filterDeleted,
  proposalSignature,
  readImportFile,
  readZipEntry,
  validateImportProposal,
} from './importFlow';

// --- Minimal ZIP builder for tests (stored or deflated entries) ---------

function zipEntry(name: string, data: Uint8Array, method: 0 | 8): { local: Uint8Array; central: Uint8Array; offset: number } {
  const nameBytes = new TextEncoder().encode(name);
  const local = new Uint8Array(30 + nameBytes.length + data.length);
  const view = new DataView(local.buffer);
  view.setUint32(0, 0x04034b50, true);
  view.setUint16(4, 20, true);
  view.setUint16(8, method, true);
  view.setUint32(18, data.length, true);
  view.setUint32(22, data.length, true);
  view.setUint16(26, nameBytes.length, true);
  local.set(nameBytes, 30);
  local.set(data, 30 + nameBytes.length);
  const central = new Uint8Array(46 + nameBytes.length);
  const cview = new DataView(central.buffer);
  cview.setUint32(0, 0x02014b50, true);
  cview.setUint16(4, 20, true);
  cview.setUint16(6, 20, true);
  cview.setUint16(10, method, true);
  cview.setUint32(20, data.length, true);
  cview.setUint32(24, data.length, true);
  cview.setUint16(28, nameBytes.length, true);
  central.set(nameBytes, 46);
  return { local, central, offset: 0 };
}

function buildZip(entries: { name: string; data: Uint8Array; method: 0 | 8 }[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const built = zipEntry(entry.name, entry.data, entry.method);
    const central = built.central;
    new DataView(central.buffer).setUint32(42, offset, true);
    parts.push(built.local);
    centrals.push(central);
    offset += built.local.length;
  }
  const cdStart = offset;
  let cdSize = 0;
  for (const central of centrals) {
    parts.push(central);
    cdSize += central.length;
  }
  const eocd = new Uint8Array(22);
  const eview = new DataView(eocd.buffer);
  eview.setUint32(0, 0x06054b50, true);
  eview.setUint16(8, entries.length, true);
  eview.setUint16(10, entries.length, true);
  eview.setUint32(12, cdSize, true);
  eview.setUint32(16, cdStart, true);
  parts.push(eocd);
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const enc = new TextEncoder();

describe('validateImportProposal', () => {
  it('accepts a well-formed proposal and caps strings', () => {
    const proposal = validateImportProposal({
      people: [{ name: 'Kasson', relationship: 'partner', standing: 'Going well', signifiers: ['Knight of Cups'], kind: 'person' }],
      events: [{ text: 'Made it official.', date: '2026-11-30', people: ['Kasson'] }],
    });
    expect(proposal?.people).toHaveLength(1);
    expect(proposal?.events).toHaveLength(1);
  });

  it('keeps an unnamed person the file said something about, drops blank rows', () => {
    const proposal = validateImportProposal({
      people: [
        { name: '', relationship: 'mom', standing: '', signifiers: [], kind: 'person' },
        { name: '', relationship: '', standing: '', signifiers: [], kind: 'person' },
      ],
      events: [],
    });
    expect(proposal?.people).toHaveLength(1);
    expect(proposal?.people[0].name).toBe('');
    expect(proposal?.people[0].relationship).toBe('mom');
  });

  it('rejects shapeless input and empty proposals', () => {
    expect(validateImportProposal(null)).toBeNull();
    expect(validateImportProposal('nope')).toBeNull();
    expect(validateImportProposal({ people: [], events: [] })).toBeNull();
    expect(validateImportProposal({ people: 'x', events: [] })).toBeNull();
  });

  it('caps people at 12 and events at 20', () => {
    const proposal = validateImportProposal({
      people: Array.from({ length: 20 }, (_, i) => ({ name: `Person ${i}`, relationship: '', standing: '', signifiers: [], kind: 'person' })),
      events: Array.from({ length: 30 }, (_, i) => ({ text: `Event ${i}`, date: '', people: [] })),
    });
    expect(proposal?.people).toHaveLength(12);
    expect(proposal?.events).toHaveLength(20);
  });
});

describe('filterDeleted', () => {
  it('never proposes a row the user deleted in this session', () => {
    const proposal = {
      people: [{ name: 'Kasson', relationship: 'partner', standing: '', signifiers: [], kind: 'person' as const }],
      events: [{ text: 'Made it official.', date: '', people: ['Kasson'] }],
    };
    const deleted = new Set([proposalSignature('event', 'Made it official.')]);
    const kept = filterDeleted(proposal, deleted);
    expect(kept.people).toHaveLength(1);
    expect(kept.events).toHaveLength(0);
  });
});

describe('extractChatText', () => {
  it('reads a ChatGPT conversations.json shape', () => {
    const text = extractChatText([
      {
        mapping: {
          a: { message: { author: { role: 'user' }, content: { parts: ['My boyfriend Kasson and I made it official.'] } } },
          b: { message: { author: { role: 'assistant' }, content: { parts: ['That sounds big.'] } } },
          c: { message: null },
        },
      },
    ]);
    expect(text).toContain('user: My boyfriend Kasson and I made it official.');
    expect(text).toContain('assistant: That sounds big.');
  });

  it('reads a Claude conversations shape', () => {
    const text = extractChatText([
      { chat_messages: [{ sender: 'human', text: 'Kasson is my partner.' }, { sender: 'assistant', text: 'Noted.' }] },
    ]);
    expect(text).toContain('user: Kasson is my partner.');
  });

  it('returns nothing for content with no chat text', () => {
    expect(extractChatText({ settings: { theme: 'dark' } })).toBe('');
  });
});

describe('readZipEntry', () => {
  it('finds a stored entry through the central directory', async () => {
    const zip = buildZip([{ name: 'hello.txt', data: enc.encode('hello'), method: 0 }]);
    const out = await readZipEntry(zip, 'hello.txt');
    expect(out && new TextDecoder().decode(out)).toBe('hello');
  });

  it('inflates a deflated entry', async () => {
    const raw = enc.encode('hello world, hello world');
    const stream = new CompressionStream('deflate-raw');
    const compressed = new Uint8Array(
      await new Response(new Blob([raw as BlobPart]).stream().pipeThrough(stream)).arrayBuffer(),
    );
    const zip = buildZip([{ name: 'hello.txt', data: compressed, method: 8 }]);
    const out = await readZipEntry(zip, 'hello.txt');
    expect(out && new TextDecoder().decode(out)).toBe('hello world, hello world');
  });

  it('returns null for a missing entry', async () => {
    const zip = buildZip([{ name: 'hello.txt', data: enc.encode('hello'), method: 0 }]);
    await expect(readZipEntry(zip, 'nope.txt')).resolves.toBeNull();
  });
});

describe('docxToText', () => {
  it('pulls paragraph text out of word/document.xml', async () => {
    const xml = enc.encode(
      '<w:document><w:body><w:p><w:r><w:t>Kasson is my partner.</w:t></w:r></w:p>'
      + '<w:p><w:r><w:t>We made it official.</w:t></w:r></w:p></w:body></w:document>',
    );
    const zip = buildZip([{ name: 'word/document.xml', data: xml, method: 0 }]);
    await expect(docxToText(zip)).resolves.toBe('Kasson is my partner.\nWe made it official.');
  });

  it('refuses a zip with no document.xml', async () => {
    const zip = buildZip([{ name: 'other.txt', data: enc.encode('x'), method: 0 }]);
    await expect(docxToText(zip)).rejects.toThrow();
  });
});

describe('readImportFile', () => {
  it('reads plain text directly', async () => {
    const file = new File(['Kasson is my partner.'], 'notes.txt', { type: 'text/plain' });
    const { text, sourceLabel } = await readImportFile(file);
    expect(text).toContain('Kasson is my partner.');
    expect(sourceLabel).toBe('your document');
  });

  it('flattens a ChatGPT export JSON', async () => {
    const file = new File(
      [JSON.stringify([{ mapping: { a: { message: { author: { role: 'user' }, content: { parts: ['Kasson is my partner.'] } } } } }])],
      'conversations.json',
      { type: 'application/json' },
    );
    const { text, sourceLabel } = await readImportFile(file);
    expect(text).toContain('user: Kasson is my partner.');
    expect(sourceLabel).toBe('your chat export');
  });

  it('unzips a chat-export zip', async () => {
    const inner = enc.encode(JSON.stringify([
      { mapping: { a: { message: { author: { role: 'user' }, content: { parts: ['Kasson is my partner.'] } } } } },
    ]));
    const zip = buildZip([{ name: 'conversations.json', data: inner, method: 0 }]);
    const file = new File([zip as BlobPart], 'export.zip', { type: 'application/zip' });
    const { text } = await readImportFile(file);
    expect(text).toContain('user: Kasson is my partner.');
  });

  it('strips tags from an HTML export', async () => {
    const file = new File(['<html><body><p>Kasson is my partner.</p></body></html>'], 'takeout.html', { type: 'text/html' });
    const { text } = await readImportFile(file);
    expect(text).toContain('Kasson is my partner.');
    expect(text).not.toContain('<p>');
  });

  it('refuses an empty file and a malformed JSON file', async () => {
    const empty = new File(['   '], 'empty.txt', { type: 'text/plain' });
    await expect(readImportFile(empty)).rejects.toThrow('empty');
    const bad = new File(['{not json'], 'bad.json', { type: 'application/json' });
    await expect(readImportFile(bad)).rejects.toThrow();
  });
});
