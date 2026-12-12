-- R10.3: one open Decide Async (or request for input) per item at a time.
create unique index if not exists iterations_one_open_about
  on iterations (about_item_id) where status = 'open' and about_item_id is not null;
