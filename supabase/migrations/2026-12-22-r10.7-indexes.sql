-- R10.7: indexes for the list counts (record_counts) and the proposal totals,
-- which filter by organization and by person rather than by record.
create index if not exists record_comments_org on record_comments (org_id, kind, created_at desc);
create index if not exists record_reactions_org on record_reactions (org_id, kind);
create index if not exists proposals_org_open on proposals (org_id, created_at desc);
create index if not exists record_follows_user on record_follows (user_id, org_id);
create index if not exists proposal_votes_user on proposal_votes (user_id, created_at);
create index if not exists session_answers_user on session_answers (user_id);
