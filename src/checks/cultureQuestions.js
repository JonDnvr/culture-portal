// The Team Culture Check that joins the six Cs (what an inspirational culture is) with PACT (how a team lives it): its
// 24 questions, in the order answers are saved. Questions kept from the original survey are read from questions.js, so
// their wording can't drift. The order is also written into the 2027-02-02 migration (check_combined).
import { QS as ORIGINAL, qIndex as originalIndex } from './questions.js';
import { SIX } from './six.js';

export const HEART = ['character', 'connection', 'cheer'];
export const HEAD = ['cause', 'craft', 'change'];
/* The six Cs in the order asked and shown: Heart first, then Head. */
export const CS = [...HEART, ...HEAD].map((key) => {
  const c = SIX.find((x) => x.key === key);
  const heart = HEART.includes(key);
  return { key, name: c.name, ask: c.ask, heart, color: heart ? '#4E9055' : '#3E99D2', wash: heart ? '#E2F0E3' : '#DEE9F0', dark: heart ? '#3A7242' : '#175A87' };
});
export const HEART_BLOCKS = ['conn', 'belong', 'care'];
const PACT_OF = { conn: 'p', belong: 'p', care: 'c', chal: 'c', acct: 'a', trans: 't' };

/* A question kept from the original survey: its code, and any words that change here. */
const kept = (code, blk, changes) => {
  const q = ORIGINAL[originalIndex(code)];
  return { code, blk, title: q.title, t: q.t, a1: q.a1, a3: q.a3, a5: q.a5, ...changes };
};
const added = (code, blk, title, t, a1, a3, a5) => ({ code, blk, title, t, a1, a3, a5 });

const BY_C = {
  character: [
    kept('P8', 'belong'),
    kept('P6', 'belong'),
    added('OWN', 'belong', 'Owning it', 'When one of us makes a mistake or can\'t keep a commitment:',
      'We fix it quickly and move on.', 'We tell the people directly affected.', 'We own it openly and share what we learned.'),
    kept('C3', 'care')
  ],
  connection: [
    kept('P1', 'conn'),
    kept('P3', 'conn'),
    added('SAFE', 'belong', 'Safe to speak up', 'When someone challenges a view or brings bad news:',
      'It gets a quick answer, and we move on.', 'They\'re thanked, though some people still hold back.', 'We ask what they see first, and debate is welcome.'),
    kept('C4', 'care')
  ],
  cheer: [
    kept('P4', 'conn'),
    added('JOY', 'conn', 'Enjoying together', 'Enjoying our work together:',
      'Isn\'t something we plan; the focus is the work.', 'Happens at events a few times a year.', 'Is something we regularly make room for, within and across teams.'),
    kept('P7', 'belong'),
    kept('C1', 'care')
  ],
  cause: [
    kept('A1', 'acct'),
    kept('A2', 'acct'),
    kept('A3', 'acct'),
    added('SIGHT', 'trans', 'Line of sight', 'Who our work is for, and how mine contributes:',
      'Is in our written mission; we rarely talk about it.', 'Is explained at kickoffs, all-hands and updates.', 'Is clear from regular stories of who we served and the difference it made.')
  ],
  craft: [
    kept('C7', 'chal'),
    kept('T3', 'trans', { a5: 'We review wins and misses without blame, and change how we work because of it.' }),
    kept('T1', 'trans'),
    added('SKILL', 'chal', 'Building capability', 'How we build each other\'s skills:',
      'We learn as situations come up.', 'Through periodic training and formal reviews.', 'Through deliberate learning, coaching, and work chosen to stretch us.')
  ],
  change: [
    kept('A4', 'acct'),
    kept('T2', 'trans'),
    added('TRY', 'trans', 'Experimentation', 'When someone wants to try something unproven:',
      'We usually stay with what\'s proven.', 'We try it when the case is clear.', 'We clear the way, back smart risks, and value the idea even if it fails.'),
    kept('C5', 'chal')
  ]
};

export const QS = CS.flatMap((c) => BY_C[c.key].map((q) => ({ ...q, c: c.key, pact: PACT_OF[q.blk] })));
export const qIndex = (code) => QS.findIndex((q) => q.code === code);
