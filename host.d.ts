import type { RoomState, Quality, EmotePage } from './index.js';
type EmoteRequest={id?:string; query?:string; offset?:number};
type EmoteHandler=(args:EmoteRequest)=>Promise<EmotePage|string>;
interface SourceEmote { id:string; name:string; isAnimated?:boolean; imageUrl?:string|null; deletedAt?:string|null }
export function createEmoteLibrary(options:{list:()=>Promise<(SourceEmote|{emojis:SourceEmote[]})[]>; lookup:(ids:string[])=>Promise<SourceEmote[]>;
  urlFor:(id:string)=>string; readImage?:(url:string)=>Promise<string>; allowedImageOrigins?:readonly string[]}):EmoteHandler;
export interface HostOptions {
  observe?(operation: string, reason?: unknown): void;
  emotes?:EmoteHandler;
  request(op: string, args: Record<string, unknown>): Promise<any>;
  post(message: unknown): void;
  status(state: RoomState): void;
  exit(): void;
  exitControl?(available: boolean): void;
  graphics?(quality?: Quality): Quality;
  invited?: boolean;
  joinInvite?(): Promise<Record<string, unknown>>;
  prepareInvite?(mode: 'island' | 'online', existing: boolean): Promise<Record<string, unknown>>;
  shareInvite?(inviteId: string): Promise<void>;
  allowOnline(): Promise<boolean>;
  connection(iceServers: any[]): any;
  microphone(): Promise<any>;
  confirmVoice?(): Promise<boolean>;
  audio(track: any): { volume(n: number): void; close(): void };
}
export function createHost(io: HostOptions): {
  handle(message: unknown): Promise<void>;
  voice(on: boolean): Promise<void>;
  suspend(): void;
  close(): void;
};
