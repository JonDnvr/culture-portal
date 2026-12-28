// The sign-up form's decisions, apart from the page so they can be tested. createPortal is the portal's own.

/** One press of the button: where to go, the address the link went to, or what went wrong. */
export async function submitTrial(createPortal, fields, choice) {
  try {
    const res = await createPortal({ subtitle: '', ...fields, ...(choice ? { choice } : {}) });
    // Already shown to be theirs: straight to choosing a password. Otherwise the email comes first.
    if (res?.status === 'confirm') return { go: `/?verify=${res.token}` };
    if (res?.status === 'check-email') return { sent: res.email };
    return {};
  } catch (e) { return { error: e.message }; }
}
