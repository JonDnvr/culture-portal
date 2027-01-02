/** What a values session has not finished, from board_left, as a sentence before it ends; '' when nothing. */
export function leftToSay(left, term) {
  const parts = [];
  if (left?.unnamed) parts.push(`${left.unnamed} ${left.unnamed === 1 ? 'value has' : 'values have'} no name`);
  if (left?.unplaced) parts.push(`${left.unplaced} ${left.unplaced === 1 ? `${term.one} isn’t` : `${term.many} aren’t`} under a value`);
  return parts.length ? `Still to do: ${parts.join(', and ')}. ` : '';
}
