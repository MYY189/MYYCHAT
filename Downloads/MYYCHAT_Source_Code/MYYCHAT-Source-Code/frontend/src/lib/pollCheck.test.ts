import { describe, expect, it } from 'vitest';
import { checkPoll } from './pollCheck';

const base = { maxLen: 80, maxOptions: 10, touched: { q: false, opts: [] as boolean[] } };
describe('checkPoll', () => {
  it('asks for a question and two options first', () => {
    expect(checkPoll({ ...base, question: '', options: ['', ''] }).summary).toBe('Write a question.');
    expect(checkPoll({ ...base, question: 'Lunch?', options: ['Pizza', ''] }).summary).toBe('Add at least 2 options.');
  });
  it('flags duplicate options on the row at once', () => {
    const r = checkPoll({ ...base, question: 'Lunch?', options: ['Pizza', 'pizza '] });
    expect(r.options[1]).toMatch(/Same as option 1/);
    expect(r.ok).toBe(false);
  });
  it('flags a too-long option and accepts a good poll', () => {
    expect(checkPoll({ ...base, question: 'Q', options: ['a'.repeat(81), 'b'] }).options[0]).toMatch(/Too long/);
    expect(checkPoll({ ...base, question: 'Q', options: ['a', 'b'] }).ok).toBe(true);
  });
  it('quiz needs a non-empty correct answer', () => {
    expect(checkPoll({ ...base, question: 'Q', options: ['a', 'b', ''], right: 2 }).summary).toMatch(/correct/);
    expect(checkPoll({ ...base, question: 'Q', options: ['a', 'b'], right: 1 }).ok).toBe(true);
  });
});
