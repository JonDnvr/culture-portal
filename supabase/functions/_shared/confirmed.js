// Portal emails leave out anyone who was invited and hasn't confirmed their address. `held` is unconfirmed_emails();
// if that could not be read, everything is sent as before.

const address = (t) => (String(t).match(/<([^<>]*)>\s*$/)?.[1] ?? String(t)).trim().toLowerCase();

export const withoutUnconfirmed = (to, held) => {
  const no = new Set(held ?? []);
  return to.filter((t) => !no.has(address(t)));
};

/** The same for whole messages, each with its own `to`. */
export const confirmedOnly = (mails, held) => mails.flatMap((m) => {
  const to = withoutUnconfirmed([m.to].flat(), held);
  return to.length ? [{ ...m, to }] : [];
});
