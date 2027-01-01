import React, { useCallback, useEffect, useRef, useState, useLayoutEffect } from 'react';
import CategoryPractices from './CategoryPractices.jsx';
import { fmtDay } from '../lib/dates.js';
import { MilesAsk } from './MilesAskButton.jsx';
import { ownColor, START } from '../../supabase/functions/_shared/button.js';

export const pad = (n) => String(n).padStart(2, '0');

/**
 * A behavior's number reads as part of its title: same size, same weight,
 * accent colored, on the same line.
 */
export function BNum({ n }) {
  return <span className="bnum">{pad(n)}.</span>;
}

/** A behavior number anywhere it sits inside other text: always bold. */
export function N({ n, dot = true }) {
  return <b className="bn">{pad(n)}{dot ? '.' : ''}</b>;
}

/** A comma-separated run of bold behavior numbers. */
export function NumList({ items }) {
  return items.map((x, i) => (
    <React.Fragment key={x.id ?? i}>{i > 0 && ', '}<N n={x.number} dot={false} /></React.Fragment>
  ));
}

const initialsOf = (name) =>
  String(name ?? '').split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

/**
 * A member's picture as a small circle, or their initials when they have not
 * added one. Shown wherever a person acts or is recognized.
 */
export function Avatar({ person, name, size = 22 }) {
  const label = person?.display_name ?? name ?? '';
  const style = { width: size, height: size, flex: `0 0 ${size}px` };
  if (person?.avatar_url) {
    return <img className="avatar" src={person.avatar_url} alt="" title={label} style={style} />;
  }
  return (
    <span className="avatar initials" title={label} aria-hidden="true"
      style={{ ...style, fontSize: Math.max(8, Math.round(size * 0.4)) }}>
      {initialsOf(label)}
    </span>
  );
}

/** Picture and name together, for bylines and lists. */
export function Who({ person, name, size = 22, children }) {
  return (
    <span className="who2">
      <Avatar person={person} name={name} size={size} />
      <span>{children ?? person?.display_name ?? name}</span>
    </span>
  );
}

/**
 * Finds the person behind a record: by id when the record has one, otherwise
 * by exact name, which is all older recognition and the seed data carry.
 */
export function findPerson(people, { id, name } = {}) {
  if (!people?.length) return null;
  if (id) { const p = people.find((x) => x.user_id === id); if (p) return p; }
  if (name) return people.find((x) => x.display_name === name) ?? null;
  return null;
}

/** A behavior referenced from somewhere else, tagged in the accent color. */
export function BehaviorTag({ behavior, onClick }) {
  if (!behavior) return null;
  return (
    <Tag type="behavior" onClick={onClick}>
      <N n={behavior.number} /> {behavior.title}
    </Tag>
  );
}

/**
 * One tag component for everything we hang off a behavior, colored by what
 * kind of thing it is rather than by its value: values burnt orange, categories sage,
 * rituals grape, systems blue, warnings red. Tags always follow the name they
 * belong to, in that order.
 */
export function Tag({ type = 'plain', onClick, title, children, behaviorId }) {
  // Values and categories open their definition; a behavior's ritual and
  // system tags open that list, filtered to the behavior.
  const auto = !onClick && tagActions && (
    ((type === 'value' || type === 'category') && typeof children === 'string' && tagActions.knows(type, children)) ||
    ((type === 'ritual' || type === 'system') && behaviorId));
  const click = onClick ?? (auto ? (e) => { e.stopPropagation(); tagActions(type, children, behaviorId); } : undefined);
  const hint = title ?? (auto ? {
    value: 'What this value means', category: 'What this category means',
    ritual: 'Show the rituals for this behavior', system: 'Show the systems for this behavior'
  }[type] : undefined);
  return (
    <span className={`tag tg-${type}${click ? ' btn2' : ''}`} title={hint} onClick={click}
      role={click ? 'button' : undefined} tabIndex={click ? 0 : undefined}
      onKeyDown={click ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); click(e); } } : undefined}>
      {children}
    </span>
  );
}

/**
 * Systems or rituals as one pill: their names when there are one or two, the
 * count past that. Clicking opens that list, filtered to the behavior.
 */
export function NamesTag({ type, names, noun, behaviorId, none = null }) {
  if (!names.length) return none;
  return <Tag type={type} behaviorId={behaviorId} title={names.join(', ')}>{names.length > 2 ? `${noun} (${names.length})` : names.join(', ')}</Tag>;
}

let tagActions = null;

/**
 * Mounted once in the app shell. Gives every Tag its action, and shows the
 * definition of a value or a 6C category when one is clicked.
 */
export function TagActionsHost({ ctx }) {
  const [open, setOpen] = useState(null);
  useEffect(() => {
    const valueNames = new Set((ctx.values ?? []).map((v) => v.name));
    const catNames = new Set((ctx.categories ?? []).map((c) => c.name));
    tagActions = (type, name, behaviorId) => {
      if (type === 'ritual' || type === 'system') {
        ctx.openList(type === 'ritual' ? 'rituals' : 'systems', behaviorId);
        return;
      }
      setOpen({ type, name });
    };
    // Only real value and category names are clickable, not status labels
    // that happen to share a tag color.
    tagActions.knows = (type, name) => (type === 'value' ? valueNames : catNames).has(name);
    return () => { tagActions = null; };
  }, [ctx.goto]);
  if (!open) return null;
  const close = () => setOpen(null);
  const { values = [], categories = [], behaviors = [], term } = ctx;

  if (open.type === 'value') {
    const v = values.find((x) => x.name === open.name);
    const carried = behaviors.filter((b) => (b.values ?? []).some((x) => x.name === open.name));
    return (
      <Modal title={open.name} onClose={close} footer={<button className="btn ghost" onClick={close}>Close</button>}>
        <div className="tagrow"><span className="tag tg-value">Value</span></div>
        <p className="confirmbody">{v?.description || 'No description written yet.'}</p>
        <label className="fl">{term.Many} that carry it ({carried.length})</label>
        <ul className="vlist">
          {carried.map((b) => (
            <li key={b.id}><button className="linkbtn" onClick={() => { close(); ctx.openBehavior(b.id); }}><N n={b.number} /> {b.title}</button></li>
          ))}
          {!carried.length && <li className="quiet">None yet. Edit a {term.one} to tick this value.</li>}
        </ul>
      </Modal>
    );
  }
  const c = categories.find((x) => x.name === open.name);
  return (
    <Modal title={open.name} onClose={close} footer={<button className="btn ghost" onClick={close}>Close</button>}>
      <div className="tagrow"><span className="tag tg-category">6C category</span></div>
      {c?.question && <p className="ratinghead">{c.question}</p>}
      <p className="confirmbody">{c?.definition ?? ''}</p>
      <CategoryPractices ctx={ctx} name={open.name} question={c?.question} onLeave={close}>{(inBeh) => <ul className="vlist">
        {inBeh.map((b) => (
          <li key={b.id}><button className="linkbtn" onClick={() => { close(); ctx.openBehavior(b.id); }}><N n={b.number} /> {b.title}</button></li>
        ))}
        {!inBeh.length && <li className="quiet">None yet. Edit a {term.one} to put it in this category.</li>}
      </ul>}</CategoryPractices>
    </Modal>
  );
}

export function CategoryBadge({ name }) {
  if (!name) return null;
  return <Tag type="category">{name}</Tag>;
}


/** A footer button that leaves without saving. */
const LEAVES = /^(cancel|close)$/i;

/** Everything a person can set in a form, as one string to compare. */
function formState(root) {
  if (!root) return '';
  return [...root.querySelectorAll('input, select, textarea, [contenteditable="true"], button[aria-pressed]')].map((el) => {
    if (el.tagName === 'BUTTON') return el.classList.contains('pwtoggle') ? '' : el.getAttribute('aria-pressed');
    if (el.isContentEditable) return el.innerHTML;
    if (el.type === 'checkbox' || el.type === 'radio') return el.checked;
    if (el.type === 'file') return el.files?.length ?? 0;
    return el.value;
  }).join('');
}

/**
 * A box for a sentence or more (R11.33): it wraps, and grows with what is typed. onEnter keeps Enter sending, with
 * Shift+Enter for a new line. oneLine is for titles and other one-line words: no line breaks, pasted ones become
 * spaces, and Enter sends the form it sits in, as it did in an input.
 */
export const Grow = React.forwardRef(function Grow({ className = 'field', oneLine, onEnter, onChange, onKeyDown, rows = 2, ...rest }, ref) {
  const box = useRef(null);
  const fit = useCallback(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    if (el.scrollHeight) el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
  }, []);
  useLayoutEffect(fit);
  useEffect(() => {
    if (!box.current || typeof ResizeObserver === 'undefined') return undefined;
    let width = 0;
    const seen = new ResizeObserver(([e]) => { if (e.contentRect.width !== width) { width = e.contentRect.width; fit(); } });
    seen.observe(box.current);
    return () => seen.disconnect();
  }, [fit]);
  return (
    <textarea {...rest} rows={rows} className={`${className} growbox`.trim()}
      ref={(el) => { box.current = el; if (typeof ref === 'function') ref(el); else if (ref) ref.current = el; }}
      onChange={(e) => {
        if (oneLine && /[\r\n]/.test(e.target.value)) e.target.value = e.target.value.replace(/\s*[\r\n]+\s*/g, ' ');
        fit(); onChange?.(e);
      }}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (e.defaultPrevented || e.key !== 'Enter' || e.nativeEvent.isComposing) return;
        if (onEnter && !e.shiftKey) { e.preventDefault(); onEnter(e); }
        else if (oneLine) { e.preventDefault(); e.target.form?.requestSubmit(); }
      }} />
  );
});

/**
 * Every pop-up. A click outside it does nothing, so a stray click cannot lose
 * a form. Leaving without saving asks first only when something in it is
 * different from how it opened: typed, picked or toggled, and not put back.
 * Escape, the browser's Back button, and a footer Cancel or Close all go
 * through the same question. Saving closes it as before, because the form
 * that saved removes it.
 */
export function Modal({ title, children, footer, onClose, wide, asksOnLeave = true }) {
  const scrim = useRef(null);
  const [note, setNote] = useState(null);
  const noted = useRef({ text: null, at: 0 });
  // This dialog takes the messages while it's on top. One that arrives just
  // before it closes (a "Saved") still shows, as a toast.
  useEffect(() => {
    const take = (text) => { noted.current = { text, at: Date.now() }; setNote(text); };
    footNotes.push(take);
    return () => {
      const i = footNotes.indexOf(take);
      if (i >= 0) footNotes.splice(i, 1);
      if (noted.current.text && Date.now() - noted.current.at < 1500) showToast(noted.current.text);
    };
  }, []);
  const dirty = useRef(false);
  const form = useRef(null);
  // How the form stood before the first change: taken when it opens, and
  // again on each focus or press until something changes, so anything it
  // loaded after opening counts as the start.
  const start = useRef(null);
  useEffect(() => { start.current = formState(form.current); }, []);
  const before = () => { if (!dirty.current) start.current = formState(form.current); };
  const filed = useRef(false);   // a file chosen stays a change: the list shows it, not the input
  const changedNow = () => filed.current || (dirty.current && formState(form.current) !== start.current);
  const asking = useRef(false);
  const latestClose = useRef(onClose);
  latestClose.current = onClose;
  // Read when leaving, so a dialog can say it has nothing unsaved any more.
  const asks = useRef(asksOnLeave);
  asks.current = asksOnLeave;

  const leave = useCallback(async () => {
    if (asking.current) return;
    if (asks.current && changedNow()) {
      asking.current = true;
      const ok = await confirmAction({
        title: 'Leave without saving?',
        body: 'You have changes here that are not saved. Leaving now loses them.',
        action: 'Leave without saving'
      });
      asking.current = false;
      if (!ok) return;
    }
    latestClose.current();
  }, []);

  useEffect(() => {
    // Escape closes only the dialog on top, so a confirmation over a form
    // does not take the form with it.
    const esc = (e) => {
      if (e.key !== 'Escape') return;
      const all = document.querySelectorAll('.scrim');
      if (all[all.length - 1] === scrim.current) leave();
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [leave]);

  useEffect(() => {
    const el = scrim.current, picked = () => { dirty.current = true; };
    el?.addEventListener('cp-changed', picked);
    return () => el?.removeEventListener('cp-changed', picked);
  }, []);

  // Typing, picking from a list, choosing a file, or pressing a pill or
  // toggle counts as a change. Showing a password does not.
  const changed = (e) => { dirty.current = true; if (e.target?.type === 'file' && e.target.files?.length) filed.current = true; };
  const clicked = (e) => {
    const b = e.target.closest?.('button[aria-pressed]');
    if (b && !b.classList.contains('pwtoggle')) dirty.current = true;
  };
  const footClick = (e) => {
    const b = e.target.closest?.('button');
    if (b && asks.current && LEAVES.test(b.textContent.trim()) && changedNow()) {
      e.preventDefault();
      e.stopPropagation();
      leave();
    }
  };

  return (
    <div className="scrim" ref={scrim}>
      <div className={wide ? 'modal wide' : 'modal'} role="dialog" aria-modal="true" aria-label={title}>
        <div className="form" ref={form} onFocusCapture={before} onPointerDownCapture={before} onKeyDownCapture={before}
          onInputCapture={changed} onChangeCapture={changed} onClickCapture={clicked}>
          {title && <h3>{title}</h3>}
          {children}
        </div>
        {(footer || note) && (
          <div className="modalfoot" onClickCapture={footClick}>
            {note && (
              <div className="modalnote" role="alert">
                <span>{note}</span>
                <button type="button" className="linkbtn2" aria-label="Dismiss this message" onClick={() => { noted.current.text = null; setNote(null); }}>✕</button>
              </div>
            )}
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ confirmation */

let showConfirm = null;

/**
 * Asks before anything is removed. Resolves true only when the person presses
 * the action button; Cancel or Escape mean no.
 *
 *   if (!(await confirmAction({ title: 'Delete this story?', body: '…' }))) return;
 */
export function confirmAction({ title, body = 'This cannot be undone.', action = 'Delete', danger = true, keep = 'Cancel' }) {
  return new Promise((resolve) => {
    if (showConfirm) showConfirm({ title, body, action, danger, keep, resolve });
    else resolve(window.confirm(`${title}\n\n${body}`));
  });
}

/**
 * Delete for good, only once the word Delete is typed, with archiving offered
 * instead. Resolves 'delete', 'archive' or false.
 *
 *   const how = await confirmDelete({ name: 'Q4 hiring', canArchive: true });
 */
export function confirmDelete({ name, canArchive = true, body = null }) {
  return new Promise((resolve) => {
    if (showConfirm) showConfirm({ typed: true, name, canArchive, body, resolve });
    else resolve(window.prompt(`Type Delete to delete ${name} for good.`) === 'Delete' ? 'delete' : false);
  });
}

/** Mounted once, in the app shell. */
export function ConfirmHost() {
  const [c, setC] = useState(null);
  const [word, setWord] = useState('');
  useEffect(() => { showConfirm = (x) => { setWord(''); setC(x); }; return () => { showConfirm = null; }; }, []);
  if (!c) return null;
  const done = (yes) => { setC(null); c.resolve(yes); };
  if (c.typed) {
    return (
      <Modal title={`Delete ${c.name}?`} onClose={() => done(false)}
        footer={<>
          <button className="btn ghost" onClick={() => done(false)}>Cancel</button>
          {c.canArchive && <button className="btn ghost" onClick={() => done('archive')} autoFocus>Archive instead</button>}
          <button className="btn danger" disabled={word.trim() !== 'Delete'} onClick={() => done('delete')}>Delete for good</button>
        </>}>
        <p className="confirmbody">
          {c.body ? `${c.body} Deleting removes it completely and can't be undone.` : "Deleting removes it completely and can't be undone. Anything attached to it stays, but is no longer attached."}
          {c.canArchive ? ' Archiving keeps it and its history, out of view until you show archived.' : ''}
        </p>
        <label className="fl" htmlFor="del-word">Type Delete to confirm</label>
        <input id="del-word" className="field" value={word} onChange={(e) => setWord(e.target.value)} autoComplete="off" />
      </Modal>
    );
  }
  return (
    <Modal title={c.title} onClose={() => done(false)}
      footer={<>
        <button className="btn ghost" onClick={() => done(false)} autoFocus>{c.keep}</button>
        <button className={c.danger ? 'btn danger' : 'btn'} onClick={() => done(true)}>{c.action}</button>
      </>}>
      <p className="confirmbody">{c.body}</p>
    </Modal>
  );
}

/** Minimal toast: no dependency, no provider, disappears on its own. */
/**
 * While a dialog is open, a message (most often what went wrong) stays in its
 * footer, beside the save buttons, until it's dismissed or replaced. With no
 * dialog open it shows as a toast.
 */
const footNotes = [];
export function showToast(message, ms = 3500) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

/** A toast with Undo (R10.8): `run` happens after `ms` unless Undo is pressed, which calls `undo`. */
export function undoToast(message, run, undo, ms = 6000) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = 'toast undotoast';
  el.textContent = message + ' ';
  const b = document.createElement('button');
  b.type = 'button'; b.textContent = 'Undo';
  let done = false;
  const t = setTimeout(() => { done = true; el.remove(); run(); }, ms);
  b.onclick = () => { if (done) return; done = true; clearTimeout(t); el.remove(); undo?.(); };
  el.appendChild(b);
  document.body.appendChild(el);
}

export function useToast() {
  return useCallback((message, ms = 3500) => {
    const top = footNotes[footNotes.length - 1];
    if (top) { top(message); return; }
    document.querySelector('.toast')?.remove();
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), ms);
  }, []);
}

export function PulseBar({ score, spread }) {
  const pct = (score / 5) * 100;
  const lo = Math.max(0, ((score - spread / 2) / 5) * 100);
  const w = Math.min(100 - lo, (spread / 5) * 100);
  return (
    <div className="bar">
      <div className="fill" style={{ width: `${pct}%` }} />
      <div className="spread" style={{ left: `${lo}%`, width: `${w}%` }} />
    </div>
  );
}

/** The organization's logo when it has one, otherwise its initials in its color. */
export function OrgMark({ org }) {
  if (org?.logo_url) return <img className="orglogo" src={org.logo_url} alt={`${org.name} logo`} />;
  const own = ownColor(org?.accent);
  return <span className={own ? 'chip' : 'chip start'} style={own ? { background: own } : undefined}>{org?.initials}</span>;
}

/**
 * A short burst of confetti when a session is published. Plain DOM and CSS,
 * no library; skipped for anyone who asks their system for reduced motion.
 */
export function celebrate() {
  if (typeof window === 'undefined') return;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  const colors = [accent || START, '#E8A820', '#2F6B6B', '#B5541C', '#6E4B86', '#4F7052'];
  const layer = document.createElement('div');
  layer.className = 'confetti';
  layer.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 90; i++) {
    const p = document.createElement('i');
    const x = (Math.random() - 0.5) * 2;
    p.style.setProperty('--x', `${x * 46}vw`);
    p.style.setProperty('--y', `${60 + Math.random() * 40}vh`);
    p.style.setProperty('--r', `${Math.random() * 900 - 450}deg`);
    p.style.setProperty('--d', `${1.4 + Math.random() * 1.2}s`);
    p.style.left = `${50 + x * 8}%`;
    p.style.background = colors[i % colors.length];
    p.style.animationDelay = `${Math.random() * 0.15}s`;
    if (i % 3 === 0) p.style.borderRadius = '50%';
    layer.appendChild(p);
  }
  document.body.appendChild(layer);
  setTimeout(() => layer.remove(), 3000);
}

/**
 * A password box with a Show / Hide switch. Used on every place a password
 * is typed: signing in, starting a trial, asking to join, resets, and the
 * admin's starting and reset passwords.
 */
export function PasswordInput({ value, onChange, autoComplete = 'new-password', ...rest }) {
  const [shown, setShown] = React.useState(false);
  return (
    <div className="pwbox">
      <input {...rest} type={shown ? 'text' : 'password'} autoComplete={autoComplete}
        value={value} onChange={onChange} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
      <button type="button" className="pwtoggle" onClick={() => setShown(!shown)}
        aria-pressed={shown} aria-label={shown ? 'Hide password' : 'Show password'}>
        {shown ? 'Hide' : 'Show'}
      </button>
    </div>
  );
}

/**
 * The organization, then each team you're on: the scope for badges, streaks
 * and lists. Picking a team remembers it for the other team views.
 */
/** Back to the full list: plain, with an arrow, so it reads as the way out. */
/**
 * The three kinds of tick box, each with one job. Show boxes filter lists
 * (Check, in listTools). A Switch is a setting that saves as it changes, or
 * with its dialog's Save: a short title and one line of what it does. A
 * CheckOption is an option in a form, applied when the form's button is
 * pressed: a plain checkbox and a sentence.
 */
/** The last time something was emailed by hand, the same on every record: "Emailed to 5 · Sat, Dec 5". */
export function Emailed({ at, n }) {
  if (!at) return null;
  return <span className="meta emailed">Emailed to {n ?? 0} {n === 1 ? 'person' : 'people'} · {fmtDay(at)}</span>;
}

/**
 * The one empty state. Nothing yet: what goes here, and the next step as a
 * button (`action`). Nothing matches (`match`): a way to clear the filters.
 */
export function Empty({ children, action = null, match = false, onClear = null }) {
  return (
    <div className="empty">
      {match
        ? <>Nothing matches.{onClear && <> <button type="button" className="xlink" onClick={onClear}>Clear filters</button></>}</>
        : children}
      {!match && action && <div className="emptyact">{action}</div>}
    </div>
  );
}

/** Waiting for something: in the flow of a part, or `page` for a whole page. */
export function Loading({ page = false }) {
  return page ? <div className="empty">Loading…</div> : <p className="meta">Loading…</p>;
}

/** A box beside a record, under its heading: the same on every page. */
export function Box({ as: As = 'div', title, className = '', children }) {
  return (
    <As className={`threadbox${className ? ` ${className}` : ''}`}>
      <h4 className="recaphead">{title}</h4>
      {children}
    </As>
  );
}

export function Switch({ on, set, title, children, disabled = false }) {
  return (
    <label className={`switchset${disabled ? ' off' : ''}`}>
      <span className="switchtext"><b>{title}</b>{children && <span className="meta">{children}</span>}</span>
      <input type="checkbox" role="switch" className="switch" checked={!!on} disabled={disabled} onChange={(e) => set(e.target.checked)} />
    </label>
  );
}

export function CheckOption({ on, set, children, disabled = false }) {
  return (
    <label className="checkoption">
      <input type="checkbox" checked={!!on} disabled={disabled} onChange={(e) => set(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

/**
 * The head of every opened item (a ritual, system, rhythm, team, session or
 * fundamental): a blank row under the tabs, then the way back and where you
 * are ("Playbook · Ritual") with the item's buttons on the right, then its
 * title with its pills, lightly underlined. Content starts below.
 */
/** A small pencil, for renaming and editing in place. */
export function Pencil() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M17 3a2.8 2.8 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5Z" /><path d="m15 5 4 4" />
    </svg>
  );
}

export function ItemHead({ back, backLabel, marker, actions = null, title, pills = null }) {
  return (
    <div className="itemhead">
      <div className="itemnav">
        <Crumbs back={back} backLabel={backLabel} marker={marker} title={title} />
        {actions && <span className="btnrow itemacts">{actions}</span>}
      </div>
      <h2 className="itemtitle">{title}{pills && <span className="tagrow itempills">{pills}</span>}</h2>
    </div>
  );
}

/**
 * The "..." button on every record's header (R10.10): the actions you need less
 * often (copy link, email, archive, delete). `items` are { label, onClick, href, danger }; falsy ones are skipped.
 */
export function MoreMenu({ items }) {
  const { open, setOpen, box } = useMenu();
  const pop = useRef(null);
  const [right, setRight] = useState(0);
  const list = (items ?? []).filter(Boolean);
  // On a phone the button can wrap to the left edge: slide the menu right so all of it shows.
  const flip = () => { setRight(0); setOpen(!open); };
  useLayoutEffect(() => {
    if (!open || !pop.current) return;
    const { left } = pop.current.getBoundingClientRect();
    if (left < 8) setRight(left - 8);
  }, [open]);
  if (!list.length) return null;
  return (
    <span className="moremenu" ref={box}>
      <button type="button" className="btn ghost small" aria-expanded={open} aria-haspopup="menu" aria-label="More actions" title="More actions" onClick={flip}>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
      </button>
      {open && (
        <div className="menupop" role="menu" ref={pop} style={{ right }} onClick={() => setOpen(false)}>
          {list.map((it, i) => (it.href
            ? <a key={i} className="mi" role="menuitem" href={it.href}>{it.label}</a>
            : <button key={i} type="button" className="mi" role="menuitem" style={it.danger ? { color: 'var(--flag)' } : undefined} onClick={it.onClick}>{it.label}</button>))}
        </div>
      )}
    </span>
  );
}

/** Copies a link, saying so. */
export async function copyLink(url) {
  try { await navigator.clipboard.writeText(url); showToast('Link copied.'); } catch { showToast(url); }
}

/** Where you are, as a trail (R10.8): "← Execute › Issue › Issue 2". The first step goes back. */
export function Crumbs({ back, backLabel, marker, title }) {
  const where = String(backLabel ?? 'Back').replace(/^Back to (the )?/i, '');
  const t = typeof title === 'string' ? (title.length > 48 ? `${title.slice(0, 48).trimEnd()}…` : title) : null;
  return (
    <nav className="crumbs itemnavl" aria-label="Where you are">
      <button type="button" className="backlink" onClick={back} title={backLabel}><span aria-hidden="true">←</span> {where.charAt(0).toUpperCase() + where.slice(1)}</button>
      {marker && <><span aria-hidden="true"> › </span><span className="itemmarker">{marker}</span></>}
      {t && <><span aria-hidden="true"> › </span><span aria-current="page">{t}</span></>}
    </nav>
  );
}

export function BackLink({ onClick, children }) {
  return <button type="button" className="backlink" onClick={onClick}><span aria-hidden="true">←</span> {children}</button>;
}

export function TeamScope({ ctx, scope, setScope, disabled = false, label = 'Show' }) {
  const teams = ctx.myTeams ?? [];
  if (!teams.length) return null;
  const pick = (id) => { if (id === 'org') setScope('org'); else { ctx.setViewTeam(id); setScope('team'); } };
  if (teams.length > 3) {
    return (
      <select className="field inline" aria-label={label} disabled={disabled}
        value={scope === 'team' ? ctx.myTeamId ?? 'org' : 'org'} onChange={(e) => pick(e.target.value)}>
        <option value="org">{ctx.org.name}</option>
        {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
    );
  }
  return (
    <div className="seg" role="group" aria-label={label}>
      <button aria-pressed={scope === 'org'} disabled={disabled} onClick={() => pick('org')}>{ctx.org.name}</button>
      {teams.map((t) => (
        <button key={t.id} aria-pressed={scope === 'team' && ctx.myTeamId === t.id} disabled={disabled}
          onClick={() => pick(t.id)}>{t.name}</button>
      ))}
    </div>
  );
}

/** The strip of actions that scrolls sideways on phones, which would cut a pop-up off. */
const cutOff = (el) => { const s = el.closest('.threadactbar'); return !!s && getComputedStyle(s).overflowX !== 'visible'; };

/**
 * Puts an open pop-up where it can be seen: inside the window, under the top
 * bar, on the side of its button with room. Where its CSS already does that,
 * nothing changes. One in the scrolling strip of actions is lifted out of it.
 */
function placeOnScreen(el) {
  const s = el.style;
  s.position = s.left = s.right = s.top = s.bottom = s.width = s.maxHeight = s.overflowY = '';
  const r = el.getBoundingClientRect();
  if (!r.width) return;   // not showing
  const vw = document.documentElement.clientWidth, vh = window.innerHeight;
  const under = Math.max(0, document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0);
  const lifted = cutOff(el);
  if (!lifted && r.left >= 8 && r.right <= vw - 8 && r.top >= under && r.bottom <= vh) return;
  const a = el.parentElement.getBoundingClientRect();
  let side = r.top < a.top ? 'up' : 'down';   // the side its CSS opens on
  const gap = side === 'up' ? a.top - r.bottom : r.top - a.bottom;   // and how far off the button
  const room = { up: a.top - under - gap - 4, down: vh - a.bottom - gap - 4 };
  const other = side === 'up' ? 'down' : 'up';
  if (r.height > room[side] && room[other] > room[side]) side = other;
  const height = Math.min(r.height, room[side]);
  const width = Math.min(r.width, vw - 24);
  const x = Math.max(12, Math.min(r.left, vw - 12 - width));
  const y = side === 'up' ? a.top - gap - height : a.bottom + gap;
  const from = lifted ? null : el.offsetParent;
  const o = from?.getBoundingClientRect();
  if (lifted) s.position = 'fixed';
  s.left = `${x - (o ? o.left + from.clientLeft : 0)}px`;
  s.top = `${y - (o ? o.top + from.clientTop : 0)}px`;
  s.right = s.bottom = 'auto';
  s.width = `${width}px`;
  if (r.height > height) { s.maxHeight = `${height}px`; s.overflowY = 'auto'; }
}

/**
 * The ref for a pop-up that must stay on the screen while `open`. It is placed
 * again when `open` changes, so pass what changes its size or shows it. With
 * `cutOffOnly` it is moved only where the actions strip would cut it off.
 */
export function useOnScreen(open, { cutOffOnly = false } = {}) {
  const pop = useRef(null);
  useLayoutEffect(() => {
    const el = pop.current;
    if (!open || !el || (cutOffOnly && !cutOff(el))) return undefined;
    // Its own scrolling must not move it.
    const place = (e) => { if (e?.target !== el) placeOnScreen(el); };
    place();
    window.addEventListener('resize', place);
    document.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); document.removeEventListener('scroll', place, true); };
  }, [open]);
  return pop;
}

/** A menu under a button: a click elsewhere or Esc closes it. */
export function useMenu() {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away); window.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); window.removeEventListener('keydown', esc); };
  }, [open]);
  return { open, setOpen, box };
}

/** The ways to run a system or a ritual: [name, what it does]. */
export const RUN_WAYS = {
  live: ['Start Live', 'A shared virtual screen: whoever you invite can join from their device'],
  here: ['Run It Here', 'On this screen, just for you and whoever you invite; you mark who was there'],
  async: ['Run Async', 'Open until a deadline, for each person to answer on their own time']
};

/**
 * Run: the one button that starts a system or a ritual, with a menu of the
 * ways it can run here. `live`, `here` and `async` are what each does; leave
 * one out where it doesn't apply. With a single way, Run does it.
 * `look` is where it sits: a button, a small icon on a row (names only) or an
 * action on a record's bar; `icon` is the picture the last two show.
 */
/** Whether a system's sessions run on one screen only, as the plan decides; none of them by default. */
export const OneScreen = React.createContext(() => false);
/** Set where a page is view only: nothing there is run. */
export const NoRun = React.createContext(false);
export function RunMenu({ system = null, live = null, here = null, async: own = null, small = true, ghost = false, look = 'button', label = 'Run', icon = null }) {
  const { open, setOpen, box } = useMenu();
  const [left, setLeft] = useState(0);
  const pop = useOnScreen(open, { cutOffOnly: true });
  const oneScreen = React.useContext(OneScreen)(system);
  const ways = [['live', oneScreen ? null : live], ['here', here], ['async', oneScreen ? null : own]].filter(([, go]) => go);
  if (React.useContext(NoRun) || !ways.length) return null;
  const rowIcon = look === 'icon';
  const cls = rowIcon ? 'rowqb' : look === 'act' ? 'threadact' : `btn${ghost ? ' ghost' : ''}${small ? ' small' : ''}`;
  const face = rowIcon ? icon : <>{icon}{label}</>;
  const wide = rowIcon ? 150 : 300;
  if (ways.length === 1) return <button type="button" className={cls} aria-label={rowIcon ? label : undefined} title={rowIcon ? `${label}: ${RUN_WAYS[ways[0][0]][0]}` : RUN_WAYS[ways[0][0]].join('. ')} onClick={(e) => { e.stopPropagation(); ways[0][1](); }}>{face}</button>;
  const flip = (e) => {
    e.stopPropagation();
    // Keep the menu on the screen, wherever the button sits.
    const at = box.current.getBoundingClientRect().left;
    setLeft(Math.max(8 - at, Math.min(0, window.innerWidth - 16 - Math.min(wide, window.innerWidth - 24) - at)));
    setOpen(!open);
  };
  return (
    <span className={`moremenu runmenu${rowIcon ? ' names' : ''}`} ref={box}>
      <button type="button" className={cls} aria-expanded={open} aria-haspopup="menu" aria-label={rowIcon ? label : undefined} title={rowIcon ? label : undefined} onClick={flip}>{face}{!rowIcon && <> <span aria-hidden="true">▾</span></>}</button>
      {open && (
        <div ref={pop} className="menupop" role="menu" style={{ left }} onClick={() => setOpen(false)}>
          {ways.map(([k, go]) => (
            <button key={k} type="button" className="mi" role="menuitem" onClick={() => go()}>{RUN_WAYS[k][0]}{!rowIcon && <small>{RUN_WAYS[k][1]}</small>}</button>
          ))}
        </div>
      )}
    </span>
  );
}

/**
 * A reminder at the top of the page: what kind it is, what it's about, one
 * button that does it, and × to dismiss it until you next sign in. Live
 * sessions, unfinished runs and async runs carry a red label; the quick survey
 * (`survey`) is a plain line with a gold edge, so it doesn't read as a session.
 */
export function Reminder({ tag, title, note, action, onAction, onDismiss, survey = false, plain = false, miles = false, second = [], links = [], dismissLabel }) {
  return (
    <div className={survey ? 'reminder survey' : plain ? 'reminder tip' : 'reminder'} role="region" aria-label={tag}>
      <span className="remindertext">{survey ? <><b>{tag}</b> · {title}, {note}</>
        : <><span className={plain ? 'remindertag' : 'livedot'}>{tag}</span> <b>{title}</b> <span className="meta">{note}</span></>}
        {links.map((l) => <React.Fragment key={l.label}>{' '}<button type="button" className="linkbtn reminderlink" onClick={l.onAction}>{l.label}</button></React.Fragment>)}</span>
      {miles ? <MilesAsk label={action} onClick={onAction} /> : <button type="button" className="btn small" onClick={onAction}>{action}</button>}
      {second.map((s) => <button key={s.label} type="button" className="btn ghost small" onClick={s.onAction}>{s.label}</button>)}
      <DismissX onClick={onDismiss} label={dismissLabel} />
    </div>
  );
}

export const DismissX = ({ onClick, label = 'Dismiss until you next sign in' }) => (
  <button type="button" className="dismissx" aria-label={label} title={label} onClick={onClick}>×</button>
);
