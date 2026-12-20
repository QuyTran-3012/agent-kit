// Deliberately conservative: merge one contiguous edit per side. Multiple edits
// spanning an overlapping range require review rather than guessing intent.
function edit(base, text) {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  let start = 0;
  while (start < base.length && start < lines.length && base[start] === lines[start]) start += 1;
  let end = base.length, nextEnd = lines.length;
  while (end > start && nextEnd > start && base[end - 1] === lines[nextEnd - 1]) { end -= 1; nextEnd -= 1; }
  return { start, end, lines: lines.slice(start, nextEnd) };
}

export function textDiff(before, after, path = 'SKILL.md') {
  if (before === after) return '';
  const lines = (text, prefix) => (text.match(/[^\n]*\n|[^\n]+$/g) ?? []).map((line) => `${prefix}${line.endsWith('\n') ? line : `${line}\n\\ No newline at end of file\n`}`).join('');
  const count = (text) => (text.match(/[^\n]*\n|[^\n]+$/g) ?? []).length;
  return `--- a/${path}\n+++ b/${path}\n@@ -${before ? 1 : 0},${count(before)} +${after ? 1 : 0},${count(after)} @@\n${lines(before, '-')}${lines(after, '+')}`;
}

export function threeWay(old, local, next) {
  const diff = textDiff(old, next);
  if (local === old || local === next) return { conflict: false, merged: next, diff };
  if (next === old) return { conflict: false, merged: local, diff };
  const base = old.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const left = edit(base, local), right = edit(base, next);
  if (!(left.end < right.start || right.end < left.start
      || (left.end === right.start && left.start !== left.end && right.start !== right.end)
      || (right.end === left.start && left.start !== left.end && right.start !== right.end))) {
    return { conflict: true, merged: null, diff };
  }
  for (const change of [left, right].sort((a, b) => b.start - a.start)) base.splice(change.start, change.end - change.start, ...change.lines);
  return { conflict: false, merged: base.join(''), diff };
}
