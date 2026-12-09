import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from '../index.js';
import { createHost } from '../host.js';

const ash = { id: 'u1', displayName: 'Ash', handle: 'ash', avatar: { url: 'https://cdn.example/a.webp', animatedUrl: 'https://cdn.example/a.gif' }, banner: { url: 'https://cdn.example/b.webp' }, email: 'never@example.com' };

function pair(streaming = true) {
  const page = new EventTarget();
  page.crypto = { randomUUID: () => 'document' };
  let told = null;
  const state = { live: true, hall: { id: 'h1', name: 'Racing', tavernId: 't1', tavernName: 'Drift Club', extra: 'x' }, viewers: [ash] };
  const host = createHost({
    request: async (op) => (op === 'hello' ? { player: { id: 'p', displayName: 'Ren' }, features: ['identity'], maxPlayers: 1 } : {}),
    post: (detail) => queueMicrotask(() => page.dispatchEvent(new CustomEvent('wonders:reply', { detail }))),
    allowOnline: async () => false,
    status() {},
    exit() {},
    ...(streaming && { stream: { state: () => state, setCommands: (list) => (told = list) } }),
  });
  page.ReactNativeWebView = { postMessage: (s) => void host.handle(JSON.parse(s)) };
  return { page, host, told: () => told };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

test('a game sees the stream, its hall and its viewers, with only their public face', async () => {
  const { page, host } = pair();
  const game = await connect({ window: page });
  assert.equal(game.capabilities.stream, true);
  const state = await game.stream.state();
  assert.deepEqual(state.hall, { id: 'h1', name: 'Racing', tavernId: 't1', tavernName: 'Drift Club' });
  assert.deepEqual(state.viewers, [{ id: 'u1', displayName: 'Ash', handle: 'ash', avatar: { url: 'https://cdn.example/a.webp', animatedUrl: 'https://cdn.example/a.gif' }, banner: { url: 'https://cdn.example/b.webp', animatedUrl: null } }]);
  const seen = [];
  game.stream.onViewer((event) => seen.push(event));
  host.streamViewer('join', ash, 4);
  await tick();
  assert.equal(seen[0].type, 'join');
  assert.equal(seen[0].viewers, 4);
  assert.equal('email' in seen[0].viewer, false);
});

test('only the game\'s own commands reach it, one a second from each viewer', async () => {
  const { page, host, told } = pair();
  const game = await connect({ window: page });
  const heard = [];
  game.stream.onCommand((command) => heard.push(command));
  assert.equal(host.streamChat('!boost 3', ash), false, 'nothing passes before the game names its commands');
  await game.stream.setCommands([{ name: '!Boost', description: 'Give the car a boost' }, { name: 'spawn' }]);
  assert.deepEqual(told(), [{ name: 'boost', description: 'Give the car a boost' }, { name: 'spawn' }]);
  assert.equal(host.streamChat('hello everyone', ash), false);
  assert.equal(host.streamChat('!dance', ash), false);
  assert.equal(host.streamChat('!BOOST 3 now', ash), true);
  assert.equal(host.streamChat('!boost', ash), false, 'a second command inside a second is dropped');
  await tick();
  assert.equal(heard.length, 1);
  assert.equal(heard[0].name, 'boost');
  assert.deepEqual(heard[0].args, ['3', 'now']);
  assert.equal(heard[0].from.displayName, 'Ash');
  await assert.rejects(game.stream.setCommands([{ name: 'has space' }]), { code: 'INVALID_COMMANDS' });
});

test('gifts arrive with who sent them and how many', async () => {
  const { page, host } = pair();
  const game = await connect({ window: page });
  const gifts = [];
  game.stream.onGift((gift) => gifts.push(gift));
  host.streamGift({ id: 'g1', kind: 'emoji', name: 'Sakura', emoji: '🌸', count: 5, total: 12, from: ash });
  await tick();
  assert.equal(gifts[0].count, 5);
  assert.equal(gifts[0].total, 12);
  assert.equal(gifts[0].emoji, '🌸');
  assert.equal(gifts[0].from.handle, 'ash');
});

test('an app that cannot stream says so', async () => {
  const { page } = pair(false);
  const game = await connect({ window: page });
  assert.equal(game.capabilities.stream, false);
  await assert.rejects(game.stream.state(), { code: 'UNAVAILABLE' });
});

test("a game learns its own player's avatar and banner, and nothing else about them", async () => {
  const page = new EventTarget();
  page.crypto = { randomUUID: () => 'document' };
  const host = createHost({
    request: async (op) => (op === 'hello' ? { player: { id: 'p', displayName: 'Ren', email: 'never@example.com', avatar: { url: '/__wonder-arcade/faces/avatars/r_128.webp', animatedUrl: '/__wonder-arcade/faces/avatars/r.webp' }, banner: null }, features: ['identity'], maxPlayers: 1 } : {}),
    post: (detail) => queueMicrotask(() => page.dispatchEvent(new CustomEvent('wonders:reply', { detail }))),
    allowOnline: async () => false,
    status() {},
    exit() {},
  });
  page.ReactNativeWebView = { postMessage: (s) => void host.handle(JSON.parse(s)) };
  const game = await connect({ window: page });
  assert.deepEqual(game.player, { id: 'p', displayName: 'Ren', avatar: { url: '/__wonder-arcade/faces/avatars/r_128.webp', animatedUrl: '/__wonder-arcade/faces/avatars/r.webp' }, banner: null });
});
