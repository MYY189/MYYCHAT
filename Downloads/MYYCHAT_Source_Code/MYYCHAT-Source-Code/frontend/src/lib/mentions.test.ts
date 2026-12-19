import { describe, expect, it } from 'vitest';
import { activeMention, applyMention, splitMentions, stillMentioned } from './mentions';

describe('mentions', () => {
  it('opens only for an @ that starts a word', () => {
    expect(activeMention('hi @Be', 6)).toEqual({ start: 3, query: 'Be' });
    expect(activeMention('@', 1)).toEqual({ start: 0, query: '' });
    expect(activeMention('mail me at a@b.com', 18)).toBeNull();
    expect(activeMention('hi @Ben said a lot of words', 27)).toBeNull();
    expect(activeMention('hi @a\nb', 7)).toBeNull();
  });
  it('inserts the name and moves the caret after it', () => {
    expect(applyMention('hi @Be there', 3, 6, 'Ben Ali')).toEqual({ text: 'hi @Ben Ali  there', caret: 12 });
  });
  it('keeps only people still in the text', () => {
    const ppl = [{ id: 1, name: 'Ben' }, { id: 2, name: 'Cat' }];
    expect(stillMentioned('hello @Ben', ppl)).toEqual([{ id: 1, name: 'Ben' }]);
  });
  it('splits text, prefers the longest name and respects word ends', () => {
    const ppl = [{ id: 1, name: 'Ben' }, { id: 2, name: 'Ben Ali' }];
    const parts = splitMentions('hi @Ben Ali and @Ben, not @Benny or a@Ben', ppl);
    expect(parts.filter((p) => typeof p !== 'string').map((p) => (p as { name: string }).name)).toEqual(['@Ben Ali', '@Ben']);
    expect(splitMentions('no tags', ppl)).toEqual(['no tags']);
  });
});
