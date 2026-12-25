import React, { useState } from 'react';
import { versionName, currentOf, fiscalOf } from '../lib/versions.js';
import { stillUnder, CLOSED_AS } from '../lib/reviews.js';
import { saveStrategy } from '../lib/api.js';
import { FinalDialog, usePeriodData } from './PeriodBar.jsx';
import { labelsFor, personName } from './items.jsx';
import { StrategyDialog } from './StrategyForms.jsx';
import { useToast } from './ui.jsx';
import './reviews.css';

// A plain date, without the weekday: these span years.
const day = (d) => (d ? new Date(String(d).length === 10 ? `${d}T12:00:00` : d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '');
const word = (n, L) => `${n} ${(n === 1 ? L.one : L.many).toLowerCase()}`;

/**
 * The theme review (R12.0): keep each theme, renew it for its next stretch, or
 * close it with how it went. Closing archives the theme and leaves whatever is
 * under it alone.
 */
export default function ThemeReview({ ctx }) {
  const labels = labelsFor(ctx.org);
  const toast = useToast();
  const [data, reload] = usePeriodData(ctx.org.id);
  const [doing, setDoing] = useState(null);       // { id, what: 'renew' | 'close' }
  const [kept, setKept] = useState({});
  const [adding, setAdding] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [closing, setClosing] = useState(null);
  const themes = [...(ctx.strategy?.themes ?? [])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const active = themes.filter((t) => t.active);
  const archived = themes.filter((t) => !t.active)
    .sort((a, b) => String(b.closed_at ?? '').localeCompare(String(a.closed_at ?? '')));
  const lead = ctx.canLead;
  const L = labels.theme;
  const under = (id) => stillUnder(id, { items: ctx.items, measures: ctx.measures, initiatives: ctx.strategy?.initiatives });
  const three = currentOf(data, 'rocks', 'three_year');

  const save = async (row, done) => {
    try { await saveStrategy('themes', row); await ctx.refreshItems(); toast(done); setDoing(null); }
    catch (e) { toast(e.message); }
  };

  const openClose = async () => {
    const d = await reload();
    const fresh = d && currentOf(d, 'rocks', 'three_year');
    if (!fresh) { toast("Couldn't load this. Try again."); return; }
    await ctx.refreshItems();
    setClosing({ data: d, v: fresh });
  };

  return (
    <div className="rv">
      {!active.length && <p className="quiet">No {L.many.toLowerCase()} yet.</p>}
      <ul className="rv-list">
        {active.map((t) => {
          const u = under(t.id);
          const open = doing?.id === t.id ? doing.what : null;
          return (
            <li key={t.id} className="rv-card">
              <div className="rv-cardhead">
                <b>{t.title}</b>
                {kept[t.id] && <span className="statechip st-good">Kept</span>}
              </div>
              <div className="rv-meta meta">
                <span>{personName(ctx, t.owner_id) || 'No owner'}</span>
                <span>{t.starts_on || t.ends_on ? `${day(t.starts_on) || 'No start'} to ${day(t.ends_on) || 'no end'}` : 'No dates'}</span>
              </div>
              <p className="rv-outcome">{t.success_outcome ? <>Success: {t.success_outcome}</> : <span className="meta">No success outcome written.</span>}</p>
              <div className="meta">{labels.initiative.many}: {u.initiatives.length ? u.initiatives.map((i) => i.title).join(', ') : 'none'}</div>
              <div className="meta">Open {labels.rock.many.toLowerCase()}: {u.rocks.length ? u.rocks.map((r) => r.title).join(', ') : 'none'}</div>
              {lead && !open && (
                <div className="rv-actions">
                  <button type="button" className="btn ghost small" aria-pressed={!!kept[t.id]} aria-label={`Keep ${t.title}`} onClick={() => setKept((k) => ({ ...k, [t.id]: !k[t.id] }))}>Keep</button>
                  <button type="button" className="btn ghost small" aria-label={`Renew ${t.title}`} onClick={() => setDoing({ id: t.id, what: 'renew' })}>Renew</button>
                  <button type="button" className="btn ghost small" aria-label={`Close ${t.title}`} onClick={() => setDoing({ id: t.id, what: 'close' })}>Close</button>
                </div>
              )}
              {open === 'renew' && <Renew t={t} onCancel={() => setDoing(null)} onSave={(row) => save(row, `${L.one} renewed.`)} />}
              {open === 'close' && <CloseTheme t={t} labels={labels} under={u} onCancel={() => setDoing(null)}
                onSave={(row) => save(row, `${L.one} closed and archived.`)} />}
            </li>
          );
        })}
      </ul>

      {lead && <div className="btnrow"><button type="button" className="capadd" onClick={() => setAdding(true)}>+ {L.one}</button></div>}

      {archived.length > 0 && (
        <div className="rv-step">
          <button type="button" className="xlink" aria-expanded={showArchived} onClick={() => setShowArchived(!showArchived)}>
            {showArchived ? 'Hide' : 'Show'} archived ({archived.length})
          </button>
          {showArchived && (
            <ul className="rv-list" style={{ marginTop: 8 }}>
              {archived.map((t) => (
                <li key={t.id} className="rv-card">
                  <div className="rv-cardhead">
                    <b>{t.title}</b>
                    <span className="statechip st-archived">{CLOSED_AS[t.closed_as] ?? 'Archived'}</span>
                  </div>
                  {t.closed_at && <div className="meta">Closed {day(t.closed_at)}</div>}
                  {t.closed_note && t.closed_as && <div className="meta">{t.closed_note}</div>}
                  {lead && (
                    <div className="rv-actions">
                      <button type="button" className="btn ghost small" aria-label={`Restore ${t.title}`}
                        onClick={() => save({ id: t.id, active: true, closed_as: null, closed_at: null }, `${L.one} restored.`)}>Restore</button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {lead && three && (
        <div className="rv-step">
          <div className="partlabel">The 3-year period</div>
          <p className="meta">{versionName(three, ctx.org, null, { withDate: false })} runs to {day(fiscalOf(three, ctx.org).end)}. Closing it records how each {L.one.toLowerCase()} stands.</p>
          <button type="button" className="btn ghost small" onClick={openClose}>Close {versionName(three, ctx.org, null, { withDate: false })}</button>
        </div>
      )}

      {adding && <StrategyDialog ctx={ctx} labels={labels} table="themes" row={{ title: '' }} onClose={() => setAdding(false)} onSaved={() => ctx.refreshItems()} />}
      {closing && <FinalDialog ctx={ctx} mode="close" scope="rocks" version={closing.v} data={closing.data} onClose={() => setClosing(null)}
        onDone={async () => { setClosing(null); await Promise.all([reload(), ctx.refreshItems()]); }} />}
    </div>
  );
}

function Renew({ t, onSave, onCancel }) {
  const [f, setF] = useState({ title: t.title, success_outcome: t.success_outcome ?? '', starts_on: t.starts_on ?? '', ends_on: t.ends_on ?? '' });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = (e) => {
    e.preventDefault();
    if (!f.title.trim()) { setErr('Give it a title.'); return; }
    if (f.starts_on && f.ends_on && f.ends_on < f.starts_on) { setErr('The end date is before the start date.'); return; }
    onSave({ id: t.id, title: f.title.trim(), success_outcome: f.success_outcome.trim() || null, starts_on: f.starts_on || null, ends_on: f.ends_on || null });
  };
  return (
    <form className="rv-form" onSubmit={submit} aria-label={`Renew ${t.title}`}>
      <label className="fl" htmlFor={`rn-title-${t.id}`}>Title</label>
      <input id={`rn-title-${t.id}`} type="text" className="field" value={f.title} onChange={set('title')} autoFocus />
      <label className="fl" htmlFor={`rn-out-${t.id}`}>Success outcome for the next stretch</label>
      <textarea id={`rn-out-${t.id}`} className="field" rows={2} value={f.success_outcome} onChange={set('success_outcome')} />
      <div className="grid2">
        <div>
          <label className="fl" htmlFor={`rn-from-${t.id}`}>From</label>
          <input id={`rn-from-${t.id}`} type="date" className="field" value={f.starts_on} onChange={set('starts_on')} />
        </div>
        <div>
          <label className="fl" htmlFor={`rn-to-${t.id}`}>To</label>
          <input id={`rn-to-${t.id}`} type="date" className="field" value={f.ends_on} onChange={set('ends_on')} />
        </div>
      </div>
      {err && <p className="err" role="alert">{err}</p>}
      <div className="rv-actions">
        <button type="submit" className="btn small">Save</button>
        <button type="button" className="btn ghost small" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function CloseTheme({ t, labels, under, onSave, onCancel }) {
  const [how, setHow] = useState('');
  const [note, setNote] = useState(t.closed_note ?? '');
  const n = under.rocks.length + under.measures.length + under.initiatives.length;
  const submit = (e) => {
    e.preventDefault();
    if (!how) return;
    onSave({ id: t.id, active: false, closed_as: how, closed_note: note.trim() || null, closed_at: new Date().toISOString() });
  };
  return (
    <form className="rv-form" onSubmit={submit} aria-label={`Close ${t.title}`}>
      <fieldset>
        <legend className="fl">How did it go?</legend>
        <div className="rv-radios">
          {Object.entries(CLOSED_AS).map(([k, text]) => (
            <label key={k}><input type="radio" name={`how-${t.id}`} value={k} checked={how === k} onChange={() => setHow(k)} /> {text}</label>
          ))}
        </div>
      </fieldset>
      <label className="fl" htmlFor={`cl-note-${t.id}`}>Note, optional</label>
      <textarea id={`cl-note-${t.id}`} className="field" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
      {n > 0 ? (
        <>
          <p className="meta">Still under it: {word(under.rocks.length, labels.rock)} open, {word(under.measures.length, labels.measure)} and {word(under.initiatives.length, labels.initiative)}. They stay as they are.</p>
          <ul className="rv-under meta">
            {[...under.rocks.map((r) => [r.id, labels.rock.one, r.title]), ...under.measures.map((m) => [m.id, labels.measure.one, m.name]),
              ...under.initiatives.map((i) => [i.id, labels.initiative.one, i.title])].map(([id, kind, title]) => <li key={id}>{kind}: {title}</li>)}
          </ul>
        </>
      ) : <p className="meta">Nothing open sits under it.</p>}
      <div className="rv-actions">
        <button type="submit" className="btn small" disabled={!how}>Close and archive</button>
        <button type="button" className="btn ghost small" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
