// TreeReview — the confirm step for anything that proposes people and
// events: an import, or a tree file the user chose. Same pattern as the
// onboarding recap: every row is editable or deletable, and nothing saves
// until the user confirms the whole list. Renaming a person follows them
// into the events that name them; removing a person unlinks them from
// those events but keeps the events themselves.

import { useState } from 'react';
import { newId } from '../lib/types';
import type { ImportEventProposal, ImportPersonProposal, ImportProposal } from '../lib/importFlow';

interface ReviewPerson extends ImportPersonProposal {
  key: string;
}

interface ReviewEvent extends ImportEventProposal {
  key: string;
}

interface Props {
  proposal: ImportProposal;
  intro: string;
  confirmLabel: string;
  onConfirm: (proposal: ImportProposal) => void;
  onCancel: () => void;
}

function toReview(proposal: ImportProposal): { people: ReviewPerson[]; events: ReviewEvent[] } {
  return {
    people: proposal.people.map((p) => ({ ...p, key: newId() })),
    events: proposal.events.map((e) => ({ ...e, key: newId() })),
  };
}

export default function TreeReview({ proposal, intro, confirmLabel, onConfirm, onCancel }: Props) {
  const [people, setPeople] = useState<ReviewPerson[]>(() => toReview(proposal).people);
  const [events, setEvents] = useState<ReviewEvent[]>(() => toReview(proposal).events);
  const [newPersonName, setNewPersonName] = useState('');

  function updatePerson(key: string, patch: Partial<ImportPersonProposal>) {
    const person = people.find((p) => p.key === key);
    if (!person) return;
    setPeople(people.map((p) => (p.key === key ? { ...p, ...patch } : p)));
    // A rename follows the person into the events that name them.
    if (patch.name !== undefined && patch.name !== person.name) {
      setEvents(events.map((event) => ({
        ...event,
        people: event.people.map((name) => (name === person.name ? patch.name! : name)),
      })));
    }
  }

  function removePerson(key: string) {
    const removed = people.find((p) => p.key === key);
    setPeople(people.filter((p) => p.key !== key));
    if (removed) {
      setEvents(events.map((event) => ({
        ...event,
        people: event.people.filter((name) => name !== removed.name),
      })));
    }
  }

  function updateEvent(key: string, patch: Partial<ImportEventProposal>) {
    setEvents((prev) => prev.map((event) => (event.key === key ? { ...event, ...patch } : event)));
  }

  function removeEvent(key: string) {
    setEvents((prev) => prev.filter((e) => e.key !== key));
  }

  function addPerson() {
    const name = newPersonName.trim();
    if (!name) return;
    setPeople((prev) => [...prev, { key: newId(), name, relationship: '', standing: '', signifiers: [], kind: 'person' }]);
    setNewPersonName('');
  }

  const empty = people.length === 0 && events.length === 0;

  function confirm() {
    onConfirm({
      people: people.map(({ key: _key, ...person }) => person),
      events: events.map(({ key: _key, ...event }) => event),
    });
  }

  return (
    <div>
      <p className="small muted">{intro}</p>
      {people.map((person) => (
        <div key={person.key} className="recap-item">
          <label htmlFor={`review-person-${person.key}-name`}>Person</label>
          <div className="chat-input-row">
            <input
              id={`review-person-${person.key}-name`}
              value={person.name}
              onChange={(e) => updatePerson(person.key, { name: e.target.value })}
              placeholder="Their name — leave blank if the file never said it"
              aria-label="Person's name"
            />
            <button className="ghost" onClick={() => removePerson(person.key)}>Remove</button>
          </div>
          <label htmlFor={`review-person-${person.key}-relationship`}>
            Who they are to you
          </label>
          <input
            id={`review-person-${person.key}-relationship`}
            value={person.relationship}
            onChange={(e) => updatePerson(person.key, { relationship: e.target.value })}
            placeholder="Blank if the file didn’t say — never guessed"
          />
          <label htmlFor={`review-person-${person.key}-standing`}>
            Where things stand
          </label>
          <textarea
            id={`review-person-${person.key}-standing`}
            rows={2}
            value={person.standing}
            onChange={(e) => updatePerson(person.key, { standing: e.target.value })}
            placeholder="In your own words, or leave it blank"
          />
          {person.signifiers.length > 0 && (
            <p className="small muted" style={{ marginBottom: 0 }}>
              Signifier: {person.signifiers.join(', ')}
            </p>
          )}
        </div>
      ))}
      {events.map((event) => (
        <div key={event.key} className="recap-item">
          <label htmlFor={`review-event-${event.key}-text`}>Moment</label>
          <div className="chat-input-row chat-input-row--top">
            <textarea
              id={`review-event-${event.key}-text`}
              rows={2}
              value={event.text}
              onChange={(e) => updateEvent(event.key, { text: e.target.value })}
            />
            <button className="ghost" onClick={() => removeEvent(event.key)}>Remove</button>
          </div>
          <div className="chat-input-row">
            <input
              value={event.date}
              onChange={(e) => updateEvent(event.key, { date: e.target.value })}
              placeholder="Date, if the file said one"
              aria-label="Event date"
            />
            <span className="small muted">
              {event.people.length > 0 ? `With: ${event.people.join(', ')}` : 'No one named'}
            </span>
          </div>
        </div>
      ))}
      <div className="recap-item">
        <label htmlFor="review-add-person">Add someone I missed</label>
        <div className="chat-input-row">
          <input
            id="review-add-person"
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
      {empty && (
        <p className="small muted">Nothing left to save — everything was removed.</p>
      )}
      <div className="row">
        <button className="primary" onClick={confirm} disabled={empty}>{confirmLabel}</button>
        <button className="ghost" onClick={onCancel}>Not now</button>
      </div>
    </div>
  );
}
