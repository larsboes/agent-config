import { expect, test } from 'bun:test';
import { reviewPrompt, reviewTarget } from './review.ts';

test('maps /review arguments to a git command', () => {
  expect(reviewTarget('')).toEqual({ scope: 'the uncommitted changes', diff: 'git diff HEAD' });
  expect(reviewTarget('branch main')).toEqual({ scope: 'this branch against main', diff: 'git diff main...HEAD' });
  expect(reviewTarget('commit abc123')).toEqual({ scope: 'commit abc123', diff: 'git show abc123' });
  expect(reviewTarget('branch')).toHaveProperty('error');
  expect(reviewTarget('pr 12')).toHaveProperty('error');
});

test('puts the shared rubric first and the focus last', () => {
  const prompt = reviewPrompt('commit x', 'git show x', 'RULES', 'error handling');
  expect(prompt.startsWith('RULES')).toBe(true);
  expect(prompt.endsWith('Focus: error handling')).toBe(true);
  expect(reviewPrompt('commit x', 'git show x', 'RULES', '')).not.toContain('Focus');
});
