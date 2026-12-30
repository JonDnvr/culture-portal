/** "Draft with Miles" from Build your culture: for the next hour, what Miles adds for this organization is a draft. */
let until = 0;
let org = null;
export const startBuildDraft = (orgId) => { org = orgId; until = Date.now() + 3600000; };
export const buildDraftFor = (orgId) => org === orgId && Date.now() < until;
