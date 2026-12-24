import { expect, test } from 'bun:test';
import goalExtension, { continuePrompt, duration, MAX_CHECKS, MAX_IDLE_CHECKS, parseVerdict, startPrompt, transcript, type Goal } from './goal.ts';

const assistant = { role: 'assistant', provider: 'p', model: 'm', content: [{ type: 'text', text: 'done' }] };

/** A fake Pi: replies come from `verdicts`, and boundary entries go to the branch like in Pi. */
function setup(branch: object[] = []) {
  const handlers: Record<string, (event: object, ctx: object) => unknown> = {};
  let command: (args: string, ctx: object) => Promise<void> = async () => {};
  const sent: { text: string; options?: object }[] = [];
  const notices: string[] = [];
  const verdicts: (string | (() => string))[] = [];
  const asked: string[] = [];
  let status: string | undefined;
  goalExtension({
    on: (name: string, handler: never) => { handlers[name] = handler; },
    registerCommand: (_name: string, options: { handler: never }) => { command = options.handler; },
    registerEntryRenderer: () => {},
    appendEntry: (customType: string, data: object) => { branch.push({ type: 'custom', customType, data }); },
    sendUserMessage: (text: string, options?: object) => { sent.push({ text, options }); },
  } as never);
  const ctx = {
    mode: 'rpc', hasUI: true, idle: true,
    isIdle: () => ctx.idle,
    sessionManager: { getBranch: () => branch },
    ui: { setStatus: (_key: string, text?: string) => { status = text; }, notify: (text: string) => { notices.push(text); } },
    modelRegistry: {
      find: (provider: string, model: string) => { asked.push(`${provider}/${model}`); return { reasoning: true }; },
      streamSimple: () => ({
        result: async () => {
          const next = verdicts.shift() ?? 'nonsense';
          return { stopReason: 'stop', content: [{ type: 'text', text: typeof next === 'string' ? next : next() }] };
        },
      }),
    },
  };
  const settle = async (extra: object = {}) => {
    const result = await handlers.agent_before_settle({
      outcome: 'completed', continue: false, entries: [],
      context: { pendingMessages: [], llmMessages: [assistant] }, ...extra,
    }, ctx) as { entries?: { type: string }[]; continue?: boolean } | undefined;
    for (const entry of result?.entries ?? []) branch.push(entry);
    return result;
  };
  return {
    ctx, branch, sent, notices, verdicts, asked, settle,
    run: (args: string) => command(args, ctx),
    emit: (name: string, event: object = {}) => handlers[name](event, ctx),
    status: () => status,
    goal: () => (branch.filter((e) => (e as { customType?: string }).customType === 'goal').pop() as { data: Goal }).data,
  };
}
const say = (verdict: string, reason = 'why') => JSON.stringify({ verdict, reason });

test('continues with the reason, then ends when the goal is met', async () => {
  const pi = setup();
  await pi.run('tests pass');
  expect(pi.sent).toEqual([{ text: startPrompt('tests pass'), options: undefined }]);
  pi.verdicts.push(say('continue', 'run them'), say('met'));
  const first = await pi.settle();
  expect(first?.continue).toBe(true);
  expect(first?.entries?.at(-1)).toMatchObject({ type: 'custom_message', content: continuePrompt('tests pass', 'run them') });
  expect((await pi.settle())?.continue).toBeUndefined();
  expect(pi.goal()).toMatchObject({ status: 'met', checks: 2 });
  expect(pi.status()).toBeUndefined();
  expect(await pi.settle()).toBeUndefined();
  expect(pi.asked).toEqual(['p/m', 'p/m']);
});

test('pauses and keeps the goal when it needs the user, the check fails or the run fails', async () => {
  for (const [verdict, extra] of [[say('blocked', 'needs approval'), {}], ['no json', {}], ['', { outcome: 'error' }]] as const) {
    const pi = setup();
    await pi.run('ship it');
    pi.verdicts.push(verdict);
    expect((await pi.settle(extra))?.continue).toBeUndefined();
    expect(pi.notices[0]).toStartWith('Goal paused:');
    expect(pi.goal().status).toBe('active');
  }
});

test('stops a loop without tool calls, and a prompt starts the count again', async () => {
  const pi = setup();
  await pi.run('x');
  const loop = async () => {
    let count = 0;
    do { pi.verdicts.push(say('continue')); count++; } while ((await pi.settle())?.continue);
    return count;
  };
  expect(await loop()).toBe(MAX_IDLE_CHECKS);
  pi.emit('before_agent_start', { messageType: 'user' });
  expect(await loop()).toBe(MAX_IDLE_CHECKS);
});

test('stops after the maximum number of checks even with tool calls', async () => {
  const pi = setup();
  await pi.run('x');
  let count = 0;
  do { pi.emit('tool_execution_start'); pi.verdicts.push(say('continue')); count++; } while ((await pi.settle())?.continue);
  expect(count).toBe(MAX_CHECKS);
});

test('drops the verdict when the goal is cleared during the check', async () => {
  const pi = setup();
  await pi.run('x');
  pi.verdicts.push(() => { void pi.run('clear'); return say('continue'); });
  expect(await pi.settle()).toBeUndefined();
  expect(pi.goal().status).toBe('cleared');
});

test('lets a queued message or another extension go first', async () => {
  const pi = setup();
  await pi.run('x');
  expect(await pi.settle({ continue: true })).toBeUndefined();
  expect(await pi.settle({ context: { pendingMessages: [{}], llmMessages: [assistant] } })).toBeUndefined();
  expect(pi.asked).toEqual([]);
});

test('restores the goal of the branch, and steers a busy session', async () => {
  const branch: object[] = [];
  await setup(branch).run('old goal');
  const pi = setup(branch);
  pi.emit('session_start');
  expect(pi.status()).toBe('◎ goal paused');
  await pi.run('');
  expect(pi.notices[0]).toStartWith('Goal active: old goal');
  pi.ctx.idle = false;
  await pi.run('new goal');
  expect(pi.sent[0]?.options).toEqual({ deliverAs: 'steer' });
  await pi.run('x'.repeat(4001));
  expect(pi.goal().condition).toBe('new goal');
});

test('keeps the end of long tool results and of the conversation', () => {
  const result = { role: 'toolResult', toolName: 'bash', isError: false, content: [{ type: 'text', text: `start${'.'.repeat(9000)}3 pass` }] };
  const text = transcript([result, assistant] as never);
  expect(text).toContain('[tool result: bash]\nstart');
  expect(text).toContain('3 pass\n\n[assistant]\ndone');
  expect(transcript([result, assistant] as never, 20)).toEndWith('done');
});

test('reads a verdict inside a code fence and rejects an unknown one', () => {
  expect(parseVerdict('```json\n{"verdict":"met","reason":" ok "}\n```')).toEqual({ verdict: 'met', reason: 'ok' });
  expect(parseVerdict('{"verdict":"maybe","reason":"x"}')).toBeUndefined();
  expect(duration(3_900_000)).toBe('1h 5m');
});
