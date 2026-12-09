export type Feature = 'identity' | 'saves' | 'trophies' | 'online' | 'voice' | 'leaderboards';
/** `tavern`: the tavern the game was opened from. `everyone`: opened from Wonders Arcade. */
export type LeaderboardScope = 'tavern' | 'everyone';
export interface LeaderboardInfo { key: string; name: string; format: 'points' | 'time'; order: 'high' | 'low' }
export interface ScoreResult {
  /** The player's best on this board, in this scope. */
  best: number;
  /** Whether this score became the new best. */
  improved: boolean;
  rank: number | null;
  total: number;
  scope: LeaderboardScope;
}
/** A picture on a Taverns profile. `animatedUrl` is set when the person chose a moving one (a GIF or a short loop). */
export interface ProfileImage { url: string; animatedUrl: string | null }
/** A Taverns member as a game may show them: their name and their own avatar and banner. */
export interface Person {
  id: string;
  displayName: string;
  /** Their @handle, without the @. */
  handle: string | null;
  avatar: ProfileImage | null;
  banner: ProfileImage | null;
}
export interface LeaderboardEntry {
  rank: number;
  name: string;
  value: number;
  me: boolean;
  /** Who set it, with their avatar and banner. Absent when the board is only this device's. */
  player?: Person;
}
export interface LeaderboardPage {
  board: LeaderboardInfo;
  scope: LeaderboardScope;
  entries: LeaderboardEntry[];
  me: { rank: number; value: number } | null;
  total: number;
}
export type Json = null | string | boolean | number | Json[] | { [key: string]: Json };
export type Save = { [key: string]: Json };
export type Quality = 'auto' | 'high' | 'balanced' | 'saver';
export interface ArcadeEmote { id:string; name:string; animated:boolean }
export interface EmotePage { items:ArcadeEmote[]; next:number|null }
export interface RoomInfo {
  kind?: 'online' | 'island';
  ownerPeerId?: string;
  visiting?: boolean;
  id: string;
  self: string;
  maxPlayers: number;
}
export interface Peer {
  id: string;
  displayName: string;
  connected: boolean;
  pingMs: number | null;
}
/** The tavern hall the game is being shown in while its player streams it there. */
export interface StreamHall { id: string; name: string; tavernId: string; tavernName: string }
/** A chat command the game answers, shown to the stream's viewers. `name` without the "!". */
export interface StreamCommandInfo { name: string; description?: string }
export interface StreamState {
  /** True while the player is streaming this game into a hall. */
  live: boolean;
  hall: StreamHall | null;
  /** Who is watching right now. */
  viewers: Person[];
  /** The commands the game said it answers (stream.setCommands). */
  commands: StreamCommandInfo[];
}
/** A viewer typed one of the game's commands in the hall's chat: "!boost 3" is name "boost", args ["3"]. */
export interface StreamCommand { name: string; args: string[]; text: string; from: Person; at: number }
export interface StreamViewerEvent { type: 'join' | 'leave'; viewer: Person; viewers: number }
/**
 * A viewer sent the stream a gift (a cheer, a flower, an emoji burst). `count` is how many in this
 * send, `total` how many this viewer has sent this stream. Gifts come later; games can listen now.
 */
export interface StreamGift {
  id: string;
  kind: string;
  name: string;
  emoji: string | null;
  imageUrl: string | null;
  count: number;
  total: number;
  message: string | null;
  from: Person;
  at: number;
}
export interface RoomState {
  room: RoomInfo | null;
  peers: Peer[];
  voice: boolean;
  error?: string;
}
export class WondersError extends Error {
  code: string;
}
export interface Wonders {
  /** The player. `avatar` and `banner` from hosts of 0.7.0 on (null when they have none, or an 18+ profile). */
  player: { id: string; displayName: string | null; avatar?: ProfileImage | null; banner?: ProfileImage | null };
  features: Feature[];
  emotes: { list(query?:string,offset?:number):Promise<EmotePage>; image(id:string):Promise<string> };
  maxPlayers: number;
  saves: {
    load(): Promise<{ value: Save | null; revision: number }>;
    write(value: Save, revision: number): Promise<{ revision: number }>;
  };
  achievements: { report(key: string): Promise<{ earned: { id: string; name: string }[] }> };
  leaderboards: {
    /** Points: a whole number, 0 or more. Time: whole milliseconds, more than 0. Fractions are rounded. */
    submit(board: string, value: number): Promise<ScoreResult>;
    /** The best entries (10 unless asked, at most 50) and the player's own place. */
    top(board: string, options?: { limit?: number }): Promise<LeaderboardPage>;
  };
  room: {
    join(): Promise<RoomInfo>;
    leave(): Promise<void>;
    send(value: Json, to?: string): Promise<void>;
    position(x: number, y: number, z: number): Promise<void>;
    setVoiceAudience(peers: string[]): Promise<void>;
    onMessage(fn: (message: { from: string; value: Json }) => void): () => void;
    onChange(fn: (state: RoomState) => void): () => void;
  };
  capabilities?: { invites: boolean; graphics: boolean; exitControl: boolean; scopedVoice?: boolean; voiceControls?: boolean; emotes?:boolean; stream?: boolean };
  /**
   * Streaming into a tavern hall. Only when `capabilities.stream` is true (the app can stream this
   * game); otherwise every call fails with UNAVAILABLE and no event arrives.
   */
  stream: {
    state(): Promise<StreamState>;
    /** Say which "!commands" the game answers (at most 20). Only these reach the game: show them on screen so viewers know what to type. */
    setCommands(commands: StreamCommandInfo[]): Promise<void>;
    onChange(fn: (state: StreamState) => void): () => void;
    onViewer(fn: (event: StreamViewerEvent) => void): () => void;
    onCommand(fn: (command: StreamCommand) => void): () => void;
    onGift(fn: (gift: StreamGift) => void): () => void;
  };
  launch?: { invited: boolean };
  invites: { share(mode?: 'online' | 'island'): Promise<RoomInfo> };
  graphics: { get(): Promise<Quality>; set(quality: Quality): Promise<Quality> };
  controls: { setExitAvailable(available: boolean): Promise<void>; openVoice(): Promise<void>; muteVoice(): Promise<void> };
  exit(): Promise<void>;
  close(): void;
}
export function connect(options?: { timeout?: number; window?: Window }): Promise<Wonders>;
