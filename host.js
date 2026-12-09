import { PeerRoom } from './room.js';
export { createEmoteLibrary } from './emotes.js';
const channel = 'wonders/1';
const emptyRoom = () => ({ room: null, peers: [], voice: false });
const operations = new Set(['hello', 'load', 'save', 'achievement', 'score', 'leaderboard', 'join', 'leave', 'send', 'position', 'exit', 'invite', 'graphics', 'exitControl', 'voiceAudience', 'voiceControls', 'voiceMute']);
operations.add('emotes');
operations.add('stream');
operations.add('streamCommands');

// Streaming into a tavern hall: the app tells the host what happens in the hall, and the host passes
// the game only what it asked for. A chat line reaches the game only when it is one of the game's
// own "!commands", from a viewer, at most one a second each and twenty a second in all.
const COMMAND_NAME = /^[a-z0-9][a-z0-9_-]{0,23}$/;
const MAX_COMMANDS = 20;
const text = (value, most) => (typeof value === 'string' ? value.slice(0, most) : '');
const image = (value) => (value && typeof value.url === 'string' && value.url ? { url: value.url, animatedUrl: typeof value.animatedUrl === 'string' && value.animatedUrl ? value.animatedUrl : null } : null);
/** Only a person's public face: id, name, handle, avatar and banner. Nothing else an app holds passes. */
const person = (value) =>
  value && typeof value.id === 'string'
    ? { id: value.id, displayName: text(value.displayName, 64) || text(value.handle, 64) || 'Someone', handle: text(value.handle, 64) || null, avatar: image(value.avatar), banner: image(value.banner) }
    : null;
const hall = (value) => (value && typeof value.id === 'string' ? { id: value.id, name: text(value.name, 100), tavernId: text(value.tavernId, 64), tavernName: text(value.tavernName, 100) } : null);

/** Host adapter. Call handle only for the active game's exact frame and origin. */
export function createHost(io) {
  let room,
    context,
    joining,
    audience = null,
    voicePrompt = false,
    closed = false,
    inflight = 0,
    nextWindow = 0,
    calls = 0,
    generation = 0,
    commands = [],
    commandWindow = 0,
    commandCount = 0;
  const lastCommand = new Map();
  const streamState = (state) => ({
    live: !!state?.live,
    hall: state?.live ? hall(state.hall) : null,
    viewers: state?.live && Array.isArray(state.viewers) ? state.viewers.map(person).filter(Boolean).slice(0, 500) : [],
    commands,
  });
  const observe = (operation, reason) => {
    try { io.observe?.(operation, reason); } catch { /* host diagnostics are optional */ }
  };
  const send = (data) => {
    if (!closed) io.post({ channel, ...data });
  };
  const status = (value) => {
    if (!closed) {
      io.status(value);
      send({ event: 'room', value });
    }
  };
  const leave = () => {
    generation++;
    room?.close();
    room = undefined;
    if (audience) audience = new Set();
    status(emptyRoom());
    return io.request('leave', {}).catch(() => {});
  };
  const join = async (inviteMode) => {
    if (room && !inviteMode) return room.info;
    if (inviteMode && (!io.prepareInvite || !io.shareInvite)) throw Error('UNAVAILABLE');
    if (!context?.features?.includes('online')) throw Error('ARCADE_FEATURE_DISABLED');
    const start = generation;
    if (!room && !(await io.allowOnline())) throw Error('ONLINE_DECLINED');
    if (closed || start !== generation) throw Error('CLOSED');
    const args = inviteMode ? await io.prepareInvite(inviteMode, !!room) :
      io.invited && io.joinInvite ? await io.joinInvite() : {};
    if (closed || start !== generation) throw Error('CLOSED');
    const info = await io.request(inviteMode ? 'invite' : 'join', args);
    if (closed || start !== generation) {
      await io.request('leave', {}).catch(() => {});
      throw Error('CLOSED');
    }
    if (room) room.setInfo(info);
    else room = new PeerRoom(
      { ...io, status, observe, message: (value) => send({ event: 'message', value }), lost: () => { observe('peer', 'signaling'); void leave(); } },
      info,
      context.features.includes('voice'),
      audience,
    );
    status(room.state());
    if (inviteMode) await io.shareInvite(info.inviteId);
    return room.info;
  };
  return {
    async handle(msg) {
      if (
        closed ||
        msg?.channel !== channel ||
        typeof msg.id !== 'string' ||
        msg.id.length > 90 ||
        !operations.has(msg.op) ||
        !msg.args ||
        typeof msg.args !== 'object'
      )
        return;
      const now = Date.now();
      if (now >= nextWindow) {
        nextWindow = now + 1000;
        calls = 0;
      }
      if (++calls > 80 || inflight >= 32) {
        send({ id: msg.id, error: 'BUSY' });
        return;
      }
      inflight++;
      try {
        let value;
        switch (msg.op) {
          case 'hello': {
            context ||= await io.request('hello', {});
            const { player, features, maxPlayers } = context;
            value = {
              // From 0.7.0 the player's own avatar and banner too (pictures on the game's own address), for name tags.
              ...(player && { player: { id: player.id, displayName: player.displayName ?? null, avatar: image(player.avatar), banner: image(player.banner) } }),
              features,
              maxPlayers,
              launch: { invited: !!io.invited },
              capabilities: {
                invites: !!(io.prepareInvite && io.shareInvite && features.includes('online')),
                graphics: !!io.graphics,
                exitControl: !!io.exitControl,
                scopedVoice: features.includes('voice'),
                voiceControls: !!io.confirmVoice && features.includes('voice'),
                emotes: !!io.emotes && features.includes('online'),
                stream: !!io.stream,
              },
            };
            break;
          }
          case 'emotes':
            if (!room || !io.emotes || !context?.features.includes('online')) throw Error('UNAVAILABLE');
            value=await io.emotes(msg.args);
            break;
          case 'join':
            joining ||= join().finally(() => {
              joining = undefined;
            });
            value = await joining;
            break;
          case 'invite':
            if (!['online','island'].includes(msg.args.mode) || joining) throw Error('BUSY');
            joining = join(msg.args.mode).finally(() => { joining = undefined; });
            value = await joining;
            break;
          case 'exitControl':
            if (!io.exitControl || typeof msg.args.available !== 'boolean') throw Error('UNAVAILABLE');
            io.exitControl(msg.args.available);
            break;
          case 'voiceAudience': {
            if (!context?.features.includes('voice')) throw Error('ARCADE_FEATURE_DISABLED');
            const ids = msg.args.peers;
            if (!Array.isArray(ids) || ids.length > (room?.info.maxPlayers ?? context.maxPlayers ?? 16)
              || ids.some(id => typeof id !== 'string' || !id.length || id.length > 128)) throw Error('INVALID_AUDIENCE');
            audience = new Set(ids);
            room?.setAudience(audience);
            break;
          }
          case 'voiceControls': {
            if (!room || !context?.features.includes('voice') || !io.confirmVoice) throw Error('UNAVAILABLE');
            if (room.mic) break;
            if (voicePrompt) throw Error('BUSY');
            voicePrompt = true;
            const target = room, attempt = target.micAttempt;
            try {
              if (await io.confirmVoice() === true && !closed && room === target && target.micAttempt === attempt)
                await target.voice(true);
            } finally {
              voicePrompt = false;
            }
            break;
          }
          case 'voiceMute':
            if (!room || !context?.features.includes('voice')) throw Error('UNAVAILABLE');
            await room.voice(false);
            break;
          case 'graphics':
            if (!io.graphics || (msg.args.quality !== undefined && !['auto','high','balanced','saver'].includes(msg.args.quality))) throw Error('UNAVAILABLE');
            value = io.graphics(msg.args.quality);
            break;
          case 'leave':
            await leave();
            break;
          case 'send':
          case 'position':
            if (!room) throw Error('ARCADE_ROOM_MISSING');
            if (msg.op === 'send') room.send(msg.args.value, msg.args.to);
            else room.position(msg.args);
            break;
          case 'stream': {
            if (!io.stream) throw Error('UNAVAILABLE');
            value = streamState(io.stream.state());
            break;
          }
          case 'streamCommands': {
            if (!io.stream || !Array.isArray(msg.args.commands) || msg.args.commands.length > MAX_COMMANDS) throw Error('INVALID_COMMANDS');
            const clean = [];
            for (const item of msg.args.commands) {
              const name = text(item?.name, 24).replace(/^!/, '').toLowerCase();
              if (!COMMAND_NAME.test(name)) throw Error('INVALID_COMMANDS');
              if (!clean.some((c) => c.name === name)) clean.push({ name, ...(text(item?.description, 80) && { description: text(item.description, 80) }) });
            }
            commands = clean;
            io.stream.setCommands?.(clean);
            break;
          }
          case 'score':
          case 'leaderboard':
            if (!context?.features?.includes('leaderboards')) throw Error('ARCADE_FEATURE_DISABLED');
            value = await io.request(msg.op, msg.op === 'score'
              ? { board: msg.args.board, value: msg.args.value }
              : { board: msg.args.board, limit: msg.args.limit });
            break;
          case 'exit':
            observe('exit');
            send({ id: msg.id });
            io.exit();
            return;
          default:
            value = await io.request(msg.op, msg.args);
        }
        if (msg.op !== 'send' && msg.op !== 'position') observe(msg.op);
        send({ id: msg.id, value });
      } catch (e) {
        const code = e?.code || e?.body?.code || e?.message;
        if (msg.op !== 'send' && msg.op !== 'position') observe(msg.op, code || 'unknown');
        send({ id: msg.id, error: typeof code === 'string' && /^[A-Z_]{2,64}$/.test(code) ? code : 'UNAVAILABLE' });
      } finally {
        inflight--;
      }
    },
    /** The stream started, stopped or changed (its hall, its viewers): pass the app's whole state. */
    streamChanged(state) {
      if (io.stream) send({ event: 'stream', value: streamState(state) });
    },
    /** Someone started or stopped watching. */
    streamViewer(type, viewer, count) {
      const who = person(viewer);
      if (io.stream && who && (type === 'join' || type === 'leave')) send({ event: 'streamViewer', value: { type, viewer: who, viewers: Math.max(0, Number(count) || 0) } });
    },
    /**
     * A chat line in the hall the game is streamed to. It reaches the game only when it is one of
     * the game's commands ("!name args"). Answers whether it was passed on.
     */
    streamChat(line, from, at = Date.now()) {
      if (!io.stream || !commands.length || typeof line !== 'string') return false;
      const match = /^!([a-z0-9][a-z0-9_-]{0,23})(?:\s+(.*))?$/i.exec(line.trim().slice(0, 300));
      const who = person(from);
      if (!match || !who) return false;
      const name = match[1].toLowerCase();
      if (!commands.some((c) => c.name === name)) return false;
      const now = Date.now();
      if (now - (lastCommand.get(who.id) || 0) < 1000) return false;
      if (now >= commandWindow) {
        commandWindow = now + 1000;
        commandCount = 0;
      }
      if (++commandCount > 20) return false;
      lastCommand.set(who.id, now);
      if (lastCommand.size > 500) lastCommand.delete(lastCommand.keys().next().value);
      const rest = (match[2] || '').trim();
      send({ event: 'streamCommand', value: { name, args: rest ? rest.split(/\s+/).slice(0, 10).map((arg) => arg.slice(0, 40)) : [], text: line.trim().slice(0, 300), from: who, at: Number(at) || now } });
      return true;
    },
    /** A gift sent to the stream (cheers, flowers, emoji bursts). */
    streamGift(gift) {
      const who = person(gift?.from);
      if (!io.stream || !who || typeof gift.id !== 'string') return;
      const count = Math.max(1, Math.floor(Number(gift.count) || 1));
      send({
        event: 'streamGift',
        value: {
          id: gift.id,
          kind: text(gift.kind, 32) || 'gift',
          name: text(gift.name, 64),
          emoji: text(gift.emoji, 16) || null,
          imageUrl: text(gift.imageUrl, 500) || null,
          count,
          total: Math.max(count, Math.floor(Number(gift.total) || count)),
          message: text(gift.message, 200) || null,
          from: who,
          at: Number(gift.at) || Date.now(),
        },
      });
    },
    async voice(on) {
      try {
        if (!room) throw Error('ARCADE_ROOM_MISSING');
        await room.voice(on);
        observe('voice');
      } catch (error) {
        observe('voice', error?.code || (error?.name !== 'Error' && error?.name) || error?.message || 'unknown');
        throw error;
      }
    },
    suspend() {
      if (room || joining) void leave();
    },
    close() {
      closed = true;
      if (room || joining) void leave();
    },
  };
}
