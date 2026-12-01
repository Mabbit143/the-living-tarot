// ImportFlow — "Bring history with you".
// A plain file picker takes an AI chat export or a document; the reader
// pulls out candidate people and moments through the proxy, and the user
// checks every one before anything is saved. Nothing about a real person
// leaves the device except inside a reading the user asks for.

import { useRef, useState } from 'react';
import TreeReview from './TreeReview';
import { requestImportExtraction } from '../lib/gemini';
import {
  filterDeleted,
  proposalSignature,
  readImportFile,
  type ImportProposal,
} from '../lib/importFlow';
import { proposalToTree } from '../lib/relationshipTree';
import type { RelationshipTree } from '../lib/types';

type Phase = 'idle' | 'reading' | 'extracting' | 'review' | 'done' | 'error';

interface Props {
  selfName: string;
  /** The confirmed tree, ready for the parent to save. */
  onImport: (tree: RelationshipTree) => void;
}

export default function ImportFlow({ selfName, onImport }: Props) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [proposal, setProposal] = useState<ImportProposal | null>(null);
  const [error, setError] = useState('');
  const [savedSummary, setSavedSummary] = useState('');
  const [sourceLabel, setSourceLabel] = useState('');
  const [inputKey, setInputKey] = useState(0);
  const [deleted, setDeleted] = useState<ReadonlySet<string>>(new Set());
  const abortRef = useRef<AbortController | null>(null);

  async function pickFile(file: File | undefined) {
    if (!file) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setError('');
    setPhase('reading');
    try {
      const { text, sourceLabel: label } = await readImportFile(file);
      if (controller.signal.aborted) return;
      setSourceLabel(label);
      setPhase('extracting');
      const raw = await requestImportExtraction(text, controller.signal);
      if (controller.signal.aborted) return;
      const kept = filterDeleted(raw, deleted);
      if (kept.people.length === 0 && kept.events.length === 0) {
        setError('I couldn’t find anyone new in that file. Try a different file, or tell me about them in the conversation instead.');
        setPhase('error');
        return;
      }
      setProposal(kept);
      setPhase('review');
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err instanceof Error ? err.message : 'Something went wrong reading that file.');
      setPhase('error');
    }
  }

  function confirmReview(confirmed: ImportProposal) {
    // Remember what the user removed, so a second look at the same file
    // never proposes it again in this session.
    const removed = new Set(deleted);
    for (const person of proposal?.people ?? []) {
      if (!confirmed.people.some((p) => p.name === person.name && p.relationship === person.relationship)) {
        removed.add(proposalSignature('person', `${person.name}|${person.relationship}`));
      }
    }
    for (const event of proposal?.events ?? []) {
      if (!confirmed.events.some((e) => e.text === event.text)) {
        removed.add(proposalSignature('event', event.text));
      }
    }
    setDeleted(removed);
    const tree = proposalToTree(confirmed, selfName);
    const names = confirmed.people.map((p) => p.name).filter(Boolean);
    setSavedSummary(
      [
        names.length > 0 ? `${names.length} ${names.length === 1 ? 'person' : 'people'}: ${names.join(', ')}` : '',
        confirmed.events.length > 0
          ? `${confirmed.events.length} ${confirmed.events.length === 1 ? 'moment' : 'moments'}`
          : '',
      ].filter(Boolean).join(' — ') || 'Nothing to save.',
    );
    onImport(tree);
    setProposal(null);
    setPhase('done');
    setInputKey((k) => k + 1);
  }

  function resetToIdle() {
    setError('');
    setProposal(null);
    setPhase('idle');
    setInputKey((k) => k + 1);
  }

  return (
    <div>
      {phase === 'idle' && (
        <>
          <p className="small muted">
            If you&rsquo;ve got history somewhere else — old chats with another AI, a journal, a notebook —
            bring it in and I&rsquo;ll pull out the people and moments. You&rsquo;ll check every one before it
            goes in.
          </p>
          <p className="small muted">
            Your file is read only to pull out people and moments. Nothing about real people leaves
            this device except inside a reading you ask for.
          </p>
          <label htmlFor="import-file">Choose a file</label>
          <input
            key={inputKey}
            id="import-file"
            type="file"
            accept=".txt,.md,.json,.html,.htm,.docx,.zip"
            onChange={(e) => void pickFile(e.target.files?.[0])}
          />
          <p className="small muted">
            Chat exports from ChatGPT, Claude, or Gemini — or a document like a journal or notebook.
          </p>
        </>
      )}

      {phase === 'reading' && (
        <p className="small muted" role="status">Reading your file…</p>
      )}

      {phase === 'extracting' && (
        <p className="small muted" role="status">Looking through {sourceLabel || 'your file'} for people and moments…</p>
      )}

      {phase === 'error' && (
        <>
          <p className="small" role="alert">{error}</p>
          <div className="row">
            <button className="primary" onClick={resetToIdle}>Try another file</button>
          </div>
        </>
      )}

      {phase === 'review' && proposal && (
        <TreeReview
          proposal={proposal}
          intro="Here’s what I found. Fix anything that’s wrong, remove what doesn’t belong, and I’ll save the rest."
          confirmLabel="That’s right, save these"
          onConfirm={confirmReview}
          onCancel={resetToIdle}
        />
      )}

      {phase === 'done' && (
        <>
          <p className="small muted">Here&rsquo;s what went in:</p>
          <p>{savedSummary}</p>
          <div className="row">
            <button onClick={resetToIdle}>Bring in more history</button>
          </div>
        </>
      )}
    </div>
  );
}
