-- R11.30: any record can be emailed, so the log of what was emailed takes every kind. Safe to run twice.
alter table record_emails drop constraint if exists record_emails_kind_check;
alter table record_emails add constraint record_emails_kind_check check (kind in
  ('story', 'recognition', 'award', 'item', 'theme', 'measure', 'behavior', 'value', 'ritual', 'system', 'rhythm', 'iteration'));
