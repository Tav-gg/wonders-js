import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from '../index.js';
import { createHost } from '../host.js';

function pair(overrides = {}) {
  const page = new EventTarget();
  page.crypto = { randomUUID: () => 'document' };
  const calls = [];
  const host = createHost({
    request: async (op, args) => {
      calls.push([op, args]);
      return op === 'hello'
        ? { player: { id: 'game-player', displayName: 'Ren' }, features: ['identity', 'saves'], maxPlayers: 1 }
        : { revision: 1 };
    },
    post: (detail) => queueMicrotask(() => page.dispatchEvent(new CustomEvent('wonders:reply', { detail }))),
    allowOnline: async () => false,
    status() {},
    exit() {
      calls.push(['exit']);
    },
    ...overrides,
  });
  page.ReactNativeWebView = { postMessage: (s) => void host.handle(JSON.parse(s)) };
  return { page, calls, host };
}
test('a game sees its name, writes against a revision, and can close its own player', async () => {
  const { page, calls, host } = pair();
  const game = await connect({ window: page });
  assert.equal(game.player.displayName, 'Ren');
  assert.equal((await game.saves.write({ items: ['axe'] }, 0)).revision, 1);
  await assert.rejects(game.room.join(), (e) => e.code === 'ARCADE_FEATURE_DISABLED');
  await game.exit();
  assert.deepEqual(
    calls.map((c) => c[0]),
    ['hello', 'save', 'exit'],
  );
  game.close();
  host.close();
});
test('a standalone game can choose an offline profile', async () => {
  const page = {};
  page.parent = page;
  await assert.rejects(connect({ window: page }), (e) => e.code === 'OUTSIDE_ARCADE');
});

test('the game receives the public player fields and an optional observer can fail independently', async () => {
  const { page, host } = pair({
    request: async () => ({
      player: { id: 'player', displayName: 'Ren', locale: 'en' },
      features: ['identity'], maxPlayers: 1, hostSetting: true,
    }),
    observe() { throw Error('unavailable'); },
  });
  const game = await connect({ window: page });
  assert.deepEqual(game.player, { id: 'player', displayName: 'Ren', avatar: null, banner: null });
  assert.equal(Object.hasOwn(game, 'hostSetting'), false);
  game.close();
  host.close();
});
test('a page cannot invoke microphone, signaling or arbitrary host endpoints', async () => {
  const { host, calls } = pair();
  for (const op of ['voice', 'signal', 'poll', 'fetch'])
    await host.handle({ channel: 'wonders/1', id: 'x', op, args: {} });
  assert.deepEqual(calls, []);
  host.close();
});

test('exit fallback, Auto and High graphics pass through the trusted host', async () => {
  const signals = [];
  const {page,host} = pair({
    exitControl: flag => signals.push(flag),
    graphics: quality => { if (quality) signals.push(quality); return quality || 'auto'; },
  });
  const game = await connect({window:page});
  assert.equal(game.capabilities.graphics,true);
  assert.equal(await game.graphics.get(),'auto');
  assert.equal(await game.graphics.set('high'),'high');
  await game.controls.setExitAvailable(true);
  await game.controls.setExitAvailable(false);
  await assert.rejects(game.graphics.set('ultra'));
  assert.deepEqual(signals,['high',true,false]);
  await assert.rejects(game.invites.share('island'));
  game.close();host.close();
});
