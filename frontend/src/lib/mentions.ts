/** Helpers for @mentions. A mention is the text "@Name" in the message plus the person's id kept next to it. */
export interface Mention { id: number; name: string; handle?: string }

/** Finds an "@query" that ends at the caret, so the picker can open while typing. */
export function activeMention(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf('@');
  if (at < 0) return null;
  if (at > 0 && !/\s/.test(before[at - 1])) return null; // part of an email or a word
  const query = before.slice(at + 1);
  if (query.length > 30 || query.includes('\n') || (query.match(/ /g)?.length ?? 0) > 2) return null;
  return { start: at, query };
}

export function applyMention(text: string, start: number, caret: number, name: string): { text: string; caret: number } {
  const insert = `@${name} `;
  return { text: text.slice(0, start) + insert + text.slice(caret), caret: start + insert.length };
}

/** Keeps the picked people whose "@Name" is still in the text. */
export function stillMentioned(text: string, picked: Iterable<Mention>): Mention[] {
  return [...picked].filter((m) => text.includes(`@${m.name}`));
}

export type Piece = string | { name: string; mention: Mention | null };

/** Splits text into plain pieces and "@Name" pieces. Longer names win, and a name must end at a word boundary. */
export function splitMentions(text: string, people: Mention[]): Piece[] {
  if (!text.includes('@') || people.length === 0) return [text];
  const sorted = [...people].sort((a, b) => b.name.length - a.name.length);
  const out: Piece[] = [];
  let buf = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] === '@' && (i === 0 || /[\s([{]/.test(text[i - 1]))) {
      const hit = sorted.find((p) => text.startsWith(`@${p.name}`, i) && !/[\p{L}\p{N}_]/u.test(text[i + 1 + p.name.length] ?? ' '));
      if (hit) {
        if (buf) out.push(buf);
        buf = '';
        out.push({ name: `@${hit.name}`, mention: hit });
        i += 1 + hit.name.length;
        continue;
      }
    }
    buf += text[i++];
  }
  if (buf) out.push(buf);
  return out;
}
