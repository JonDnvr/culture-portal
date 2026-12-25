import React, { useEffect, useState } from 'react';
import { signAttachment } from '../lib/api.js';

export function Attachments({ files = [], compact = false }) {
  const [urls, setUrls] = useState({});

  useEffect(() => {
    let live = true;
    (async () => {
      const out = {};
      for (const a of files) {
        try { out[a.id] = await signAttachment(a.storage_path); } catch { /* skipped */ }
      }
      if (live) setUrls(out);
    })();
    return () => { live = false; };
  }, [files.map((f) => f.id).join(',')]);

  if (!files.length) return null;

  return (
    <div className={compact ? 'attachgrid compact' : 'attachgrid'}>
      {files.map((a) => (
        <figure key={a.id ?? a.storage_path} className="attachitem">
          {a.kind === 'image' && urls[a.id] && (
            <a href={urls[a.id]} target="_blank" rel="noreferrer" title={`Open ${a.file_name}`}>
              <img src={urls[a.id]} alt={a.file_name} />
            </a>
          )}
          {a.kind === 'video' && urls[a.id] && <video src={urls[a.id]} controls preload="metadata" />}
          {a.kind === 'file' && (
            urls[a.id]
              ? <a className="filelink" href={urls[a.id]} target="_blank" rel="noreferrer">{a.file_name}</a>
              : <span className="filelink">{a.file_name}</span>
          )}
          {a.kind !== 'file' && <figcaption className="meta">{a.file_name}</figcaption>}
        </figure>
      ))}
    </div>
  );
}
