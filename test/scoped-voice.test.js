import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PeerRoom } from '../room.js';
import { createHost } from '../host.js';

const info = {id:'room',self:'a',maxPlayers:4};
const pending = () => new Promise(() => {});
function voiceRoom(initial = null) {
  const received = [], sent = [], packets = [];
  const sender = {replaceTrack:async track => { sent.push(track); }};
  const mic = {stopped:false, stop(){this.stopped=true;}};
  const io = {
    request:pending, status(){}, microphone:async()=>mic,
    connection:()=>({addTransceiver:()=>({sender}),close(){}}),
    audio:()=>({volume:n=>received.push(n),close(){}}),
  };
  const room = new PeerRoom(io, info, true, initial);
  const peer = room.add({id:'b'});
  room.attach(peer,{readyState:'open',bufferedAmount:0,send:value=>packets.push(JSON.parse(value)),close(){}});
  peer.pc.ontrack({track:{kind:'audio'}});
  const accept = flag => peer.channel.onmessage({data:JSON.stringify({kind:'voiceScope',accept:flag})});
  return {room,peer,accept,mic,received,sent,packets};
}

test('scoped rooms send and play tracks only with mutual membership, including after a house change', async () => {
  const {room,peer,accept,mic,received,sent,packets} = voiceRoom(new Set());
  peer.channel.onopen();
  assert.deepEqual(packets.at(-1),{kind:'voiceScope',accept:false});
  room.setAudience(new Set(['b']));
  await room.voice(true);
  assert.equal(received.at(-1),0);
  assert.equal(sent.at(-1),null);
  accept(true);
  assert.equal(received.at(-1),1);
  assert.equal(sent.at(-1),mic);
  room.setAudience(new Set());
  assert.equal(received.at(-1),0);
  assert.equal(sent.at(-1),null);
  room.setAudience(new Set(['b']));accept(false);
  assert.equal(sent.at(-1),null);
  accept(true);
  await room.voice(false);
  assert.equal(mic.stopped,true);
  assert.equal(sent.at(-1),null);
  assert.equal(received.at(-1),1);
  room.close();
});

test('existing proximity games retain distance attenuation', async () => {
  const {room,peer,received,sent,mic}=voiceRoom();
  await room.voice(true);
  room.position({x:0,y:0,z:0});
  peer.channel.onmessage({data:JSON.stringify({kind:'position',pos:{x:12,y:0,z:0}})});
  assert.equal(received.at(-1),.5);assert.equal(sent.at(-1),mic);
  room.position({x:40,y:0,z:0});
  assert.equal(received.at(-1),0);assert.equal(sent.at(-1),null);
  room.close();
});

test('a scoped voice connection closes if its microphone cannot be detached', async () => {
  const { room, peer, accept } = voiceRoom(new Set(['b']));
  accept(true);
  await room.voice(true);
  let closed = false;
  peer.pc.close = () => { closed = true; };
  peer.sender.replaceTrack = async () => { throw Error('unavailable'); };
  room.setAudience(new Set());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(closed, true);
  assert.equal(room.peers.size, 0);
  room.close();
});

test('a game can request a trusted prompt, cancel it and leave safely while a prompt is open', async () => {
  let allow, count=0;
  const replies=[];
  const host=createHost({
    request:async op=>op==='poll'?pending():op==='hello'?{features:['online','voice'],maxPlayers:4}:info,
    post:msg=>replies.push(msg), status(){}, allowOnline:async()=>true,
    confirmVoice:()=>new Promise(resolve=>{allow=resolve;}),
    microphone:async()=>{count++;return {stop(){}};},
  });
  const call=(op,args={})=>host.handle({channel:'wonders/1',id:op,op,args});
  await call('hello');assert.equal(replies.at(-1).value.capabilities.voiceControls,true);
  await call('voiceAudience',{peers:['x'.repeat(140)]});assert.equal(replies.at(-1).error,'INVALID_AUDIENCE');
  await call('voiceAudience',{peers:[]});await call('join');
  const cancelled=call('voiceControls');allow(false);await cancelled;assert.equal(count,0);
  const old=call('voiceControls');await call('leave');await call('join');allow(true);await old;assert.equal(count,0);
  const approved=call('voiceControls');allow(true);await approved;assert.equal(count,1);
  await call('voiceMute');
  assert.equal(replies.findLast(msg=>msg.event==='room').value.voice,false);
  host.close();
});
