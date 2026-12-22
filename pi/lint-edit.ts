import { execFile } from 'node:child_process';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

// After Pi's edit or write tool changes a file, run ../lint-edit/lint-edit on it and append the
// findings to the tool result, so the model fixes them in the same turn. The linters and the
// rules for which files get which linter are in that script; Claude Code runs it as a
// PostToolUse hook.

const SCRIPT = join(import.meta.dirname, '../lint-edit/lint-edit');
const run = promisify(execFile);

export default function (pi: ExtensionAPI) {
  pi.on('tool_result', async (event, ctx) => {
    if ((event.toolName !== 'edit' && event.toolName !== 'write') || event.isError) return;
    const path = (event.input as { path?: string }).path;
    if (!path) return;
    try {
      await run(SCRIPT, ['file', resolve(ctx.cwd, path)], { cwd: ctx.cwd, timeout: 60_000 });
    } catch (error) {
      const stdout = (error as { stdout?: string }).stdout?.trim();
      if (!stdout) return;
      return {
        content: [...(event.content ?? []), { type: 'text' as const, text: `\nlint-edit found problems. Fix them:\n${stdout}` }],
      };
    }
  });
}
