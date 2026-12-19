/** Live checks for a poll or quiz while it is being written, so problems show up at once and not when you press Send or Post. */
export interface PollProblems {
  question: string | null;
  options: (string | null)[]; // one entry per row
  summary: string | null;     // what is still missing, if anything
  ok: boolean;
}

export function checkPoll(o: { question: string; options: string[]; maxLen: number; maxOptions: number; touched: { q: boolean; opts: boolean[] }; right?: number }): PollProblems {
  const { question, options, maxLen, maxOptions, touched } = o;
  const q = question.trim();
  const trimmed = options.map((x) => x.trim());
  const filled = trimmed.filter(Boolean);
  const seen = new Map<string, number>();
  const rows: (string | null)[] = trimmed.map((t, i) => {
    if (!t) return touched.opts[i] && filled.length < 2 ? 'Write this option or remove it.' : null;
    if (t.length > maxLen) return `Too long. Keep it under ${maxLen} characters.`;
    const key = t.toLowerCase();
    if (seen.has(key)) return `Same as option ${seen.get(key)! + 1}. Options must be different.`;
    seen.set(key, i);
    return null;
  });
  let question_: string | null = null;
  if (!q && touched.q) question_ = 'Write the question people will answer.';
  else if (q.length > 200) question_ = 'The question is too long. Keep it under 200 characters.';

  let summary: string | null = null;
  if (!q) summary = 'Write a question.';
  else if (filled.length < 2) summary = 'Add at least 2 options.';
  else if (rows.some(Boolean)) summary = 'Fix the highlighted options.';
  else if (filled.length > maxOptions) summary = `Use at most ${maxOptions} options.`;
  else if (o.right !== undefined && !trimmed[o.right]) summary = 'Mark which answer is correct, and make sure it is not empty.';
  if (question_ && !summary) summary = question_;
  return { question: question_, options: rows, summary, ok: summary === null };
}
