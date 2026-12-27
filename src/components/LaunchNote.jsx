import React from 'react';

/** Where Run would be for Launch your culture during a trial. */
export default function LaunchNote({ ctx }) {
  return (
    <span className="meta heldnote">
      Included when you subscribe.
      {ctx.canEdit && <> <button type="button" className="xlink" onClick={() => ctx.goto('admin', { tab: 'billing' })}>Plan and billing</button></>}
    </span>
  );
}
