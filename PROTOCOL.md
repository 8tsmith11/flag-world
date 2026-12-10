# Flag World protocol

All messages are JSON text frames over a single WebSocket connection to the
same host and port that serves the page (`ws://<host>:3000`). Every message has
a `type` field; the names are defined in `shared/protocol.js`.

Coordinates are in blocks. `x`, `y`, `z` for players are the center of the feet.
`yaw` is radians around +Y (0 looks toward -Z); `pitch` is radians, positive looks up.
Colors are integers `0xRRGGBB`.

## Connection flow

The server is in one of two phases (`PHASE` in `shared/protocol.js`):

1. **Lobby.** Every connection sends `hello` first. In the lobby phase the
   server adds it as a lobby member and sends everyone `lobby`. Members set
   their name, team and ready flag with `lobbyUpdate`. The first member is the
   host; if the host leaves, the next oldest member becomes host. When every
   member is ready, the host sends `startMatch`. The server generates the world
   from the seed, occupied team count and world size, sends `generation` percentage
   updates during startup, then sends each member the world (see
   [World streaming](#world-streaming)) followed by `welcome`. Clients don't
   generate the world; they fetch the chunk columns around them.
2. **Playing.** The match lasts until the server stops. A `hello` whose name
   matches a disconnected match player (ignoring case) takes over that player,
   keeping their position and inventory, and gets the world and `welcome`. Any other
   connection gets `matchInProgress` and can take over a disconnected player
   with `reclaim`.

Each occupied team owns a flag and a keep; see [Capture the flag](#capture-the-flag).

A match player who disconnects stays in the world, standing where they were
and still listed in `state`. They don't pick up items while disconnected.

Names are 1–16 characters after whitespace is collapsed and trimmed, and are
unique within the lobby (ignoring case).

## Shared shapes

**PlayerSnapshot** — a player's state at one server tick.

| Field      | Type    | Notes |
|------------|---------|-------|
| `id`       | int     | Player id |
| `team`     | int     | Team index, 0–3 (`TEAMS` in `shared/protocol.js`) |
| `type`     | string  | Entity type, `"player"` |
| `x`,`y`,`z`| number  | Position |
| `vx`,`vy`,`vz` | number | Velocity (blocks/s); needed for client reconciliation |
| `ix`,`iz` | number | Ground momentum used by predicted movement on Packed Ice and Ice |
| `kx`,`kz`  | number  | Knockback velocity (blocks/s), added to movement and decaying each tick; also needed for reconciliation |
| `yaw`,`pitch` | number | Look direction |
| `onGround` | bool    | Standing on a solid block |
| `crouching` | bool   | Crouched (drawn shorter and leaning forward); the client copies it into its physics state |
| `hp`       | number  | Health, 0..`maxHp`; armor can cause fractional damage |
| `maxHp`    | number  | 20, plus 5 for a Heart Amulet and the worn accessory's Vital modifier |
| `dead`     | bool    | Dead and waiting to respawn (or eliminated); not drawn, can't be hit, sends no inputs |
| `eliminated` | bool  | Died while flagless; out of the match for good and spectating |
| `carrying` | int \| null | Id of the flag they hold. Carriers walk at 60% speed and can't glide, fire a grappling hook or go through portals (Rift Orb or fire temple) (the client copies this into its physics state) |
| `grab`     | number  | 0..1 progress toward taking the enemy flag they're standing on, or capturing on their own pedestal; 0 when not |
| `held`     | int \| null | Item id in hand, drawn in their fist |
| `armor`    | int \| null | Worn armor item id |
| `accessory` | int \| null | Worn accessory item id; drives player visual and predicted movement |
| `springCharge` | int | Spring Boots charge in simulation ticks, 0..20 |
| `springBouncing` | bool | Whether a Spring Boots landing can continue bouncing |
| `gliding`  | bool | Glider open; also part of predicted movement state |
| `glideBlockedTicks` | int | Ticks left before a Void Eel bite permits gliding again; part of predicted movement state |
| `flying` | bool | Creative flight active; part of predicted movement state |
| `flightAllowed` | bool | Creative flight permission; part of predicted movement state |
| `draw`     | number  | How far they've drawn a bow, 0..1 (0 when not drawing); drawn as the arm raising the bow and the string pulling back. With a crossbow in hand: how far it's loaded, 1 while loaded (the bolt shows on it) |
| `slowTicks` | int    | Ticks of Ice Sword frost slow left (40 on a hit); movement is 40% slower while above 0 and frost flakes are drawn around them. Part of predicted movement state |
| `pinned` | bool | Held by an Ancient Monkey (grabbed before a throw, or in a water bubble): the shared physics doesn't move it and the server places it. Part of predicted movement state |
| `grapple`  | object \| null | While a grappling hook pulls: `{ hx, hy, hz }` where the hook caught and `{ x, y, z }` where their feet are headed; drawn as a rope to the hook. Part of predicted movement state |
| `hookCooldown` | int | Ticks until their grappling hook can fire again (60 after each shot). Part of predicted movement state |
| `moveScale` | number | Walking speed multiplier from the worn armor's Light and accessory's Fleet modifiers (1 without). Part of predicted movement state |
| `lastSeq`  | int     | Last input `seq` the server has simulated for this player |

**BlockPos** — `{ x, y, z }`, integer block coordinates inside the world.

**BlockChange** — `{ x, y, z, id, team? }`, a block that now holds block id `id`. `team` records ownership when a reinforced door changes.

Block ids are in `shared/blocks.js`. Ladders and doors carry their state in the
id, so opening a door or placing a ladder is just a `blockChange`. Facing is 0
north (-Z), 1 east (+X), 2 south (+Z), 3 west (-X).

| Ids   | Block | Encoding |
|-------|-------|----------|
| 10–13 | ladder | `10 + facing`: the side of its cell it hangs on (toward the block holding it). Not solid |
| 14–29 | door | `14 + facing + 4·open + 8·upper`: facing is the way the placer looked. Solid only when closed |
| 52 | rope | Hung by a Rope Bundle. Not solid, climbable like a ladder, breaks in one tick and drops nothing |
| 57 | scorched earth | The ground inside a dragon roost's nest; drops dirt |
| 58 | Quarry Stone | Glowing cracked stone; hardness 8, regrows stone on each open face |
| 62–77 | reinforced door | `62 + facing + 4·open + 8·upper`; hardness 5, iron texture, opens only for its placer's team |
| 78 | arrow turret | Solid base; the cell above is reserved for its rotating head |

Ids 59 and 61 are reserved after removal of Snow and fences.

Other blocks added with crafting: 30 iron ore (hardness 4), 31 sand, 32
workbench (right click: crafting screen).

Furnaces and chests have their own inventory (see `openContainer`) and a
front that faces the player who placed them. They have one id per facing
(`FACED` in `shared/blocks.js`); the first id is the item and the drop.

| Ids | Block | Facing north, east, south, west |
|-----|-------|------|
| 33, 38, 39, 40 | furnace (hardness 2) | 33, 38, 39, 40 |
| 34–37 | chest (hardness 1) | 34, 35, 36, 37 |
| 53–56 | anvil (hardness 2) | 53, 54, 55, 56. The horn is at the east end when it faces north |
| 124–127 | alloy furnace (hardness 2) | 124, 125, 126, 127 |
| 130–133 | fluid pump (hardness 3) | 130, 131, 132, 133 |

Blocks 128–129 are Bronze Pipe and Fluid Tank; 134–135 are Boiler and Crusher. Block 172 is the creative steam source (creative inventory only, no recipe): it gives unlimited steam to every pipe network touching it and counts as an endless steam store for machines that pay up front (the drawbridge).
Connected tanks share a frame and expose glass only on their outside faces;
their fluid surface joins across blocks. Pipes, the Fluid Pump, Boiler and
Crusher have distinct block and held-item models. Pumps output through any
connected side; crushers accept steam through any connected side. Each pipe side
that touches a machine is its own connection: automatic by default, and
switchable to input or output at the pipe.
Blocks 136–139 are lava source and three flowing strengths. Blocks 140–146 are
Basalt, Ash, Magma Block, Snow Block, Packed Ice, Ice and Cobble. Blocks
147–150 are Basalt Bricks, Chiseled Basalt, Fire Portal and Obsidian. Item 320
is a Lava Bucket; it places lava source 136. Historic and reserved IDs remain intact.

Block 122 is copper ore and 123 is tin ore (both hardness 3). Team islands
contain common copper and rare tin, with no iron. Tiny island stone contains
mostly tin, a decent amount of iron and some copper. The central island is
mostly iron, with some copper and tin. The weights and assigned ids are in `METALS` in `shared/config.js`.

**ItemStack** — `{ item, count, mods? }`. `mods`, only on weapons, tools,
armor and accessories, is at most one modifier `[{ id, value }]` (see
**Modifiers** below); a stack with `mods` is one item instance and never
merges with another. Item ids (`shared/items.js`,
`shared/itemIds.js`): 0–255 are the blocks (placed as that block); 256 and up
are other items: `256` wood hammer, `257` ladder, `258` door, `259` iron ingot,
`260` stone hammer, `261` iron hammer, `262`–`264` wood / stone / iron sword,
`265` bow, `266` leather, `267` raw beef, `268` empty bucket, `269` water
bucket, `270` cooked beef, `271` leather armor, `272` iron armor, `273`
glider, `274` sapling (the item; it places block `48`, the planted sapling).
`275` is loot-only golden beef (stack size 4). Block ids `49`–`51` are stone
bricks, mossy stone bricks, and cracked stone bricks. All three require an
iron hammer to break. One stone crafts into one stone brick. `276`–`280`
are loot-only Wind Boots, Spring Boots, Heart Amulet, Mending Charm and Ember
Heart; `281` is a loot-only Rift Orb (stack size 4). `282`–`286` are
loot-only Wind Axe, Ice Sword, crossbow, Rope Bundle (stack size 8) and
grappling hook. `287` Dragon Scale (dropped by dragons), `288` Silk (dropped by
Crawlers, no use yet) and `289` Dragonscale Armor. Block `53` (anvil) is also
its item.
Items 311–315 are copper ingot, tin ingot, bronze ingot, bronze hammer and
bronze armor. Bronze hammer strength is 4, between stone (3) and iron (5);
bronze armor gives 5 armor points. Both accept their normal modifier pools.
Items 316–318 are Iron Dust, Copper Dust and Tin Dust. Item 319 is the Bronze
Sword (5 damage, 2 bronze ingots and 1 wood at a workbench); it takes melee
modifiers. Item 320 is a Lava Bucket. Item 321 is the Ancient Fire Monkey spawn
egg. Items 322–323 are the loot-only Dragon Crown (+5 maximum HP and immunity
to fire damage) and Dragon Heart (reserved material, no current use).
`290` is reserved after removal of the Flight Orb. `291`–`294` are Cow,
Dragon, Crawler and Void Eel spawn eggs; `295`–`299` and `301`–`304` are unused.
Active egg definitions live in `shared/mobEggs.js`. All egg types are
creative-only to obtain, but anyone holding one can use it. Grass and dirt
both drop dirt. Historic and reserved block IDs remain assigned or reserved.
Buckets, armor, accessories, gliders, hammers, swords, bows, crossbows, Wind
Axes and grappling hooks have stack size 1;
ordinary items stack to 64. What held tools do is in `shared/tools.js`.

**InventoryState** — `{ slots, cursor, armor, accessory }`: `slots` is 36 × (ItemStack \| null).
Slots 0–8 are the hotbar and 9–35 the main grid. `cursor` is the ItemStack
held on the mouse in the inventory screen, or `null`. `armor` is one worn
armor stack or `null`. `accessory` is one worn accessory stack or `null`.

**ItemSnapshot** — a dropped item's position at one server tick.

| Field      | Type   | Notes |
|------------|--------|-------|
| `id`       | int    | Entity id (shared id space with players) |
| `type`     | string | `"item"` |
| `x`,`y`,`z`| number | Bottom center of the item's cube |

**ItemInfo** — ItemSnapshot plus:

| Field  | Type | Notes |
|--------|------|-------|
| `item` | int  | Item id, which picks the cube's color |

**ArrowSnapshot** — an arrow's (or crossbow bolt's) state at one server tick. Sent in `entitySpawn`
(as its info), then in `state` on every tick it flies and once as it sticks.
Clients interpolate it and point the model along the velocity.

| Field      | Type   | Notes |
|------------|--------|-------|
| `id`       | int    | Entity id |
| `type`     | string | `"arrow"` |
| `x`,`y`,`z`| number | Position |
| `vx`,`vy`,`vz` | number | Velocity (blocks/s) |

**CowSnapshot** — a cow at one server tick. Sent in `entitySpawn` / `welcome`,
then as changed snapshots at the viewer's distance cadence (`u`).

| Field      | Type   | Notes |
|------------|--------|-------|
| `id`       | int    | Entity id |
| `type`     | string | `"cow"` |
| `x`,`y`,`z`| number | Feet position |
| `yaw`      | number | Facing (0 looks toward -Z, like players) |
| `love`     | bool?  | Present (true) while fed and in love; clients draw rising hearts |

**CrawlerSnapshot** — a Crawler. Sent in `entitySpawn` / `welcome`, then in
`state` as changed snapshots at the viewer's distance cadence (`u`).

| Field | Type | Notes |
|-------|------|-------|
| `id` | int | Entity id |
| `type` | string | `"crawler"` |
| `name` | string | `"Crawler"`, used in the event feed |
| `x`,`y`,`z` | number | Feet position (box 0.9 wide, 0.6 tall) |
| `yaw` | number | Facing (0 looks toward -Z) |
| `climbing` | bool | Climbing a wall (drawn tipped up it) |

**VoidEelSnapshot** — a Void Eel's head. Sent in `welcome` and as changed
`state` snapshots at distance cadence. Clients draw its body trailing along the path the head swam.

| Field | Type | Notes |
|-------|------|-------|
| `id` | int | Entity id |
| `type` | string | `"voidEel"` |
| `name` | string | `"Void Eel"` |
| `x`,`y`,`z` | number | Bottom of the head's box (1.2 wide, 0.8 tall) |
| `yaw`,`pitch` | number | Heading and climb angle |
| `coiling`,`lunging` | bool | One-second bite warning and fast strike animation |
| `night` | bool | Faint night glow |
| `tail` | `{x,y,z}` | Tail-tip weak point; melee and projectiles deal double damage there |

**NpcSnapshot** — a Wise, Ancient or working monkey (kinds in `shared/npcs.js`).
Sent in `welcome` (they exist from match start), then as changed `state`
snapshots at distance cadence.

| Field | Type | Notes |
|-------|------|-------|
| `id` | int | Entity id |
| `type` | string | `"npc"` |
| `npc` | string | `"wiseMonkey"`, `"workMonkey"`, `"ancientWaterMonkey"`, `"ancientLightningMonkey"` or `"ancientFireMonkey"` |
| `name` | string | `"Ancient Wise Blue Monkey"`, `"Ancient Water Monkey"`, ... |
| `team` | int \| null | A Wise or tamed working monkey's team (`TEAMS` index; its fur color), else `null` |
| `x`,`y`,`z` | number | Feet (seat) position; box from `NPC_DEFS[npc].box` |
| `yaw` | number | Body facing (0 looks toward -Z) |
| `pose` | string | `"sit"`, `"stand"` (chest beat), `"walk"`, `"look"`, or worker `"ready"`, `"crouch"`, `"jump"`; a fighting Ancient Monkey also `"fly"`, `"swipe"`, `"grab"`, `"hold"`, `"cast"`, `"slam"`, `"breath"`, and `"kneel"` when beaten |
| `ancient` | object? | Ancient Monkeys only: `{status ("seated"/"dueling"/"kneeling"/"claimed"), team, hidden (mid-teleport: don't draw it), flying, mist (the real Ice Monkey while its illusions are about), hp, maxHp}`; an ice illusion is `{status: "illusion"}` |
| `look` | number | Head turn toward the nearest player, relative to `yaw` (radians) |

**GrenadeSnapshot** — a thrown grenade (entity type `"grenade"`): `{id, type,
item, x, y, z, vx, vy, vz, fuse}`, `fuse` the ticks left before it goes off.
Sent in `entitySpawn`, then in every `state` tick to every player (grenades
are few and short-lived) until it explodes (`entityDespawn`, then an
`explosion`) or falls into the void.

**LitBarrelSnapshot** — a lit explosive barrel (entity type `"litBarrel"`,
like primed TNT): `{id, type, x, y, z, vx, vy, vz, fuse}`, its bottom center,
velocity and ticks left. Sent like grenades (`entitySpawn`, every `state`
tick, `entityDespawn` then `explosion`).

**RiftOrbSnapshot** — a thrown Rift Orb in flight. Sent in `entitySpawn` and
each `state` tick until it lands or falls into the void.

| Field | Type | Notes |
|-------|------|-------|
| `id` | int | Entity id |
| `type` | string | `"riftOrb"` |
| `item` | int | `ITEM.RIFT_ORB` |
| `x`,`y`,`z` | number | Orb position |
| `vx`,`vy`,`vz` | number | Velocity |

**DragonSnapshot** — a flying or walking dragon. Sent in `welcome` at match
start or on reclaim, and in every `state` tick so its movement and fire animate
promptly for every player.

| Field | Type | Notes |
|-------|------|-------|
| `id` | int | Entity id |
| `type` | string | `"dragon"` |
| `name` | string | `"Dragon"`, used in the event feed |
| `x`,`y`,`z` | number | Base position |
| `yaw`,`pitch` | number | Facing and climb angle |
| `hp` | number | Health, 0..120 (`DRAGON_HP`) |
| `breathing` | bool | Fire cone is active |
| `walking` | bool | On the ground with folded wings and walking legs |
| `aimYaw`,`aimPitch` | number | Fire aim angles toward the target's collision-box center, relative to body yaw and world horizontal |
| `swoop` | 1 \| 2, optional | A swoop: 1 while rising with a roar (the telegraph), 2 while diving. Absent otherwise |
| `attack` | `"bite"` \| `"tail"`, optional | A bite or tail whip winding up on the ground; it strikes the tick the field disappears |

**PlayerInfo** — PlayerSnapshot plus:

| Field   | Type   | Notes |
|---------|--------|-------|
| `name`  | string | Player name |
| `color` | int    | Player color |
| `team`  | int    | Team index |

**LobbyMember** — `{ id, name, color, team, ready }`.

**FlagState** — a flag at one server tick. Its id is the first member's player id on that team.

| Field       | Type        | Notes |
|-------------|-------------|-------|
| `id`        | int         | Team flag id |
| `state`     | string      | `"home"`, `"carried"`, `"dropped"` or `"captured"` (`FLAG_STATE`) |
| `carrierId` | int \| null | Player carrying it |
| `x`,`y`,`z` | number      | Base of the pole: the pedestal when home, the carrier's feet when carried |

**FlagInfo** — FlagState plus:

| Field   | Type        | Notes |
|---------|-------------|-------|
| `color` | int         | Owner's color |
| `team`  | int         | Owning team index |
| `home`  | `{x, y, z}` | On top of the pedestal in the middle of the team's keep |

## World streaming

The server owns the only full copy of the world (`server/worldStream.js`;
formats in `shared/worldStream.js`, packing in `shared/pack.js`). Before each
`welcome` (match start, reconnect, reclaim) it sends three **binary** frames,
in order with the JSON messages. A binary frame's first byte is its kind
(`FRAME` in `shared/worldStream.js`, re-exported by `shared/protocol.js`);
the rest is the payload:

| Kind | Name | Payload |
|------|------|---------|
| 1 | `WORLD_INFO` | zlib deflate of `pack(worldMeta(world))`: everything generation made except chunks (size, islands, keeps, structures, core, spawns, ...), packed once right after generation |
| 4 | `RAYS` | zlib deflate of `pack(rows)`: for every horizontal row of blocks along x (`rows.x`, index `z + sizeZ * (y - minY)`) and along z (`rows.z`, index `x + sizeX * (y - minY)`), the first and last light-opaque cell inside the world bounds as an Int16 pair (`RAY_NONE` when the row has none). Lighting uses it for sky and void light along rows the client doesn't hold. Kept exact on the server as blocks change; a client widens its copy when blocks are placed |
| 3 | `LOD` | zlib deflate of a u32 column count, u8 format (`2`), then per column i32 `cx`, i32 `cz` and 16 cells (4×4 blocks each, x fastest). Each cell has a u8 run count and its runs, then a u8 feature count and its features. After the cells, a u16 precise-span count and its spans complete the column. The initial table is also the column index. Updates normally go out every 500 ms. Bulk edits are spread over multiple server ticks. |
| 2 | `COLUMNS` | Not compressed: u16 count, then per column i32 `cx`, i32 `cz`, u16 chunk count, and per chunk i16 `cy`, u16 run count, runs of u8 block id and u16 length covering the chunk's 4096 blocks (index `x + 16 * (z + 16 * y)`). Missing chunks are all air |

Each LOD run holds i16 `y0` and `y1` (inclusive block heights), then seven
bytes for the top block ID, alternate top ID, alternate weight (0–255), side
block ID, underside block ID, open-sky fraction (0–255), and maximum exposed
emission (voxel light levels). Each feature and precise span stores a packed local position (x
in the low four bits and z in the high four), i16 `y0`, i16 `y1` and a block
ID. All multibyte values are little-endian. The client uses its atlas to
colour the faces. Precise spans preserve walls and roof planes for exposed
construction materials and edited solid blocks. The client merges adjacent
coplanar faces within each chunk. Ground, trunk and canopy runs carry their
own materials and heights in the same format.

`COLUMNS` answers `chunkRequest`. The client fetches nearby columns first and
prefetches in the direction of the camera and its motion. A duel offer also
prefetches the destination platform through `chunkRequest`. A worker lights
and meshes a chunk when the two-column halo is available. The client drops
far columns. Later `blockChange`s apply in order on top of the current blocks.

## Client → server

### `chunkRequest`

`{ type: "chunkRequest", columns: [cx, cz, cx, cz, ...] }`: send these chunk
columns (up to 32 per request) as a `COLUMNS` frame. Only match players
(not lobby or match-in-progress spectators) are answered.

### `hello`

Must be the first message on a connection. Later ones are ignored.

| Field  | Type   | Notes |
|--------|--------|-------|
| `name` | string | Name to use. Clients send the last name they used (kept in `localStorage`), or `""`. In the lobby, a blank or taken name gets a default `Player N`. During a match, it reclaims the disconnected player with this name, if there is one |

### `lobbyUpdate`

Lobby only. Any subset of the fields. The server answers with `lobby` to
everyone (also when a name is rejected, so the sender's field resets).

| Field   | Type   | Notes |
|---------|--------|-------|
| `name`  | string | New name; `error` if blank or taken |
| `team`  | int    | Team index 0–3. Each team holds at most four players; changing team clears every ready flag. The player color comes from the team |
| `ready` | bool   | Ready flag |
| `worldSize` | string | Host only: `"small"`, `"medium"` or `"large"` (keys of `WORLD_SIZES`); others ignored |
| `core` | string | Host only: the central core, `"random"` (the seed picks; default) or a core id from `shared/cores/index.js` (`voidPit`, `volcano`, `abyssalSea`, `greatTree`, `crystalCrater`); others ignored |

### `startMatch`

Host only, lobby only. Gets `error` if not every member is ready. At least one
occupied team is required.

| Field  | Type   | Notes |
|--------|--------|-------|
| `seed` | string | Up to 64 chars. Blank = random, a whole number = that seed (mod 2³²), other text is hashed (`parseSeed`) |
| `save` | string? | A save file name from `lobby.saves`: continue that match instead (its seed, size and teams; `seed` and the world size are ignored). `error` if it can't be read |

### Saves

The server autosaves the match every 3 minutes (`SAVES` in
`shared/config.js`) and when it stops (Ctrl+C), to `saves/<match>.json`
next to `server.js` (one file per match, overwritten; `server/save.js`).
A save holds the seed, size and teams, block edits, containers, pipes,
tanks, turrets, players (position, HP, inventory, elimination), flags,
working monkeys (config, inventory, gear), NPCs, cows, dragons, Crawlers,
Void Eels, dropped items, the clock, the goblins' lost King/Totem, goblin
construction progress (breach, finished build entries, active areas, shaft
relocation, Castle, skipped pieces, completion) and every living village
goblin in its slot. Only arrows in flight aren't kept; a carried flag is
dropped where its carrier was.

Loading: saved players start disconnected and are reclaimed by name (the
usual match-in-progress flow). Lobby members whose name matches a saved
player take it over at once; others join their lobby team if it's in the
match, else get the match-in-progress screen. Dead players come back alive at
their keep; eliminated players stay eliminated.

### `respawn`

Match players only. Respawns in your own keep with full HP if you are dead,
not eliminated, and at least 3 s have passed since you died; otherwise ignored. The result
shows up in `state` as `dead: false` at the new position.

_(no fields)_

### `inventoryClick`

A click on a slot in the inventory screen, or in the container you have open.
The server moves stacks between the slot and your cursor; the result comes back
as `inventory` (and `container`, to everyone viewing it). Invalid clicks are
ignored. Clicks are handled one at a time on the server, and each player has
their own cursor, so two players can't take the same items: the first click
gets the stack and the second finds the slot empty.

| Field    | Type   | Notes |
|----------|--------|-------|
| `outside` | bool? | true: a click outside the inventory panel. It throws the cursor stack the way you look: all of it for `"left"`, one for `"right"` (`slot` is ignored but must be an integer) |
| `container` | bool? | true: a slot of the container you opened (it must still exist and be in reach). Otherwise your inventory |
| `armor` | bool? | true: the single armor slot. It accepts only armor; shift-click removes worn armor to inventory |
| `accessory` | bool? | true: the single accessory slot. It accepts only accessories; shift-click removes it to inventory |
| `slot`   | int    | Your inventory: 0..35. Chest: 0..26. Furnace: 0 input (smeltables only), 1 fuel (fuels only), 2 output (take only). Alloy furnace: 0–1 copper/tin inputs, 2 fuel, 3 output (take only). Tank: no slots. Boiler: 0 fuel. Crusher: 0 input, 1 output (take only). Anvil: 0 (weapons, tools, armor and accessories only) |
| `shift`  | bool?  | Shift-click: move the whole stack across instead, as much as fits. Container slot → your inventory. Inventory slot → the open container (machines route ingredients and fuel to their allowed slots). With no container open, armor equips if the slot is free; otherwise hotbar ↔ main grid. `button` is ignored |
| `button` | string | `"left"`: pick up the whole stack, or put the cursor down (merging into the same item up to its max, or swapping with a different one). `"right"`: pick up half (rounded up), or put one item from the cursor down |

### `inventoryClose`

The inventory, workbench or container screen was closed. The cursor stack
goes back into the slots; whatever doesn't fit drops at your feet. Also stops
`container` updates. _(no fields)_

### `openContainer`

Right click on a chest, furnace, alloy furnace, tank, boiler, crusher or anvil
within reach: the server starts sending you
its state (`container`) until you close the screen, walk out of reach, or it's
broken (`containerClose`). Anyone can open any container, and any number of
players can have the same one open.
Crouch and right click while holding a placeable block to place it against an
interactable block instead of opening or toggling that block.

| Field | Type | Notes |
|-------|------|-------|
| `x`,`y`,`z` | int | The container block |

### `anvilReroll`

The Reroll button at an anvil you have open (`openContainer`, in reach). If
its slot holds a weapon, tool, armor or accessory and your slots hold 2 iron
ingots, the server takes the ingots and replaces the item's modifiers with a
fresh roll of one fixed-value modifier, including on items that had
none. The results arrive as `container` and `inventory`. Otherwise ignored.

| Field | Type | Notes |
|-------|------|-------|
| `x`,`y`,`z` | int | The anvil block |

### `craft`

Crafts a recipe from `shared/recipes.js` if your slots hold its inputs and the
output fits (checked on a copy, so a full inventory refuses rather than losing
items). Inputs come out of the main grid before the hotbar.

| Field    | Type   | Notes |
|----------|--------|-------|
| `recipe` | string | Recipe `id` from `shared/recipes.js` |
| `at`     | BlockPos? | A workbench in reach. Required for recipes with `station: "workbench"`; ignored otherwise |
| `shift`  | bool? | For a creative recipe, grants one full stack (the item's `maxStack`); ignored for ordinary recipes |

Recipes with `station: null` (planks, ladder, workbench) work anywhere; the
rest only at a workbench. New recipes include an empty bucket (1 copper ingot),
leather armor (3 leather), iron armor (10 iron ingots), a glider
(3 leather and 2 wood), an anvil (6 iron ingots) and Dragonscale Armor (8
Dragon Scales). Crafted items have no modifiers. Furnaces smelt raw beef into cooked beef in 5 s.
Furnaces also smelt copper and tin ores into their ingots. A workbench crafts
an alloy furnace from a furnace and 4 copper ingots, a bronze hammer from 3
bronze ingots and 2 wood, bronze armor from 10 bronze ingots, and a bronze
sword from 2 bronze ingots and 1 wood. The alloy
furnace combines 3 copper and 1 tin ingot in either input order into 4 bronze
ingots in 5 s, using the furnace fuel rules.
Further workbench recipes: 1 Bronze Ingot → 4 Bronze Pipes; Fluid Tank from 4
Bronze Ingots and 4 Glass; Fluid Pump from 3 Bronze Ingots and 1 pipe; Boiler
from 1 Furnace and 4 Bronze Ingots; Crusher from 4 Bronze Ingots, 2 Stone and
1 pipe. The catalogue calls the pump recipe `fluid_pump`; the old
`water_pump` recipe id remains accepted. Crusher recipes are Stone → Sand and each iron/copper/tin ore → 2
matching Dust. A furnace smelts each Dust into one matching ingot.
While creative mode is enabled, `creative:<itemId>` recipes provide every
canonical block and non-block item for free, without a station or
modifiers. Shift-clicking a creative recipe grants a full stack. The same output-name search bar filters this catalogue. The server
rejects those recipe ids for other players.
Normal inventory and workbench crafting screens show recipes once anyone on
the player's team has held at least one ingredient. Search filters these by
output name. Recipes still require all ingredients in the player's own
inventory to craft; unavailable recipes are greyed out and show have / need
for each ingredient. Creative crafting keeps its full catalogue.

### `saveGame`

Match players, `{}`. Writes the match's save file now (at most once per 2 s);
everyone gets an `announce` saying who saved, or that saving failed. The
pause screen's **Save now** button sends it.

### `creativeToggle`

No fields. Only a connection from localhost that has joined the lobby or a
match may toggle its own creative mode. Other requests are silently ignored.
The server responds only to that connection with `creative`.

### `creativeAction`

`{action, value?}` from the local creative host during a match. Accepted actions are
`"setDay"` (noon), `"setNight"` (midnight), `"toggleFreezeTime"`, `"toggleImmortal"`,
`"toggleFlight"`, `"toggleInvisible"`, `"toggleBreakAny"`, `"toggleInfinite"` (infinite items), `"setSpeed"`,
`"pickBlock"`, `"maxGoblinFortress"` and `"captureLobby"`.
`toggleFreezeTime` holds the one world clock for the whole match (sky, night
behaviour, the Sky Merchant's arrival window and day count) or lets it carry on
from where it was held; `setDay`/`setNight` while frozen move the held time.
`pickBlock` (creative middle click) has `value: {item, slot}`: an item the
creative inventory offers (the targeted block's item, `itemForBlock`) and a
hotbar slot. Unless that slot already holds it, the item is swapped in from the
rest of the inventory, or a full stack of it replaces the slot. (The client
just selects the slot itself when the hotbar already has the item.)
`setSpeed` requires a finite numeric `value`, rounded to 0.25 steps and clamped
to 0.25–4× for walking and flight while creative is active. `toggleBreakAny`
allows eligible non-liquid blocks to break in one input tick without a tool.
`toggleFlight` changes permission to double-tap jump to fly. Revoking permission ends active flight. Invisibility is a server player
flag consumed by mob and turret targeting.
The server replies with `creative`; time changes also broadcast `dayTime`.
Immortality prevents damage and returns a player who falls into the void to
their keep.

### `talk`

Right click on an NPC. The server answers with `speak`, to this player only,
if the NPC is alive and within 6 blocks of the eyes (`NPC.talkReach`), at most
once per `NPC.talkCooldown` for Wise/Ancient NPC dialogue. Worker screens
can be reopened immediately.
Right click on a cow while holding wheat also sends `talk` with the cow's
id: the server feeds it (see **Farming**).
For a working monkey this opens a private `monkey` taming or configuration
view instead of ordinary dialogue. Wild monkeys are brown; taming assigns
the winning player's team and changes their fur to that team's color.

| Field | Type | Notes |
|-------|------|-------|
| `id` | int | NPC entity id |

### `monkeyAction`

Match players only, `{id, action, session?, value?, config?, revision?, grid?, slot?, button?, shift?}`.
The server validates the live monkey, player, session, distance and team.
Taming starts through `talk` within 6 blocks; an open session or configuration
can continue within 32 blocks. Sessions expire after 60 seconds.

| Action | Fields | Behavior |
|--------|--------|----------|
| `card` | `session`, integer `value` 0–11 | Reveal a card; matching all six pairs wins |
| `cup` | `session`, integer `value` 0–2 | Choose the final cup position after the watch timer |
| `retry` | — | Start another random game on a wild monkey |
| `configure` | `config`, `revision` | Owning team only; reject stale settings rather than overwrite a teammate |
| `inventory` | `grid:"player"\|"monkey"\|"gear"`, integer `slot`, `button:"left"\|"right"`, optional `shift` | Owning team with this monkey open only; normal cursor clicks, half stacks/right-click singles, or shift transfers between the player and the monkey. `gear` slot 0 is the tool slot (tools, plus buckets for Operators), slot 1 the armor slot (armor only); shift from the player puts a tool or armor in its empty gear slot, else the inventory |
| `teleportHome` | — | Owning team only; move the monkey to a clear space beside the team's keep |
| `close` | — | Close this player's view/session |

Simon Says runs in the world: the monkey demonstrates actual jumps and crouch
poses through NPC snapshots. After the watch timer, the server counts rising
edges of ordinary `input.jump` (successful grounded jumps) and `input.crouch`.
Holding a key counts once; `monkeyAction` cannot submit Simon answers. Its
sequence remains server-only. Memory and cup shuffle stay in the GUI; cups
have identical, unlabeled appearances.

The filter slots copy the type of the player's cursor stack into the local
configuration draft and automatically send `configure`. They never transfer or
consume that stack. Closing configuration stows the player's cursor as for
other inventory screens.

`config` is `{role, sources, dests, sites, blocks, cornerA, cornerB, home,
quarry, radius, filter, waypoints, post, collect, surplus, destSlots,
destFilters, fishSpot, castDir, targets, deposit, supply, herdSize, build}`
(`defaultMonkeyConfig` in `shared/monkeys.js`; fields added later default when
a saved configuration lacks them).
Roles: `idle`, `courier`, `collector`, `lumberjack`, `quarry`, `farmer`,
`fisherman`, `operator`, `rancher`, `builder`, `guard`, `lookout`. The old
`craftsman` role was replaced by the Steam Assembler: a saved (or sent)
`craftsman` configuration loads as `idle`, and its `workbench`/`recipe` fields
are ignored. `waypoints` is a BlockPos list (up to 8, a guard's patrol
points); `post` (lookout) is BlockPos or null; `targets` (operator) is a
BlockPos list up to 16; `deposit` (operator, rancher; optional) and `supply`
(rancher's wheat, builder's materials) are BlockPos or null; `herdSize`
(rancher) is 1–16, default 4; `bench` (builder) is the BlockPos of the
Blueprint Workbench whose job it builds, or null (the Blueprint and its
placement live in the workbench; a saved builder from before workbench jobs
loads with `bench: null` and its old `build` placement dropped). Any number
of builders may share one workbench.
`collect` (default true) is whether a lumberjack, quarry, farmer or fisherman
keeps what it gathers (a fisherman with it off leaves each catch at its feet
for a collector); `surplus` (`"discard"`, the default, or `"deliver"`;
shown as Saplings for a lumberjack and Seeds for a farmer) is what happens to
saplings or seeds beyond the few it keeps to replant (2 saplings, 16 seeds per
crop): deleted as it gathers them, or delivered; `destSlots` maps a
destination's `"x,y,z"` to `"input"` or `"fuel"` for furnaces and alloy
furnaces (anything else, or `"auto"`, is dropped); `destFilters` maps a
destination's `"x,y,z"` to up to 3 item ids: a courier or collector takes an
item to the destinations listing it, otherwise to those with no list, and
leaves in its sources (or on the ground) anything it has nowhere to put. Baby monkeys accept `configure` only for the `idle` role (with its home).
Lists are BlockPos arrays: `sources` and `dests` up to 8, `sites` up to 16
(a grass/dirt selection becomes the cell above it), `blocks` up to 64.
`cornerA`, `cornerB` and `home` are BlockPos or null. `quarry` is
`{shape:"box"|"circle"|"blocks", axis:"down"|"north"|"south"|"east"|"west",
depth 1–64, radius 1–12, returnAt 1–576}`. `radius` (1–24) is the collector's
range around its first destination. Filter is
`{mode:"whitelist"|"blacklist", items: ItemId[]}`, up to 128 registered items.
A farm area is under 48 blocks on each side. Settings changes keep inventory
items and gear; any change drops the current task.

Work (`server/monkeyWorkers.js`): every working role delivers to `dests` in
turn (round robin), skipping full ones; a destination that isn't a container
gets items dropped on top. A monkey delivers once it carries its threshold
(courier, collector and fisherman: anything, so a fisherman carries each
catch to its destinations before casting again; quarry: `returnAt`; others: 16), when its
inventory is full, or when it has nothing else to do. With nothing to do it
waits (at `home` if set) and only rechecks from afar, so it never walks back
and forth. It paths with wall climbing (up to 16 blocks, straight up or down;
pose `climb`) and works from any spot within 4.5 blocks of a block (pose
`work`). Breaking needs the tool slot's strength and takes the block's
break time at its speed, exactly like a player (bare hands without one);
drops go into its inventory.

- Courier: takes filtered items from `sources` in turn (furnace, alloy furnace
  and crusher output only; nothing from boilers or tanks) and delivers them.
  Fuel goes into furnace and boiler fuel slots before inputs.
- Collector: picks up filtered drops within `radius` of the first destination,
  except the pile on that destination.
- Lumberjack: chops the whole tree on a site (connected logs and branches up
  to 8 blocks from the trunk, once leaves crown it), leaving the leaves to
  decay normally; replants a sapling (keeping two back from deliveries,
  gathering fallen ones near its sites, or fetching one from a destination).
- Quarry: digs `quarryCells(config)` layer by layer along `axis` (a side
  axis turns the shape on its side and tunnels from `cornerA`); a circle is
  centered on `cornerA`. It skips air, liquids, containers, doors, ladders,
  rope, blocks under a destination, blocks too hard for its tool, any block
  with nothing solid below it all the way down (digging it would open the
  void), and any block another monkey stands on or is below (within 8
  blocks). The area is split into lots (`quarryLots`): world-aligned 4x4
  squares across the dig face, one block deep (single-block mode: a lot per
  block). A lot opens once the lot above it is dug out or holds nothing any
  of the team's working quarry monkeys can break. Each monkey claims a lot
  for 10 s at a time, renewed while it digs there, reserving the cells its
  tool can break; the team's other quarry monkeys leave those alone (a
  stronger tool may take what's left). It picks the nearest open lot, earlier
  layers first, away from others' claims, preferring blocks only it can
  break and its own last lot (tuning `MONKEY_WORK.quarryLot`). A claim ends
  when the lease runs out, when it drops its task, and on a config, tool,
  role or team change or its death; claims aren't saved. With nothing to
  dig it looks again: regions of up to 64 cells (and single-block mode)
  every 0.5 s, larger ones up to every 10 s, so regrowing quarry stone or
  placed blocks are dug again.
- Farmer: in the box between its corners (one block deeper, two higher)
  harvests ripe crops on farmland and replants the crop kind it last saw on
  each plot, keeping 16 seeds per crop back from deliveries. It never tills.

- Operator (`server/monkeyAutomation.js`): walks `targets` in order, round
  and round, right clicking each with its tool slot item and pausing 1 s:
  bare hands open/close doors (never on someone), flip levers, press
  buttons, toggle its team's drawbridges and harvest ripe crops; a lighter
  lights explosive barrels; a hoe tills grass or dirt; an empty bucket
  scoops a water or lava source; a full bucket pours on top of the target.
  Any other tool: status `Can't operate…`. What it gains goes to `deposit`
  (else onto the ground there).
- Rancher: counts grown cows and calves inside the pen (`penBox`: between
  the corners, up to 3 above). Grown + calves + pairs in love below
  `herdSize`: it feeds wheat (from `supply`, else `deposit`) to breedable
  grown cows; grown cows above `herdSize`: it kills the oldest (`born`) with
  its tool's melee damage (bare hands 2), keeping the drops for `deposit`.
  It never targets calves. A count has to hold for 3 thinks before it acts.
- Builder: builds the confirmed job of the workbench at `bench` (its own
  team's). The builders of one job share it in lots (`server/workLots.js`,
  like the quarry's): world-aligned `BLUEPRINT.lot` x `lot` (4 x 4) columns
  one block tall. Each column of lots goes bottom-up: only its lowest lot
  with work some builder of the job can do is open. A builder claims the
  open lot that scores best (the quarry's score), reserving only the cells
  it can do itself: breaking what doesn't belong (with a hammer and the
  blueprint's `clear`), placing what it carries or its own `supply` holds.
  In its lot it breaks first, then places through `Game.placeBuilt`
  (containers, teams, both door halves), fetching from `supply` only what
  the lot needs. A claim ends like a quarry claim (lease, task, death, role,
  team, tool) and when the builder's `bench` changes. A Blueprint in its
  own inventory does nothing. With nothing it can do it waits at home; the
  job's lots are rechecked every `BLUEPRINT.recheckSeconds` (5 s), which
  repairs finished parts. Blocks it breaks go back to `supply`. Configure views of a builder carry `blueprint: {id,
  name, tip, size, clear, blocks, canClear, job, problem}` from its
  workbench (`problem`: why it isn't building, e.g. not confirmed), or just
  `{problem}` without one, for the panel and the client's ghost blocks; they
  are sent again whenever the workbench changes.
- Monkey Signal: a monkey whose `home` block (or the cell above it) touches
  a Monkey Signal only works while one of them is powered. Switched off, it
  starts no new unit of work but finishes the one it's on, delivering what
  it carries, then walks home and sits (status `Switched off`). A unit is: a
  courier's fetch and delivery; a collector's load (it picks up nothing
  more); a lumberjack's tree (felled, replanted, wood delivered); a quarry
  monkey's lot; a farmer's crops that were ripe when it was switched off; a
  fisherman's cast (it waits for the bite); the rest of an operator's lap of
  targets; a rancher's feeding pair or cull; a builder's supply trip (it
  places all it fetched). A pulse that comes and goes between two of its
  thinks still lets one unit start. A guard still fights whoever hurts it or
  comes within 4 blocks in sight; guards and lookouts have no rounds.
- Guard (`server/monkeyGuard.js`): walks `waypoints` in order, looping (one
  point: stays there). Fights whatever `server/hostility.js` calls hostile to
  its team (enemy players and tamed monkeys, goblins, Crawlers, Void Eels,
  dragons) that it can see within 14 blocks, no farther than 18 blocks from
  its route (it also turns on whoever hurts it). A bow or crossbow in its tool
  slot shoots arrows (draw time, cooldown, 22-block range, a clear arc, the
  normal arrow entity; arrows are unlimited, as for players); anything else
  fights in melee with the item's weapon stats. It gives up when the target
  leaves that band, dies or is out of sight for 3 s, and returns.
- Lookout: stands on `post` and reports enemy players and goblins in sight
  within 40 blocks (80 with a spyglass in its tool slot) to its team as
  `notice` (`"[name] spotted an enemy!"`; with a spyglass `"[name] spotted
  [player]!"` or `"[name] spotted a goblin!"`), each target at most every 30 s.
- With `collect:false` a gatherer leaves its drops on the ground where it
  broke or harvested them (keeping saplings or seeds it replants with) and
  needs no destination.
- Destination slots: a furnace or alloy furnace destination with `destSlots`
  `"fuel"` only fills the fuel slot, `"input"` only the ingredient slots.

Tamed or wild working monkeys have 20 HP. Their own team's players and
monkeys can't hurt them; armor in the armor slot reduces damage as for
players. A dead monkey drops its inventory and gear. Wild monkeys also live
in a few of the central island's tallest trees (0–3 per world).

### `inventorySort`

Match players only, `{container}`. `container: false` sorts the main grid of
your inventory (slots 9–35; the hotbar, armor and accessory stay as they
are); `container: true` sorts the chest you have open (other containers are
ignored). Partial stacks of the same plain item merge up to the max stack,
identical items end up together, and the order is fixed (gear, then blocks,
then other items, each by id). Stacks with modifiers stay whole. Totals never
change.

### `merchantAction`

Match players only, `{action, offer?, item?, times?, all?}`, while their own
team's Sky Merchant trade screen is open (`merchant` with `open: true`) and
they are within 9 blocks of him while he is docked.

| Action | Fields | Behavior |
|--------|--------|----------|
| `buy` | `offer` (an id from `sells`), `times` 1–64 | Pays `coins × times` and gives `count × times` of the item, only if the coins are there, the items fit and the daily stock lasts |
| `sell` | `item`, `times` 1–64 or `all: true` | Takes whole batches (`count` each) of the item and pays their coins, only if the coins fit |
| `baby` | — | Pays the current baby monkey price and spawns a wild baby monkey next to the merchant (tamed with its game, like any wild monkey) |
| `close` | — | Closes the screen |

Every reply is a fresh `merchant` view (with `message` when refused).

### `questAction`

Match players only, `{action, quest?, chapter?}`.

| Action | Fields | Behavior |
|--------|--------|----------|
| `claim` | `quest` | Claims a completed quest's reward for the team (once per team: the first claim is paid, any later one, even in the same tick, is refused), if it fits in your inventory; within 12 blocks of your Ancient Wise Monkey. Prerequisites don't matter: a quest completed out of order pays like any. The whole team gets the updated book at once |
| `seen` | `chapter` | You looked at this open chapter: it and its completed quests stop counting as new for you (clears its "!"). Only while your book is open; any distance |
| `requestDepot` | — | Gives you a Merchant Depot unless your team has one placed (depot items carried, stored or dropped don't matter: only one can be placed at a time); within 12 blocks of your Ancient Wise Monkey |
| `close` | — | Closes the book |

### `ancientAction`

`{id, action, value?}` about the Ancient Monkey NPC `id` (see **Ancient
Monkeys**). `"duel"` accepts a duel offer (within 12 blocks; refused like the
offer). For your team's claimed Ancient: `"mode"` (`"turret"` or `"patrol"`),
`"points"` (up to 8 BlockPos: turret stands on the first, patrol visits them in
order; `[]` clears; points outside its home zone are left out, with a
message), `"destroy"` (bool: break blocks while defending),
`"raid"` (an enemy team index; refused while you carry a flag, during its
cooldown or a raid), `"refresh"`. Each reply is a fresh `ancient` controls
view (with `message` when refused).

### `machineAction`

Match players only, `{action, value?, at?}`: a control on the machine screen
you have open (in reach). Drawbridges and Blueprint Workbenches (each only
for the team that placed it), and Steam Assemblers have controls. The reply
is a fresh `container` view, with `message` when refused (or, for a
workbench, to say what happened). With `at` (a BlockPos) and action `job`,
it places the build job of the workbench at `at` without having it open:
the Build tab's Place picks the corner block out in the world, wherever the
player walked to (within `jobRange + maxSize` blocks of the workbench). The
reply is a `notice` (plus the `container` view if that workbench is open).

| Action | Value | Behavior |
|--------|-------|----------|
| `extend` / `retract` / `toggle` | — | Starts a move if it isn't moving, has something to do and the whole steam cost can be paid now (then it finishes on its own); refused otherwise |
| `length` | int 1..32 | Bridge length (rows); refused unless fully retracted |
| `width` | int 1..5 | Bridge width (lanes side by side); refused unless fully retracted |
| `direction` | int 0..3 | North, east, south, west (`FACING_DIRS`); refused unless fully retracted |
| `side` | 1 or -1 | The bridge runs beside the mechanism on its right (1) or left (-1) side; refused unless fully retracted |

Steam Assembler (`server/assembler.js`):

| Action | Value | Behavior |
|--------|-------|----------|
| `recipe` | recipe id or null | The non-creative crafting recipe it makes (station or not) |
| `output` | int 0..5 or null | Its output side, in `FLUID_FACES` order (west, east, below, above, north, south): the inventory there gets what it makes and is never used for ingredients |

Blueprint Workbench (`server/blueprints.js`; settings are shared by everyone
with it open):

| Action | Value | Behavior |
|--------|-------|----------|
| `box` | `{offset: [x,y,z], size: [x,y,z]}` | The selection: lowest corner relative to the bench (each -32..32), size 1..32 per axis |
| `name` / `tip` | string | Blueprint name (up to 32 characters) and hover tip (up to 160) |
| `clear` | bool | "Clear empty space": a Builder with a hammer breaks anything in the box that isn't in the design |
| `save` | — | Pays `BLUEPRINT_SAVE_COST` (2 planks, 1 charcoal) and gives a Blueprint of the box's blocks (refused if empty) |
| `craft` | library key | Pays that library entry's cost and gives its Blueprint |
| `library` | — | Creative only: writes the box, name, tip and clear flag into the built-in library (`server/blueprintLibrary.json`), replacing an entry of the same name |
| `job` | `{x, y, z, rot?, mirror?, repeat?}` | Places the build job of the Blueprint in its slot: the lowest corner, quarter turns clockwise (0–3) and an east-west flip (`placementCells` in `shared/blueprints.js`); `repeat` as below (left out: kept); unconfirmed. Refused without a Blueprint, beyond `BLUEPRINT.jobRange` (48: the job's nearest column from the workbench, horizontally), touching another team's island or keep, or over the size caps |
| `repeat` | `{count: [nx, ny, nz], gap: [gx, gy, gz]}` or null | Copies of the blueprint side by side along its own width, height and depth (so they turn and mirror with it), `gap` blocks apart; counts 1–16 (`maxRepeat`), gaps 0–16 (`maxGap`); the whole job at most 128 across (`maxFootprint`) and 64 tall (`maxJobHeight`). Unconfirms. All ones is a single copy (`repeat: null`) |
| `confirm` | bool | Builders targeting this workbench build the job while confirmed (rechecks the job's range and ground) |
| `cancel` | — | Removes the job (nothing built is undone) |
| `edit` | `{source, name, tip, clear, size, blocks}` | The editor's save: a new Blueprint (new id) with these cells (`blocks` base64 as in `shared/blueprints.js`), given to the player for `BLUEPRINT_SAVE_COST`. `source` is the id of the Blueprint in the slot it was edited from, or null for a blank one. Every id must be a blueprint's own (`blueprintBlock(id) === id`); block types (by the item that builds them) not in the source must be ones the player holds, except in creative with infinite items (`editProblem` in `shared/blueprintEdit.js`). Refused if empty or the slot no longer holds the source |

`save` and `library` are refused ("Can't copy another team's island") when the
box touches another team's island or keep. The workbench belongs to the team
that placed it: other teams can't open it (a `notice` says so) or use its
controls. Its one slot holds a Blueprint (only Blueprints go in; shift-click
puts one in); a different Blueprint takes the job's confirmation back. The
slot is saved and drops when the block breaks.

### `blueprintTop`

Match players only, `{id}`: asks for blueprint `id`'s top-down picture
(the client caches it by id and asks once). The server answers with
`blueprintTop`, or nothing for an unknown id.

### `reclaim`

Match-in-progress screen only. Takes over a disconnected match player; gets
`error` if there's no such player or they are connected.

| Field  | Type   | Notes |
|--------|--------|-------|
| `name` | string | Player name, ignoring case |

### `input`

Match players only. Sent once per simulation tick (20 per wall-clock second). Each input advances the player by exactly one fixed tick.

| Field     | Type   | Notes |
|-----------|--------|-------|
| `seq`     | int    | Increments by 1 per input, starting at your `lastSeq` + 1 from `welcome` |
| `forward` | number | -1..1 (W = 1, S = -1) |
| `sprint`  | bool | Run while moving forward (R held or W tapped twice within 300 ms); ignored in water, on ladders, while crouching, eating or drawing a bow |
| `strafe`  | number | -1..1 (D = 1, A = -1) |
| `jump`    | bool   | Jump held (swim up in water, jump out at the surface) |
| `flyToggle` | bool | Double-tap jump within 300 ms. Toggles active flight when creative flight is allowed |
| `crouch`  | bool   | Crouch held (Shift, only while no screen is open) |
| `draw`    | bool   | Right mouse held with a bow or crossbow in hand (the client sends it only then; the server ignores it without one): draws the bow or loads the crossbow |
| `fire`    | bool   | A click (either button) with a loaded crossbow in hand: shoots its bolt this tick. Ignored without a crossbow |
| `hook`    | bool   | Right-click edge with a grappling hook in hand: fires the hook this tick. Ignored without one; the shared physics also refuses it while carrying a flag, while already pulling, or during the cooldown |
| `eat`     | bool   | Right mouse held with food in hand; raw/cooked beef takes 30 uninterrupted ticks and heals gradually, while golden beef heals to full immediately on press |
| `glide`   | bool   | Right mouse held with a glider in hand; in the air it caps falling speed and drives forward motion. The shared physics refuses it while carrying a flag |
| `grenade` | bool   | Right click with a grenade selected: the server throws one (it is used up) unless you threw one in the last 0.6 s or are looking through a spyglass |
| `rift`    | bool   | Right-click edge with a Rift Orb selected; the server consumes one and throws it in an arc. A portal opens where it lands, or the orb drops if it lands in a keep zone |
| `spawnEgg` | BlockPos \| null | Right-clicked solid block while holding a spawn egg. The server spawns that mob on top if there is room, consumes one egg, and uses that position as its home (nearest island for Void Eels) |
| `yaw`     | number | Look yaw |
| `pitch`   | number | Look pitch, clamped to ±π/2 |
| `slot`    | int    | Selected hotbar slot, 0..8: the item in hand (tool strength, placing, dropping, `held`) |
| `breaking`| BlockPos \| null | Block the player is holding the break button on this tick, or `null` |
| `place`   | `{ x, y, z, nx, ny, nz }` \| null | Place the selected item in cell x, y, z this tick (right click), or `null`. `n` is the normal of the face that was clicked (one axis ±1), pointing into this cell |
| `use`     | `{x,y,z,nx,ny,nz}` \| null | Right click on a door or water/lava source, or crouch-right-click a bronze pipe. The server checks the raycast, then cycles one of that pipe's machine connections `automatic → input → output → automatic`: the one most in line with the player's look direction (`chosenPipeFace` in `shared/fluidFaces.js`) |
| `drop`    | bool   | Throw one of the selected item this tick (Q) |
| `attack`  | bool   | Punch this tick (a left click with a player under the crosshair) |

`breaking` is how block breaking works: the server counts consecutive ticks on
the same block and replaces it with air once the count reaches
`breakTicks(id)` (the block's `breakTime` in ticks). Progress resets when
`breaking` changes or is `null`, the block is out of reach
(`REACH_DISTANCE` from the eyes, plus slack), or the strength of the item in
`slot` is below the block's `hardness`. Hammers are the only breaking tools
(`shared/tools.js`): wood 2, stone 3, bronze 4, iron 5; anything else (swords included)
breaks like bare hands, strength 1. The break time is the block's `breakTime`
divided by the hammer's speed (wood 1, stone 1.5, iron 2). The result arrives as a `blockChange`. The block's `drops` item
(usually itself; manually broken leaves drop nothing) pops out as an item entity
(`entitySpawn`). Other players get a `swing` every 5 ticks while mining.

`place` is the cell against the targeted face. The server places the item in
`slot` only if the cell is air or water (the water is replaced), is within reach,
and is outside every keep's volume. Then, by item:
- **Block:** the cell touches a solid or breakable block and doesn't overlap any
  player. The exception is towering: a player in the air whose feet are at
  least 0.5 up the cell (and still in it), with room above, may place the
  block under themselves and is lifted on top of it.
- **Ladder:** the clicked face is a side (`ny` = 0) of a full solid block. It
  hangs on that face.
- **Door:** the cell above is also free, the block below is a full solid block,
  and no player is in either cell. It's placed closed, facing the way the
  player looks.
- **Sapling:** right click the top of grass or dirt to plant it. It grows a
  tree after 30 seconds (`SAPLING_GROW_TIME`) if the trunk has room; blocked
  saplings retry.
- **Rope Bundle:** any clicked face, or an existing rope column to extend it
  downward from its bottom end. Rope fills each cell straight below the
  starting point, up to 40 in all, stopping above the first cell that
  isn't air or water (a solid block, for example) or is in a keep's no-build
  zone. One bundle is used however long the column is.

It then removes one from the stack and sends others a `swing`. `drop` throws
one item from `slot` along the look direction. Both are applied after that
tick's movement.

`use` opens or closes the door there (both halves) for anyone in reach. An
empty bucket uses a water or lava source there to remove it and becomes the
matching bucket; flowing liquids cannot be collected. Placing either bucket
creates its source in the targeted cell and returns an empty bucket. Buckets have stack size 1. A
door won't close on a player standing in it.

Breaking: either half of a door removes the whole door and drops one door.
When a block breaks, ladders hanging on it and a door standing on it drop as
items.

Crouching (shared physics, simulated by the server and predicted by the
client): 30% walking speed (multiplied with the flag carrier's 60%), eyes 0.3
lower (reach and punches are measured from there), and a 1.45-tall collision
box, so a crouched player fits through 1.5-block gaps. Letting go of crouch
only stands you up once there's room for the full 1.8. Jumping works as normal.
Edge protection: while crouched on the ground and not jumping, each tick's X
and Z moves are checked separately. A move is cut short if it would leave no
ground within 1 block below the player's box (and no ladder there to grab),
so a crouched player can't walk off a drop of more than 1 block but can slide
along the edge.

Bows: while `draw` is held with a bow, the draw builds, but not within 0.5 s
of the last shot. Letting go shoots if it was held at least 0.2 s (sooner
cancels); a full draw is 1 s. Drawing halves walking speed (shared physics).
The arrow starts at the shooter's eyes along the look direction. Its speed
(15 to 50 blocks/s) and damage (1 to 5) scale linearly from the weakest shot
to a full draw. The server simulates it: gravity 12 (players have 28), 1% drag
per tick, and each tick's whole path is checked against blocks and players,
so fast arrows can't skip through thin walls. A block hit sticks the arrow
there for 10 s, or until that block breaks; arrows never damage blocks. A
player hit (not the shooter in the first 0.2 s) takes the damage and a small
push along the arrow. The kill, and a void or fall death within 5 s, is
credited to the shooter. Arrows are unlimited.

Cows: the server spawns herds at match start on open grass away from keeps
(about one per 20,000 square blocks of world, 3-6 cows each). They reuse the
player physics with a 0.9 × 1.3 box and edge protection always on, so they
never walk off a drop of more than a block. They graze, wander near the middle
of their herd, and head back if they stray, following A* paths over standable
blocks (steps of one up or down, no water). Punches and arrows hit them (10 HP,
knockback like players). When one is hurt, its whole herd runs away from the
attacker for 5 s. A dead cow drops 0-2 leather and 1-3 beef.

Dragons (`centralDragons` and `roosts` in `WORLD_SIZES`): 2, 3 or 5 spread
around the central island (Small, Medium, Large) and one at each dragon roost.
Team (starter) islands have none on any world size. Every dragon is leashed
to its home island: it roams within the island's radius plus 20 blocks, and
only goes after players inside that radius. It returns home after losing a target. All dragons spawn above open
grass away from keeps. They wander around their spawn when no live, connected
player is in range, occasionally landing and walking on grass. For a player
within 45 blocks (and inside the leash), they take off, fly toward the
nearest, hold off about 5 blocks from them facing them, and breathe fire
through a 14-block cone aimed at that player's center when they have clear
sight. The fire effect is sent to every player in the dragon's state. The
server applies 2.5 damage per fire pulse before armor reduction; Dragonscale
Armor is immune to it, so dragons never breathe at a fire-immune target.
Leaves are no cover: each fire pulse burns up to 4 leaf blocks on the line to
each player in the cone, and hits those with no leaves left in the way. If
something else solid hides its target for 3 s, the dragon circles a third of
the way round them and tries again.

While pursuing a player (never while patrolling or flying home), a dragon
smashes the soft blocks its body touches (`DRAGON_SMASH`: hardness 1 or less,
such as wood, leaves, planks, doors and glass; at most 16 a tick, broken
like a player would, with drops) and only keeps clear of blocks it can't
smash, so it flies down through trees and wooden huts toward its target.
Natural ground (grass, dirt, sand, scorched earth, ash, snow, ice, farmland,
storm clouds), containers, explosive barrels and drawbridge decks are never
smashed. A swoop's dive crashes through soft blocks the same way.

Dragons also attack physically (`DRAGON_SWOOP`, `DRAGON_MELEE`): armor reduces
these, and fire immunity doesn't stop them.
- Swoop: always the choice against a fire-immune target, and 35% of the time
  instead of fire otherwise, at most every 7 s. It rises 7 blocks above the
  target for 1.2 s with a roar (`swoop: 1`), then dives in a straight line at
  where the target's body was, at 16 blocks/s, overshooting 5 blocks
  (`swoop: 2`). Anyone within 2.6 blocks of it during the dive is hit once
  for 6 damage, with heavy knockback along the dive (it can throw players off
  an edge). A block it can't smash in the way at the start cancels it.
- On the ground: a dive that ends on grass within 7 blocks of its target, or
  a player walking up to a landed dragon, starts a 4 s fight on the ground.
  It turns to face its target and bites anyone within 3.6 blocks in front
  (4 damage) or whips its tail at anyone within 4.4 blocks behind (3 damage,
  more knockback), each after a 0.55 s wind-up (`attack`), at most every
  1.6 s. Then it takes off.

Punches and arrows can hurt them (120 HP), and provoke them (see
**Provocation**). A dead dragon drops 2–5 iron
ingots, 2–4 leather and 2–4 Dragon Scales. Dragons do not respawn.

Crawlers: spider-like mobs, 3–5 in every cave dungeon and underside ruin, and
up to 2 per main island (each 40%) on cave floors at least 10 blocks under the
surface, all chosen by world gen (`world.mobSpawns`). 12 HP, a 0.9 × 0.6 box,
4.8 blocks/s. They use the player physics and climb any wall they walk into.
Idle, they wander within 5 blocks of their spawn, minding ledges. They go after
the nearest player they can see within 12 blocks, give up beyond 24, and bite
for 3 (every 1 s, before armor) when within 0.6 blocks of the player's box. A
dead Crawler drops 0–2 Silk.

Void Eels: `eels` in `WORLD_SIZES` (8, 12, 16) have no patrol area. Every
12–30 s (`EEL_LURK_TIME`) an eel picks a column with a block in it (an
island underside or a bridge, at any height) within 20 blocks
(`EEL_PLAY_MARGIN`) of the central and team islands, never near the fire or
ice islands, and lurks 3–9 blocks under its lowest block, drifting there
until it chooses again. The column is picked by island (`EEL_LURK_WEIGHTS`):
about half the time near a team island's edge, often anywhere under a small
island, and only now and then under the central island's edge. Swimming, it
dips under a step in an underside rather than pushing against it, and an eel
wedged for a second picks another spot. They start at such spots too. The void band (about
18 blocks under the central island, 12 under other islands) only bounds
their spawn fallback and the way back after a chase. An eel detects a player
in a 32-block-radius column extending 180 blocks above it (30% farther at
night) when no natural island terrain separates them, either in the player's
own column or in one 2 blocks away (a player near an island's edge is
exposed). Player-built blocks do
not block detection. It rises toward exposed players, chases up to about 40
blocks away, and returns to the deep band after losing a target for 10 s or
when the target dies or moves over natural island terrain. It retraces its
approach when returning. 30 HP; a bite does 4 with
a 1.2 s cooldown. It coils and glows for 1 s with a hiss, then lunges. A bite
stops gliding for 1.5 s. Its faintly glowing tail tip takes double damage.
At night it glows faintly and rises 30% faster. A dead eel drops 1–2 Rift Orbs.

Provocation: any damage from a player to a Crawler, Void Eel or dragon (a
punch, arrow, crossbow bolt or Thorns, at any range) provokes it. It hunts that
player, ignoring its aggro range, leash and home zone, until the player dies,
disconnects or is eliminated, or it has had no line of sight to them for 10 s.
Then it goes home. Eels use the natural-terrain mask and a 10 s memory in
place of line of sight. Mob bites and dragon fire are `damage` with the mob as
`attackerId`; a death from them has cause `"mob"`.

Ladders and rope: while a player overlaps a ladder or rope there's no
gravity. Holding W or jump climbs up, S climbs down (without walking off the
ladder), and no input holds position. On rope (with no ladder), W doesn't
walk you off either; strafe to step off, or climb past the top. This is in
the shared physics, so it's predicted like the rest of movement.

Crossbows: while `draw` is held with a crossbow, it loads; after 1.2 s it is
loaded and stays loaded (letting go sooner loses the progress, and so does
putting it away). Loading slows walking like drawing a bow. A `fire` with it
loaded shoots a bolt from the eyes along the look direction at 80 blocks/s
with gravity 5 (a bow arrow's is 12) for 6 damage; otherwise bolts are
arrows. After a right click fires it, right click must be let go before it
loads again. Bolts are unlimited.

Grappling hooks: a `hook` casts a ray from the eyes along the look direction
up to 30 blocks, against solid blocks, and starts a 3 s cooldown whether it
hits or not. On a hit, the player is pulled in a straight line at 20
blocks/s toward the hook: onto a top face, or to bring the middle of their
body to a side or bottom face. Gravity, walking and knockback don't apply
during the pull. After arrival the player stays attached at the hook point,
without gravity or sliding, even after switching items; jump releases them.
It also releases if the player starts carrying a flag.
A hook can't be fired while carrying a flag. The pull is part of the shared
physics (`grapple` in the snapshot), so it's predicted.

`attack` is confirmed by the server: it casts a ray from the attacker's eyes
along this input's `yaw`/`pitch`, up to `REACH_DISTANCE` or the first block in
the way. Every punch (hit or miss) sends others a `swing`. Player boxes are
grown by `HIT_TOLERANCE`, since the attacker saw the target slightly in the
past. The nearest live, connected player hit takes damage and knockback: away
from the attacker plus a small hop. Damage and cooldown come from the item in
`slot`: fists 2 every 0.4 s; wood / stone / iron sword 3 / 4 / 6 every 0.6 s
(on the server's clock). The loot-only Wind Axe does 3 every 0.8 s with 3×
the knockback and a bigger upward lift, and can't break blocks at all. The
loot-only Ice Sword does 5 every 0.6 s and slows what it hits by 40% for 2 s
(`slowTicks`). Missed punches count too. A
punch also takes priority over `breaking` in the client: while a player is
under the crosshair it sends no `breaking`.

Health: 20 HP. After 12 s without damage, the player regains 1 HP every 3 s.
At 0 HP the player dies and drops their whole inventory (and cursor stack) as item entities.
Falling below `world.voidY` (20 blocks below the lowest island) kills and destroys the
inventory.

Fall damage: the server tracks the highest point since the player last stood
on something, held a ladder or was in water. On landing, a fall of more than
3 blocks costs 1 HP per whole block beyond 3, less the worn accessory's
Cushioned cut (rounded down; a `damage` with `attackerId` null). Landing on or grabbing a ladder resets the fall. Void and fall deaths
are credited to whoever last hit the player, if that was within 5 s. Inputs from a dead player are acknowledged (`lastSeq`) but not
simulated.

The server ignores inputs whose `seq` is not greater than the last simulated one,
and drops inputs past a queue of `MAX_QUEUED_INPUTS`.

`scope` (bool): looking through a spyglass (held, right click). The server
ignores attacking, breaking, placing, using and spawn eggs on such ticks.

## Server → client

### `lobby`

Sent to every lobby member whenever the lobby changes.

| Field     | Type          | Notes |
|-----------|---------------|-------|
| `you`     | int           | Your member id (also your player id once the match starts) |
| `hostId`  | int           | Host's member id |
| `worldSize` | string      | World size the host has picked (default `"medium"`) |
| `core`    | string        | Central core the host has picked (`"random"` by default) |
| `players` | LobbyMember[] | In join order |
| `saves`   | `{file,label}[]`? | Host only: saved matches to continue, newest first (up to 12) |

### `matchInProgress`

Sent to a connection that joined during a match, and again whenever a match
player connects or disconnects.

| Field     | Type | Notes |
|-----------|------|-------|
| `players` | `{ name, color, connected }`[] | Match players; ones with `connected: false` can be reclaimed |

### `error`

A request was refused. Clients show it on the current screen.

| Field     | Type   |
|-----------|--------|
| `message` | string |

### `generation`

Sent to lobby members as the host's world is generated, before `welcome`.
Generation failure sends `error` and returns members to the lobby.

| Field | Type | Notes |
|-------|------|-------|
| `percent` | number | Monotonically increasing progress from 0 to 100; no stage names or generation details |

### `captureLobby`

Sent only to the authorized local creative host after `creativeAction` with
`{action: "captureLobby"}`. No fields. The client renders the current world view
and downloads `lobby.png`; replace `public/img/lobby.png` with that file to use it.

### `welcome`

You are in the match: sent to every member when the host starts it, and on a
reclaim.

| Field     | Type          | Notes |
|-----------|---------------|-------|
| `id`      | int           | Your player id |
| `color`   | int           | Your color |
| `seed`    | int           | World seed (the world itself came in the frames just before; see [World streaming](#world-streaming)) |
| `playerCount` | int       | Players when the match started |
| `teamCount` | int         | Occupied teams when the match started; determines the number of keeps |
| `worldSize` | string      | `WORLD_SIZES` key: `"small"`, `"medium"` or `"large"`; deterministic central, team, and tiny islands |
| `core`    | string        | The world's central core id (already resolved, never `"random"`) |
| `tick`    | int           | Current server tick |
| `dayTime` | number        | Time of day at `tick`, 0..1 (see **Day and night**). Clients advance it with the ticks in `state` |
| `dayFrozen` | bool        | Creative "Freeze time" is holding the clock: clients keep `dayTime` as is |
| `creative` | bool | Whether this connection's player has creative mode active |
| `immortal`,`flying`,`flightAllowed`,`invisible`,`breakAny`,`infiniteItems` | bool | Creative control state |
| `speed` | number | Creative player speed multiplier, 0.25–4× |
| `quarryStones` | `{x,y,z,id}[]` | Quarry stones placed since generation (for their effects; streamed chunks already hold every edit) |
| `doorTeams` | `{key,team}[]` | Reinforced door ownership by lower-half block coordinate key |
| `turrets` | `{x,y,z,id,team,yaw,pitch}[]` | Current turret bases and head angles |
| `litFurnaces` | `{x,y,z}[]` | Furnaces currently burning; restore fire and smoke when joining |
| `fluidNodes` | FluidNode[] | Current pipes, pipe modes and tank contents; see `fluidState` |
| `litBoilers` | `{x,y,z}[]` | Boilers currently converting water to steam; restore their plumes |
| `teamObtained` | int[] | Item ids that a member of your team has ever held in an inventory; seeds normal recipe discovery |
| `quests` | object | Your team's quest book, as in a `quests` message with `open: false` |
| `portals` | `{id,x,y,z,expiresTick}[]` | Active Rift Orb portals; `expiresTick` is a server tick |
| `boss` | BossState \| null | Current Dragon Lord state, including HP, phase, telegraphs and fireballs |
| `players` | PlayerInfo[]  | All match players, including you and disconnected ones. Your own entry's `lastSeq` is where your input `seq` continues from |
| `flags`   | FlagInfo[]    | One flag per occupied team |
| `winnerId`| int \| null   | Set if the match is already over |
| `winnerTeam` | int \| null | Winning team index, if over |
| `winnerMembers` | string[] | Names on the winning team, if over |
| `entities`| (ItemInfo \| ArrowSnapshot \| RiftOrbSnapshot \| GrenadeSnapshot \| CowSnapshot \| DragonSnapshot \| CrawlerSnapshot \| VoidEelSnapshot \| AirshipSnapshot)[] | Dropped items, projectiles, mobs and airships currently in the world. Mob entries include `loaded: false` when their simulation column is asleep |
| `merchants` | MerchantInfo[] | Each team's depot and merchant; see `merchants` |
| `inventory` | InventoryState | Your inventory |

### `state`

Sent to each connected player once per simulation tick (20/s). Changed mob
snapshots are sent every 1, 3 or 6 ticks for distances below 64, below 160,
or at least 160 blocks. Final stopped positions are retained until sent.

| Field      | Type             | Notes |
|------------|------------------|-------|
| `tick`     | int              | Server tick number |
| `entities` | (PlayerSnapshot \| ItemSnapshot \| ArrowSnapshot \| RiftOrbSnapshot \| CowSnapshot \| DragonSnapshot \| CrawlerSnapshot \| VoidEelSnapshot \| `{id, unloaded: true}`)[] | All players; moved items/projectiles; changed mob snapshots at each viewer’s distance cadence. `u` is that mob’s interval in ticks (1/3/6). An omitted entity retains its last state. An unload marker hides a sleeping mob until its next full snapshot |
| `flags`    | FlagState[] | Every flag |
| `turrets` | `{x,y,z,id,team,yaw,pitch}[]` | Current turret bases and head angles |

### `portalSpawn`, `portalDespawn`, `emberBurst`

`portalSpawn` broadcasts `{portal: {id,x,y,z,expiresTick}}` when a Rift Orb
creates a portal. `portalDespawn` broadcasts `{id}` when it expires.
`emberBurst` broadcasts `{id,x,y,z}` when a player's Ember Heart breaks;
clients render a burst of ember particles at that player.

The Fire Temple and arena exit portals are permanent worldgen features in
`world.fireTemple.portal` and `world.dragonArena.portal`, so they do not send
`portalSpawn` or `portalDespawn`. Contact with a portal teleports the player;
flag carriers cannot enter the temple portal. The client's next player
snapshot reconciles the teleport.

### `ancient`

Private Ancient Monkey screens, `{view, ...}`:
- `"offer"` `{id, kind, name, element, countdown}`: talking to an unclaimed
  Ancient offers a duel (accept with `ancientAction` `"duel"`).
- `"duel"` `{id, kind, name, element, fightAt, tick}`: you're in its arena;
  the fight starts at server tick `fightAt` (the client counts down).
- `"duelEnd"` `{id, won, name}`.
- `"controls"` `{id, kind, name, element, hp, maxHp, mode, points, destroy,
  teams (enemy team indices), raid ({team, phase} or null), cooldown
  (seconds), message?}`: your team's claimed Ancient.
Refusals and remarks come as `speak` lines.

### `ancientFight`

`{fight}` for a fighting Ancient Monkey, about 10 times a second, to its
duelist only in a duel, else to players within 96 blocks: `{id, kind,
element, hp, maxHp, phase, flying, hidden, tick, team, duel, raid, action
({kind, start} or null), orb ({x,y,z,size,element} while it holds one
overhead), marks (telegraphs: {id, kind ("strike", "hail", "orb", "nova",
"shock"), x,y,z, r, start, at}: a ring of radius r landing at tick at; the
orb slam has none: players read the orb itself),
projectiles ({id, kind ("fireball", "bolt", "shard", "jet", "bubble",
"orb"), x,y,z, vx,vy,vz, size}), waves ({id, kind ("ring": a shockwave
expanding at ANCIENT.shockwave.speed; "tide": a wall {dx,dz,width,height,
travel} rolling at ANCIENT.water.waveSpeed), x,y,z, start}), pools
(whirlpools {id,x,y,z,r,start,burst}), bubbles ({id, playerId, x,y,z, hp}),
burns (burning ground {id,x,y,z,r,until}), fx (short effects: {id, kind,
x,y,z, start, until, ...}: "flash", "bolt", "nova", "orbImpact", "swipe",
"shatter", "frostPuff", "splash", "arc", "warp" and "<projectile>Hit")}`.
`{fight: {id, over: true}}` ends it; `{fight: {id, warp: true, element, fx}}`
is a lone burst (an Ancient reappearing where it was going).

### `bossState`, `bossVictory`

`bossState` broadcasts `{boss: BossState}` at the configured cadence and on
major changes. `BossState` contains `status` (`sleeping`, `active`, `dying` or
`dead`), `name`, `hp`, `maxHp`, `phase`, `x,y,z,yaw`, `action` (kind, stage,
start/until ticks and attack geometry), `fireballs` (id, position, velocity `vx`/`vy`/`vz` so clients can move them between updates, reflected),
`marks` (rain target circles), `lavaState`, `lavaUntil`, `deathTick` and `tick`.
Clients draw the model, health bar and telegraphs only while viewing the arena.
`bossVictory` broadcasts `{name}` to every player after the death animation;
the feed displays “<name> has slain the Dragon Lord.” The victory sting plays
for players in the arena. The battle music starts only when he wakes.

### `blockChange`

A block changed (e.g. it was broken). Broadcast to everyone, including the
player who caused it.

| Field     | Type | Notes |
|-----------|------|-------|
| `x`,`y`,`z` | int | Block position |
| `id`      | int  | New block id |
| `team`    | int \| null | Reinforced door owner, or null when ownership is removed; omitted for other blocks |

Streaming clients apply a change only to a chunk column they hold; others
are fetched fresh when needed. A change in a column missing from the column
index adds it to the index.

### `blockChanges`

The server batches block changes from a simulation tick before `state`:
`{ type: "blockChanges", changes: [{x,y,z,id,team?}, ...] }`. Each entry has
the same fields and meaning as `blockChange`. Repeated changes to a block in
the same batch are coalesced to its final state. Clients still accept the
single-change form.

### `creative`

Sent only to the localhost player after an accepted `creativeToggle` or
`creativeAction`: `{enabled, immortal, flying, flightAllowed, invisible, breakAny, infiniteItems, speed}`. The flags update
the private Creative Mode label, controls and crafting catalogue. With
`infiniteItems`, using an item (placing a block, eating, throwing a grenade,
hatching an egg, opening a crate, feeding a cow, fishing bait...) keeps it;
dropping an item still drops it. Turning
creative mode off disables flight, immortality, invisibility, infinite items and breaking any block,
resets speed to 1×, and keeps acquired items.

### `dayTime`

Broadcast after a creative `setDay`, `setNight` or `toggleFreezeTime` action as
`{dayTime, tick, frozen}`. Clients restart their visual day clock from this
pair; while `frozen` it stays at `dayTime`.

### `quarryPuff`

`{x,y,z}` marks a stone block regrown by a Quarry Stone. Clients draw a short
stone particle puff. The block itself arrives through `blockChange`. Each
Quarry Stone face retries independently every 5 s; occupied player and mob
cells are skipped, while dropped items are moved to nearby air.

### `steamPuff`

`{x,y,z}` marks placed water evaporating on the fire island. Clients draw a
short white steam puff. The server also sends the resulting air block change.

### `entitySpawn`

A non-player entity appeared: a block drop, a thrown item, an arrow, or a mob.

| Field    | Type     |
|----------|----------|
| `entity` | ItemInfo \| ArrowSnapshot \| CowSnapshot \| DragonSnapshot \| CrawlerSnapshot \| VoidEelSnapshot \| NpcSnapshot |

### `entityDespawn`

A non-player entity was removed: an item was picked up (all of it) or reached
its 5 minute lifetime; an arrow hit something, had its block broken, stayed
stuck for 10 s, or fell below `world.voidY`; or a cow, dragon or Ancient Wise Monkey died. Cows also
despawn if they fall into the void.

| Field | Type | Notes |
|-------|------|-------|
| `id`  | int  | Entity id |

### `inventory`

Your inventory changed (pickup, place, drop, inventory click, craft, death).
Sent at most once per tick, only to the owning player. The fields are an
InventoryState.

| Field    | Type                  | Notes |
|----------|-----------------------|-------|
| `slots`  | (ItemStack \| null)[] | 36 slots |
| `cursor` | ItemStack \| null     | Stack on the mouse |

### `teamObtained`

Sent to each connected member of a team when an inventory update discovers
new item types: `{items: int[]}`. Clients add these ids to their team history
and refresh the normal recipe browser. Reclaiming players receive the full
history in `welcome.teamObtained`.

Pickup: after a short delay (0.5 s for block drops, 2 s for thrown items), an
item within 1.5 blocks of a player's body goes into their inventory. It tops up
matching stacks first, then fills empty slots, hotbar before main grid in both
passes. Whatever doesn't fit stays on the ground.

### `announce`

A world event for every player, shown in the event feed and as a toast.

| Field | Type | Notes |
|-------|------|-------|
| `text` | string | e.g. "The goblins have breached the surface", "The goblin fortress is complete" |

Goblin construction (slice 1d) uses only this message and the existing
`blockChanges`, entity and `welcome.blockChanges` messages: worlds generate
with only the Totem Hall standing, and every block goblins build is an
ordinary block change. The host's creative `maxGoblinFortress` action
finishes all remaining construction at once.

### `swing`

Another player swung their arm (punch, mining, or placing a block), or a mob
struck (a melee goblin's swing). Not sent to the player who swung; their own
first-person arm animates locally.

| Field | Type | Notes |
|-------|------|-------|
| `id`  | int  | Player or mob that swung |

### `speak`

An NPC's answer to your `talk`, sent only to you. Clients show a subtitle
at the bottom center (`name:` on one line, `text` below), fading after a time
based on its length (`DIALOGUE`), and voice it by `VOICES[voice]`
(`shared/dialogue.js`): `"speech"` voices are spoken with the browser's speech
synthesis (master x voice volume); `"sound"` voices play `sound` at the NPC.

| Field | Type | Notes |
|-------|------|-------|
| `id` | int | Speaking NPC (for positional sound and its jaw) |
| `name` | string | Speaker name shown in the subtitle |
| `voice` | string | `"wiseMonkey"` or `"ancientMonkey"` |
| `text` | string | The line, or a description such as `*a low grunt*` |
| `sound` | string? | Sound-only voices: `"grunt"`, `"huff"` or `"rumble"` (`MONKEY_SOUNDS`) |

### `monkey`

Private reply/view for a working monkey. Common fields: `{id,name,team}`;
`name` is chosen at spawn and never changes, `team:null` means wild.
`{closed:true}` dismisses the view. Other messages carry `mode`:

| Mode | Additional fields |
|------|-------------------|
| `tame` | `session`, `game:"simon"|"memory"|"cups"`, `waitMs`, `stepMs`, `progress`; Simon includes `length` and keeps movement controls active; memory includes `cards` (hidden entries null), `matched` indices and `hideMs`; cups include initial `ball` and ordered `swaps` of positions |
| `configure` | `editable`, `config`, `revision`, `slots` (nine `Stack|null` entries), `gear` (`[tool, armor]`, `Stack|null`), `hp`, `maxHp`, `status`, optional `message`, and for a baby `baby: {progress 0..1, secondsLeft}` |
| `result` | `won:false`, `message` (retry allowed) |

The final cup answer and unrevealed card faces remain server-only. Winning
assigns team ownership and opens configuration for all viewers; other teams
receive a read-only view. `state` NPC snapshots additionally carry `role`,
`tamed`, `tool` (the tool slot's item id or null, drawn in its hand) and
`armor` (the armor slot's item id or null, drawn as a chest plate and
shoulder guards in its color), `baby: true` while a baby (drawn smaller) and
`draw: 1` while a guard draws its bow, for
working monkeys; `team` changes after taming. Their `pose` can also be
`climb` or `work`.

Alloy furnace inputs accept copper or tin as ore, dust or ingot in any of its
three ingredient slots, filling a matching stack or empty slot. Crushers
accept stone and ores in their input slot. Merchant depots accept only what
the merchant buys in their selling slots.

### `notice`

`{text, kind}`: a message for you (or your whole team) in the middle of the
screen and the event feed. `kind`: `"lookout"` (a lookout's report),
`"merchant"`, `"monkey"`, `"danger"` (a refused depot placement,
your merchant killed or unable to dock) or `"info"`.

### `merchant`

The Sky Merchant trade screen (yours only). `{open: false, message?}` closes
it (he left, or you walked away). Otherwise:

| Field | Type | Notes |
|-------|------|-------|
| `open` | `true` | |
| `id`, `name`, `team` | int \| null, string, int | The merchant NPC and his team |
| `present` | bool | Docked and trading |
| `sells` | `{id, item, count, coins, stock?, requires?, rare?, locked, left}[]` | What he sells today; `left` is today's remaining stock (null: unlimited). `rare` offers (loot-only gear) are a daily rotation of 1-2, one of each, the same for every team (`rareOffers`). `locked`: a progression good (copper, tin, iron ingots) the team hasn't found yet (none of its `requires` items obtained); buying it is refused |
| `buys` | `{item, count, coins, request?}[]` | What he buys (`count` items for `coins`); `request: true` marks the seed's requested goods |
| `babyPrice`, `babies` | int, int | The next baby monkey's price and how many the team has bought |
| `message` | string? | Why the last action was refused |

### `merchants`

`{merchants: MerchantInfo[]}`, broadcast when any depot or merchant changes.
**MerchantInfo** is `{team, depot: {x,y,z,facing} | null, present, name, phase}`
with `phase` one of `"away"`, `"arriving"`, `"docked"`, `"boarding"`,
`"departing"`. Clients draw a lantern sign over each depot, lit while its
merchant is docked.

**AirshipSnapshot** (entity type `"airship"`): `{id, type, team, appearance,
x, y, z, yaw, pilot, thrust}`. Spawned and despawned with
`entitySpawn`/`entityDespawn`; in `state` on every tick it moves, for every
player regardless of distance. `y` is the deck; the bow points along -Z at
yaw 0. `pilot`: the merchant is aboard; `thrust` 0..1 spins the propellers.
The merchant himself is an NPC (`npc: "skyMerchant"`, with `appearance`, the
number his name and look come from; see `merchantLook` in
`shared/merchant.js`).

### `explosion`

A grenade or explosive barrel went off, to every match player: `{x, y, z,
radius, kind}` (`kind` `"grenade"` or `"barrel"`, `radius` its blast radius).
Clients draw the fireball, smoke and debris, play the boom and shake the
camera with distance. Blocks it broke arrive as ordinary block changes; hurt
entities as `damage`.

### `drawbridgeJog`

An obstructed drawbridge was told to move (to every match player): `{x, y, z,
dx, dz}`, the mechanism and the way to its first section's cell. Clients
slide a deck section a little way out of it that way and back, with a clank
and a puff of steam.

### `drawbridgeSlide`

A drawbridge section is sliding (to every match player): `{from, to,
laying, seconds}`: the section's start and end blocks (`{x, y, z}`) over
`seconds`, `laying` when going out. Extending, the first row opens to full
width first, one lane per step (lane 0 slides out of the mechanism, each
further lane out of the one before); then every lane slides forward together,
one message per section per step, row `i - 1` to row `i`. Each solid deck block
arrives as a block change when its section gets there. Retracting runs it in
reverse (whole rows back, then the first row lane by lane); the deck blocks
go at once and the sections slide back. Cells come from `drawbridgeCell`
(`shared/drawbridge.js`): the first section sits beside the mechanism on its
`side`, the rest run straight out in its direction, so the walkway never
crosses the mechanism, and further lanes lie one block further out to that
side (drawbridges saved before sides existed keep `side: 0`, straight out of
the front, lanes to its right).

### `quests`

Your team's quest book (`shared/quests.js` holds the chapters and quests),
plus what you have seen of it. Sent to a connected member whenever anything in
their copy changes (a completion, an unlock, a teammate's claim, a counted
goal, the depot, their own `seen`), with `open: false`; and to one player,
with `open: true`, when they open the book or press one of its buttons. The
same object (with `open: false`) is in the join message as `quests`. Quests
never cause `notice` messages.

| Field | Type | Notes |
|-------|------|-------|
| `open` | bool | Open the book (right clicking your Ancient Wise Monkey) or a reply to your `questAction`; false for updates, which only refresh it |
| `unlocked` | string[] | Chapter ids with an `unlock` goal that your team has opened (by the goal, or by completing any of its quests). Chapters without one are always open; locked chapters aren't shown at all |
| `completed`, `claimed` | string[] | Quest ids done (whenever their goal was met, prerequisites or not) and rewards claimed |
| `revealed` | string[] | `hidden` quests whose reveal goal your team has met (others stay off the graph until completed) |
| `counts` | `{[id]: [have, need]}` | Progress on counted goals (and Ancient Monkeys met, of those in the world) |
| `depot` | `{placed, x?, y?, z?, present?}` | Your team's Merchant Depot |
| `seen` | `{chapters: string[], quests: string[]}` | Yours alone: chapters you have looked at and the completed quests that were in them then. A chapter is new ("!") while it is open and not seen, or holds a completed quest not seen. Saved with your player |
| `message` | string? | Reply to the last `questAction` |

The client derives what to draw with `questStates` (`shared/quests.js`): done
and open quests (prerequisites done) are readable, the quests right after
them show a grey title, and unfinished prerequisites a shown quest needs to
connect back appear as "???". A `secret` quest is "???" until its
prerequisites are done. A gold "!" floats over your Ancient Wise Monkey while any
chapter is new to you or a reward waits.

### `damage`

A player, cow, dragon, Crawler, Void Eel, working monkey or Sky Merchant took damage (a punch, an arrow, a bite, fire, Thorns or a fall). Broadcast to every
match player. Clients flash the
target red, or shake the screen if they are the target.

| Field        | Type | Notes |
|--------------|------|-------|
| `id`         | int  | Entity hit |
| `attackerId` | int \| null | Player or mob who hit them; `null` for fall damage |
| `hp`         | number | Their HP after the hit |

### `death`

A player died. Broadcast to every match player, for the kill feed. Their
`state` snapshots show `dead: true` until they respawn.

| Field      | Type        | Notes |
|------------|-------------|-------|
| `id`       | int         | Player who died |
| `killerId` | int \| null | Player or mob who killed them. For `void`, whoever hit them in the last 5 s, else `null` |
| `killerName` | string \| null | The killer's name, also for killers that aren't entities (the Dragon Lord, poison traps) |
| `cause`    | string      | `"player"`, `"mob"` (dragon fire, a Crawler or Void Eel bite), `"void"`, `"fall"`, `"lava"`, `"magma"`, `"explosion"` (a grenade or barrel; the killer is whoever threw or lit it) or `"spikes"` (a spike barricade) (`DEATH_CAUSE`). Feed text: "X killed Y" (fall with a killer too), "X knocked Y into the void", "Y fell into the void", "Y fell from a high place" |
| `eliminated` | bool      | They were flagless, so this death knocks them out of the match (see below) |

### `flagEvent`

Something happened to a flag. Broadcast to every match player. Clients show
`captured` in the kill feed. Every member of the owning team sees
a notice for `taken`, `returned` and `captured`. Everyone sees a puff of
particles at the pedestal on `returned`.

| Field  | Type        | Notes |
|--------|-------------|-------|
| `flag` | int         | Team flag id |
| `kind` | string      | `"taken"`, `"dropped"`, `"returned"` or `"captured"` (`FLAG_EVENT`) |
| `by`   | int \| null | Who did it: the taker, the carrier who dropped it, the capturer, or the teammate who returned it by touch. `null` for timed and void returns |

### `matchEnd`

Only one team with a flag is left. Broadcast to every match player; the
match keeps running behind the end screen until the server restarts.

| Field      | Type | Notes |
|------------|------|-------|
| `winnerId` | int  | Winning team's flag id |
| `winnerTeam` | int | Winning team index |
| `members` | string[] | Names of the winning team's players |

## Capture the flag

The server runs these rules; the messages above carry the results.

- **Keeps.** World gen builds one team island and keep per occupied team
  (`world.keeps`). Team islands have evenly spaced angles with a seeded overall
  rotation and up to 15° jitter. Each keep is placed randomly within the inner
  70% of its team's island radius. A keep is a 7×7 floor of keep blocks with a gold
  pedestal in the middle, plus a frame 5 blocks tall: corner pillars and beams
  along the top edges, with open sides. The terrain is flattened for 2 blocks
  around it. Keep and pedestal blocks can't be broken, and no blocks can be
  placed in the keep's volume (the 7×7 area from the floor to the top of the
  frame). Teammates spawn and respawn in their shared keep, next to their flag.
- **Void.** Below `world.voidY` (the lowest island bottom minus 20) is death.
  The islands have no floor underneath them.
- **On a flag.** A player is "on" a flag when their feet are within 0.8 blocks
  of its base horizontally, and between 0.5 below and 1 above it.
- **Taking.** Standing on an enemy flag (home or dropped) for 4 s takes it
  (`grab` shows the progress). Stepping off resets the progress. You can't
  take your own team's flag, and you can only carry one flag at a time.
- **Carrying.** Carriers move at 60% speed. If the carrier dies or
  disconnects, the flag drops where they were and falls like an item.
- **Returning.** A dropped flag returns home after 120 s, or at once if its
  a member of its team is on it or it falls below `world.voidY`.
- **Capturing.** A carrier captures after standing on their own pedestal
  for 4 s (`grab` shows the progress; stepping off resets it) while their
  own flag is home, or already captured (flagless players can capture too). The captured flag's whole team becomes flagless:
  they keep playing where they are, with their inventories, and their keep
  stays standing.
- **Elimination.** Flagless players can still fight, mine, build, and take,
  carry and capture flags. When a flagless player dies (void included),
  they are eliminated and spectate with a free-fly camera. Capturing a flag
  does not end the match while any member of that team survives. When only
  one team has players who are not eliminated, that team wins (`matchEnd`).
  Teammates cannot damage each
  other with punches or arrows. Armor reduces combat and arrow damage by
  `damage * 10 / (10 + armorPoints)` (leather 3, bronze 5, iron 8, dragonscale 9, plus
  Sturdy); fall and void damage ignore armor.

### `container`

The state of the container you have open. It's sent when you open it,
and to everyone who has it open whenever it changes (anyone's click, or
smelting). Breaking a container drops it and everything in it.

Furnace: smelting runs on the server whether or not anyone is watching. One
fuel item burns long enough to smelt 2 items (wood) or 1 (planks). Each item
takes 5 s (iron ore → iron ingot). If the fuel runs out or the input can't
smelt, the half-done item starts over.

| Field       | Type   | Notes |
|-------------|--------|-------|
| `x`,`y`,`z` | int    | The block |
| `kind`      | string | `"chest"`, `"furnace"`, `"alloyFurnace"`, `"tank"`, `"boiler"`, `"crusher"`, `"anvil"`, `"depot"`, `"drawbridge"`, `"assembler"` or `"blueprintBench"` |
| `slots`     | (ItemStack \| null)[] | Chest: 27. Furnace: input, fuel, output. Alloy furnace: three ingredients, fuel, output. Boiler: fuel. Crusher: input, output. Tank: none. Anvil: one. Depot: 9 selling slots then 9 coin slots (take only) |
| `status`    | string | Machines and depots: what it is doing or why it isn't, e.g. `"Operating"`, `"Missing fuel: ..."`, `"Missing materials: needs 1 more tin"`, `"Insufficient steam: ..."`, `"Output full: ..."`, `"Invalid recipe: ..."`, `"Idle: ..."` |
| `copper`,`tin` | int | Alloy furnace: units of copper and tin in its ingredient slots (ore, dust and ingots each count one) |
| `steamNeeded` | number | Crusher: steam per second for full speed |
| `present`,`sold` | bool, int | Depot: whether the team's merchant is docked; coins earned there |
| `burn`      | number | Furnace, alloy furnace or boiler: fuel left in the current fuel item, 0..1 |
| `progress`  | number | Furnace, alloy furnace or crusher: progress on the current batch/item, 0..1 |
| `fluid`,`amount`,`capacity` | string \| null, number, number | Tank group contents and capacity |
| `water`,`steam`,`waterCapacity`,`steamCapacity` | number | Boiler's internal buffers and limits |
| `steamReceived` | number | Crusher's steam received in the last tick, units/s |
| `recipe`,`output`,`made` | string \| null, int \| null, int | Steam Assembler: chosen recipe, output side (`FLUID_FACES` index), crafts done here (`slots` is its one-stack output buffer) |
| `steamStored`,`steamStorage`,`steamPerCraft` | number | Steam Assembler: its own steam store, its size and a craft's cost (`progress` is the current craft, 0..1) |
| `offset`,`size`,`name`,`tip`,`clear`,`maxSize` | | Blueprint Workbench: the selection box (offset from the bench and size), name, tip, clear flag and the size cap |
| `saveCost`,`library` | `{item,count}[]`, object[] | Blueprint Workbench: what saving costs; the library's entries `{key, name, tip, size, cost, materials}` |
| `job`,`team`,`jobRange`,`blueprint` | object \| null, int \| null, int, object \| null | Blueprint Workbench: the build job `{x, y, z, rot, mirror, repeat, confirmed}` (`repeat` null or `{count, gap}`), its team, the job range and the Blueprint in its slot `{id, name, tip, size, clear, blocks, materials}` (`slots` is that one slot) |

Alloy furnaces from older saves (`[a, b, fuel, output]`) are moved to the
five-slot layout when loaded.

### `containerClose`

The container you had open was broken or you moved out of reach; close the
screen. _(no fields)_

### `blueprintTop`

`{id, size, top}`: the answer to asking for a blueprint's top-down picture.
`top` is base64 of `2 * sx * sz` bytes (`blueprintTop` in
`shared/blueprints.js`): each column's highest block id (index
`x + sx * z`), then each column's height (that block's y + 1, 0 when
empty). Made once per id on the server (`BlueprintSystem.topView`);
clients draw it in Blueprint tooltips and the workbench's Library and Build
tabs (`public/js/blueprintTops.js`).

### `furnaceLit`

Broadcast to every match player when a furnace or alloy furnace starts or stops burning. Clients
show fire in its mouth and smoke from its top vent while `lit` is true. The
server also sends `lit: false` when a burning furnace is broken.

| Field | Type | Notes |
|-------|------|-------|
| `x`,`y`,`z` | int | Furnace block position |
| `lit` | bool | Whether fuel is burning |

### `boilerLit`

Broadcast when a boiler starts or stops converting water to steam, including
when it is broken. `{x,y,z,lit}` uses the same position and boolean types as
`furnaceLit`. A lit boiler draws a large white steam plume.

### `fluidState`

Authoritative full snapshot `{nodes: FluidNode[]}`. Sent when a pipe or fluid
block is placed or broken, when a pipe mode changes, and at most every four ticks
when tank levels change. Clients replace their previous node list. `welcome` also
carries this list as `fluidNodes`.

`FluidNode` has `{x,y,z,kind,faces,fluid,amount,capacity,fill}`. `kind` is
`"pipe"`, `"tank"`, `"pump"`, `"boiler"` or `"crusher"`. A pipe's `faces` is
six side modes in `FLUID_FACES` order (-X, +X, -Y, +Y, -Z, +Z): 0 automatic,
1 input from the machine on that side into the pipe, or 2 output from the pipe
into that machine. Each side set to input or output draws a blue or orange dot
on that face of the pipe's center junction. Aiming at a pipe that touches a
machine shows the connection that would change (the machine's name and its
mode). Other nodes have `faces:null`. Pumps output
water, boilers accept water and output steam, crushers accept steam, and tanks
transfer fluid in either direction on any connected side by default.
`fluid` is `"water"`, `"steam"` or null;
the amount and capacity are the whole connected tank's units. `fill` (0..1)
is the fill of this block's vertical layer for rendering.

Pipes connect to adjacent pipes unconditionally and to adjacent fluid blocks.
Graphs rebuild on placement, break and pipe connection changes, and
sleep with their chunks. Each pipe buffers 50 units of one fluid. A filled
network rejects the other fluid until empty. Connecting two filled networks
with different fluids retains the larger amount and discards the incompatible
contents. Outputs transfer before inputs;
when supply is short, all consumers receive the same fraction of demand. A
tank does not cycle fluid back into the same network. Adjacent tanks form one 4000-unit-per-block
group; breaking a block divides its contents proportionally among the pieces.
Merging tanks that contain different fluids retains the larger amount and
discards the incompatible contents.

A pump touching a source water block on any face except the pipe-facing side produces 50
water/s without using up that source. A boiler consumes 10 water/s and emits
10 steam/s while output space and fuel remain; charcoal burns for 40 s, wood
for 10 s. A crusher draws 5 steam/s while working and takes 2 s per item at
full steam; partial supply slows progress proportionally.

Water uses id 4 for a source and ids 41–47 for flowing levels 1–7.
Sources never form from neighbouring water. Flowing water can replace air,
falls without losing level, spreads sideways with decreasing level, and
recedes when its source is removed. The server sends each change as a
`blockChange`; clients remesh the affected chunks. Flowing surfaces slope
between neighboring levels, vertical falls fill their cells, and currents
move players and dropped items. Entering water cancels accumulated fall damage.
Mining, placement, and attack rays pass through water; buckets target water.

Food is eaten by holding `eat` for 1.5 s with raw or cooked beef selected;
releasing it cancels progress. Eating slows movement and consumes one item.
Raw beef restores 3 HP and cooked beef restores 8 HP over roughly 3 s.
Golden beef is loot-only, restores full HP immediately on right-click, and
consumes one item. Holding the button does not consume another golden beef.
This healing is separate from natural regeneration, which starts 12 s after
the last damage and restores 1 HP every 3 s. Furnaces cook raw beef in 5 s.

Holding `glide` with a glider selected while airborne caps falling speed at
2 blocks/s and moves forward at 8 blocks/s along yaw. Releasing the button
stops gliding on the next input tick. A gliding landing takes no fall damage.
The `gliding` snapshot field drives first and third person canopy rendering.

Wind Boots multiply move speed by 1.25, including sprinting and flag-carrier
slowdown. With Spring Boots, a tap released before about 0.2 s gives a normal
jump. Hold jump on the ground for up to 1 s and release for a charged jump
up to about eight blocks high. Falls over three blocks
bounce at half impact speed, repeatedly until the bounce would be under one
block; crouching on landing cancels the bounce. Spring movement is predicted
with the shared physics and checked by the server. Heart Amulet raises maximum
HP to 25. Mending Charm begins regeneration after five seconds without damage
and heals one HP every two seconds. Ember Heart breaks on the first otherwise
fatal non-void hit, leaving 10 HP and one second of invulnerability; the
server broadcasts `emberBurst`. All worn accessories drop on death.

Throwing a Rift Orb opens a glowing oval portal at the impact surface for 10 seconds.
Any player entering it, except a flag carrier, teleports to safe ground outside
the portal owner's team keep. An orb landing in a keep's no-build zone
fizzles and drops as an item. An orb lost in the void is gone.
The portal never opens on top of the thrower. The server owns projectile
collision, portal collision, expiry, and destination.

The only world sizes are Small, Medium and Large. `WORLD_SIZES` in
`shared/worldgen.js` holds the layout values for each size. The seed,
occupied team count and world size determine one central island, one raised
island per occupied team, and tiny islands distributed in rings, farther out,
and above or below larger islands. Island planning finishes before terrain
is written. The central island keeps its root-like taper but extends about
45 blocks deeper than before. The void kill height is set well below the
lowest generated island, leaving an eel band at least 40 blocks high.

Natural terrain's top and bottom Y ranges are stored in a compact per-column
mask during generation. Later block placement and breaking do not alter it.
Eels use this mask to distinguish exposed bridges from protected island ground.

## Biomes and rivers

Low-frequency noise selects plains and forest on team islands, and plains,
forest and mountains on the central island. Height and tree density
blend across a broad transition band, while scattered surface patches avoid
hard color boundaries. Tiny islands inherit the nearest main island's biome;
faraway ones are plains or forest. Plains have broad flat open areas, gentle
rolls, sparse trees and more cows. Forests have gentle terrain with large flat
areas and closely spaced trees of varied size. Grass has one color everywhere.
Mountains have tall peaks, exposed stone on steep faces and grass/dirt on
gentle slopes; they have no snow or generated springs.
Houses occur in forest or plains; mountain sites favor towers. Loose chests
and underside ruins keep their normal placement rules.

The central island has 1 / 2 / 3 downhill rivers on Small / Medium / Large.
They start on high ground, prefer mountains, and carve channels 3–5 blocks
wide. Banks keep water in its channel until it reaches an edge. Generated
rivers avoid keeps and all structures and clear natural terrain from their
channels up to roughly ten blocks above the water without cutting another
island stacked overhead. Trees are generated after rivers, ponds and
structures, and cannot stand over water. Ponds are about 30% less common.

## Island generation

Island planning finishes before terrain
generation; each island has seeded terrain, while the larger islands have
caves, ore, ponds and trees. Team islands have keeps and spawn points.
Team island centers are `centralRadius + gap + teamRadius` blocks from the
world center. Small, Medium and Large use central radii 110, 155 and 210;
team radii 45, 65 and 90; and island spacing 12, 20 and 20 blocks.
World generation also places cave chests, abandoned houses,
stone-brick towers, underside ruins, and cave-connected dungeons.
Tiny islands have no caves or other structures; each holds at most one of a
loose chest or a dragon roost (see **Tiny islands**). There are no
loose surface chests on main islands. The counts and
chances are in each `WORLD_SIZES` preset. Keeps and surface structures use
median terrain height, filled foundations, and sloped margins; only keeps are
indestructible. Underside ruins are cliffside rooms embedded near the lower
island wall, with outward balconies. They have no built-in ladder or route
from the surface. Ruins have
missing and weathered blocks. Generated chests use
the tables in `shared/loot.js` (a `roost` table for roost nests; Rope Bundles are fairly common, crossbows
and grappling hooks uncommon, and Wind Axes and Ice Swords rare, less so in
central, dungeon and underside chests). Central island tables have more iron
(iron gear, ingots including copper and tin, gold coins), accessories and rare
gear, fewer bulk blocks and no wood or stone tools (`scripts/loot-check.js`); team island tables are weaker except cliffside
ruins, which retain their good underside loot. The server rolls slots on first open from
the world seed and chest position. Breaking one before opening it drops its
seeded contents. Player-placed chests start empty.
When wood is removed, the server checks nearby leaves in bounded batches.
Leaves without a path to wood through at most six adjacent leaves decay and
are sent as ordinary `blockChange` messages. Each decayed leaf has a 4%
chance to drop a sapling, and breaking leaves drops one 10% of the time
(`SAPLING_DROP_CHANCE`). The server schedules planted saplings to grow in
30 seconds (`SAPLING_GROW_TIME`),
sending the resulting tree as `blockChange` messages.

## Farming

Block 151 is farmland; 152–155 are wheat's four growth stages (`CROPS` in
`shared/blocks.js`). Items 324–329: wheat seeds, wheat, wood hoe (327 and 328, the old stone and iron hoes, are retired: saves load them as wood hoes)
and bread (3 wheat, heals 5). Tuning is `FARMING` in `shared/config.js`.

- `input.use` on grass or dirt (with no solid block or liquid above) while
  holding a hoe tills it into farmland, clearing a plant on top.
- Seeds are placed (`input.place`) only on top of farmland.
- Each stage lasts 35–70 s. A crop off farmland breaks. Breaking an unripe
  crop drops one seed; a ripe one drops 1 wheat and 1–3 seeds. Farmland
  drops dirt, and breaking it breaks the crop on top.
- `input.use` on a ripe crop harvests it straight into the inventory (extra
  drops fall) and replants it, keeping one of its seeds back.
- Plants (tufts, ferns, flowers, bushes, roots, vines) drop only when broken
  with a hoe (`HOE_DROPS` in `shared/blocks.js`): themselves, plus wheat seeds
  15% of the time from grass tufts and ferns. Broken by hand, by explosions
  or by losing their support, they drop nothing. Mushrooms, glow mushrooms
  and glow moss drop however they are broken.
- Feeding wheat to a cow (`talk` on it) puts it in love for 30 s; two cows in
  love within 8 blocks have a calf (in the first one's herd, announced with
  `entitySpawn`), then wait 5 minutes before breeding again.
- Calves (`COW_BABY`): cow snapshots carry `baby: true` (drawn at half size,
  with a half-size box). A calf follows its mother, grows up after 5 minutes
  (wheat fed to it takes 10% of the time left off), can't fall in love and
  drops nothing. Saves keep each cow's age and a calf's time left; a loaded
  calf follows the nearest grown cow of its herd.
- Grass spreads: each tick, 3 random columns within 40 blocks of each player
  are checked, and exposed top dirt next to grass (within one block up or
  down) becomes grass.

## Tiny islands

`WORLD_SIZES` in `shared/worldgen.js` holds the numbers. Small, Medium and
Large have 22–30, 34–45 and 50–66 tiny islands of radius 4–14, 5–17 and 5–20.
Each tiny island has a 10% chance to spawn one or two wild monkeys when there
is clear grass or dirt for them to stand on.
Each has an irregular, lobed outline, a grass surface over dirt with slight
height variation, and a stone underside tapering from about 0.6× its radius
deep in the middle, with root-like spurs. They have no caves or ponds. Radius
7 and up grow 1–2 trees (not on roosts).

On top of those, a second layer of tiny islands (40% as many again, radius
4–14 / 5–17 / 5–20's smaller range) floats 30–55 blocks above the highest
main island top, scattered over the play area out to the team islands' far
edge (`SKY_LAYER` in `shared/islands.js`; its own random stream, `tinyGroup`
4). They get the same contents as other tiny islands.

About 45% ring the central island, 25% ring the team islands, 15% are
scattered further out (up to team distance + team radius + 40 from the
center) and 15% are stacked over (70%) or under (30%) a main island, with
stacked locations weighted toward the center. Unstacked
ones mostly (80%) sit near the height of the nearer main island's surface
(offset by the average of two rolls in ±15); the rest anywhere from the
central surface −25 to the team surface +40. Stacked ones sit 25–40 blocks
above the terrain beneath or 15–30 below the underside. None reaches lower
than 30 blocks under the lowest main island's underside. Spacing between
islands and the keep buffer are as before.

Each tiny island holds at most one of: a dragon roost (radius 8 and up, 12%
chance, at most 1 / 2 / 4 per world by size), else a loose chest (70%,
`tinyIsland` loot: iron, iron gear and accessories, richer than other loose chests), else nothing. A roost is a rough ring of logs and stone
on the surface with scorched earth inside and around it, and one chest in the
nest (`roost` loot: iron gear, accessories, Golden Beef, Rift Orbs, often
modded). Its dragon is leashed to the island (radius + 20).

## Modifiers

Weapons, tools, armor and accessories can carry at most one modifier
(`shared/modifiers.js`). Each modifier has the same fixed value on every item.
Its name is a prefix (for example, "Keen Iron Sword") and the tooltip shows
the effect.

| Category | Items | Modifiers |
|---|---|---|
| Melee | swords, Ice Sword, Wind Axe | Sharp (+2 damage), Keen (−20% attack cooldown), Heavy (+45% knockback), Vampiric (35% chance to heal 1 HP on a hit) |
| Ranged | bow, crossbow | Power (+2 arrow damage), Quickdraw (−25% draw and load time), Far (+30% arrow speed) |
| Armor | leather, iron, dragonscale | Sturdy (+2 armor points), Light (+8% move speed), Thorns (2 damage to a melee attacker) |
| Accessory | all five | Vital (+2 max HP), Fleet (+8% move speed), Cushioned (−30% fall damage) |
| Hammer | hammers | Efficient (+30% break speed) |

Other items never have modifiers. Loot rolls them per chest entry
(`modChance`: about 15% for wood and stone gear, bows and leather armor, 30%
for iron gear and crossbows, 50% for the Wind Axe, Ice Sword and accessories,
and 60–70% in roost nests); a modded item gets one modifier with its fixed
value from `shared/modifiers.js`. Crafted items have none. Light and Fleet multiply, and are part of
the predicted movement (`moveScale`).

The anvil (crafted at a workbench from 6 iron ingots) holds one moddable item.
Its screen shows the item's modifiers and a Reroll button (`anvilReroll`)
that spends 2 iron ingots to replace them with a fresh roll.

## Dragonscale Armor

Crafted at a workbench from 8 Dragon Scales; never found as loot. 9 armor
points, and dragon fire does it no harm. It's drawn with the same armor pieces
in a dark scaled texture, and takes armor modifiers like any armor.

## Quarry Stones

Each team island contains 2 / 3 / 4 underground Quarry Stones on Small /
Medium / Large, plus 1 / 2 / 3 on its surface. At least 1 / 1 / 2 of the
underground stones border a cave or cavern. Each tiny island independently has
a 5% chance of one in its underside. Surface stones are embedded in open
ground with the top exposed, at least 10 blocks from the keep and clear of
its no-build zone, structures and water. Placement is deterministic from the
seed. All Quarry Stones keep the same open-face regrowth behavior.
Their hardness 8 exceeds the current hammers' strength. Breaking one, if a
strong enough tool becomes available, drops the Quarry Stone.
Each of its six faces independently attempts to grow ordinary stone into air
every `QUARRY_REGROW_TIME` (5 s). A player or mob blocks growth in that cell;
dropped items are pushed to nearby air. Clients show glowing cracks, occasional
sparkles and a particle puff on growth.

## Creative mode and spawn eggs

Only a localhost connection can toggle creative mode. The client gesture is
a double-click on the Flag World title, then clicks in the top-left, top-right,
bottom-right and bottom-left screen quadrants within 3 s. The server confirms
the toggle with `creative`; only that client shows the Creative Mode label.
Clicking the label while the pointer is unlocked turns creative off. Creative
mode gives access to the free catalogue and retains inventory on death.
Immortality, invisibility, infinite items, one-tick breaking and flight
permission are on when creative mode is enabled. Inventory recipes cost nothing.
Use the inventory controls to change these settings or set noon or midnight.
Double-tap jump to start or stop flying while flight permission is on. Jump rises, crouch descends, horizontal flight is twice
walking speed, and flight has no gravity or fall damage. Acquired items remain
when creative is turned off.

Spawn eggs exist for Cow, Dragon, Crawler and Void Eel. Air is excluded
from the catalogue. Right-clicking a solid block with one spawns the mob and
consumes the egg. Anyone holding an available egg can use it.


Goblin village/fortress generation uses the same deterministic seed, team count
and world size as other worldgen. Structure plans and entrance stages are kept
on the server and do not have a message. Hidden fortress shooters emit ordinary
`arrow` entities through `entitySpawn`, `state` and `entityDespawn`. Poison ticks
use existing `damage` messages; sensors and poison timers are server-owned and
add no wire fields. No creative overlay or colony messages are added.

## Baked client lighting and fullscreen

Torch ids 84 (floor) and 85–88 (wall facings) are new; all historical ids remain
unchanged. Torches drop item 84 and emit configured block light (default 12).
`input.place` supplies the existing face normal; the server validates floor or
wall support and selects the encoded facing. Removing support drops an attached torch. Four torches craft from one plank.
Lighting is derived client-side and adds no replication fields or server ticks.
Terrain workers (`LIGHTING.workers`, limited by the cores the browser can
spare) mirror the fetched blocks, light the samples needed for a chunk and
build its geometry. Edits reflood the affected region in their light caches.
The duel and Dragon Lord arenas use their own vertical sky rays outside the
main map's horizontal ray table.
Time of day changes a skylight shader uniform and never dirties chunk meshes.

Play enters fullscreen before setting ready or starting/reclaiming a match.
Esc always opens the pause menu (with Keyboard Lock active, the client
releases the mouse itself). Leaving fullscreen also opens the pause menu, and
clicking to resume re-enters fullscreen. A match
also installs a `beforeunload` confirmation, removed at match end/disconnection.
Keyboard Lock is requested when supported; it requires a secure context
(localhost or HTTPS), so ordinary HTTP LAN clients cannot capture browser
shortcuts through that API. Browser/OS permissions still govern key capture.

## Ancient Wise Monkeys, Ancient Monkeys and dialogue

- World gen (`shared/npcSites.js`) builds a shrine with a large chair on each
  team island, away from its keep, and records NPC seats in `world.npcSites`:
  a Ancient Wise Monkey per team, the Ancient Water Monkey in the gorge's river cave
  (in the gorge river if there is no cave; the server logs that) and the
  Ancient Lightning Monkey on the floor of a hollow storm cloud of Storm Cloud
  blocks (id 120) past the highland edge of the central island
  (`world.stormCloud`). The server spawns them at match start; they never
  respawn.
- Talking (`talk` / `speak`) is private to the player who asked.
- A Ancient Wise Monkey is a calm sage: to its own team it shares a saying
  (`WISE_MONKEY_SAYINGS` in `shared/npcLines.js`), never a gameplay tip, a
  hint about the world or a reaction to the match. Other teams get a kind but
  distant line (`WISE_MONKEY_STRANGERS`). The quest book does the teaching.
- A Ancient Wise Monkey can't be hurt or killed (`hp: null`) and never fights back.
  Its throne is shrine bricks (block 162), which nothing can break, so it
  can't be dug out from under either. The shrine's floor is ordinary stone
  bricks. Right clicking it also
  opens its team's quest book (`quests`).
- Ancient Monkeys cannot be damaged yet, only make sounds (`speak` with
  `sound`), and alternate sitting with standing (a chest beat), strolling and
  looking around within `NPC.ancientMonkey.walkRadius` of their seat. Their
  idle grunts, the chest beat and the storm cloud's flashes and thunder are
  client-side.


### Goblins (slices 1a and 1b)

The existing `entitySpawn`, `welcome.entities` and `state.entities` messages
also carry `goblinWorker`, `goblinSoldier`, `goblinArcher`, `goblinBrute`,
`goblinKing` and `goblinTotem`. Spawn descriptions include `name` (for the
kill feed), `hp` and `maxHp`.
Per-tick snapshots contain `{id,type,x,y,z,yaw,g}`. Positions and yaw are
rounded to two decimal places. `g` is the `GOBLIN_STATE` enum from
`shared/protocol.js`: 0 idle, 1 walk, 2 climb, 3 work (a worker hammering at
a repair; clients play the hammer animation); 4 fight and 5 flee are
reserved. Behavior decisions and paths remain server-owned; animations need
no per-action messages. Repairs (slice 1c) use the existing batched
`blockChanges`; a block a worker removes drops its item like a broken one.

These entities use the existing changed-only distance cadence (`u`: 1, 3 or
6 ticks) and snapshot interpolation. Existing `damage` and `entityDespawn`
messages confirm hits and deaths. Slots respawn Workers after 15 seconds,
Soldiers/Archers after 20 seconds, and Brutes after 45 seconds; the King and
Totem never respawn. Goblins don't repair, construct or siege yet.

Combat (slice 1b) uses existing messages only. Goblins fight players and
hostile mobs (Crawlers, Void Eels), never each other, the monkeys or dragons
(not even a dragon that hurts them).
Melee goblins (Soldiers, Brutes, the King) send `swing` when they strike and
hit with the normal mob damage and knockback; Archers shoot ordinary arrows
(`entitySpawn` of an `arrow`) that never hit goblins, cows or monkeys. A goblin
kill reports the goblin's id and name in `death` (`killerId`, `killerName`).
Melee goblins chase through gates only, give up past their leash or when no
walkable route reaches the target, then walk home; the King stays on the
Totem Hall floor and never climbs. Damage near the Castle deploys the soldier
reserve, and an area with an enemy inside (or a goblin hit there) pulls
fighters from adjacent areas until it has been clear for a while. While an
enemy is inside an area, its buildings release no one; ready goblins spawn
from the nearest safe area instead, posts and archers first, then patrols,
Brutes and workers. Destroying the Totem stops all respawns. The creative
host's invisibility (the existing `creative` toggle) hides them from goblins
like every other mob, turret and trap. Arrow turrets shoot goblins (and their
arrows hit them) like enemy players and hostile mobs. Existing `input.spawnEgg` hatches all six goblin egg items only for a
creative player (creative is granted only to the local host); no new message
is introduced. Historical item ids are unchanged.

## Runtime chunk loading and new materials

`CHUNK_LOADING` defines 8 horizontal chunks around each connected live player,
including the column's full height. Team islands and their 16-block margin
are always loaded. Outside loaded columns, entities, dropped-item/projectile
physics, containers, water propagation, sapling growth, quarry regrowth,
turrets and garrison releases sleep and resume when loaded. No backlog of
physics ticks is replayed. Fixed-tick player prediction is unchanged.
Dormant mobs are omitted from changed-state replication; their descriptions
remain in welcome and clients keep their last state. Client mesh/lighting
loading remains governed by view distance. Terrain buffers remain resident
and deterministic generation still runs once at match startup.

Block 121 is Glass; smelting one Sand yields one Glass. Item 305 is Charcoal;
smelting one log yields one Charcoal, and one Charcoal smelts eight items.
Iron generation retains half of its original seeded candidates. New creative
eggs 306–309 spawn working, Wise, Ancient Water and Ancient Lightning Monkeys;
310 spawns a Goblin Totem. Every living creature/NPC kind has a creative egg.
Historic and reserved ids remain intact.

## Elemental islands and lava

When `ELEMENTAL.enabled` is true, seeded generation adds one fire and one ice
island on opposite sides of the central island, outside the normal island ring.
Their radii are 25/30/35 for Small/Medium/Large. They sit low above the void eel
band and have no bridges. `world.specialIslands` records the fire temple's
21×21 flat area and the ice glacier's hollow cavity.
`ELEMENTAL.rollPerSeed` can later switch the always-present pair to a seeded
chance.

Lava sources spread at most three horizontal blocks. Their flow simulation runs
once per nine server ticks, one third of water's rate. Lava emits block light
15 and destroys dropped items. Contact with water turns a lava source to stone
and flowing lava to stone or cobble. Players and mobs in lava take four damage
per second without armor reduction; Dragonscale Armor halves lava damage.
Standing on a Magma Block deals one damage per second unless crouching or
wearing Dragonscale Armor. Packed Ice and Ice have low ground friction in the
shared predicted physics. Water placed on the fire island evaporates with a
`steamPuff`; water placed on the ice island freezes to Ice after five seconds.
A Lava Bucket fuels 100 furnace smelts or 500 seconds of boiler burn, then
returns an empty bucket in the fuel slot or as a dropped item if occupied.

## Fire Temple, arena and Dragon Lord

The seeded Fire Temple occupies the fire island's recorded flat area. Its
stepped entrance leads past lit braziers into a pillared hall with two lava
channels, an inner sanctum with a throne, and a rear portal room. The sanctum
and portal frame reject breaking, even with creative breaking enabled. The
Ancient Fire Monkey spawns on the throne, uses the Ancient Monkey's sounds and
restless behavior, and cannot yet be damaged. Its egg is item 321.

The fire portal is a 5×7 Chiseled Basalt frame with a glowing 3×5 interior.
`FIRE_TEMPLE.portalGated` in `shared/config.js` is false by default. The portal
leads to a separate arena region in sparse world chunks beyond the playable
islands; its exit portal returns to the temple. `world.dragonArena.bounds` and
the player's server-owned `inArena` track arena membership. Clients detect it
from position and switch sky, fog and ambience. Arena chunks are meshed only
within the player's view distance and simulated only while a player is nearby.
All player building, breaking, Rope Bundle placement, Rift Orbs and spawn eggs
are rejected in the arena. Boss scripts alone may remove/restore pillars and
raise/lower the outer lava ring. Falling into its lava lake is lethal. Items
dropped on safe arena ground remain there until recovered or destroyed by lava.

The Dragon Lord sleeps until a player approaches within 20 blocks. On wake,
his HP is 400 plus 150 per additional player then in the arena. He has ground,
air and enraged phases at 70% and 40% HP. Each attack announces its direction,
area or impact location before damage. During the air phase he hovers at the
perch, shoots aimed/fan/rain volleys, and dives after three volleys. Melee hits
reflect fireballs (the server also checks each ball's last few positions, so
lag doesn't cost the swing); arrows and bolts can hit him on the perch. Melee
and arrows hit his body, head, tail and wings, and players are shoved out of
his grounded body. Pillars crumble
after several fireball hits and restore on reset. The fight resets when no
living player remains in the arena; after death he never respawns. His death
animation ends with a Dragon Crown, 8–12 Dragon Scales and a Dragon Heart
dropped on the main platform. The boss music uses the existing music volume
setting and starts on wake, fading on death or reset.

If a requested seed fails the gorge or required village placement constraints,
the server and browser worker use the same `generateWorldWithNoise` helper to try
deterministic derived seeds up to `WORLDGEN_RETRY.attempts`.
The requested seed remains in `welcome.seed`; both server and client resolve it
to the same successful world and record the resolved seed as `world.seed`.


## Commerce, automation and defense

- **Hostility** (`server/hostility.js`): arrow turrets, guard monkeys, lookouts
  and monkey arrows share one rule. Hostile to a team: other teams' players and
  tamed monkeys, goblins, Crawlers, Void Eels and dragons. Never: its own
  players and monkeys, wild and baby monkeys, cows, Wise and Ancient Monkeys,
  Sky Merchants. Turrets switch target when one dies or leaves range.
- **Reinforced walls** (block 160): 1 iron ingot + 10 stone bricks → 10 at a
  workbench; hardness 5 (iron hammer), 6 s break time (4× stone bricks),
  `blastArmor` 6 (stone bricks 3, everything else 1): explosions must hit
  them that many times harder than their hardness alone needs.
- **Spyglass** (item 331): 2 bronze + 1 glass. Held with right click: zoom,
  1.6× fog and far plane (chunks mesh that far for 20 s after), a lens
  vignette, and the name of the player nearest the crosshair within 260
  blocks. No attacking while looking (`input.scope`). In a Lookout's tool
  slot it doubles its range and names targets.
- **Gold coins** (item 330), stack to 64; move like any item.
- **Merchant Depot** (block 161, container `depot`): one placed per team.
  Placing it needs the team's own island, a dock direction facing away from
  the center island (within ~70°), the airship's dock (15 long, 7 wide, 4
  below to 12 above the depot) plus an 8-block lead-in straight out to be
  free of solid blocks and liquids, and a clear way in: a route
  (`approachPath`) starting 140 blocks out at 0°, ±30°, ±60°, ±90° or ±120°
  from straight out and curving in to arrive along the dock, with 4 blocks of
  open space around it (`checkDepotSite`, `APPROACH` in `shared/merchant.js`;
  clients outline the dock and dot the route while you hold a depot). A
  refused placement sends a `notice` with the reason and keeps the item.
- **Sky Merchant cycle** (`server/merchants.js`): during the day (time of day
  0.02–0.46) with a depot, a clear dock and a clear route (chosen again
  each morning, so building in the way of one route makes it take another),
  the team's airship flies in along that route over 30 s, bow first, docks,
  and the merchant steps off beside the depot. At 0.46 he walks back aboard
  and the ship backs out the way it came. Off the ship he has gravity: dig
  out the ground under him and he falls (into the void he dies, like a killed
  merchant); with no ground beside the depot he stays on the gangway. Killed (enemies only), he drops nothing; the ship leaves and a
  new merchant (new name and look) arrives the next morning. Stock refills
  each morning. Day numbers keep counting up (creative Set day/night moves
  forward to the next noon or midnight).
- **Economy** (`shared/merchant.js`): fixed buy and sell lists; requested
  goods chosen from the seed pay more than their materials but less than
  buying the materials back. `node scripts/commerce-check.js` proves that no
  chain of buying, crafting, smelting, crushing and alloying sells for more
  than it costs.
- **Depot selling**: while docked, every 5 ticks one full batch of the first
  sellable stack is sold if its coins fit the coin slots.
- **Baby monkeys**: 48 coins for a team's first, ×1.5 (rounded) for each one
  after, all match (merchant deaths don't reset it). They grow up after 5
  minutes; until then they take no role but Idle and nothing targets them. A bought
  baby starts wild and is tamed by winning its game, like any wild monkey.
- **Quests** (`shared/quests.js`, `server/quests.js`): a short book of key
  technologies and findings, in three chapters with no fixed order. "A Brand
  New Adventure" is open from the start. "Monkey Business" opens for a team
  when any member first holds a bronze ingot. "Beyond the Island" is a
  discovery chapter: it opens when a member first sets foot on the central
  island or meets the goal or reveal of any of its quests. Any chapter also
  opens the moment one of its quests completes. A quest completes whenever its
  goal is met by team progress (items obtained, crafted, placed, and
  milestones counted by `TeamProgress.event` or recorded once by
  `TeamProgress.discover`: taming, trades, kills, `flagCaptured`,
  `meet:<npc>`, `meet:allAncients`, `visit:center|fire|ice`,
  `fishCaught:<where>`, `drawbridgeExtended`...), whether or not its
  prerequisites are done; it then opens the quests after it, and its
  unfinished prerequisites stay unfinished. Places are checked once a second
  (`Game.noteDiscoveries`). Challenges are feats that exist for their reward
  (no prerequisites). Rewards are small items or loot crates, claimed once
  per team at the Ancient Wise Monkey: the first claim wins, later ones (even in the
  same tick) are refused. No notices are sent. Every team has the same
  quests; progress is separate. Saves keep opened chapters, completions,
  claims, team progress and each player's `seen` marks.

## Automation: signals, Steam Assembler, blueprints

Ids are `AUTOMATION_IDS` in `shared/config.js` (blocks 173–220, item 345);
tuning is `SIGNALS`, `ASSEMBLER`, `COW_BABY`, `RANCHER`, `OPERATOR`,
`MONKEY_SIGNAL` and `BLUEPRINT`.

- **Signal blocks** (`shared/signals.js`) keep their state in the block id,
  so on/off changes are ordinary `blockChange`s: wire 173/174 (off/on),
  lever 175–184 and button 185–194 (off: floor, then walls facing 0–3; on:
  the same), pressure plate 195/196, day sensor 197/198, clock 199/200,
  lamp 201/202, AND/OR/XOR/NOT/delay/latch gates 203–214 (off/on pairs),
  Monkey Signal 215/216, Signal Extender 219/220. Every variant drops its plain item. Levers and
  buttons go on the floor or the side of a block (like torches) and break
  without it; plates need a block below.
- **Power** (`server/signals.js`): every power input lights wire up to
  `SIGNALS.wireRange` (32) blocks away, counted along wire face to face
  (wire touching the input is at distance 1), the same tick. There are no
  strength levels: wire in range is fully on, wire beyond it is off, and a
  wire is on while any input reaching it is. Inputs are sources that are on
  (lever, button for 1 s, plate while a player, monkey or creature stands
  on it, day sensor while `dayTime < 0.5`, clock for 0.25 s every 1–60 s)
  and lit gates (from their top and bottom faces); every gate starts a
  fresh 32 blocks. A block is powered by a powered wire touching it, a
  source that's on touching it, a powered block touching it, or a lit gate
  right above or below it. Ordinary blocks never pass power on.
- **Powered blocks**: a lever, button or pressure plate powers the block
  it's attached to (the wall it hangs on, or the block under it) if that
  block is a solid full-cube building block (`conductsPower`: no glass,
  leaves, doors, ladders, rope, signal blocks, shaped blocks or blocks with
  a tile entity). While the source is on, the block powers everything
  touching it on any face (wire, gate sides, reactors) the same tick, with
  the source's team, so a lever on one side of a wall drives wire on the
  other. It never relays: wire and gate outputs never power a block, a
  powered block never powers another, and wire touching it counts from the
  source (distance 1), so it never starts a fresh range. Levers, buttons and
  plates drop when their support goes. Wire beyond the range of every input
  in an old save simply goes dark. Wire is drawn linking to every non-air
  neighbour.
- **Gates** read their four sides and answer one tick later: AND 2+ sides,
  OR 1+, XOR an odd number, NOT none; delay follows its sides after
  1–100 ticks (default 10), shifting both edges so a pulse keeps its
  length; latch flips on each rising edge; the Signal Extender turns on a
  tick after any side is powered and off only once its sides have been off
  for its hold time (2–200 ticks, default 20), a new input restarting the
  wait, so it stretches short pulses. Gate loops are
  fine (a NOT wired into itself blinks); a runaway circuit is capped at 4096
  gate changes a tick.
- **Right click** (`input.use`) flips a lever, presses a button, cycles a
  clock's period (1, 2, 3, 5, 10, 15, 30, 60 s), a delay gate's delay
  (1, 2, 4, 10, 20, 40, 100 ticks) or an extender's hold (2, 4, 10, 20, 40,
  100, 200 ticks); clocks, delay gates and extenders answer with a
  `notice`. Crouching with a block places against them instead.
- **Reactors** act when their power changes (and when first seen powered):
  doors open while powered and close after (never on someone; it tries again
  every second), drawbridges extend and retract (`Drawbridge.command`,
  retried while moving or short of steam), explosive barrels are lit with
  the lighter's 3 s fuse, lamps and Monkey Signals light. Reinforced doors and drawbridges
  only count signal blocks placed by their own team. The Steam Assembler
  ignores signals.
- **Steam Assembler** (block 217, container `assembler`, fluid kind
  `assembler`): crafts its chosen recipe from every inventory touching it
  but the one on its output side, taking only from the slots automation may
  take from (`takeSlots` in `server/containerPorts.js`, the same rules
  monkeys use: chest slots, a furnace's output, another assembler's buffer;
  never boilers, tanks, drawbridges, anvils or blueprint benches). It has no
  input slots: its one slot (`slots[0]`) is an output buffer, which every
  tick pushes what fits into the inventory on its output side through the
  slots a monkey would use (`insertSlots`: ore into a furnace's input, fuel
  into its fuel). A craft starts only when the buffer has room. Players can
  take from the buffer; it drops when the block breaks and is saved. 2 s
  and 30 steam a craft (its own store holds 120, filled from pipes at
  40/s). Each craft records `assemblerCrafted` for the team.
- **Blueprints**: item 345 (stack size 1) whose one `mods` entry is
  `{id:"blueprint", value, name, tip, size}`; `value` is a layout id on the
  server (`server/blueprints.js`): `premade:<key>` for the built-in library,
  `c<n>` for ones saved in the match (saved with the match). Layouts record
  each cell's block in its plain state (doors closed, signals off, crops
  unripe); liquids, leaves, unbreakable and unobtainable blocks are left out.
  The Blueprint Workbench (block 218, container `blueprintBench`, locked to
  its team) saves one, makes library ones, and hosts a build job: a
  Blueprint in its slot placed nearby, which every Builder targeting the
  workbench builds (see `machineAction`). Neither saving nor a job may touch
  another team's island or keep.

## Explosives and defensive infrastructure

- **Sulfur** (`CROPS.sulfur` in `shared/blocks.js`): a farm crop (blocks
  163-166) planted from sulfur seeds like wheat. It never grows wild; seeds
  come from the Sky Merchant (`sulfur_seeds` offer) and loot chests. A mature
  plant drops 1 sulfur and 1-3 seeds, so farms are renewable; farmer monkeys
  plant and harvest it like any crop.
- **Gunpowder** (1 sulfur + 1 charcoal → 2, no station), **grenades** (2
  gunpowder + 1 copper → 2, workbench), **explosive barrels** (6 gunpowder
  + 4 planks + 1 copper, workbench) and the **lighter** (1 gunpowder + 1 iron,
  workbench; reusable, no durability or fuel). A Steam Assembler can make all
  of them.
- **Explosions** (`server/explosives.js`, tuning in `EXPLOSIVES`): damage to
  entities falls linearly with distance and is scaled by 0.4 through solid
  blocks; nobody on the same team as whoever set it off is hurt. Blocks take
  `power * (1 - d / blastRadius) / resistance`, where resistance is
  `max(0.5, hardness / 2) * blastArmor` (dirt and wood 0.5, stone 1,
  stone bricks 7.5, reinforced walls 15, spike barricades 3, unbreakable
  blocks never); damage adds up across explosions and a block breaks at 1.
  A block broken by an explosion drops only `dropChance` of the time
  (barrels 25%, grenades 40%: Minecraft's explosion decay); a broken
  container's contents always drop. Grenades never damage spike barricades.
  Explosions push everything loose within `damageRadius`: players and mobs
  (knockback), dropped items, grenades and lit barrels. A barrel's blast
  destroys dropped items when `itemStrength` (3) scaled down with distance
  beats their toughness (`itemToughness` in `shared/items.js`: 0 flammable,
  1 most blocks, 2 metal and accessories, 3 fireproof dragon/fire things); a
  grenade's never destroys items. Lava destroys dropped items below
  toughness 3 (`HAZARD`; fire, later, will be 1). An explosion lights
  barrels in its blast with a 0.5-0.9 s fuse and flings them away from it.
- **Barrels**: `use` on one while holding a lighter lights it (any block whose
  def has `ignite`, dispatched by `Explosives.light`); right clicking with
  anything else does nothing. Lit, the block becomes a lit barrel entity
  (`litBarrel`, like primed TNT): it hops, falls, slides and gets pushed
  like a block-sized item for its 3 s fuse, then explodes where it is
  (over the void it falls out and is gone). Unlit barrels break into their
  item. Lit barrels (position, velocity, fuse) and accumulated block damage
  are saved; lit barrel blocks from older saves become lit barrels again.
  Block 168 (`LIT_BARREL`) is no longer placed.
- **Spike barricades** (`server/spikes.js`, `SPIKES`): solid blocks owned by
  the placing team (saved). Anything hostile to that team (`isHostileTo`)
  touching one takes 3 damage and knockback, at most every 0.75 s; an enemy
  breaking one by hand takes 2 damage every 0.75 s of breaking. Enemy arrows
  add 0.2 block damage per hit (crossbow bolts 0.4).
- **Drawbridges** (`server/drawbridge.js`, `DRAWBRIDGE`): a container
  (`kind: "drawbridge"`) on the steam network, owned by the placing team and
  facing the way they looked. Its view adds `team, dir, side, length, width, target
  ("extended"/"retracted"), stored, extended, progress, moving,
  steamStored, steamStorage, steamAvailable, steamCost, planks, required,
  status` and `message` (a refusal). It keeps its own steam store (up to
  96), filled from its pipes at up to 20 a second. Each extend or retract
  costs `steamCost` (4 per section: length × width), taken at once when the command
  arrives, from the store first and then the connected pipes, boilers and
  tanks; without enough the move doesn't start. Once moving it slides
  `BLOCK.BRIDGE_DECK` sections (solid; broken ones drop 3 planks) out or in
  every 0.4 s (`drawbridgeSlide`: the first row lane by lane, then a whole
  row at a time) to the end whatever happens to the steam,
  and refuses commands until it stops. An obstructed first section means no
  move, only a `drawbridgeJog`; an obstruction further out stops it just
  short of the obstruction (it never goes back), and so does running out of
  planks. The lanes move as one: an obstruction in any lane stops them all. Sections are built once from 3 planks in its slot and
  stored when retracted; breaking it drops its planks and stored sections'
  planks.
  Statuses: Extended, Retracted, Extending, Retracting, Insufficient steam,
  Missing construction materials, Obstructed. The
  crusher also keeps a small steam store (20), filled from its pipes and
  spent as it works; its view adds `steamStored`, `steamCapacity`.

## Fishing

- Rods, bait, bite timing and loot tables: `shared/fishing.js`; server
  simulation: `server/fishing.js`; crates: `lootCrate`/`ironboundCrate` in
  `shared/loot.js`. Inputs: `fish` (right click with a rod: cast, or reel
  in), `crate` (right click with a crate: open it). `fishingBait` C2S
  `{item}` sets the player's bait (kept on their inventory; the `inventory`
  message carries `bait`). Bobbers are entities (type `"bobber"`, `{id,
  owner, x, y, z, where, bite}`), sent to everyone when they move or a bite
  starts or ends. Fisherman monkeys (role `fisherman`, config `fishSpot`,
  `castDir` 0..3) use the same rules, ten times slower; after each catch it
  walks to its destinations to put it in, then back to its spot to cast again
  (with `collect` off it leaves the catch at its feet and keeps fishing).
- Void fishing counts only just above the void's kill depth (`voidY + 4`),
  below where Void Eels swim. A hooked Void Eel (tier 2 void) is reeled up
  the line from the bobber to land beside whoever hooked it: it hunts a
  player who hooked it; one hooked by a monkey hovers within 4 blocks of
  where it landed for 2 minutes (only going for players near that spot),
  then follows the line back down to the void.


## Ancient Monkeys: duels, claiming, defense and raids

Data per element in `shared/ancients.js`, the system in `server/ancients.js`,
fighting in `server/ancientBoss.js`, tuning in `ANCIENT` (`shared/config.js`).
Rivals: Fire and Ice, Water and Lightning; a team holds at most one of each pair.

- **Unclaimed** Ancients sit at their seats and can't be hurt. Talking offers
  a duel (`ancient` `"offer"`), refused while your team holds its rival ("I
  will not join one who works with the Ancient [Rival] Monkey."), while you
  carry a flag, or while it is dueling.
- **Duels** happen alone in its arena: a round floating platform
  (`ANCIENT.arenaRadius`) far past the world's +z edge, one per Ancient so
  several duels can run at once, generated from the seed on both sides
  (`world.ancientArenas`, also in `world.extraRegions`). Same layout for all;
  floor block, sky, fog and song per element. No building, breaking or Rift
  Orbs there. The player starts opposite the Ancient and the fight begins
  `countdownSeconds` (3) after arriving. Losing (0 HP, falling off, leaving)
  is not a death: the player returns where they started with the HP they
  had. Winning returns both; it kneels at its seat and only the winner's team
  can claim it (right click) within `kneelSeconds`, else it gets up unclaimed
  and healed. Only claims are announced (`announce`).
- **Fighting**: very fast on the ground and in the air; it flies and hovers
  freely. Common attacks: melee, a throw (a dodgeable grab, then the player is
  hurled across the platform and shot at in the air), a dash, a jumpable
  shockwave, and a growing orb held overhead then slammed down where its
  target was when it locked (no ground marker; the Fire Monkey's orb and blast
  are `orb.fireScale` (1.5x) bigger). Element attacks: fire's charged nova and
  burning ground; lightning strikes (marked 1 s ahead), teleports and storm
  lines (strikes are the Lightning Monkey's main attack, raids included,
  where it also calls them down on walls); ice illusions (shatter on a hit; the real one breathes mist), frost
  breath, ice walls and hail; water's tidal wave, whirlpool and a bubble that
  traps a player (pinned, rising) until they break out by attacking. Phases at
  66% and 33% HP add attacks and speed. In the open world its impacts break
  blocks of hardness up to `breakStrength` (4) in their way; its explosive
  attacks damage blocks through the explosion system; keeps never break.
- **Claimed** Ancients fight their team's enemies (and are enemies to other
  teams' turrets, guards and Ancients: a raider and a defender fight; dragons,
  Crawlers and Void Eels it hits hunt it back). Its posts must lie in its home
  zone: its team island plus half the gap to the central island all round
  (never the central island); in a fight it may chase past that. Claiming
  resets its mode, posts and block toggle, so nothing carries over between
  teams. Once claimed it waits `homecomingSeconds` (5) and then reappears at
  its post by the keep. On patrol it waits `patrolWait` (15 s) at each post;
  stuck on the way it finds a way round (`AncientBoss.flightPath`) and
  reappears where it's going only if there is none; it never flies more than
  `maxFlyHeight` above where it's going.
- **Taming Rod** (item 344, creative inventory only, no recipe or loot):
  right click a wild working monkey to tame it, or an Ancient to claim it
  (rival rule still applies). Outside creative mode it does nothing. Turret stands at its first point (or by the
  keep) using ranged attacks, melee when an enemy is in melee reach; patrol
  flies between its points. "Destroy blocks while defending" is off by
  default. Out of a fight it heals quickly; shut in on the way, it reappears
  where it's going. Enemies beat it in the open; at 0 HP it kneels and any
  enemy team not holding its rival may claim it, else it returns to its seat
  unclaimed.
- **Raids**: the target team is warned 10 s ahead; it flies by the central
  island to their island, hovers and bombards it, attacks their players and
  monkeys near the keep, strikes their walls when nobody is about, and comes
  home after 60 s or at 25% HP. Each Ancient has its own cooldown. Not while
  the sender carries a flag.
- Claimed and kneeling state, modes, points, cooldowns are saved
  (`ancients` in the save); a duel isn't (the player is saved where they
  came from).
