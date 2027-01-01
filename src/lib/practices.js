/**
 * Three practices for each of the 6Cs, from the Inspirational Leadership Check. The leader check and the
 * portal's 6C pages both read them here, so the wording stays the same in both.
 */
export const PRACTICES = {
  Character: ['Name your values as behaviors you can see (“keep commitments”, “say the hard thing”)', 'Check hard decisions against them before you act', 'Own your misses out loud'],
  Connection: ['Open with the person before the work', 'Listen to understand before you respond', 'Thank the person who raises the hard issue'],
  Cheer: ['Celebrate something that went well each day', 'Catch people doing something right and thank them specifically', 'Protect what recharges you the way you would protect a client session'],
  Craft: ['Say what good looks like before work starts', 'When someone brings you a problem, ask “What would you do?” first', 'Delegate with each person’s growth in mind'],
  Change: ['Name what is true, even when it is unwelcome', 'Keep a “stop doing” list so new work has room', 'Give each priority one owner, and write it so anyone can repeat it: what, why, who, by when'],
  Cause: ['Show each person how their work reaches the customer or the mission', 'Ask “Who did your work help this week?”', 'Repeat the strategy until people can say it back']
};
export const practicesFor = (name) => PRACTICES[name] ?? [];
