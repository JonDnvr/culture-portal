-- R11.24 Build your culture: the new ritual texts, a key so a renamed ritual is never made twice, "Build your culture"
-- as a system with steps by week and rounds (on a trial, and on any plan that allows all of it, Launch included), and
-- Launch in the 30 days. What each plan contains does not change.
-- Safe to run twice. Runs after r11.24 words and off, and changes their functions in place rather than replacing them.

-- A function changed where it stands: `was` becomes `now_`. Skipped when already there; fails loudly when neither is.
create or replace function pg_temp.patch(fn regprocedure, was text, now_ text) returns void language plpgsql as $$
declare d text := replace(pg_get_functiondef(fn), E'\r', '');
begin
  if position(now_ in d) > 0 and now_ <> '' then return; end if;
  if position(was in d) = 0 then
    if now_ = '' then return; end if;
    raise exception 'Nothing to change in %: %', fn, was;
  end if;
  execute replace(d, was, now_);
end $$;

/* ------------------------------------------------- the board steps stay */

-- A ritual that sits on a culture system in use: its board steps stay though Brainstorm is off (a year of a smaller
-- plan has Build your culture and not Brainstorm).
create or replace function culture_ritual(p_ritual uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from ritual_systems x join system_categories s on s.id = x.system_category_id
    where x.ritual_id = p_ritual and not s.archived and s.seeded_from like 'culture\_%');
$$;
revoke execute on function culture_ritual(uuid) from public, anon, authenticated;

select pg_temp.patch('apply_rollout(uuid)',
  $a$where org_id = o and not archived and seeded_from = 'brainstorm' and filter = 'workshop_board';$a$,
  $a$where org_id = o and not archived and seeded_from = 'brainstorm' and filter = 'workshop_board' and not culture_ritual(id);
    update rituals set archived = false, held_by_package = false
     where org_id = o and held_by_package and seeded_from = 'brainstorm' and filter = 'workshop_board' and culture_ritual(id);$a$);
select pg_temp.patch('held_guard()',
  $a$if new.seeded_from = 'brainstorm' and new.filter = 'workshop_board' and$a$,
  $a$if new.seeded_from = 'brainstorm' and new.filter = 'workshop_board' and not culture_ritual(new.id) and$a$);

/* ------------------------------------------------- package blurbs */

update packages set about = 'Gather what people see and want, write your behaviors and values, launch them, and look again each year.'
 where key = 'define_culture';
update packages set about = '5 minutes a week. Behavior of the week, Highlights, and Recognize.' where key = 'start'
   and about = '5 minutes a week. Behavior of the week, Highlights and Recognize.';
update packages set about = 'Collect ideas, group them, vote, and choose, for any question.' where key = 'brainstorm'
   and about = 'Collect ideas, group them, vote and choose, for any question.';

/* ------------------------------------------------- the ready-made rituals */

alter table rituals add column if not exists library_key text;
create index if not exists rituals_library on rituals (org_id, library_key) where library_key is not null;

create temp table if not exists r1124_new (key text primary key, name text, practice text);
delete from r1124_new;
insert into r1124_new values
  ($t$dyc_survey$t$, $t$Read the survey results together$t$, $t$Start from an honest picture of how the team works today.

1. **Read quietly for 3 minutes.** Look at the highest score, the lowest score, and where answers are most spread out.
2. **Say what lands.** What feels true? What surprises you? What would you push back on?
3. **Name the biggest gap** between what we say we value and how we work day to day. Give a decision, a pattern, or a moment, not a general complaint.

A wide spread matters as much as a low score: it means people have different experiences of the same team.

**Leading it:** Keep it to the time. This sets the scene for the rest of the session. Don't argue with a score or try to find out who gave it. No survey yet? Go straight to step 3.$t$),
  ($t$dyc_values$t$, $t$Turn values into behaviors$t$, $t$A value is a feeling people share. A behavior is something you can see, coach, and count on.

1. **Pick one value** that matters most in your daily work.
2. **Ask:** what would someone have to do, consistently, for it to be real, even on a hard day?
3. **Write one behavior on each note**, then go round the room. Collect everything. No debate yet.

- Not this: "Practice integrity."
- This: "When I make a commitment, I keep it. If I can't, I say so and reset expectations before the deadline."

A strong behavior also says what to do when things go wrong.

**Leading it:** When a note is still a value, ask, "What would I see someone do?"$t$),
  ($t$dyc_excellence$t$, $t$Learn from people we admire$t$, $t$It's often easier to see high performance from the outside. What we admire is usually a practice, not a talent.

Choose one:

- **A person or organization you admire.** What do they do again and again that others don't? What would you see if you followed them for a week?
- **A moment that shaped you.** A project that went wrong, a leader who backed you, or a time you chose the harder right. What did it teach you to do since?

Tell the story in a sentence, then write the behavior.

- Not this: "Be innovative."
- This: "Challenge your own ideas out loud."

**Leading it:** Listen for results dressed up as behaviors. Ask, "What do they do that produces that?"$t$),
  ($t$dyc_trust$t$, $t$Name what builds trust$t$, $t$Trust is earned through everyday acts. Without it there is no honest feedback, no useful disagreement, and no shared result.

Think of a specific moment here when your trust in someone grew, or wore down. What did the person do? Look across four areas:

- **Sincerity:** they say what they mean.
- **Reliability:** they do what they said, or tell you early.
- **Competence:** they're good at it, and admit what they don't know.
- **Care:** they look out for your interests too.

Then ask: where do we care without challenging each other? Where do we challenge without showing care? Doing both is what makes us kind, not just nice.

**Leading it:** Go first with a moment of your own. Let silence sit. Write what was done, never who failed to do it.$t$),
  ($t$dyc_best$t$, $t$Describe us at our best$t$, $t$One more pass, to catch what the other questions missed.

- What do we do that makes this team unique when we're at our best?
- What must we start doing to become who we want to be?
- What should we reinforce, and what should we correct?

Then check the whole board against the six Cs. Is anything important missing on **Character, Connection, Cheer, Cause, Craft, or Change**?

**Leading it:** Some of what people write you already do, and some you want to start. Both belong on the board.$t$),
  ($t$dyc_picture$t$, $t$Picture success in three years$t$, $t$Behaviors should take you somewhere. Take a quiet minute, then hear one or two sentences from each person.

1. **It's three years from now and we're at our best.** What difference have we made? What are we known for?
2. **Work backward.** What do people here do then that they don't do now?
3. **Add those behaviors to the board.**

Say what it feels and looks like, not just the numbers.

**Leading it:** Notice where the pictures match and where they don't. If there's a real disagreement about direction, name it and save it for a strategy session.$t$),
  ($t$dyc_promise$t$, $t$Choose one habit and one promise$t$, $t$Knowing the right behavior isn't enough. Regular habits keep it in mind when the pressure is on.

1. **Choose one habit as a team.** Small, specific, and part of something you already do. For example, open a team meeting with three minutes on one behavior, or ask in every one-to-one, "What is one thing we can do better on this?"
2. **Agree who owns it and the day it starts.**
3. **Make one promise each**, out loud: one behavior you will change or strengthen before we meet again.

**Leading it:** Make your own promise first. Write them all down and share them within two days, to make them real, not to police anyone.$t$),
  ($t$bs_gaps$t$, $t$Check for gaps$t$, $t$Look at the list as a whole before you narrow it. Take each area in turn and ask: do we have something here, and is it strong enough?

It's a question, not a quota. If an area looks thin, add what's missing, or say why it's fine as it is.

**Leading it:** Spend the time on the one or two thinnest areas.$t$),
  ($t$bs_group$t$, $t$Group ideas$t$, $t$Bring the list down to something people can weigh.

1. Put notes together when they say the same thing.
2. Leave them apart when they're only related.
3. Keep the original wording, and give each group a short name.

**Leading it:** Let everyone move notes at once, then read the groups aloud and ask what's in the wrong place.$t$),
  ($t$bs_vote$t$, $t$Vote on ideas$t$, $t$Vote quietly, on your own, for the ones that would make the most difference here. Counts stay hidden until everyone is done, so nobody follows the room.

**Leading it:** A vote sorts the list. It doesn't make the decision. That comes next.$t$),
  ($t$bs_choose$t$, $t$Choose together$t$, $t$The vote sorted the list. Now decide.

1. **Confirm the clear ones** quickly.
2. **Spend your time where people disagree.** Hear from someone who voted for it and someone who didn't.
3. **Settle each one:** keep it, combine it, or let it go.

**Leading it:** Everyone should be able to support the final list, even if it isn't exactly theirs.$t$),
  ($t$dyc_write$t$, $t$Write behaviors you can see$t$, $t$Work in pairs and take a few each. Give each behavior:

- **A short title** people will remember and say to each other.
- **One to three sentences** on what good looks like, starting with something a person does.

Then test it:

1. **Specific:** would I know exactly what's asked of me?
2. **Observable:** could you see whether I did it?
3. **Honest:** does it say what to do when we fall short?
4. **Ours:** would it sound odd on another company's wall?

For example: "**Keep commitments.** Agree on clear expectations. If you can't meet them, say so and reset them before the deadline."

**Leading it:** Read each one aloud. If it needs explaining, it needs rewriting.$t$),
  ($t$dyc_name_values$t$, $t$Group behaviors into values$t$, $t$Values give direction when no behavior quite fits.

1. **Group the behaviors** that belong together.
2. **Name what they share** in one or two plain words.
3. **Write one sentence** on what the value means here.

Aim for three to five values, and never more than seven.

Then test each: does it help us make a hard choice? Would we hire, recognize, and part ways by it?

**Leading it:** Start from the behaviors, not from a list of nice words. A value with no behavior under it isn't ready.$t$),
  ($t$dyc_review$t$, $t$Get the team's input on the drafts$t$, $t$People support what they help shape. Share the drafts with everyone who will live them, and give them about a week.

For each draft, ask:

- Which would make the most difference here?
- Which will be hardest for you, and why?
- What wording would make it clearer?

Then agree on the final wording and tell people what changed because of them.

**Leading it:** Look for patterns, not one-off edits. You don't have to take every suggestion, but say why.$t$),
  ($t$dyc_practice$t$, $t$Write how to practice each behavior$t$, $t$A behavior becomes a habit when people know how to use it. For each one, write:

- **Quick tip:** one thing to do this week.
- **What good looks like:** how it shows up in meetings, decisions, and daily work.
- **Why it matters:** the reason behind it, for someone new.
- **Questions to discuss:** two or three that bring out real opinions.

Split them up, so each person takes a few. Miles can write first drafts, and a person approves each one.$t$),
  ($t$dyc_why$t$, $t$Open with why it matters$t$, $t$Whoever leads the organization opens, in their own words. Keep it short and personal.

- Why do these behaviors matter to you?
- When did one of them cost you something, or when did you fall short?
- What do you hope will be different a year from now?

**Leading it:** Tell one true story. Don't read a script.$t$),
  ($t$dyc_how$t$, $t$Tell how we chose these behaviors$t$, $t$Show people their fingerprints on it.

1. **What we asked**, and who took part.
2. **What people said**, and how it became this list.
3. **What changed** because of their input.
4. **What happens next:** one behavior at a time, in the meetings and one-to-ones we already have.

**Leading it:** Invite someone who helped write them to tell part of the story.$t$),
  ($t$dyc_favorite$t$, $t$Pick your favorite and your hardest$t$, $t$The first time people talk about the behaviors should be with each other, not at them.

1. **In your group, 5 minutes:** which is your favorite? Which will be hardest for you to practice here? Say why.
2. **All together, 5 minutes:** what did you hear more than once? What makes the hardest one hard?

Take about five behaviors at a time, and make sure everyone gets a turn.

**Leading it:** Name your own hardest one. The hard ones are where practice will matter most.$t$),
  ($t$dyc_situations$t$, $t$Practice on real situations$t$, $t$Behaviors are tested when the right thing isn't obvious. Use situations that really happen here.

1. **In your group, 12 minutes:** which behaviors help? What would we do, and what would we say?
2. **All together, 8 minutes:** compare answers. Do any two behaviors pull against each other? How would we decide?

**Leading it:** Swap in two or three situations from your own work, without names. Push for the exact words someone would use.$t$),
  ($t$dyc_keep$t$, $t$Choose what to practice first$t$, $t$Leave with a start date, not just good intentions.

1. **Each person picks one behavior** to practice, and says where: a meeting, a one-to-one, or a daily task.
2. **Set the day you'll start.**
3. **Choose the team's first behavior.** One of the hardest is often the best place to start.
4. **Agree how we'll keep it going:** one behavior at a time, three minutes in a meeting we already have, and a thank-you when we see someone live it.$t$),
  ($t$dyc_still$t$, $t$Keep, reword, or retire each behavior$t$, $t$A culture that never changes stops describing you. Once a year, take each behavior in turn.

1. **Mark it on your own first:** keep, reword, or retire.
2. **Talk about the differences.** When did we live it this year? When did it cost us something and we held to it anyway? Where did we fall short?
3. **Settle it together**, and note why.

Then ask: what do we need to do now that isn't on the list?

**Leading it:** Retire what nobody uses. A short list people live beats a long one they don't.$t$),
  ($t$pre_work$t$, $t$Prepare for the refresh$t$, $t$The best strategy sessions start with people who have already done some thinking. Take about 30 minutes, on your own, at least a day ahead.

Bring facts and examples:

- What went well, and what made it work
- What didn't, and the cause as you see it
- What you've heard from customers, employees, and partners
- The one thing you'd change

**Leading it:** Read every answer before the session and note what comes up more than once. Start there.$t$),
  ($t$context$t$, $t$Review our direction$t$, $t$Remind everyone where we're headed before talking about how it's going.

1. **Themes:** the few things that matter most over the next few years.
2. **Plans:** this quarter's rocks, and how this team's work moves them.
3. **Ask:** can each person say how their work helps?

**Leading it:** Keep it brief, and use plain words. If people can't connect their work to a theme, note it as an issue.$t$),
  ($t$three_year_context$t$, $t$Scan the three-year context$t$, $t$Strategy has to fit the world it runs in. Look three years out, one group at a time: employees, customers and prospects, suppliers and partners, then competitors and substitutes.

For each, ask:

- **What's changing?** Think about the industry, technology, the economy, regulation, and how people live and work.
- **What do they want** that nobody offers well yet?
- **What does it mean for us**, given our strengths and weaknesses? A trend isn't good or bad until you know how ready you are.

Keep only what would guide or change your positioning and themes. Raise each as an **issue** (a problem or bottleneck), an **idea** (a possible improvement), or an **insight** (a fact or observation).

**Leading it:** Ask for what people have heard firsthand, not opinions. Finish by voting for the top three.$t$),
  ($t$vision_scorecard$t$, $t$Review the vision and scorecard$t$, $t$Work from the long term back to today, so near-term choices serve the vision.

1. **Why we exist:** read the purpose and values. Are they still true, and do our decisions show it?
2. **Where we're going:** read the vision. If we live it, what will we be known for in ten years?
3. **What we'll look like in three years:** read the themes as if they've already happened. Does each still move us toward the vision?
4. **How we'll know:** look at the measures. Results tell you where you ended up. Leading measures tell you early. Does each theme have both?

**Leading it:** Change the long-term words rarely. Raise an issue for anything that isn't working, and solve it later.$t$),
  ($t$theme_review$t$, $t$Keep, renew, or close each theme$t$, $t$Themes are the three to seven things that matter most over the next few years. Take each in turn and ask:

- **Relevance:** is it still right, given what we've learned about our customers, competitors, and trends?
- **Progress:** are we moving fast enough to get there?
- **Mood:** is everyone still behind it?

Then decide: **keep** it, **renew** it with a new outcome and date, or **close** it and say how it ended.

A good theme has a short title, describes the destination and not the method, stretches you, and has at least one outcome you can measure. Check that you still have one for finances, one for how you win customers, and one for people.

**Leading it:** Adding a theme? Decide which one it replaces.$t$),
  ($t$annual_goal_review$t$, $t$Close the year's goals and set the next$t$, $t$**Look back.** Take the year's goals, then the last quarter's. Enter each final value and see where it stands against Threshold, Target, and Stretch. Say why, in a sentence. Raise an issue where one is needed, and don't solve it here.

**Look ahead.** For each goal next year:

1. Everyone writes their own number first, starting with revenue and margin.
2. The highest and the lowest explain their reasoning.
3. Agree on a number everyone can support, and one owner.
4. Work back to next quarter's number.

Check the three-year tab: does next year get us far enough toward it?

**Leading it:** Big differences are useful. They show where people see the business differently.$t$),
  ($t$quarterly_goal_review$t$, $t$Close the quarter's goals and set the next$t$, $t$**Look back.** Take each goal in turn. Enter the final value and see where it stands against Threshold, Target, and Stretch. Say why, in a sentence. Raise an issue where one is needed, and don't solve it here.

**Look ahead.** Ask what must be true in 90 days for the year to stay on track. Have everyone write a number before anyone speaks, hear the highest and the lowest, then agree. Set all three numbers and one owner.

**Leading it:** If a result will take longer than a quarter to show, add a leading measure you can check each week.$t$),
  ($t$annual_rock_review$t$, $t$Close the year's initiatives and set the next$t$, $t$**Look back.** Close the year's initiatives first, then the quarter's rocks. What got done? What slipped, and what did it cost? What should we stop?

**Look ahead.**

1. For each theme, name the gap between where we are and where it needs to be.
2. Choose the few initiatives that close it next year.
3. Set the first quarter's rocks: the first real step for each.
4. Give each one owner.

**Leading it:** Ask what you'll stop doing to make room. Every new initiative takes time and attention from something.$t$),
  ($t$quarterly_rock_review$t$, $t$Close the quarter's rocks and set the next$t$, $t$**Look back.** Take each rock against what "done" meant. It's done or it isn't. For the ones that missed: what got in the way, and does it still matter?

**Look ahead.**

1. Each person writes one or two rocks they'll deliver, and any they need from someone else.
2. Say which theme each one moves.
3. Group what's alike, and vote for the top three to seven for the company.
4. Give each one owner. One to four for each person, and fewer is better.

A good rock can be finished in 90 days, and everyone would agree whether it's done.

**Leading it:** Check that anything nobody owns can really wait.$t$),
  ($t$quarter_focus$t$, $t$Choose the quarter's one focus$t$, $t$If we only get one thing right next quarter, what is it?

1. **Write your answer on your own**, with the reason.
2. **Hear everyone** before discussing.
3. **Agree on one**, and say it in a sentence anyone could repeat.
4. **Test it:** what will we do less of, or stop, to make room for it?

**Leading it:** If you end up with two, ask which one makes the other easier.$t$),
  ($t$solve_top_issues$t$, $t$Solve the top issues$t$, $t$Use the best minds in the room to make issues go away for good. Take the highest priority first, one at a time.

1. **State the issue** in a sentence. Who owns solving it?
2. **Find the cause.** Ask questions until everyone sees the same problem, and keep asking why.
3. **Offer solutions**, then choose the best one for the whole organization.
4. **Decide and commit:** what will be done, by whom, and by when.

**Leading it:** Two solved beats six discussed. If one can't be solved today, name the next step and who takes it.$t$);
create temp table if not exists r1124_swap (key text primary key, name text, was text, now_ text);
delete from r1124_swap;
insert into r1124_swap values
  ($t$decision_rights$t$, null, $t$coordinated, productive and accomplished$t$, $t$coordinated, productive, and accomplished$t$),
  ($t$status_request$t$, null, $t$rocks, measures and commitments$t$, $t$rocks, measures, and commitments$t$),
  ($t$progress_relevance_mood$t$, $t$Progress, relevance, and mood$t$, $t$whether it still matters to your team and how people feel$t$, $t$whether it still matters to your team, and how people feel$t$);
insert into r1124_new (key, name, practice)
select l.key, coalesce(s.name, l.name), replace(l.practice, s.was, s.now_)
  from r1124_swap s join ritual_library l on l.key = s.key
on conflict (key) do nothing;

do $do$
declare was_seeding text := coalesce(current_setting('cp.seeding', true), '');
  was_rollout text := coalesce(current_setting('cp.rollout', true), '');
  old_gather text := 'About 20 minutes, on your own time. Write one thing you could see someone do on each line.';
  new_gather text := 'About 30 minutes, on your own, before the session. There are no right answers. Be specific: vague answers make vague conversations. If a question makes you uncomfortable, it''s probably the one worth the most time. Write one thing you could see someone do on each line.';
  old_vote text := 'Which of these would change the most here? Vote quietly, on your own. Counts stay hidden until everyone is done.';
begin
  perform set_config('cp.seeding', 'on', true);
  perform set_config('cp.rollout', 'on', true);
  if not exists (select 1 from data_marks where mark = 'r11.24-build') then
    -- Which ritual is which, while names and texts are still the old standard. One per organization and key.
    update rituals r set library_key = p.key
      from (select distinct on (x.org_id, l.key) x.id, l.key
              from rituals x join ritual_library l on l.key <> 'behavior_of_the_week'
               and (lower(trim(x.name)) = lower(l.name)
                    or (coalesce(l.practice, '') <> '' and x.seeded_from is not null and trim(replace(x.practice, E'\r', '')) = trim(l.practice)))
               and (l.filter not in ('workshop_board', 'small_groups') or (x.filter = l.filter and x.settings ->> 'step' = l.settings ->> 'step'))
             where x.applies_to_all is not true and x.library_key is null
             order by x.org_id, l.key, (lower(trim(x.name)) = lower(l.name)) desc, x.archived, x.created_at) p
     where r.id = p.id;

    -- Wording for one agenda that repeats the old standard text follows it.
    update ritual_systems x set settings = jsonb_set(x.settings, '{practice}', to_jsonb(n.practice))
      from rituals r, ritual_library l, r1124_new n
     where r.id = x.ritual_id and l.key = r.library_key and n.key = l.key and x.settings ->> 'practice' = l.practice;
    update ritual_systems set settings = jsonb_set(settings, '{practice}', to_jsonb(new_gather)) where settings ->> 'practice' = old_gather;
    update ritual_systems set settings = settings - 'practice' where settings ->> 'practice' = old_vote;

    -- Name and text, each on its own, and only where still exactly the old standard.
    update rituals r set name = n.name from ritual_library l, r1124_new n
     where l.key = r.library_key and n.key = l.key and r.name = l.name and n.name <> l.name
       and not exists (select 1 from rituals o where o.org_id = r.org_id and o.id <> r.id and lower(trim(o.name)) = lower(n.name));
    update rituals r set practice = n.practice from ritual_library l, r1124_new n
     where l.key = r.library_key and n.key = l.key and trim(replace(r.practice, E'\r', '')) = trim(l.practice);
    update ritual_library l set name = n.name, practice = n.practice from r1124_new n where n.key = l.key;

    -- System blurbs, where still the standard one.
    update system_categories s set description = v.now_ from (values
      ('leadership_team', 'Weekly, 90 minutes: the scorecard, rocks, to-dos and issues.', 'Weekly, 90 minutes: the scorecard, rocks, to-dos, and issues.'),
      ('leadership_council', 'Monthly, 60 minutes: headlines, insights and one or two topics.', 'Monthly, 60 minutes: headlines, insights, and one or two topics.'),
      ('team_council', 'Monthly, 60 minutes: context, progress and relevance.', 'Monthly, 60 minutes: context, progress, and relevance.'),
      ('strategy_annual', 'Yearly, a one or two day offsite: renew the vision, close the year and set the next one.', 'Yearly, a one or two day offsite: renew the vision, close the year, and set the next one.'),
      ('brainstorm', 'About 1 hour: write ideas first, then collect, group, vote and choose.', 'About 1 hour: write ideas first, then collect, group, vote, and choose.'),
      ('culture_refine', 'About 1 hour 50 minutes: group, vote and write.', 'About 1 hour 50 minutes: group, vote, and write.'),
      ('culture_launch', 'About 2 hours 15 minutes: read them, talk them through and start one. Longer with more behaviors.', 'About 2 hours 15 minutes: read them, talk them through, and start one. Longer with more behaviors.'),
      ('culture_refresh', 'Yearly, about 1 hour: keep, reword or retire each behavior.', 'Yearly, about 1 hour: keep, reword, or retire each behavior.')
    ) as v(k, was, now_) where s.seeded_from = v.k and s.description = v.was;
    insert into data_marks (mark) values ('r11.24-build');
  end if;
  perform set_config('cp.seeding', was_seeding, true);
  perform set_config('cp.rollout', was_rollout, true);
end $do$;
drop table r1124_new, r1124_swap;

-- New systems get the new wording for one agenda.
select pg_temp.patch('board_slot(text, text)',
  $a$'About 20 minutes, on your own time. Write one thing you could see someone do on each line.'$a$,
  $a$'About 30 minutes, on your own, before the session. There are no right answers. Be specific: vague answers make vague conversations. If a question makes you uncomfortable, it''s probably the one worth the most time. Write one thing you could see someone do on each line.'$a$);
select pg_temp.patch('board_slot(text, text)',
  $a$
    when sk = 'culture_refine' and lib = 'bs_vote' then jsonb_build_object('practice', 'Which of these would change the most here? Vote quietly, on your own. Counts stay hidden until everyone is done.')$a$, '');

-- A ready-made ritual is found by its key first, so one renamed (by us or by them) is never made twice.
create or replace function seed_ritual(o uuid, k text, lib text)
returns uuid language plpgsql security definer set search_path = public as $$
declare rid uuid; l ritual_library;
begin
  -- The general board rituals belong to Brainstorm, whoever asks first, so no
  -- package ever hides them.
  if lib like 'bs\_%' then k := 'brainstorm'; end if;
  select * into l from ritual_library where key = lib;
  if l.key is null then raise exception 'No ready-made ritual called %', lib; end if;
  if lib = 'behavior_of_the_week' then
    select id into rid from rituals where org_id = o and applies_to_all order by created_at limit 1;
    if rid is not null then
      update rituals set minutes = l.minutes where id = rid and minutes is null;
      return rid;
    end if;
  end if;
  select id into rid from rituals where org_id = o and library_key = lib and applies_to_all is not true
   order by archived, created_at limit 1;
  if rid is not null then return rid; end if;
  select id into rid from rituals where org_id = o and lower(trim(name)) = lower(l.name) and applies_to_all is not true
     and (l.filter not in ('workshop_board', 'small_groups') or (filter = l.filter and settings ->> 'step' = l.settings ->> 'step'))
   order by created_at limit 1;
  if rid is null then
    insert into rituals (org_id, name, practice, filter, minutes, settings, practice_shows, seeded_from, folded, created_by, library_key)
    values (o, l.name, l.practice, l.filter, l.minutes, l.settings, l.practice_shows, k, true, null, lib)
    returning id into rid;
  else
    update rituals set library_key = lib where id = rid and library_key is null and lib <> 'behavior_of_the_week';
  end if;
  return rid;
end $$;
revoke execute on function seed_ritual(uuid, text, text) from public, anon, authenticated;

/* ------------------------------------------- Build your culture, a system */

-- Who has it: nobody with no plan, and otherwise only where none of the sessions it contains is off or held, so the
-- rule is Launch's (any annual plan, Complete, or everything by arrangement). A trial has it too, with Launch held.
create or replace function build_allowed(o uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(not feature_no_plan(o)
    and not (array['culture_gather', 'culture_refine', 'culture_launch'] && bundle_off(o))
    and (access_status(o) = 'trial' or not launch_held(o)), false);
$$;
revoke execute on function build_allowed(uuid) from public, anon, authenticated;
grant execute on function build_allowed(uuid) to service_role;

-- Where it isn't included, one built before is view only, and nothing can be added to it or run on it.
select pg_temp.patch('session_view(uuid, uuid, uuid)',
  $a$if feature_no_plan(o) then$a$,
  $a$if k = 'build_culture' then return not build_allowed(o); end if;
  if feature_no_plan(o) then$a$);
select pg_temp.patch('off_state(uuid)',
  $a$'launch_held', launch_held(o),$a$,
  $a$'launch_held', launch_held(o), 'build_off', not build_allowed(o),$a$);

-- A program of steps by week: no agenda of its own. Adding it turns the package on and brings Gather, Refine, and
-- Launch. Turning a package on is for admins and up; leaders add it once it is on.
create or replace function seed_build(o uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare r rollouts; sys uuid; was text := coalesce(current_setting('cp.seeding', true), ''); ad text[];
begin
  if auth.uid() is not null and not can_roll_out(o) then raise exception 'Only leaders, champions and admins add systems.'; end if;
  r := rollout_row(o);
  if 'define_culture' = any (r.not_offered)
     or coalesce((select not (features ->> 'define_culture')::boolean from org_billing where org_id = o), false) then
    raise exception 'Build your culture isn''t offered to your organization.';
  end if;
  if auth.uid() is not null and not build_allowed(o) then
    raise exception 'Build your culture is included with any annual plan, or with Complete.';
  end if;
  if not ('define_culture' = any (r.addons)) then
    if auth.uid() is not null and not (can_edit(o) or is_platform_admin()) then
      raise exception 'Ask your culture champion or an admin to add Build your culture.';
    end if;
    ad := array(select key from packages where kind = 'addon' and key = any (addons_fit(r.addons, r.addons || 'define_culture'::text)) order by position);
    update rollouts set addons = ad, changed_by = auth.uid(), changed_at = now() where org_id = o;
    insert into rollout_events (org_id, by, from_stage, to_stage, from_addons, to_addons)
    values (o, auth.uid(), r.stage, r.stage, r.addons, ad);
    perform apply_rollout(o);
  end if;
  perform set_config('cp.seeding', 'on', true);
  select id into sys from system_categories where org_id = o and seeded_from = 'build_culture' limit 1;
  if sys is null then
    select id into sys from system_categories where org_id = o and lower(trim(name)) = 'build your culture' and seeded_from is null limit 1;
    if sys is null then
      insert into system_categories (org_id, name, description, seeded_from, position, created_by)
      values (o, 'Build your culture', 'Four weeks: gather what people see, write your values and behaviors, launch them, and start to practice.', 'build_culture', 40, null)
      returning id into sys;
    else
      update system_categories set seeded_from = 'build_culture', archived = false where id = sys;
    end if;
  else
    update system_categories set archived = false where id = sys and not held_by_package;
  end if;
  perform set_config('cp.seeding', was, true);
  perform seed_system(o, 'culture_gather');
  perform seed_system(o, 'culture_refine');
  perform seed_system(o, 'culture_launch');
  perform apply_rollout(o);
  return sys;
end $$;
revoke execute on function seed_build(uuid) from public, anon, authenticated;

select pg_temp.patch('seed_system(uuid, text)',
  $a$if auth.uid() is not null and k = any (systems_off(o)) then$a$,
  $a$if k = 'build_culture' then return seed_build(o); end if;
  if auth.uid() is not null and k = any (systems_off(o)) then$a$);
select pg_temp.patch('seed_system(uuid, text)', 'rocks, to-dos and issues.', 'rocks, to-dos, and issues.');
select pg_temp.patch('seed_system(uuid, text)', 'headlines, insights and one or two topics.', 'headlines, insights, and one or two topics.');
select pg_temp.patch('seed_system(uuid, text)', 'context, progress and relevance.', 'context, progress, and relevance.');
select pg_temp.patch('seed_system(uuid, text)', 'renew the vision, close the year and set the next one.', 'renew the vision, close the year, and set the next one.');
select pg_temp.patch('seed_system(uuid, text)', 'then collect, group, vote and choose.', 'then collect, group, vote, and choose.');
select pg_temp.patch('seed_system(uuid, text)', 'group, vote and write.', 'group, vote, and write.');
select pg_temp.patch('seed_system(uuid, text)', 'talk them through and start one.', 'talk them through, and start one.');
select pg_temp.patch('seed_system(uuid, text)', 'keep, reword or retire each behavior.', 'keep, reword, or retire each behavior.');

/* ------------------------------------------------- rounds and where it stands */

-- A round starts when someone starts it. Nothing earlier is deleted; the steps count what happened since.
create table if not exists culture_rounds (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations(id) on delete cascade,
  started_by uuid,
  started_at timestamptz not null default now()
);
create index if not exists culture_rounds_org on culture_rounds (org_id, started_at desc);
alter table culture_rounds enable row level security;
revoke all on culture_rounds from public, anon, authenticated;

create or replace function start_culture_round(o uuid)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare at timestamptz;
begin
  if not coalesce(can_lead(o), false) then raise exception 'Only leaders and admins start a new round.'; end if;
  if not exists (select 1 from system_categories where org_id = o and seeded_from = 'build_culture' and not archived) then
    raise exception 'Add Build your culture first.';
  end if;
  if not build_allowed(o) then raise exception 'Build your culture is included with any annual plan, or with Complete.'; end if;
  insert into culture_rounds (org_id, started_by) values (o, auth.uid()) returning started_at into at;
  return at;
end $$;
revoke execute on function start_culture_round(uuid) from public, anon;
grant execute on function start_culture_round(uuid) to authenticated;

-- Where the current round stands, for any member. The same facts as the 30-day guide, for the whole organization.
create or replace function culture_program(o uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare since timestamptz; n int; res jsonb;
begin
  if not (coalesce(is_member(o), false) or is_platform_admin()) then raise exception 'Not a member of this organization.'; end if;
  select max(started_at), count(*) into since, n from culture_rounds where org_id = o;
  with ran as (
    select s.seeded_from, r.applies_to_all, r.library_key
      from iterations i left join system_categories s on s.id = i.system_category_id left join rituals r on r.id = i.ritual_id
     where i.org_id = o and not i.is_draft and not i.archived and not coalesce(i.is_example, false)
       and coalesce(i.status, '') not in ('live', 'open') and i.held_at <= now() and i.held_at >= coalesce(since, '-infinity'))
  select jsonb_build_object(
    'round', n + 1, 'since', since, 'allowed', build_allowed(o),
    -- The champion's 30-day guide is these steps: during a trial it shows on Home, and only there.
    'on_home', coalesce(access_status(o) = 'trial', false)
      and exists (select 1 from rollouts where org_id = o and trial_path)
      and exists (select 1 from memberships where org_id = o and user_id = auth.uid() and role = 'champion')
      and not exists (select 1 from notice_dismissals where user_id = auth.uid() and key = 'trialguide:' || o),
    'survey', exists (select 1 from check_results where user_id = auth.uid() and kind in ('team', 'culture') and taken_at >= coalesce(since, '-infinity'))
      or exists (select 1 from check_surveys s where s.org_id = o and s.kind in ('team', 'culture') and s.created_at >= coalesce(since, '-infinity')
        and (select count(*) from check_answers a where a.survey_id = s.id) >= 3),
    'gather', exists (select 1 from ran where seeded_from = 'culture_gather'),
    -- The first round counts what is written; a later one needs Refine run again.
    'refine', case when since is null then
        exists (select 1 from behaviors where org_id = o and not coalesce(is_example, false) and not is_draft and not coalesce(archived, false))
        and not exists (select 1 from behaviors where org_id = o and not coalesce(is_example, false) and is_draft and not coalesce(archived, false)
          and created_at < now() - interval '3 days')
      else exists (select 1 from ran where seeded_from = 'culture_refine') end,
    'input', exists (select 1 from ran where library_key = 'dyc_review'),
    'launch', exists (select 1 from ran where seeded_from = 'culture_launch'),
    'practice', exists (select 1 from ran where applies_to_all),
    -- On a trial, the same fact as the guide's: the champion's own recognition.
    'recognize', exists (select 1 from recognitions where org_id = o and not coalesce(is_example, false) and not is_draft
      and (coalesce(access_status(o), '') <> 'trial' or author_id in (select user_id from memberships where org_id = o and role = 'champion'))
      and created_at >= coalesce(since, '-infinity')),
    'launch_held', launch_held(o),
    'behavior', (select id from behaviors where org_id = o and not coalesce(is_example, false) and not is_draft
      and not coalesce(archived, false) order by number limit 1),
    'input_ritual', (select id from rituals where org_id = o and library_key = 'dyc_review' and not archived limit 1))
    into res;
  return res;
end $$;
revoke execute on function culture_program(uuid) from public, anon;
grant execute on function culture_program(uuid) to authenticated;

/* ------------------------------------------------- the first 30 days */

select pg_temp.patch('trial_facts(uuid, uuid)',
  $a$'practice', practiced,$a$,
  $a$'practice', practiced,
    'input', exists (select 1 from iterations i join rituals r on r.id = i.ritual_id
      where i.org_id = o and r.library_key = 'dyc_review' and not i.is_draft and not i.archived
        and not coalesce(i.is_example, false) and coalesce(i.status, '') not in ('live', 'open') and i.held_at <= now()),
    'launch', exists (select 1 from iterations i join system_categories s on s.id = i.system_category_id
      where i.org_id = o and s.seeded_from = 'culture_launch' and not i.is_draft and not i.archived
        and not coalesce(i.is_example, false) and coalesce(i.status, '') not in ('live', 'open') and i.held_at <= now()),
    'launch_held', launch_held(o),
    'launch_system', (select id from system_categories where org_id = o and seeded_from = 'culture_launch' and not archived limit 1),$a$);

/* ------------------------------------------------- a trial has it from day one */

select pg_temp.patch('seed_r9_systems(uuid)',
  $a$'culture_launch','culture_refresh'] loop
      perform seed_system(o, k);
    end loop;$a$,
  $a$'culture_launch','culture_refresh'] loop
      perform seed_system(o, k);
    end loop;
    perform seed_system(o, 'build_culture');$a$);

-- A trial already under way gets it once.
do $do$
declare o uuid;
begin
  if exists (select 1 from data_marks where mark = 'r11.24-build-trials') then return; end if;
  for o in select org_id from rollouts where trial_path and access_status(org_id) = 'trial' loop
    perform seed_system(o, 'build_culture');
  end loop;
  insert into data_marks (mark) values ('r11.24-build-trials');
end $do$;

notify pgrst, 'reload schema';
