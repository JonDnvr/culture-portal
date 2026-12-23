/**
 * Three practices for each of the 6Cs, from the Inspirational Leadership Check. The leader check and the
 * portal's 6C pages both read them here, so the wording stays the same in both.
 */
export const PRACTICES = {
  Character: ['Name your values as behaviors you can see (“keep commitments”, “say the hard thing”)', 'Check hard decisions against them before you act', 'Own your misses out loud'],
  Connection: ['Open with the person before the work', 'Listen to understand before you respond', 'Thank the person who raises the hard issue'],
  Cheer: ['Celebrate something that went well each day', 'Catch people doing something right and thank them specifically', 'Protect what recharges you the way you would protect a client meeting'],
  Craft: ['Before a big decision, name the owner, what good looks like, and whether it can be undone', 'When someone brings you a problem, ask “What would you do?” first', 'Write priorities so anyone can repeat them: what, why, who, by when'],
  Change: ['Keep a “stop doing” list so new work has room', 'Name what is true, even when it is unwelcome', 'Ask “What would we do if we were starting fresh?”'],
  Cause: ['Show each person how their work reaches the customer or the mission', 'Ask “Who did your work help this week?”', 'Repeat the strategy until people can say it back']
};
export const practicesFor = (name) => PRACTICES[name] ?? [];
