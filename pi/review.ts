import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ExtensionAPI, ExtensionCommandContext } from '@earendil-works/pi-coding-agent';

// /review: review a change in a fresh branch of this session's tree, then /end-review returns to
// where you were with a summary of the findings. The reviewer does not see the author's
// reasoning, only the diff. Rubric: ../skills/pi-handoff/review-rules.md (shared with
// `handoff review`). Idea and API use follow mitsuhiko/agent-stuff extensions/review.ts
// (Apache-2.0), reduced to three targets.

const RULES = join(import.meta.dirname, '../skills/pi-handoff/review-rules.md');
const LABEL = 'review';

export const SUMMARY_PROMPT = `Summarize the review in this branch so the author can act on it.
Sections, in order:
## Verdict - "correct" or "needs attention".
## Findings - each with a priority ([P0]..[P3]), \`path:line\`, why it matters, what to change.
## Fix queue - a numbered checklist, highest priority first.
Keep every finding. Add nothing that the review did not find.`;

/** The git command whose output is the change under review, from `/review [target]`. */
export function reviewTarget(args: string): { scope: string; diff: string } | { error: string } {
  const [kind = 'uncommitted', ref] = args.trim().split(/\s+/).filter(Boolean);
  if (kind === 'uncommitted') return { scope: 'the uncommitted changes', diff: 'git diff HEAD' };
  if (kind === 'branch' && ref) return { scope: `this branch against ${ref}`, diff: `git diff ${ref}...HEAD` };
  if (kind === 'commit' && ref) return { scope: `commit ${ref}`, diff: `git show ${ref}` };
  return { error: 'Usage: /review [uncommitted | branch <base> | commit <sha>] [-- focus]' };
}

export function reviewPrompt(scope: string, diff: string, rules: string, focus: string): string {
  return [
    rules.trim(),
    '',
    `Review ${scope}. Read the change with \`${diff}\` and \`git status --short\`; untracked files`,
    'count as part of an uncommitted change. Read the surrounding code before you judge a line.',
    'Report newly added dependencies.',
    focus ? `Focus: ${focus}` : '',
  ].filter((line, i, all) => line || all[i - 1]).join('\n');
}

export default function (pi: ExtensionAPI) {
  let origin: string | undefined;

  pi.registerCommand('review', {
    description: 'Review a change in a fresh branch: /review [uncommitted | branch <base> | commit <sha>] [-- focus]',
    handler: async (args: string, ctx: ExtensionCommandContext) => {
      if (origin) return ctx.ui.notify('A review is open. Run /end-review first.', 'warning');
      const [targetArgs, focus = ''] = args.split(/\s--\s|^--\s/);
      const target = reviewTarget(targetArgs ?? '');
      if ('error' in target) return ctx.ui.notify(target.error, 'error');
      await ctx.waitForIdle();
      if (!ctx.sessionManager.getLeafId()) pi.appendEntry('review-anchor', { at: new Date().toISOString() });
      origin = ctx.sessionManager.getLeafId() ?? undefined;
      const first = ctx.sessionManager
        .getEntries()
        .find((e) => e.type === 'message' && e.message.role === 'user');
      if (first) {
        const result = await ctx.navigateTree(first.id, { summarize: false, label: LABEL });
        if (result.cancelled) return void (origin = undefined);
        ctx.ui.setEditorText('');
      }
      ctx.ui.setWidget(LABEL, ['Review branch open. /end-review returns with the findings.']);
      pi.sendUserMessage(reviewPrompt(target.scope, target.diff, readFileSync(RULES, 'utf8'), focus.trim()));
    },
  });

  pi.registerCommand('end-review', {
    description: 'Return from the review branch with a summary of its findings',
    handler: async (_args: string, ctx: ExtensionCommandContext) => {
      if (!origin) return ctx.ui.notify('No review is open.', 'warning');
      await ctx.waitForIdle();
      const result = await ctx.navigateTree(origin, {
        summarize: true,
        customInstructions: SUMMARY_PROMPT,
        replaceInstructions: true,
        label: LABEL,
      });
      if (result.cancelled) return;
      origin = undefined;
      ctx.ui.setWidget(LABEL, undefined);
      ctx.ui.notify('Back on the main branch with the review summary.', 'info');
    },
  });
}
