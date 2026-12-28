// The survey code box on /team-culture: what one press of "Use code" comes to. Apart from the page so it can be tested.

/** The same tidying the surveys app gives a typed code. */
export const cleanCode = (c) => String(c ?? '').trim().toLowerCase().replace(/[^a-z0-9_]+/g, '-').replace(/^-+|-+$/g, '');

/** lookup(code) is check_info's answer. Gives where to go, or what to say. */
export async function useCode(lookup, typed) {
  const code = cleanCode(typed);
  if (!code) return { error: 'Enter your survey code.' };
  let info;
  try { info = await lookup(code); } catch { return { error: 'We couldn’t reach the server. Check your connection and try again.' }; }
  if (!info) return { error: 'That survey code was not found. Check it with the person who sent it.' };
  if (info.closed) return { error: 'That survey is closed. New answers aren’t accepted.' };
  // Whatever its kind, /checks opens the right survey from the code.
  return { go: `/checks?code=${encodeURIComponent(info.code)}` };
}
