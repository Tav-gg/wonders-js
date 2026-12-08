import { PeerRoom } from './room.js';
export { createEmoteLibrary } from './emotes.js';
const channel = 'wonders/1';
const emptyRoom = () => ({ room: null, peers: [], voice: false });
const operations = new Set(['hello', 'load', 'save', 'achievement', 'score', 'leaderboard', 'join', 'leave', 'send', 'position', 'exit', 'invite', 'graphics', 'exitControl', 'voiceAudience', 'voiceControls', 'voiceMute']);
operations.add('emotes');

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
    generation = 0;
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
              ...(player && { player: { id: player.id, displayName: player.displayName ?? null } }),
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
