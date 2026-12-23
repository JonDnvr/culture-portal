// A behavior or value still marked is_example is an Example while the organization has example content,
// and a Draft (settle the wording, then make it final) once it doesn't. is_draft behaviors are something
// else: not published yet.
export const tagWord = (org) => (org?.has_example_content ? 'Example' : 'Draft');
export const isDraftText = (org, row) => !!row?.is_example && !org?.has_example_content;
export const draftCounts = (behaviors = [], values = []) => ({
  behaviors: behaviors.filter((b) => b.is_example).length,
  values: values.filter((v) => v.is_example).length
});
