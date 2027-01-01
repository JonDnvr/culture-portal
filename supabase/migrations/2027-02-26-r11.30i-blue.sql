-- R11.30: the starting color is the blue of the Horizon Line home page. A color an organization chose stays.
-- Safe to run twice, and safe before the new site: the old one treats either color as a highlight.
alter table organizations alter column accent set default '#278ED1';
update organizations set accent = '#278ED1' where lower(accent) = '#0e3a52';
