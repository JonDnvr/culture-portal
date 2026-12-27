/** Words someone typed, safe to put in an email to a stranger: one line, no links. */
export const plain = (t, max = 80) => String(t ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\b(?:https?:\/\/|www\.)\S*/gi, '')
  .replace(/\b[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|io|co|ru|cn|info|biz|xyz|top|link|site|online|app|dev)\b\S*/gi, '').replace(/\s+/g, ' ').trim().slice(0, max);
