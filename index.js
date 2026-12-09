const channel = 'wonders/1';
const nativeEvent = 'wonders:reply';

export class WondersError extends Error {
  constructor(code) {
    super(code);
    this.name = 'WondersError';
    this.code = code;
  }
}

/** One client per game document. Close it when replacing that document or ending play. */
export async function connect({ timeout = 8000, window: page = globalThis.window } = {}) {
  const native = page?.ReactNativeWebView;
  if (!page || (!native && page.parent === page)) throw new WondersError('OUTSIDE_ARCADE');
  const pending = new Map();
  const listeners = new Map();
  let closed = false;
  let origin;
  let next = 0;
  const prefix = page.crypto.randomUUID();
  const deliver = (msg, from) => {
    if (!msg || msg.channel !== channel) return;
    if (msg.event) {
      for (const fn of listeners.get(msg.event) || []) fn(msg.value);
      return;
    }
    const waiter = pending.get(msg.id);
    if (!waiter) return;
    if (from && !origin) origin = from;
    pending.delete(msg.id);
    clearTimeout(waiter.timer);
    if (msg.error) waiter.reject(new WondersError(msg.error));
    else waiter.resolve(msg.value);
  };
  const receive = (e) => {
    if (e.source === page.parent && (!origin || e.origin === origin)) deliver(e.data, e.origin);
  };
  const fromNative = (e) => deliver(e.detail);
  if (native) page.addEventListener(nativeEvent, fromNative);
  else page.addEventListener('message', receive);
  const call = (op, args = {}) =>
    new Promise((resolve, reject) => {
      if (closed || pending.size >= 32) {
        reject(new WondersError(closed ? 'CLOSED' : 'BUSY'));
        return;
      }
      const id = prefix + '-' + ++next;
      const message = { channel, id, op, args };
      const timer = setTimeout(
        () => {
          pending.delete(id);
          reject(new WondersError('TIMEOUT'));
        },
        ['join','invite','voiceControls'].includes(op) ? Math.max(timeout, 180000) : timeout,
      );
      pending.set(id, { resolve, reject, timer });
      try {
        if (native) native.postMessage(JSON.stringify(message));
        else page.parent.postMessage(message, origin === 'null' ? '*' : origin || '*');
      } catch {
        clearTimeout(timer);
        pending.delete(id);
        reject(new WondersError('DISCONNECTED'));
      }
    });
  const close = () => {
    closed = true;
    page.removeEventListener('message', receive);
    page.removeEventListener(nativeEvent, fromNative);
    for (const item of pending.values()) {
      clearTimeout(item.timer);
      item.reject(new WondersError('CLOSED'));
    }
    pending.clear();
    listeners.clear();
  };
  try {
    const context = await call('hello');
    const listen = (event, fn) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
      return () => listeners.get(event)?.delete(fn);
    };
    return {
      ...context,
      emotes: { list: (query='',offset=0)=>call('emotes',{query,offset}), image:id=>call('emotes',{id}) },
      saves: { load: () => call('load'), write: (value, revision) => call('save', { value, revision }) },
      achievements: { report: (key) => call('achievement', { key }) },
      leaderboards: {
        // Points are whole numbers and times whole milliseconds: a fraction is rounded here.
        submit: (board, value) => call('score', { board, value: typeof value === 'number' ? Math.round(value) : value }),
        top: (board, { limit } = {}) => call('leaderboard', { board, limit }),
      },
      room: {
        join: () => call('join'),
        leave: () => call('leave'),
        send: (value, to) => call('send', { value, to }),
        position: (x, y, z) => call('position', { x, y, z }),
        setVoiceAudience: (peers) => call('voiceAudience', { peers }),
        onMessage: (fn) => listen('message', fn),
        onChange: (fn) => listen('room', fn),
      },
      stream: {
        state: () => call('stream'),
        setCommands: (commands) => call('streamCommands', { commands }),
        onChange: (fn) => listen('stream', fn),
        onViewer: (fn) => listen('streamViewer', fn),
        onCommand: (fn) => listen('streamCommand', fn),
        onGift: (fn) => listen('streamGift', fn),
      },
      invites: { share: (mode = 'online') => call('invite', { mode }) },
      graphics: { get: () => call('graphics'), set: (quality) => call('graphics', { quality }) },
      controls: {
        setExitAvailable: (available) => call('exitControl', { available }),
        openVoice: () => call('voiceControls'),
        muteVoice: () => call('voiceMute'),
      },
      exit: () => call('exit'),
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
