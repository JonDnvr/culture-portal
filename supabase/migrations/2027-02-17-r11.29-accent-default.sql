-- R11.29: a new organization starts with the landing page's navy as its highlight color. Only the default changes:
-- no existing organization is touched. Safe to run twice.
alter table organizations alter column accent set default '#0E3A52';
