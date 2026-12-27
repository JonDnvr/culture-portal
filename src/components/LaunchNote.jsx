import React from 'react';

/** Where Run would be for Launch your culture when the plan doesn't include it yet. */
export default function LaunchNote({ ctx }) {
  return (
    <span className="meta heldnote">
      With any annual plan, or Complete.
      {ctx.canEdit && <> <button type="button" className="xlink" onClick={() => ctx.goto('admin', { tab: 'billing' })}>Plan and billing</button></>}
    </span>
  );
}
