import { Fragment, type ReactNode } from 'react';

/**
 * RichText — the one safe markdown subset the reader may emit: **bold**,
 * ordered (`1. ...`) and unordered (`- ...`) lists, paragraphs, and emoji.
 * Everything else (headings, links, code, raw HTML) renders literally.
 * No innerHTML anywhere: React escapes all text, so model output can never
 * inject markup.
 */

const boldPattern = /(\*\*[^*\n]+\*\*)/g;
const orderedMarker = /^\d+[.)]\s+/;
const bulletMarker = /^[-*]\s+/;

function renderInline(text: string, key: string): ReactNode {
  const parts = text.split(boldPattern);
  if (parts.length === 1) return text;
  return parts.map((part, index) => {
    if (index % 2 === 1) return <strong key={`${key}-b${index}`}>{part.slice(2, -2)}</strong>;
    return <Fragment key={`${key}-t${index}`}>{part}</Fragment>;
  });
}

interface Block {
  kind: 'para' | 'ordered' | 'bullet';
  lines: string[];
}

function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let listKind: 'ordered' | 'bullet' | null = null;
  let listLines: string[] = [];
  const flushPara = () => {
    if (para.length > 0) blocks.push({ kind: 'para', lines: para });
    para = [];
  };
  const flushList = () => {
    if (listKind && listLines.length > 0) blocks.push({ kind: listKind, lines: listLines });
    listKind = null;
    listLines = [];
  };
  for (const raw of text.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) {
      flushPara();
      flushList();
      continue;
    }
    const ordered = orderedMarker.test(line);
    const kind = ordered ? 'ordered' : bulletMarker.test(line) ? 'bullet' : null;
    if (!kind) {
      flushList();
      para.push(line);
      continue;
    }
    if (listKind !== kind) {
      flushList();
      flushPara();
      listKind = kind;
    }
    listLines.push(line.replace(ordered ? orderedMarker : bulletMarker, ''));
  }
  flushPara();
  flushList();
  return blocks;
}

export default function RichText({ text, paragraphClassName, trail }: {
  text: string;
  paragraphClassName?: string;
  /** Rendered inside the final paragraph (e.g. an Answer button). When the
   * final block is a list, it renders after the list instead. */
  trail?: ReactNode;
}) {
  const blocks = parseBlocks(text);
  if (blocks.length === 0) return trail ? <>{trail}</> : null;
  const lastIndex = blocks.length - 1;
  return (
    <>
      {blocks.map((block, blockIndex) => {
        const key = `b${blockIndex}`;
        const isLast = blockIndex === lastIndex;
        if (block.kind === 'ordered') {
          return (
            <Fragment key={key}>
              <ol>
                {block.lines.map((line, lineIndex) => (
                  <li key={`${key}-i${lineIndex}`}>{renderInline(line, `${key}-i${lineIndex}`)}</li>
                ))}
              </ol>
              {isLast && trail}
            </Fragment>
          );
        }
        if (block.kind === 'bullet') {
          return (
            <Fragment key={key}>
              <ul>
                {block.lines.map((line, lineIndex) => (
                  <li key={`${key}-i${lineIndex}`}>{renderInline(line, `${key}-i${lineIndex}`)}</li>
                ))}
              </ul>
              {isLast && trail}
            </Fragment>
          );
        }
        return (
          <p key={key} className={paragraphClassName}>
            {block.lines.map((line, lineIndex) => (
              <Fragment key={`${key}-l${lineIndex}`}>
                {lineIndex > 0 && <br />}
                {renderInline(line, `${key}-l${lineIndex}`)}
              </Fragment>
            ))}
            {isLast && trail ? <>{' '}{trail}</> : null}
          </p>
        );
      })}
    </>
  );
}
