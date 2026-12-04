import test from 'node:test';
import assert from 'node:assert/strict';
import {createEmoteLibrary} from '../host.js';

test('grouped Taverns emotes are searchable, paginated and resolve through the host',async()=>{
  const emojis=Array.from({length:15},(_,i)=>({id:'fox-'+i,name:'Grove'+i,isAnimated:i===13,imageUrl:'https://legacy.example/'+i}));
  const lookedUp=[];
  const library=createEmoteLibrary({list:async()=>[{tavernName:'Orchard',emojis}],
    lookup:async ids=>{lookedUp.push(...ids);return ids[0]==='guest-fox'?[{id:ids[0],name:'friend'}]:[];},
    urlFor:id=>'https://cdn.example/'+id,allowedImageOrigins:['https://legacy.example'],readImage:async url=>'resolved '+url});
  const first=await library({});assert.equal(first.items.length,12);assert.equal(first.next,12);
  const last=await library({offset:first.next});assert.equal(last.next,null);assert.equal(last.items.length,3);
  assert.deepEqual((await library({query:'VE13'})).items,[{id:'fox-13',name:'Grove13',animated:true}]);
  assert.equal(await library({id:'fox-13'}),'resolved https://legacy.example/13');
  assert.equal(await library({id:'guest-fox'}),'resolved https://cdn.example/guest-fox');
  await assert.rejects(library({id:'unknown'}),/EMOTE_UNAVAILABLE/);
  assert.deepEqual(lookedUp,['guest-fox','unknown']);
});

test('catalog images use the canonical service unless the host opts in to another origin', async () => {
  const image = { id: 'fox', name: 'Fox', imageUrl: 'https://alternate.example/fox' };
  const reads = [];
  const library = createEmoteLibrary({
    list: async () => [image], lookup: async () => [image],
    urlFor: id => 'https://cdn.example/' + id,
    readImage: async url => { reads.push(url); return url; },
  });
  await library({});
  assert.equal(await library({ id: 'fox' }), 'https://cdn.example/fox');
  assert.deepEqual(reads, ['https://cdn.example/fox']);
});

test('the default image reader cancels an oversized stream before exposing any bytes', async t => {
  let cancelled = false;
  const stream = new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(1024 * 1024)); },
    cancel() { cancelled = true; },
  });
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    return new Response(stream, { headers: { 'Content-Type': 'image/png' } });
  });
  const library = createEmoteLibrary({
    list: async () => [], lookup: async () => [{ id: 'fox', name: 'Fox' }],
    urlFor: () => 'https://cdn.example/fox',
  });
  await assert.rejects(library({ id: 'fox' }), { message: 'EMOTE_UNAVAILABLE' });
  assert.equal(cancelled, true);
});
