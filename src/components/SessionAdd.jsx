/**
 * The capture bar outside the session screen (R11.34): the Culture review and "Write how to practice". What is added
 * is tied to that session and listed in its record, under the name of whoever added it.
 */
import React, { useState } from 'react';
import { CaptureBar } from './CaptureBar.jsx';
import { linkItem } from '../lib/api.js';
import { keepsKind, labelsFor } from '../lib/itemCore.js';
import { useToast } from './ui.jsx';

export default function SessionAdd({ ctx, session, review = false }) {
  const toast = useToast();
  const [added, setAdded] = useState([]);
  const labels = labelsFor(ctx.org);
  const words = ['commitment', 'issue', 'decision', 'rock'].filter((k) => keepsKind(ctx.org, k)).map((k) => labels[k].many.toLowerCase());
  if (!words.length) return null;
  const list = words.length > 2 ? `${words.slice(0, -1).join(', ')}, and ${words.at(-1)}` : words.join(' and ');
  const onAdded = async (x) => {
    setAdded((a) => [...a, x]);
    // `session` is the id, or finds it the first time something is added.
    try { const id = typeof session === 'function' ? await session() : session; if (id) await linkItem(x.id, { source_iteration_id: id }); }
    catch (e) { toast(`Added, but not tied to this session: ${e.message}`); }
  };
  return (
    <section className="panel rvcard sessionadd" aria-label={`Add ${list}`}>
      <CaptureBar ctx={ctx} ritual={null} added={added} onAdded={onAdded} itemsOnly />
      <p className="meta">{list[0].toUpperCase() + list.slice(1)} you add here show your name.{review ? ' The rest of the review doesn’t.' : ''}</p>
    </section>
  );
}
