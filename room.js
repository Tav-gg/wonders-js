const MAX_PACKET = 4096;
const point = (p) =>
  p && [p.x, p.y, p.z].every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1e7);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Only the Taverns host constructs peer connections and handles their media. */
export class PeerRoom {
  constructor(io, info, voiceAllowed, audience = null) {
    this.io = io;
    this.setInfo(info);
    this.ice = info.iceServers || [];
    this.voiceAllowed = voiceAllowed;
    this.audience = audience;
    this.peers = new Map();
    this.closed = false;
    this.failures = 0;
    this.poll();
  }
  setInfo(info) {
    this.info = { id:info.id, self:info.self, maxPlayers:info.maxPlayers,
      ...(info.kind && {kind:info.kind,ownerPeerId:info.ownerPeerId,visiting:!!info.visiting}) };
  }
  state() {
    return {
      room: this.info,
      voice: !!this.mic,
      peers: [...this.peers].map(([id, p]) => ({
        id,
        displayName: p.name,
        connected: p.channel?.readyState === 'open',
        pingMs: p.ping ?? null,
      })),
      ...(this.error && { error: this.error }),
    };
  }
  changed() {
    if (!this.closed) this.io.status(this.state());
  }
  async poll() {
    try {
      const result = await this.io.request('poll', {});
      if (this.closed) return;
      this.failures = 0;
      this.error = null;
      const roster = new Set(result.peers.map((p) => p.id));
      for (const [id, peer] of this.peers) {
        if (
          !roster.has(id) ||
          peer.pc.connectionState === 'failed' ||
          (peer.channel?.readyState !== 'open' && Date.now() - peer.created > 25000)
        ) {
          if (roster.has(id)) this.io.observe?.('peer', 'connection');
          this.drop(id);
        }
      }
      for (const member of result.peers) {
        if (this.peers.has(member.id)) continue;
        const peer = this.add(member);
        if (this.info.self < member.id) {
          this.attach(peer, peer.pc.createDataChannel('game', { ordered: true }));
          void this.describe(peer, 'offer').catch(() => this.dropIfCurrent(peer));
        }
      }
      for (const signal of result.signals) {
        const peer = this.peers.get(signal.from);
        if (!peer) continue;
        if (signal.type === 'offer' && this.info.self > peer.id) {
          await peer.pc.setRemoteDescription({ type: 'offer', sdp: signal.sdp });
          if (this.voiceAllowed) {
            const audio = peer.pc.getTransceivers().find((t) => t.receiver.track?.kind === 'audio');
            if (audio) {
              audio.direction = 'sendrecv';
              peer.sender = audio.sender;
              this.attenuate(peer);
            }
          }
          void this.describe(peer, 'answer').catch(() => this.dropIfCurrent(peer));
        } else if (signal.type === 'answer' && peer.pc.signalingState === 'have-local-offer') {
          await peer.pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp });
        }
      }
      for (const peer of this.peers.values()) {
        if (peer.channel?.readyState === 'open') {
          peer.pingAt = Date.now();
          this.write(peer, { kind: 'ping', at: peer.pingAt });
          this.reportAudience(peer);
          if (this.here) this.write(peer, { kind: 'position', pos: this.here });
        }
      }
      this.changed();
    } catch (error) {
      if (this.closed) return;
      this.error = 'Connection interrupted';
      this.changed();
      if (
        ++this.failures >= 3 ||
        ['ARCADE_SESSION_ENDED', 'ARCADE_FEATURE_DISABLED', 'ARCADE_ROOM_MISSING'].includes(
          error?.code || error?.message,
        )
      ) {
        this.io.lost();
        return;
      }
    }
    if (!this.closed)
      this.timer = setTimeout(
        () => this.poll(),
        this.peers.size && [...this.peers.values()].every((p) => p.channel?.readyState === 'open') ? 5000 : 1800,
      );
  }
  add(member) {
    const pc = this.io.connection(this.ice);
    const peer = { id: member.id, name: member.displayName, pc, created: Date.now(), packets: 0, since: 0, volume: 0 };
    this.peers.set(peer.id, peer);
    if (this.voiceAllowed && this.info.self < peer.id)
      peer.sender = pc.addTransceiver('audio', { direction: 'sendrecv' }).sender;
    pc.ontrack = (e) => {
      if (this.closed || !this.voiceAllowed || e.track.kind !== 'audio') {
        e.track.enabled = false;
        return;
      }
      peer.audio?.close();
      peer.audio = this.io.audio(e.track);
      this.attenuate(peer);
    };
    pc.ondatachannel = (e) => {
      if (e.channel.label === 'game' && !peer.channel) this.attach(peer, e.channel);
      else e.channel.close();
    };
    return peer;
  }
  async describe(peer, type) {
    const pc = peer.pc;
    const description = type === 'offer' ? await pc.createOffer() : await pc.createAnswer();
    await pc.setLocalDescription(description);
    // One bounded description carries its candidates, including on native WebRTC implementations.
    const until = Date.now() + 4500;
    while (
      !this.closed &&
      this.peers.get(peer.id) === peer &&
      pc.iceGatheringState !== 'complete' &&
      Date.now() < until
    )
      await sleep(80);
    if (!this.closed && this.peers.get(peer.id) === peer)
      await this.io.request('signal', { to: peer.id, type, sdp: pc.localDescription.sdp });
  }
  attach(peer, channel) {
    peer.channel = channel;
    channel.onopen = () => {
      this.reportAudience(peer);
      this.io.observe?.('peer');
      this.changed();
    };
    channel.onclose = () => this.dropIfCurrent(peer);
    channel.onmessage = ({ data }) => {
      if (typeof data !== 'string' || data.length > MAX_PACKET + 100) return;
      const now = Date.now();
      if (now - peer.since >= 1000) {
        peer.packets = 0;
        peer.since = now;
      }
      if (++peer.packets > 80) return;
      let packet;
      try {
        packet = JSON.parse(data);
      } catch {
        return;
      }
      if (!packet) return;
      if (packet.kind === 'voiceScope' && typeof packet.accept === 'boolean') {
        peer.acceptsVoice = packet.accept;
        this.attenuate(peer);
      }
      if (packet.kind === 'data') this.io.message({ from: peer.id, value: packet.value });
      if (packet.kind === 'ping') this.write(peer, { kind: 'pong', at: packet.at });
      if (packet.kind === 'pong' && packet.at === peer.pingAt) {
        peer.ping = Math.max(0, now - peer.pingAt);
        this.changed();
      }
      if (packet.kind === 'position' && point(packet.pos)) {
        peer.pos = packet.pos;
        this.attenuate(peer);
      }
    };
  }
  write(peer, packet) {
    if (peer.channel?.readyState !== 'open' || peer.channel.bufferedAmount > 65536) return;
    peer.channel.send(JSON.stringify(packet));
  }
  send(value, to) {
    if (value === undefined || JSON.stringify(value).length > MAX_PACKET) throw Error('PACKET_SIZE');
    for (const p of this.peers.values()) if (!to || to === p.id) this.write(p, { kind: 'data', value });
  }
  position(pos) {
    if (!point(pos)) throw Error('INVALID_POSITION');
    this.here = { x: pos.x, y: pos.y, z: pos.z };
    for (const peer of this.peers.values()) {
      this.write(peer, { kind: 'position', pos: this.here });
      this.attenuate(peer);
    }
  }
  reportAudience(peer) {
    if (this.audience) this.write(peer, { kind: 'voiceScope', accept: this.audience.has(peer.id) });
  }
  setAudience(audience) {
    this.audience = audience;
    for (const peer of this.peers.values()) {
      this.attenuate(peer);
      this.reportAudience(peer);
    }
  }
  attenuate(p) {
    const a = this.here,
      b = p.pos;
    let volume = 0;
    if (this.audience) {
      if (this.audience.has(p.id) && p.acceptsVoice === true) volume = 1;
    } else if (this.mic && a && b && p.acceptsVoice !== false) {
      volume = Math.max(0, 1 - Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) / 24);
    }
    p.audio?.volume(volume);
    const track = volume > 0 ? this.mic || null : null;
    if (p.sender && track !== p.sending) {
      p.sending = track;
      void this.replaceTrack(p, track);
    }
  }
  async replaceTrack(peer, track) {
    try {
      await peer.sender.replaceTrack(track);
    } catch {
      if (peer.sending !== track) return;
      peer.sending = undefined;
      // If the platform cannot detach a live microphone, close this peer immediately.
      if (track === null) this.dropIfCurrent(peer);
    }
  }
  async voice(on) {
    if (!this.voiceAllowed || this.closed) throw Error('ARCADE_FEATURE_DISABLED');
    const attempt = (this.micAttempt = (this.micAttempt || 0) + 1);
    if (!on) {
      this.mic?.stop();
      this.mic = null;
    } else if (!this.mic) {
      const track = await this.io.microphone();
      if (this.closed || this.micAttempt !== attempt) {
        track.stop();
        return;
      }
      this.mic = track;
    }
    for (const p of this.peers.values()) this.attenuate(p);
    this.changed();
  }
  dropIfCurrent(p) {
    if (this.peers.get(p.id) === p) this.drop(p.id);
  }
  drop(id) {
    const peer = this.peers.get(id);
    if (!peer) return;
    this.peers.delete(id);
    peer.pc.close();
    peer.audio?.close();
    if (peer.channel) {
      peer.channel.onclose = null;
      peer.channel.close();
    }
    this.changed();
  }
  close() {
    this.closed = true;
    clearTimeout(this.timer);
    this.mic?.stop();
    this.mic = null;
    for (const id of this.peers.keys()) this.drop(id);
  }
}
