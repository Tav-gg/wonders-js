<p align="center">
  <img src="https://github.com/Tav-gg/wonders-js/raw/refs/heads/main/assets/banner.png" alt="Taverns Wonders SDK. Connect your game to Taverns." width="100%" />
</p>

# wonders-js

Connect an uploaded HTML game to the signed-in player's Taverns name, private cloud save, game trophies, leaderboards and nearby players. The package works with plain browser JavaScript and game engines that export to the web. It has no runtime dependencies.

## Install and bundle

Install a published version from npm.

```sh
npm install wonders-js
```

To install the current source directly from GitHub, run `npm install github:Tav-gg/wonders-js`.

Import the SDK in your game's entry point and bundle it into a local script (for example, `npx esbuild src/main.js --bundle --outfile=game.js`). Put `index.html`, the bundled script, and the assets at the root of your ZIP. All runtime assets must load from the upload. Taverns handles player sign-in.

## Set up the game in Taverns

In **Manage → Games**, choose the game's age rating and tick the features the game actually uses. The Wonders age bands are All ages, 9+, Teen 13+ and Mature 17+. Mature games belong in an adult tavern. Use **Genres** to choose up to three entries from the searchable Steam genre list, including MMO and MMORPG. A linked Studio Wonder uses its published age rating.

| Play mode | When players connect |
| --- | --- |
| **Solo** | One player. Cloud saves and trophies can still be enabled. |
| **Solo and online multiplayer** | Start solo. Call `arcade.room.join()` when the player chooses online play. |
| **Multiplayer required** | Taverns reserves the account’s online session when the player opens the game. Call `arcade.room.join()` to connect its peers. |

For either multiplayer mode, choose **2–10 players per instance**. Enable **Proximity voice** if the game supplies player positions and supports nearby chat. Taverns opens another instance when the current one fills.

## Connect and name the character

```js
import { connect } from 'wonders-js';

let arcade;
try {
  arcade = await connect();
  if (arcade.player.displayName) nameInput.value = arcade.player.displayName;
} catch (error) {
  if (error.code !== 'OUTSIDE_ARCADE') showStatus('Taverns is unavailable');
  // Use your ordinary offline character creator.
}
```

Connect once per document. Each game's player ID is stable across devices and scoped to that game. From 0.7.0, `arcade.player.avatar` and `arcade.player.banner` are the player's own pictures (`{ url, animatedUrl }`, or `null` when there is none or the profile is 18+), on the game's own address, so they load in the game and can be drawn as textures; send them to a room so everyone's name tags show faces. When a display name is available, render it with `textContent` or your engine's text renderer. Use `arcade.features.includes('saves')` to check whether the game can save. Outside Taverns, support a local session. If a connection times out inside Taverns, offer a retry before starting a fresh character.

## Persist inventory and progress

```js
const saved = await arcade.saves.load();
let revision = saved.revision;
if (saved.value) restoreInventory(saved.value);
async function checkpoint() {
  const result = await arcade.saves.write({schema: 1, inventory: inventory.toJSON()}, revision);
  revision = result.revision;
}
```

A new player starts at revision 0 with a null value. Save a JSON object up to 256 KiB. Coalesce changes, serialize writes, and await your final checkpoint before exiting. On `ARCADE_SAVE_CONFLICT`, load the winning revision and let the player recover or deliberately merge the two versions. Retrying a stale snapshot with the new revision overwrites the other device's progress. Scope local caches by `arcade.player.id`. For large worlds, keep personal inventory and progression in this slot and store bulky local terrain separately.

## Report achievements

Create a trophy for **this game** in the arcade manager. Select the game-event rule and set its key and goal. Report an occurrence when the gameplay transition happens.

```js
const { earned } = await arcade.achievements.report('first_harvest');
for (const trophy of earned) showTrophy(trophy.name);
```

The Taverns trophy case, tier and any configured badge reward update from the same award. Play-time and first-play trophies count from the player session automatically. Each report counts once toward the configured goal. Avoid generic retries after a lost response. A game-reported milestone is suitable for game trophies, not proof of an economic transaction.

## Leaderboards

A game can have up to five leaderboards. Each has a key, a name, and what it counts: **points** (a whole number) or a **time** (whole milliseconds), and whether a higher or a lower score is better. A game made in Wonders Studio gets the leaderboards its plan lists when it is published; for a game you upload, setting them up in the game manager is on its way. A lap time is usually a time where lower is better. Check `arcade.features.includes('leaderboards')` before showing leaderboard buttons.

```js
const lap = await arcade.leaderboards.submit('best_lap', lapMilliseconds);
if (lap.improved) showToast(`New best! You're #${lap.rank} of ${lap.total}`);

const { board, entries, me } = await arcade.leaderboards.top('best_lap', { limit: 10 });
drawTable(board.name, entries.map((e) => [e.rank, e.name, formatTime(e.value), e.me]));
if (me && !entries.some((e) => e.me)) drawOwnRow(me.rank, formatTime(me.value));
```

Taverns keeps each player's best score only, so send every finished run and let Taverns decide whether it beats the old one. A fraction is rounded to a whole number first. Points start at 0. A time must be more than 0 and at most 24 hours.

When the game was opened from a tavern, the score counts on that tavern's own board and on the board for everyone, and `scope` is `'tavern'`. When it was opened from Wonders Arcade it counts for everyone and `scope` is `'everyone'`. The rank and total you get back use that same scope. Players with the same score share a rank. Taverns shows your game's top scores on the game's page and in the tavern.

Each entry also has `player`: who set it, as `{ id, displayName, handle, avatar, banner }`. `avatar` and `banner` are `{ url, animatedUrl }` (or null): `url` is a still picture and `animatedUrl` is set when the player chose a moving one, so you can play it on the leaderboard and fall back to the still. `id` stays the same for that player in your game, differs in every other game, and is never their Taverns account id. A player whose profile is marked 18+ has no pictures here.

```js
for (const entry of entries) {
  const face = entry.player?.avatar;
  row(entry.rank, entry.name, face ? face.animatedUrl ?? face.url : defaultFace, entry.player?.banner?.url);
}
```

Submit at most about 30 scores a minute and read at most 20 boards a minute. Like trophies, a score comes from your game, so keep your own checks against impossible results. A score for a key with no leaderboard behind it (not set up yet, or switched off) is kept nowhere and comes back with `improved: false`, no rank and a total of 0, so a game can ship a board before it is switched on. Reading such a board is refused with `ARCADE_LEADERBOARD_UNKNOWN`, and a value out of range with `ARCADE_SCORE_VALUE`.

## Streaming to a tavern

A player can stream your game into a tavern's voice hall from Taverns on desktop. While they do, your game can hear the hall: who is watching, the chat commands viewers type, and (soon) the gifts they send. Check `arcade.capabilities?.stream` first; an app that cannot stream answers every call with `UNAVAILABLE`.

```js
if (arcade.capabilities?.stream) {
  // Only these commands reach the game. Show them on screen so viewers know what to type.
  await arcade.stream.setCommands([{ name: 'boost', description: 'Give the car a boost' }, { name: 'rain' }]);
  arcade.stream.onCommand(({ name, args, from }) => {
    if (name === 'boost') boost(Number(args[0]) || 1, from.displayName);
    if (name === 'rain') startRain(from);
  });
  arcade.stream.onViewer(({ type, viewer, viewers }) => {
    if (type === 'join') showWelcome(viewer.displayName, viewer.avatar?.url);
    setViewerCount(viewers);
  });
  arcade.stream.onChange(({ live, hall, viewers }) => setStreamBadge(live ? `Live in ${hall.name}` : null, viewers.length));
  arcade.stream.onGift(({ name, emoji, count, from }) => celebrate(`${from.displayName} sent ${count} ${emoji ?? name}`));
}
```

- `stream.state()` answers `{ live, hall, viewers, commands }`. `hall` is `{ id, name, tavernId, tavernName }` while live, else null.
- A command is a chat message that starts with `!` and one of your names: `!boost 3` arrives as `{ name: 'boost', args: ['3'], text, from, at }`. Names are 1 to 24 letters, digits, `_` or `-`, at most 20 of them. Other chat never reaches the game. Each viewer is heard at most once a second, and the game at most 20 commands a second in all.
- Viewers and the senders of commands and gifts are people, like leaderboard players: `{ id, displayName, handle, avatar, banner }`, with the same per-game `id`. Nobody the streaming player has blocked, or who blocked them, reaches the game.
- Gifts (`onGift`) are on their way: `{ id, kind, name, emoji, imageUrl, count, total, message, from, at }`, where `count` is how many were sent this time and `total` how many that viewer has sent during this stream. Listen now and the game reacts the day they arrive.

## Play together and show ping

Call join from a **Play together** button. Taverns asks permission for a direct connection, finds a compatible room with space, and creates another instance on overflow. Each join returns a room ID and a short-lived peer ID. Both peers must run the same published game version.

```js
const stopRoster = arcade.room.onChange(({peers, error}) => {
  drawRoster(peers.map(p => [p.displayName, p.pingMs == null ? 'Connecting' : p.pingMs + ' ms']));
  if (error) showStatus(error);
});
const stopMessages = arcade.room.onMessage(({from, value}) => {
  if (isValidMove(value)) moveRemoteAvatar(from, value);
});
const room = await arcade.room.join();
await arcade.room.send({type: 'move', x: 4, z: 8});
await arcade.room.send({type: 'wave'}, otherPeerId); // optional recipient
```

Use the sender ID supplied by the host, validate incoming messages, and keep avatars keyed by peer ID. Remove players when they disappear from the roster. Gameplay packets travel on WebRTC data channels between devices. A four-kilobyte packet limit, per-peer receive limit, and backpressure protect the host. Send compact movements around 10 times per second. Treat messages as transient, send an initial snapshot when a peer connects, and design your own rules for shared world state. Networks that block direct connections need relay coverage. Handle a disconnected peer without losing single-player progress.

## Custom Taverns emotes

After joining a room, check `client.capabilities.emotes` and call `client.emotes.list(query, offset)`. The returned page contains up to twelve emote IDs, names, animation flags and a `next` offset. Use `client.emotes.image(id)` to obtain an image data URL for the game frame. Send the usual Taverns emote token over room chat so each viewer resolves the image through their own host. Desktop and React Native hosts can supply `createEmoteLibrary({list,lookup,urlFor})` to the `emotes` option of `createHost`.

## Proximity voice

```js
await arcade.room.position(player.x, player.y, player.z);
```

Send positions in world units (one unit is approximately a metre) when the player moves. Voice fades with distance and reaches silence at 24 units. Both players turn on **Proximity voice** in the trusted Taverns game menu. The game receives no microphone stream. The same menu shows per-peer round-trip ping. Direct multiplayer can expose network addresses to other participants.

## Leave and close

```js
await checkpoint();
await arcade.room.leave(); // optional when exiting the whole game
stopRoster(); stopMessages();
await arcade.exit();
```

For optional multiplayer, leaving a room releases the account’s online seat and lets the player continue solo. A multiplayer-required game holds that seat until the player exits or the session expires. Exit closes the game player and returns to the arcade.

If the same account is already playing this game online on another device, Taverns offers **Keep playing there** or **Move here**. The host remembers **Don’t ask again on any device** only after the player confirms a move. The player can restore the prompt with **Ask before moving online play** in the game menu. A game can handle a declined join by keeping its solo scene open. Call `arcade.close()` to detach listeners when replacing a game scene that owns a complete SDK client. For local testing, open two separate Taverns accounts, confirm movement and ping in both directions, fill a small room, and reopen the same account on another device to check the save.

## Host controls and invitations

After `connect()`, check `client.capabilities`. Keep a working Exit button on the title screen and in the pause menu before calling `client.controls.setExitAvailable(true)`. Register again after document navigation. Call `setExitAvailable(false)` before removing the last exit. The button calls `client.exit()`.

Bind a quality selector to `await client.graphics.get()` and call `await client.graphics.set(choice)` on a player selection. Accepted choices are `auto`, `high`, `balanced` and `saver`. Auto adapts quietly while the game runs.

From a player-activated invite button, call `await client.invites.share('online')` for an online game or `await client.invites.share('island')` from the owner's solo world. Taverns asks for an optional password, then presents destinations. Only the player selects recipients and confirms a message or feed post. Invite IDs, passwords, recipient lists and account tokens are handled by Taverns. Stop displaying a repeat invite button while its first request is pending. The returned room exposes `self`, `ownerPeerId`, `kind` and `visiting`. Normal online play still uses `client.room.join()`.

When `client.launch?.invited` is true, join the invited room before restoring or creating a world. Keep the existing personal save intact when admission fails. For a visiting player, read equipment into a temporary inventory, accept the island snapshot only from `ownerPeerId`, and discard visit inventory and world state on departure. The host decides which guest changes become permanent. The API rejects visitor save writes, achievement reports and leaderboard scores during the remainder of that play session. Open a fresh player session before resuming Solo. Skyroot Isles implements the bounded snapshot transfer and role checks in its game source.

### Screen cutouts and full-screen games

The game document exposes `--wonders-safe-area-top`, `--wonders-safe-area-right`, `--wonders-safe-area-bottom`, and `--wonders-safe-area-left`. Each is the device's current inset in CSS pixels. The mobile host updates them when the player rotates or resizes. A game can use them before calling `connect()`.

Let the camera fill the viewport. Position buttons, the logo, and menus inside the safe area with a little extra room for fingers. Take the larger of the host and browser measurements for each edge. Both describe the same physical area.

```css
:root {
  --safe-left: max(env(safe-area-inset-left, 0px), var(--wonders-safe-area-left, 0px));
  --safe-right: max(env(safe-area-inset-right, 0px), var(--wonders-safe-area-right, 0px));
  --safe-top: max(env(safe-area-inset-top, 0px), var(--wonders-safe-area-top, 0px));
}
.game-toolbar {
  position: absolute;
  top: calc(var(--safe-top) + 10px);
  left: calc(var(--safe-left) + 10px);
  right: calc(var(--safe-right) + 10px);
}
```

Use `viewport-fit=cover` in the viewport meta tag for standalone mobile play. Constrain a movable joystick to its safe control panel. Use the full canvas bounds for aiming and projected world labels.

### Voice inside a shared space

When a listing enables online play and voice, check `game.capabilities.scopedVoice` and await `game.room.setVoiceAudience([])` before joining or opening an invitation. Set the audience to the peer IDs admitted to the current space on each membership change. Scoped audio is room-wide and requires both peers to include each other. An empty audience immediately disconnects audio from every peer. Leaving clears the audience. Games using proximity voice can continue reporting positions.

With `game.capabilities.voiceControls`, `game.controls.openVoice()` asks Taverns to confirm enabling the microphone. Call `game.controls.muteVoice()` to mute immediately. The trusted player owns microphone access and reports its current state through `room.onChange`. Players can listen to their shared space with their microphone muted. The microphone starts off and stops on mute, leaving the room or closing the player.

## Embedding a game

The optional `wonders-js/host` entry point provides `createHost` and `createEmoteLibrary` for applications that embed games. Pass browser messages to `host.handle()` only after checking both the active iframe's `contentWindow` and its exact origin. The embedding application owns player consent, permissions, and authenticated requests. Keep account credentials in that application. Close the host when its game unloads.

Emote images use the HTTPS origin returned by the host's `urlFor(id)`. If an older catalog uses a second trusted image service, include its HTTPS origin in `allowedImageOrigins`.
