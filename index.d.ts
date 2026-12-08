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
export interface LeaderboardEntry { rank: number; name: string; value: number; me: boolean }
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
  player: { id: string; displayName: string | null };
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
  capabilities?: { invites: boolean; graphics: boolean; exitControl: boolean; scopedVoice?: boolean; voiceControls?: boolean; emotes?:boolean };
  launch?: { invited: boolean };
  invites: { share(mode?: 'online' | 'island'): Promise<RoomInfo> };
  graphics: { get(): Promise<Quality>; set(quality: Quality): Promise<Quality> };
  controls: { setExitAvailable(available: boolean): Promise<void>; openVoice(): Promise<void>; muteVoice(): Promise<void> };
  exit(): Promise<void>;
  close(): void;
}
export function connect(options?: { timeout?: number; window?: Window }): Promise<Wonders>;
