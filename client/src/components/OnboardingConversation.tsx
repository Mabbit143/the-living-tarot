// The first-run onboarding conversation: the reader asks five questions,
// one at a time, then shows everything back for confirmation. It replaces
// the form wizard as the first-run path; the Onboarding form stays as the
// edit-profile screen. Nothing is saved until the user confirms on the
// recap and starts their first reading — onSave is only ever called from
// the offers screen.

import { useState } from 'react';
import ImportFlow from './ImportFlow';
import VoiceInputButton from './VoiceInputButton';
import { VOICE_OPTIONS } from './Onboarding';
import {
  buildProfile,
  emptyOnboardingAnswers,
  nextStep,
  ONBOARDING_PROMPTS,
  parsePeopleAnswer,
  recapItems,
  type ConversationStep,
  type OnboardingAnswers,
} from '../lib/onboardingConversation';
import { mergeTree } from '../lib/relationshipTree';
import { appendTranscript } from '../lib/voiceInput';
import { newId, type Profile, type RelationshipTree } from '../lib/types';

interface Props {
  initial: Profile | null;
  /** The confirmed profile, plus the imported tree when the user brought
   * history in. Both save together, only from the offers screen. */
  onSave: (profile: Profile, tree?: RelationshipTree) => void;
  /** Skip the conversation entirely — straight to a first reading, no profile. */
  onDecline: () => void;
  /** Leave onboarding without saving anything. */
  onCancel: () => void;
}

interface TranscriptMessage {
  id: string;
  role: 'reader' | 'user';
  text: string;
}

function readerMessage(text: string): TranscriptMessage {
  return { id: newId(), role: 'reader', text };
}

function userMessage(text: string): TranscriptMessage {
  return { id: newId(), role: 'user', text };
}

function promptFor(step: ConversationStep): string | null {
  switch (step.id) {
    case 'opening': return ONBOARDING_PROMPTS.opening;
    case 'name': return ONBOARDING_PROMPTS.name;
    case 'people': return ONBOARDING_PROMPTS.people;
    case 'personDetail': return ONBOARDING_PROMPTS.personDetail(step.name);
    case 'goingOn': return ONBOARDING_PROMPTS.goingOn;
    case 'loss': return ONBOARDING_PROMPTS.loss;
    case 'voice': return ONBOARDING_PROMPTS.voice;
    case 'recap': return ONBOARDING_PROMPTS.recap;
    case 'offers': return ONBOARDING_PROMPTS.offersIntro;
    default: return null;
  }
}

export default function OnboardingConversation({ initial, onSave, onDecline, onCancel }: Props) {
  const [answers, setAnswers] = useState<OnboardingAnswers>(() => {
    const base = emptyOnboardingAnswers();
    if (initial) {
      base.name = initial.name ?? '';
      base.voice = initial.preferredVoice ?? null;
    }
    return base;
  });
  const [step, setStep] = useState<ConversationStep>({ id: 'opening' });
  const [messages, setMessages] = useState<TranscriptMessage[]>(() => [readerMessage(ONBOARDING_PROMPTS.opening)]);
  const [input, setInput] = useState('');
  const [declined, setDeclined] = useState(false);
  const [newPersonName, setNewPersonName] = useState('');
  // Trees confirmed from imports, merged together, saved with the profile
  // when the user starts their first reading — never before.
  const [importedTree, setImportedTree] = useState<RelationshipTree | null>(null);

  function goTo(next: ConversationStep | null, extraReaderLines: string[] = []) {
    if (!next) return;
    const lines = extraReaderLines.map(readerMessage);
    const prompt = promptFor(next);
    setStep(next);
    setMessages((prev) => [...prev, ...lines, ...(prompt ? [readerMessage(prompt)] : [])]);
    setInput('');
  }

  function advance(nextAnswers: OnboardingAnswers, userText?: string, extraReaderLines: string[] = []) {
    if (userText !== undefined && userText.trim()) {
      setMessages((prev) => [...prev, userMessage(userText.trim())]);
    }
    goTo(nextStep(nextAnswers, step), extraReaderLines);
  }

  function accept() {
    setStep({ id: 'name' });
    setMessages((prev) => [...prev, userMessage('Yes, let\u2019s talk.'), readerMessage(ONBOARDING_PROMPTS.name)]);
  }

  function decline() {
    setDeclined(true);
    setMessages((prev) => [...prev, userMessage('No thanks.'), readerMessage(ONBOARDING_PROMPTS.decline)]);
  }

  function submitName() {
    const nextAnswers = { ...answers, name: input.trim() };
    setAnswers(nextAnswers);
    advance(nextAnswers, input);
  }

  function submitPeople() {
    const { names, capped } = parsePeopleAnswer(input);
    const nextAnswers: OnboardingAnswers = {
      ...answers,
      people: names.map((name) => ({ name, relationship: '' })),
    };
    setAnswers(nextAnswers);
    advance(
      nextAnswers,
      input,
      capped ? [ONBOARDING_PROMPTS.peopleCapped] : [],
    );
  }

  function submitPersonDetail() {
    if (step.id !== 'personDetail') return;
    const nextAnswers: OnboardingAnswers = {
      ...answers,
      people: answers.people.map((person, i) =>
        i === step.index ? { ...person, relationship: input.trim() } : person,
      ),
    };
    setAnswers(nextAnswers);
    advance(nextAnswers, input);
  }

  function submitGoingOn() {
    const nextAnswers = { ...answers, goingOn: input.trim() };
    setAnswers(nextAnswers);
    advance(nextAnswers, input);
  }

  function submitLoss() {
    const nextAnswers = { ...answers, loss: input.trim() };
    setAnswers(nextAnswers);
    advance(nextAnswers, input);
  }

  function skipTextStep() {
    // Skipping leaves the field exactly as it is — usually blank — and the
    // reader moves on without comment. The loss question is never asked twice.
    advance(answers);
  }

  function pickVoice(voice: OnboardingAnswers['voice']) {
    const nextAnswers = { ...answers, voice };
    setAnswers(nextAnswers);
    setMessages((prev) => [
      ...prev,
      userMessage(
        voice === null
          ? 'Keep it warm and straight.'
          : VOICE_OPTIONS.find((v) => v.id === voice)?.label ?? 'Keep it warm and straight.',
      ),
    ]);
    goTo(nextStep(nextAnswers, step));
  }

  function confirmRecap() {
    goTo(nextStep(answers, step));
  }

  function finish() {
    onSave(buildProfile(answers, initial), importedTree ?? undefined);
  }

  function acceptImport(tree: RelationshipTree) {
    setImportedTree((prev) => (prev ? mergeTree(prev, tree) : tree));
  }

  function updatePerson(index: number, patch: Partial<{ name: string; relationship: string }>) {
    setAnswers((prev) => ({
      ...prev,
      people: prev.people.map((person, i) => (i === index ? { ...person, ...patch } : person)),
    }));
  }

  function removeItem(kind: string, personIndex?: number) {
    setAnswers((prev) => {
      switch (kind) {
        case 'name': return { ...prev, name: '' };
        case 'goingOn': return { ...prev, goingOn: '' };
        case 'loss': return { ...prev, loss: '' };
        case 'person':
          return { ...prev, people: prev.people.filter((_, i) => i !== personIndex) };
        default: return prev;
      }
    });
  }

  function addPerson() {
    const name = newPersonName.trim();
    if (!name || answers.people.length >= 4) return;
    setAnswers((prev) => ({ ...prev, people: [...prev.people, { name, relationship: '' }] }));
    setNewPersonName('');
  }

  const isTextStep = step.id === 'name' || step.id === 'people' || step.id === 'personDetail' || step.id === 'goingOn' || step.id === 'loss';
  const useTextarea = step.id === 'goingOn' || step.id === 'loss';
  // The person follow-ups belong to question 2, so they don't get a number.
  const stepHint =
    step.id === 'name' ? 'Question 1 of 5 — you can skip this one.'
    : step.id === 'people' ? 'Question 2 of 5 — you can skip this one.'
    : step.id === 'personDetail' ? `A little more about ${step.name}.`
    : step.id === 'goingOn' ? 'Question 3 of 5 — you can skip this one.'
    : step.id === 'loss' ? 'Question 4 of 5 — you can skip this one.'
    : '';
  const items = step.id === 'recap' ? recapItems(answers) : [];

  return (
    <div className="card onboarding-convo">
      <h2>Getting to know you</h2>
      <p className="muted">
        A short conversation before your first reading — five questions at most, and you can skip any of them.
      </p>

      <div className="chat" role="log" aria-label="Onboarding conversation">
        {messages.map((m) => (
          <div key={m.id} className={`chat-msg ${m.role}`}>
            <strong className="chat-speaker">{m.role === 'reader' ? 'Your reader' : 'You'}</strong>
            {m.text}
          </div>
        ))}
      </div>

      {step.id === 'opening' && !declined && (
        <div className="row">
          <button className="primary" onClick={accept}>Yes, let&rsquo;s talk</button>
          <button className="ghost" onClick={decline}>No thanks — take me to a reading</button>
          <button className="ghost" onClick={onCancel}>Not now</button>
        </div>
      )}

      {step.id === 'opening' && declined && (
        <div className="row">
          <button className="primary" onClick={onDecline}>Go to my first reading</button>
          <button className="ghost" onClick={onCancel}>Not now</button>
        </div>
      )}

      {isTextStep && (
        <div>
          <p className="small muted">{stepHint}</p>
          <div className={`chat-input-row${useTextarea ? ' chat-input-row--top' : ''}`}>
            {useTextarea ? (
              <textarea
                rows={3}
                autoFocus
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="In your own words…"
                aria-label={promptFor(step) ?? 'Your answer'}
              />
            ) : (
              <input
                autoFocus
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    if (step.id === 'name') submitName();
                    else if (step.id === 'people') submitPeople();
                    else if (step.id === 'personDetail') submitPersonDetail();
                  }
                }}
                placeholder={
                  step.id === 'people'
                    ? 'Names, separated by commas'
                    : step.id === 'personDetail'
                      ? 'Who they are to you, and where things stand…'
                      : 'Your answer'
                }
                aria-label={promptFor(step) ?? 'Your answer'}
              />
            )}
            <VoiceInputButton
              label="Speak your answer"
              onTranscript={(text) => setInput((prev) => appendTranscript(prev, text))}
            />
            <button
              className="primary"
              onClick={() => {
                if (step.id === 'name') submitName();
                else if (step.id === 'people') submitPeople();
                else if (step.id === 'personDetail') submitPersonDetail();
                else if (step.id === 'goingOn') submitGoingOn();
                else if (step.id === 'loss') submitLoss();
              }}
            >
              Send
            </button>
            <button className="ghost" onClick={skipTextStep}>Skip</button>
          </div>
        </div>
      )}

      {step.id === 'voice' && (
        <div>
          <p className="small muted">Question 5 of 5 — you can skip this one.</p>
          <div className="spread-grid" role="group" aria-label="How would you like the reader to speak?">
            {VOICE_OPTIONS.map((v) => (
              <button key={v.id} type="button" onClick={() => pickVoice(v.id)}>
                <strong>{v.label}</strong>
                <br />
                <span className="small muted">{v.blurb}</span>
              </button>
            ))}
          </div>
          <div className="row" style={{ marginTop: '0.6rem' }}>
            <button className="ghost" onClick={() => pickVoice(null)}>Skip — keep it warm and straight</button>
          </div>
        </div>
      )}

      {step.id === 'recap' && (
        <div>
          <p className="small muted">
            Nothing is saved yet. Edit anything below, remove what doesn&rsquo;t belong, or add someone I missed.
          </p>
          {items.map((item) => (
            <div key={item.key} className="recap-item">
              {item.kind === 'name' && (
                <>
                  <label htmlFor="recap-name">{item.label}</label>
                  <div className="chat-input-row">
                    <input
                      id="recap-name"
                      value={answers.name}
                      onChange={(e) => setAnswers((prev) => ({ ...prev, name: e.target.value }))}
                    />
                    <button className="ghost" onClick={() => removeItem('name')}>Remove</button>
                  </div>
                </>
              )}
              {item.kind === 'person' && item.personIndex !== undefined && (
                <>
                  <label htmlFor={`recap-person-${item.personIndex}-name`}>{item.label}</label>
                  <div className="chat-input-row">
                    <input
                      id={`recap-person-${item.personIndex}-name`}
                      value={answers.people[item.personIndex]?.name ?? ''}
                      onChange={(e) => updatePerson(item.personIndex!, { name: e.target.value })}
                      aria-label="Person's name"
                    />
                    <button className="ghost" onClick={() => removeItem('person', item.personIndex)}>Remove</button>
                  </div>
                  <label htmlFor={`recap-person-${item.personIndex}-relationship`}>
                    Who they are to you, and where things stand
                  </label>
                  <textarea
                    id={`recap-person-${item.personIndex}-relationship`}
                    rows={2}
                    value={answers.people[item.personIndex]?.relationship ?? ''}
                    onChange={(e) => updatePerson(item.personIndex!, { relationship: e.target.value })}
                  />
                </>
              )}
              {(item.kind === 'goingOn' || item.kind === 'loss') && (
                <>
                  <label htmlFor={`recap-${item.kind}`}>{item.label}</label>
                  <div className="chat-input-row chat-input-row--top">
                    <textarea
                      id={`recap-${item.kind}`}
                      rows={2}
                      value={item.kind === 'goingOn' ? answers.goingOn : answers.loss}
                      onChange={(e) =>
                        setAnswers((prev) => ({ ...prev, [item.kind]: e.target.value }))
                      }
                    />
                    <button className="ghost" onClick={() => removeItem(item.kind)}>Remove</button>
                  </div>
                </>
              )}
              {item.kind === 'voice' && (
                <>
                  <span className="recap-label">{item.label}</span>
                  <div className="spread-grid" role="group" aria-label="How would you like the reader to speak?">
                    {VOICE_OPTIONS.map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => setAnswers((prev) => ({ ...prev, voice: v.id }))}
                        style={item.voice === v.id ? { borderColor: 'var(--gold)', color: 'var(--gold-soft)' } : undefined}
                      >
                        <strong>{v.label}</strong>
                        <br />
                        <span className="small muted">{v.blurb}</span>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          ))}
          {answers.people.length < 4 && (
            <div className="recap-item">
              <label htmlFor="recap-add-person">Add someone I missed</label>
              <div className="chat-input-row">
                <input
                  id="recap-add-person"
                  value={newPersonName}
                  onChange={(e) => setNewPersonName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') addPerson();
                  }}
                  placeholder="Their name"
                />
                <button onClick={addPerson}>Add</button>
              </div>
            </div>
          )}
          <div className="row">
            <button className="primary" onClick={confirmRecap}>That&rsquo;s right, continue</button>
            <button className="ghost" onClick={onCancel}>Not now</button>
          </div>
        </div>
      )}

      {step.id === 'offers' && (
        <div>
          <div className="recap-item offer-card">
            <h3>Bring history with you</h3>
            <ImportFlow
              selfName={answers.name.trim() || initial?.name || 'Mabbit'}
              onImport={acceptImport}
            />
            {importedTree && importedTree.people.length > 1 && (
              <p className="small muted" style={{ marginTop: '0.6rem' }}>
                Your tree now holds {importedTree.people.length - 1}{' '}
                {importedTree.people.length - 1 === 1 ? 'person' : 'people'} and{' '}
                {importedTree.events.length} {importedTree.events.length === 1 ? 'moment' : 'moments'} —
                it saves with everything else when you start your first reading.
              </p>
            )}
          </div>
          <div className="recap-item offer-card">
            <span className="offer-tag">Coming next</span>
            <h3>Phone hints</h3>
            <p className="small muted">
              If you want, I&rsquo;ll be able to look at who you actually talk to and suggest people you might
              want me to know. I never add anyone on my own — I just ask. That part isn&rsquo;t built yet either,
              and it&rsquo;ll stay off unless you turn it on.
            </p>
          </div>
          <div className="row">
            <button className="primary" onClick={finish}>Start my first reading</button>
            <button className="ghost" onClick={onCancel}>Not now</button>
          </div>
        </div>
      )}
    </div>
  );
}
