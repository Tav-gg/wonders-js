import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from '../index.js';
import { createHost } from '../host.js';

function pair(features = ['identity', 'leaderboards'], answers = {}) {
  const page = new EventTarget();
  page.crypto = { randomUUID: () => 'document' };
  const calls = [];
  const host = createHost({
    request: async (op, args) => {
      calls.push([op, args]);
      if (op === 'hello') return { player: { id: 'game-player', displayName: 'Ren' }, features, maxPlayers: 1 };
      return answers[op] ?? {};
    },
    post: (detail) => queueMicrotask(() => page.dispatchEvent(new CustomEvent('wonders:reply', { detail }))),
    allowOnline: async () => false,
    status() {},
    exit() {},
  });
  page.ReactNativeWebView = { postMessage: (s) => void host.handle(JSON.parse(s)) };
  return { page, calls, host };
}

test('a game posts a lap time, rounded to whole milliseconds, and reads its place', async () => {
  const result = { best: 61234, improved: true, rank: 2, total: 9, scope: 'tavern' };
  const page = {
    board: { key: 'best_lap', name: 'Best lap', format: 'time', order: 'low' },
    scope: 'tavern',
    entries: [{ rank: 1, name: 'Ash', value: 60500, me: false }, { rank: 2, name: 'Ren', value: 61234, me: true }],
    me: { rank: 2, value: 61234 },
    total: 9,
  };
  const { page: window, calls, host } = pair(undefined, { score: result, leaderboard: page });
  const game = await connect({ window });
  assert.ok(game.features.includes('leaderboards'));
  assert.deepEqual(await game.leaderboards.submit('best_lap', 61233.6), result);
  assert.deepEqual(await game.leaderboards.top('best_lap', { limit: 5 }), page);
  await game.leaderboards.top('best_lap');
  assert.deepEqual(calls.slice(1), [
    ['score', { board: 'best_lap', value: 61234 }],
    ['leaderboard', { board: 'best_lap', limit: 5 }],
    ['leaderboard', { board: 'best_lap', limit: undefined }],
  ]);
  game.close();
  host.close();
});

test('the host passes only the board, the value and the limit', async () => {
  const { calls, host } = pair();
  await host.handle({ channel: 'wonders/1', id: 'h', op: 'hello', args: {} });
  await host.handle({ channel: 'wonders/1', id: 's', op: 'score', args: { board: 'points', value: 40, userId: 'someone-else', scope: '' } });
  await host.handle({ channel: 'wonders/1', id: 't', op: 'leaderboard', args: { board: 'points', limit: 3, tavernId: 'elsewhere' } });
  assert.deepEqual(calls.slice(1), [
    ['score', { board: 'points', value: 40 }],
    ['leaderboard', { board: 'points', limit: 3 }],
  ]);
  host.close();
});

test('a game without leaderboards is told so without asking Taverns', async () => {
  const { page, calls, host } = pair(['identity', 'saves']);
  const game = await connect({ window: page });
  await assert.rejects(game.leaderboards.submit('points', 10), (e) => e.code === 'ARCADE_FEATURE_DISABLED');
  await assert.rejects(game.leaderboards.top('points'), (e) => e.code === 'ARCADE_FEATURE_DISABLED');
  assert.deepEqual(calls.map((c) => c[0]), ['hello']);
  game.close();
  host.close();
});

test('a refusal from Taverns reaches the game as its code', async () => {
  const page = new EventTarget();
  page.crypto = { randomUUID: () => 'document' };
  const host = createHost({
    request: async (op) => {
      if (op === 'hello') return { features: ['leaderboards'], maxPlayers: 1 };
      throw Object.assign(new Error('refused'), { code: 'ARCADE_LEADERBOARD_UNKNOWN' });
    },
    post: (detail) => queueMicrotask(() => page.dispatchEvent(new CustomEvent('wonders:reply', { detail }))),
    allowOnline: async () => false,
    status() {},
    exit() {},
  });
  page.ReactNativeWebView = { postMessage: (s) => void host.handle(JSON.parse(s)) };
  const game = await connect({ window: page });
  await assert.rejects(game.leaderboards.submit('nope', 1), (e) => e.code === 'ARCADE_LEADERBOARD_UNKNOWN');
  game.close();
  host.close();
});
