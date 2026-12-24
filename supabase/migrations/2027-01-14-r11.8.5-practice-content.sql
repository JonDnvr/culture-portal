-- R11.8.5: Miles drafts a behavior's "How to practice it" from research on the
-- public web. It is its own job, so its model can be chosen and its cost seen.
-- Web search needs Claude: the coach's Claude model when the coach is on one,
-- else Claude Haiku 5.5. Additive; apply before deploying ai-coach.
insert into ai_models (job, provider, model)
select 'practice', provider, model from ai_models where job = 'coach' and provider = 'anthropic'
on conflict (job) do nothing;
insert into ai_models (job, provider, model) values ('practice', 'anthropic', 'claude-haiku-5-5')
on conflict (job) do nothing;
