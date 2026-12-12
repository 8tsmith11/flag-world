# Flag World

A multiplayer LAN 3D voxel game played in the browser, heading toward
Minecraft-like gameplay (inventory, block breaking/placing, entities, tile
entities such as chests). One player hosts by running the server; everyone,
including the host, plays by opening `http://<host-ip>:3000`.

## Tech constraints

- Plain JavaScript (ES modules), no TypeScript, no build step, no frameworks.
- Server: Node + Express (static files) + ws (WebSockets).
- Client: Three.js served from node_modules via an import map.
- Server is authoritative. Clients only send inputs and render state.

## Conventions

- Code in `shared/` runs on both server and client. It must only import other
  `shared/` modules or packages listed in the import map (`three`,
  `simplex-noise`), using relative paths inside `shared/`.
- Client code imports shared modules by absolute URL (`/shared/...`).
- Every WebSocket message type is listed in `shared/protocol.js` and documented
  in `PROTOCOL.md`. Update both whenever a message is added or changed.
- Movement (including crouching and its edge protection) is a fixed-tick
  simulation (`shared/physics.js`). Each client input
  is exactly one tick. The client predicts its own player with the same code
  and replays unacknowledged inputs on each server state, so the physics must
  stay deterministic.
- A server runs a lobby, then one match until it stops (`server/game.js`).
  Match players outlive their connection and are reclaimed by name; see the
  connection flow in `PROTOCOL.md`.
- World generation is deterministic from the seed, the player count and the
  world size (`WORLD_SIZES` in `shared/worldgen.js`: Test, Tiny, Small,
  Medium, Large) and the core choice; clients don't generate it in a match,
  the server streams it (see "World streaming" below). Test is the small slab world.
  The others are floating islands (`shared/islands.js`) and are tuned from
  that config plus the constants at the top of `islands.js`. Sizes differ in
  the center island's width and its gap to the ring (`WORLD_SIZES`);
  `ISLAND_LAYOUT` (ring and scatter thickness, keep spacing) is shared and
  `islandLayout(size)` derives the rest, world width included. Caves are worm tunnels (smooth noise-steered
  paths carving round tubes) carved into each island's buffer (`carveCaves`)
  before fragment removal. The Test
  world is carved by the same code (as one square "island"), plus a tunnel
  near the first keep. Use
  `world.sizeX`/`sizeY`/`sizeZ`, not constants.
- The fire and ice islands (`shared/elementalIslands.js`) shape their
  surfaces from the world's smooth noise (`iceTerrain`, `fireTerrain` in
  `ELEMENTAL`): rolling snowfields, and jagged but continuous fire ridges with
  surface blocks in patches. Lava pools and the frozen lake are level; lava
  falls are flowing lava fed by a source on the edge. The Ancient Ice Monkey
  sits in the glacier's hidden cavity (`placeAncientIceMonkey`). The fire
  temple (`shared/fireTempleArena.js`) has a stepped roof, a framed front
  doorway and a doorway behind the throne to the portal room. Goblin bricks
  (and the hidden poison shooters) can't be broken or blown up for now.
- Structures claim space in order (keeps, the goblin village, monkey
  shrines and NPC sites, then houses, towers, dungeons) and record a box in
  `world.structures`. `prepareSurface` reshapes and clears the ground
  `PREPARE_MARGIN` blocks around a footprint, so `surfaceSite` keeps that
  margin clear of other boxes; anything new that reshapes ground must do the
  same (`node scripts/structure-sites-check.js`).
- Chunks are sparse. `World` allocates chunks only after a non-air
  block is written and missing chunks read as air. Terrain workers build
  detail within the client view distance and the LOD renderer fills in the
  rest of the fixed horizon.
- Block changes made after generation go through `world.setBlock`;
  the server records them (for saves) and broadcasts `blockChange`; streamed
  chunks already include them.
- Block types live in `shared/blocks.js` with their properties (solid,
  transparent, color, breakable, hardness, breakTime, drops, shape, tileEntity).
  Block ids are bytes; never renumber. Ladders and doors encode facing/open/half
  in the id (ranges `BLOCK.LADDER`, `BLOCK.DOOR`), are drawn as thin boxes by
  the mesher (`shape`), and are placed/toggled by the server (`Game.stepPlace`,
  `stepUse`, `breakBlock`).
  Logs have an axis like Minecraft's: `BLOCK.WOOD` stands upright and
  `WOOD_X`/`WOOD_Z` lie sideways (one item, wood; placed along the clicked
  face's normal, `logAlong`; turned by `turnLog`; test with `isLog`).
  Water and lava advance one block per fluid update (`server/water.js`,
  `server/lava.js`): cells queued during an update wait for the next.
- Items live in `shared/items.js`: every block id is also an item id; other
  items (hammers, swords, ladder, door, ingot) start at 256, with ids in
  `shared/itemIds.js`. Hammer strength/speed and sword damage/cooldown are in
  `shared/tools.js`. Recipes have a `station` (null or 'workbench'); smelting
  and fuel are data in `shared/recipes.js`. Chests and furnaces are
  containers: tile entities (`server/containers.js`, in `world.tileEntities`)
  that the server ticks and sends to everyone viewing them. Faced blocks
  (furnace, chest) have one id per facing (`FACED`). The inventory is 36 slots
  (hotbar 0-8) plus a cursor stack. It's server-owned (`server/inventory.js`), and the client only sends
  clicks and crafts.
- Loot-only gear: Wind Axe and Ice Sword are melee entries in `SWORDS`
  (`shared/tools.js`: knockback scale, lift, frost, `breaks: false`); the
  crossbow (`Game.stepCrossbow`), Rope Bundle (places a `BLOCK.ROPE` column in
  `Game.stepPlace`) and grappling hook tune from `shared/config.js`. Rope is
  climbable like ladders (`isClimbable`), and the frost slow and grapple pull
  are player physics state (`slowTicks`, `grapple`, `hookCooldown`), so
  prediction replays them.
- Item modifiers are data in `shared/modifiers.js` (pools by the item's
  `modCategory`); a stack may carry `mods: [{ id, value }]` and then never
  merges. Anything that moves stacks must keep `mods` (`Inventory.addStack`,
  `spawnItem(..., mods)`). Effects read `modValue(stack, id)` where they apply
  (`shared/tools.js`, `Player` stat helpers). Loot entries roll them via
  `modChance`; the anvil (a container) rerolls them (`Game.anvilReroll`).
- Hostile mobs: Crawlers (`server/crawler.js`) and Void Eels (`server/eel.js`)
  live in `Game.mobs`; dragons in `Game.dragons`, leashed to a home island
  (central island and roosts; never team islands). Dragons breathe fire and
  also swoop, bite and tail-whip (`DRAGON_SWOOP`, `DRAGON_MELEE`): physical
  hits that dragonscale's fire immunity doesn't stop. Leaves are no cover
  (fire burns them); a pursuing dragon smashes soft blocks it touches
  (`DRAGON_SMASH`, `dragonSmashable`: never natural ground, and never while
  not pursuing) and circles round other cover (`scripts/dragon-check.js`).
  All three share `server/provocation.js`: player damage makes them hunt the
  attacker until they lose sight of them for `PROVOKE_FORGET_TIME`. Worldgen
  picks Crawler spawn points (`world.mobSpawns`) and roosts (`world.roosts`).
  Wandering Void Eels stay below the main islands' undersides (the lurk
  ceiling in `server/eel.js`), and one caught over an island (a pit on top)
  finds its way back to the void (`escapeRoute`).
- There is one world clock (`Game.clock()`): the sky, night behaviour and the
  Sky Merchant's days all read it, and creative "Freeze time" holds it
  (`frozenClock`; `dayTime` carries `frozen`).
- Day/night is visual only: the server sends `dayTime` in `welcome`, clients
  run the clock from `state` ticks and `render/sky.js` lights the scene.
- Breaking a block needs the held item's tool strength (bare hands are
  `HAND_STRENGTH`) >= its `hardness` and holding the break button on it for `breakTime`. Progress
  is counted per input tick on the server (`Game.stepBreaking`). Placing and
  dropping are also fields of the per-tick `input`, so they apply in order with
  movement.
- Capture the flag: world gen builds a keep per player (`buildKeep`, `keepAt`
  in `shared/structures.js`); the server runs flags
  (`server/flag.js`, `Game.updateFlags`). Rules are in `PROTOCOL.md`.
- Combat is server-owned: HP, punches (`Game.stepAttack`, confirmed with a
  server raycast), knockback (the `kx`/`kz` part of player physics state, so
  prediction replays it), deaths and respawns. The world floor exists only
  under the world, so walking off an edge falls into the void.
- Inventories are server-owned (`server/inventory.js`); the client only renders
  the `inventory` message. Item ids are block ids for now.
- Dropped items are entities (`server/item.js`, physics in `stepItem`). They
  are announced with `entitySpawn`/`entityDespawn` and appear in `state` only
  on ticks they move.
- `npm run check` syntax-checks all JS and imports server/shared modules; run
  it after changes.
- Entities render from a per-type model factory in
  `public/js/render/entityRenderer.js`: a 3D block model (THREE.Group) or a
  camera-facing sprite (`createSpriteModel`). The player and item models are in
  `public/js/render/models.js`, shared by the world, the first-person arm
  (`viewModel.js`, drawn in a second pass after clearing depth) and the
  inventory preview.
- `DEBUG` in `shared/config.js` toggles the FPS / coordinates overlay, which
  only shows in creative mode (`DebugHud.setCreative`).

## Commerce, automation and defense

- Hostility is one rule (`server/hostility.js`): arrow turrets, guard and
  lookout monkeys and monkey arrows only target what `isHostileTo(team, x)`
  allows (other teams' players and tamed monkeys, goblins, Crawlers, Void Eels,
  dragons). Use it for anything new that picks targets.
- Sky Merchant (`server/merchants.js`, economy and docking in
  `shared/merchant.js`, tuning in `MERCHANT`): one depot per team
  (`BLOCK.MERCHANT_DEPOT`, container `depot`), placed on the team island's far
  edge with a clear dock (`checkDepotSite`). The airship is an `airship`
  entity (`merchants.ships`, sent to everyone each tick it moves); the merchant
  is an NPC (`skyMerchant`). Prices are fixed lists; any change to them,
  recipes, smelting, crushing or alloying must keep
  `node scripts/commerce-check.js` (no-arbitrage check) passing. Requested
  goods come from the seed (`merchantRequests`). No buying past a tech
  step: offers with `requires` (copper, tin, iron ingots) stay locked until
  the team has found one of those items itself, and loot-only gear (`rare`
  offers) is a small daily rotation, one of each (`offersFor`, `rareOffers`).
  Starter (team) island chests hold no iron (`noIron` in `shared/loot.js`).
- Monkeys: roles in `shared/monkeys.js`; guard and lookout logic in
  `server/monkeyGuard.js`; operator, rancher, builder and the Monkey Signal
  switch in `server/monkeyAutomation.js` (mixed into `MonkeyWorkers`); Collect drops (`config.collect`),
  Seeds/Saplings Deliver or Discard (`config.surplus`), destination slots
  (`config.destSlots`, `SLOT_OPTIONS`) and courier/collector destination item
  lists (`config.destFilters`, `routes`) in `server/monkeyWorkers.js`. New
  config fields must default when a saved config lacks them (`parseConfig`).
  Quarry monkeys of a team share their areas in world-aligned lots
  (`quarryLots` in `shared/monkeys.js`; claims in `server/workLots.js`,
  `MonkeyWorkers.lots`, leased, never saved): strict layer order, a claim
  reserves only the cells its tool can break. Builders of one workbench job
  share it the same way (4x4x1 lots, each lot column bottom-up, claims only
  on cells they can do; `builderWork`). Anything new that several monkeys
  share should use `WorkLots`.
  Monkey Signal rounds: tasks that begin a unit of work carry `starts: true`
  and role work checks `m.mayStart`; `nextTask` refuses them while
  switched off unless `m.wake` (set when the signal comes on, read only
  there, cleared at the next think) lets one round start. Anything new a
  monkey does must mark where its rounds begin.
  Babies (`m.baby`, `growAt`) start wild (tamed by their game, which each wild
  monkey picks once: `m.tameGame`) and take no job but Idle until grown.
  Monkeys work from close by (`spotsNear`, `workReach`), swing an arm when
  they use things (`gesture`), and back off from targets they couldn't get to
  (`m.failed`, `failBackoff`; a nearby block change clears it) instead of
  walking back and forth. Items a monkey drops at a ground destination are
  marked (`monkeyDrop`) so it doesn't gather them again.
- Quests: data in `shared/quests.js`, team books in `server/quests.js`;
  follow "Quest book design rules" below. A short book of key technologies
  and findings. Chapters open on their `unlock` goal (`unlockGoal`; a
  discovery chapter also on any of its quests' goals or reveals) or when any
  of their quests completes; locked chapters aren't shown. Quests complete
  whenever their goal is met, prerequisites or not (completion only reads
  team progress: `TeamProgress` obtained, crafted, placed and
  `event(team, key)` milestones); instrument new mechanics with an event
  rather than special cases. What shows is `questStates`. Rewards are small
  items or loot crates, claimed once per team; challenges are feats with
  their own emblems. Members get their copy (team book plus their own
  `seen` marks for the "!") in the join message and a `quests` message
  whenever it changes (`QuestBook.sync`). No quest notices.
- Ancient Wise Monkeys can't be damaged (`hp: null`); their throne is
  `BLOCK.SHRINE_BRICKS` (unbreakable) so they can't be dug out. Any tamed
  adult monkey with a weapon in its tool slot fights back when attacked
  (`holdsWeapon`, self-defense through `guardTick`).
- Machine screens share `public/js/machinePanels.js`; containers report a
  `status` string in `view()` explaining why they aren't working.
- `TeamProgress`, quest books, depots, baby purchases and merchant stock are
  saved (`server/save.js`); ships and merchants are not (they fly in again).
- Checks: `node scripts/commerce-check.js`, `node scripts/merchant-check.js`,
  `node scripts/monkey-duty-check.js`, `node scripts/monkey-work-check.js`,
  `node scripts/quest-check.js`,
  `node scripts/explosives-check.js`, `node scripts/drawbridge-check.js`,
  `node scripts/ancient-check.js`, `node scripts/automation-check.js`, plus `npm run check`.
- Ancient Monkeys: per-element data in `shared/ancients.js` (one duel arena
  each, `world.ancientArenas`); system in `server/ancients.js`, fighting in
  `server/ancientBoss.js`, tuning in `ANCIENT`. Rules in PROTOCOL.md.
  Planned, not built yet (don't implement until asked):
  - Upgrades for claimed Ancients, to keep them viable late game. Upgrades
    reset whenever an Ancient is claimed by another team (reclaimed).
  - Ancient quests: each Ancient offers quests that can be completed while
    it is unclaimed (at its seat, in its default starting mode) or, once
    claimed, by the team that claimed it. (This reverses the earlier "no
    quests" decision for Ancients.)

## Automation: signals, Steam Assembler, blueprints

- Signals: block kinds and their id encoding in `shared/signals.js` (the
  on/off state and lever/button attachment live in the block id, so state
  changes are ordinary block changes), simulation in `server/signals.js`
  (`game.signals`), tuning `SIGNALS`, ids `AUTOMATION_IDS` (blocks 173-220).
  Each power input (a source, or a gate's top and bottom) reaches wire up
  to `SIGNALS.wireRange` (32) blocks away along the wire, with no strength
  levels; every gate starts a fresh range. Each input's reach is
  flood-filled only when wire or a source or gate comes or goes, never per
  tick; at runtime a wire is on while its count of on inputs reaching it
  is above 0, so a flip walks only that input's reach and updates arrive
  the same tick (`maxCellsPerTick` guards runaways). To go further, put a
  gate on the line: the Signal Extender (an off-delay gate: on a tick after
  any side is powered, off once its sides have been off for its hold time;
  stale offs carry an old `gen` and are ignored) is the one meant for it.
  Gates answer a tick later (that
  step is what keeps loops from locking up; `maxGateChangesPerTick` caps a
  runaway). Ordinary blocks never relay; gates output only from top and
  bottom, and only lever/button/plate supports become powered blocks.
  Reactors (doors, drawbridges via `Drawbridge.command`, barrels via
  `Explosives.ignite`, lamps, Monkey Signals) act on power edges and retry
  when blocked; anything new that reacts to power goes in
  `SignalSystem.evaluate`. Reinforced doors and drawbridges only count
  signal blocks of their own team (`signals.placed`). Settings (clock
  periods, delays, extender holds and holds in progress, latches, teams)
  are `signals.save()`d.
  Powered blocks: a lever, button or plate powers the block it's attached
  to (its def's `support`) when `conductsPower(id)` (shared/blocks.js:
  solid full-cube building blocks only), with the source's team. That
  block powers everything touching it as part of the source's reach
  (touching wire is at distance 1); it never relays (wire and gate outputs
  never power blocks, a powered block never powers another). A source's
  support changing (`supportOf`) rebuilds the reaches.
- Steam Assembler (`server/assembler.js`, `ASSEMBLER`): a container and
  steam machine (fluid kind `assembler`, ticked by `FluidSystem.tick` like
  the drawbridge). Every inventory touching it except the one on its
  output side is an input; it crafts into a one-stack buffer that pushes
  into the output side each tick. Which slots automation takes from and
  puts into is one module, `server/containerPorts.js` (`takeSlots`,
  `insertSlots`), shared with monkeys: use it for anything new that moves
  items between containers. `takeSlots(assembler)` is just the buffer, so
  assemblers chain. It uses the ordinary
  recipes, so commerce-check's no-arbitrage rule covers it. It never reacts
  to signals. It replaced the Craftsman role (saved Craftsmen load as Idle in
  `parseConfig`).
- Blueprints: format, turning and materials in `shared/blueprints.js`;
  registry, the workbench container and the library in
  `server/blueprints.js` (`game.blueprints`). The Blueprint item keeps its
  layout id in its one `mods` entry, so every stack path keeps it. The
  built-in library is `server/blueprintLibrary.json` (creative "Save to
  Library" writes it; `node scripts/make-blueprint-library.js` regenerates
  the starter set). The workbench (team-locked) hosts the build job: a
  Blueprint in its slot and a placement (`job`, within `BLUEPRINT.jobRange`);
  Builders target a workbench (`config.bench`) and keep their own supply.
  Captures and jobs never touch another team's island or keep
  (`enemyGround`). A job may repeat the blueprint along its own axes
  (`job.repeat`, caps in `BLUEPRINT`); code reads a job through `jobPlan`
  (the wanted block at a world cell), never a list of its cells, and ghost
  blocks draw only lots near the viewer. The workbench's full-screen
  editor (`public/js/blueprintEditor.js`, 3D view in
  `render/blueprintPreview.js`: the chunk mesher on a small World) saves
  through the bench's `edit` control: a new id, the save cost, and new
  block types must be held (`editProblem`, operations and warnings in
  `shared/blueprintEdit.js`). Blueprints' top-down pictures (tooltips,
  Library and Build tabs, the editor's minimap) are drawn by
  `public/js/blueprintTops.js` from `blueprintTop` data, made once per id
  on the server (`topView`) and cached by id on clients. Builders place through `Game.placeBuilt`, which does
  everything placing by hand does (containers, fluids, turrets, spikes,
  teams, both door halves): use it for anything else that places blocks for
  a team.
- Calves: `Cow.makeCalf`/`grow` (`COW_BABY`); `Game.canFeedCow` and
  `wheatCow` are the one feeding path for players and Ranchers;
  `hurtCow(cow, amount, attacker, collect)` can hand drops to a monkey.
- Client: signal, assembler and bench models in
  `public/js/render/signalParts.js` (mesher and item models), their screens
  in `public/js/automationPanels.js`, Builder ghost blocks in
  `public/js/render/ghostBlocks.js` (only while that monkey's screen is
  open).

## Explosives and defensive infrastructure

- Explosions go through `server/explosives.js` (`Explosives.explode`), which
  hurts entities with the game's friendly-fire rule and damages blocks by
  resistance (`blastResistance(id)`, from hardness, the one strength stat,
  times `blastArmor` on the three blast-proofed blocks); anything new that blows up should use
  it. Barrels are lit only through `Explosives.ignite(x, y, z, { source,
  seconds })`, the single trigger entry point for later pressure plates or
  remote detonators. Players light things only with the lighter: a block
  def's `ignite` kind plus an `IGNITERS` entry (server/explosives.js) makes a
  new block lightable. Grenades never damage spike barricades. Lit barrels are entities
  (`LitBarrel`, like primed TNT) that blasts push; blasts push loose items
  and destroy them by toughness (`itemToughness`, shared/items.js; grenades
  never destroy items), and broken blocks drop only `dropChance` of the time.
- Spike barricades (`server/spikes.js`) remember the placing team and use
  `isHostileTo` for contact, breaking and arrow damage; their caltrop shape
  (four body diagonals, eight points) is `shared/spikeGeometry.js`.
- Drawbridges (`server/drawbridge.js`) are steam containers driven only
  through `Drawbridge.command(game, node, action, value)` (the UI's
  `machineAction` today; levers or plates later). Steam machines keep their
  own steam store (boiler, crusher, drawbridge). A move's steam is paid in
  full up front (store first, then `FluidSystem.draw`), then it runs to the
  end without steam; it takes no command while moving. A bridge is up to 32
  rows long and 5 lanes wide: extending opens the first row to full width
  lane by lane, then all lanes slide out together a row per step
  (`drawbridgeSlide`); retracting runs in reverse. A blocked first section
  only jogs (`drawbridgeJog`); an obstruction further out, in any lane, stops
  every lane there (never going back, so blocking the end can't drop people
  off it). Sections are paid for once
  and conserved: never add a path that creates or deletes deck sections
  without going through `stored` or dropping their planks.
- New block shapes for these live in `public/js/render/defenseParts.js`
  (shared by the mesher and item models); explosion, fuse and grenade
  effects in `public/js/render/explosionEffects.js`.
- Check: `node scripts/explosives-check.js`.

## Fishing

- Rod attributes, bait, bite waits and loot tables are data in
  `shared/fishing.js` (`ROD_STATS`, `BAIT`, `FISHING_LOOT`); rod modifiers
  are the `rod` category in `shared/modifiers.js` (reforged at the anvil).
  The server (`server/fishing.js`) decides casts, bait, conservation (one
  roll per attempt), bites and catches; bait choice is per player
  (`inventory.bait`). Fisherman monkeys: `fishermanWork` in
  `server/monkeyWorkers.js`. Hooked Void Eels are ordinary `VoidEel`s
  (`hooked()` in server/eel.js: reeled up the line, then hunt the player or
  hover for the monkey, then home down the line). Check:
  `node scripts/fishing-check.js`.

## Quest book design rules

Permanent rules for the Ancient Wise Monkey's quest book (`shared/quests.js`,
`server/quests.js`, `public/js/questScreen.js`). Follow them in every update
that adds or changes gameplay mechanics, quests or chapters, not just quest
book work. `node scripts/quest-check.js` enforces what it can.

Current chapters: **A Brand New Adventure** (open from the start; the welcome,
the first tools, farming, fishing, gunpowder, signals, iron, monkeys,
blueprints, the Sky Merchant and dragons, plus the challenges), **Monkey Business**
(opens on a team's first bronze ingot; only what genuinely needs bronze:
waterworks, steam power, the drawbridge, the Steam Assembler, lava fishing) and **Beyond the
Island** (discovery chapter; opens on first setting foot on the central
island or any of its quests' goals or reveals: the fire island and the
Dragon Lord, the frozen island, Void Eels, the Ancient Monkeys).

### A short book

- Quests mark key technologies and findings only, not every mechanic.
  Tooltips, hover text and machine screens explain the details. Keep the
  book around 20 milestones (quest-check caps it); prefer folding a new
  mechanic into an existing quest's sentence over adding a quest.
- A quest is one or two short sentences. Only a genuinely complex system
  (the welcome, monkeys, waterworks, the Sky Merchant) gets a few short
  paragraphs (`long: true`), and then teaches by example rather than listing
  everything (one worked monkey job, not every role).
- Mechanics the player can already use are explained plainly. Places,
  creatures and legendary things may be hinted at instead ("an island that
  burns, low beneath the others"), never mapped out.
- No notices for quests or chapters. The only signs are in the book (a "!"
  on a chapter with something new for that player, a ✓ on finished quests,
  a 🎁 on a reward waiting) and a gold "!" over the team's Ancient Wise Monkey.
- The Ancient Wise Monkey's voice lines are a calm sage's sayings: never gameplay
  tips, world hints or reactions to the match.

### Chapters

- Chapters are meaningful stages of technological development or discovery,
  not gameplay categories. Prefer expanding existing chapters over new ones.
- Give chapters creative, thematic names. Never number chapters (no
  "Chapter II", numerals or ordinals, in data, UI or quest text).
- No assumed order: chapters open independently. A chapter's unlock goal
  must be directly relevant to its contents, and completing a whole chapter
  is never required to open another.
- Locked chapters don't appear in the book, and nothing says how to open
  them. Any chapter also opens the moment one of its quests completes.
- Never hide accessible mechanics behind unrelated requirements: if a
  mechanic can be reached without a chapter's requirement (crafting, buying,
  looting, finding), its quest belongs in a chapter the player already has.

### Quests and prerequisites

- `deps` are real technological steps only, same chapter only, and never
  artificial links between independent nodes. Exploration, creatures and
  discoveries generally stand alone.
- A quest completes whenever its goal is met, prerequisites or not. It is
  then done, its reward can be claimed and the quests after it open, while
  its unfinished prerequisites stay unfinished. Completion only reads team
  progress (`TeamProgress`: obtained, crafted, placed, `event` / `discover`
  milestones), which is always recorded, so anything done before a quest is
  shown counts. Instrument new mechanics with an event, not special cases.
- What a team sees (`questStates`): done and open quests (prerequisites done)
  are readable; the quests right after them show a grey, unclickable title;
  anything further along a chain isn't shown, except unfinished
  prerequisites a shown quest needs to connect back, as "???". `secret`
  quests are "???" until reachable; `hidden` ones stay off the graph until
  their `reveal` goal is met.
- The book never restricts gameplay, crafting, combat or exploration.

### Rewards and challenges

- Rewards are small: a few useful items, or a loot crate for a random reward.
  Not every quest needs one. Claimed once per team at the Ancient Wise Monkey, by
  whoever claims first; simultaneous claims must never pay twice (the claim
  checks and marks without yielding).
- Challenges (`challenge: true`) are feats that exist for their reward:
  marked as challenges, each with its own emblem
  (`public/js/challengeEmblems.js`), no prerequisites and nothing depending
  on them. Their goals use milestones the server already records.

### Graph layout

- Branching graphs, not one linear chain: one quest per cell, no line
  through another quest, no crossing lines (quest-check verifies these).
  Challenges sit in their own row. New quests must fit the existing layout.

### Multiplayer

- Chapter unlocks, progress, completion and claims are shared by the team;
  any teammate's actions count. Every team has identical quests with
  independent progress.
- The "!" marks are per player (`seen`, saved with the player); everything
  else is team state.
- Quest state is authoritative on the server and sent through `quests`
  messages: changes reach teammates immediately (`QuestBook.sync`), and
  joining or reconnecting players get their copy in the join message.

### When adding new gameplay content

- Decide whether it is a key technology or finding that deserves a quest, or
  just a sentence in an existing one (usually the latter).
- If it gets a quest: pick the chapter whose requirement doesn't hide it,
  decide whether it genuinely needs a prerequisite, make sure its goal is
  detected (a `TeamProgress` item or `event` / `discover` milestone recorded
  on the server), and keep its text to a sentence or two.
- Update affected quest text so it matches the implementation (check numbers
  against the config they come from).

## Central cores, far terrain and graphics

- World sizes: the central island's radius is `centralRadius` (Small 220,
  Medium 310, Large 420); `heightRadius` caps how tall and deep its terrain
  is (the island's thickness, gorge and river-cave depths read it), so a
  wide island isn't also proportionally thick. Village, cave, house, tower,
  dungeon, dragon, eel, pond and river counts in `WORLD_SIZES` scale with the
  central area; team, tiny, fire and ice islands sit outside it at the same
  gaps. Fire and ice islands use `ELEMENTAL.radius` (50/60/70) with spires,
  pools, falls, lake and glacier scaled to match.
- Central cores (`shared/cores/`, tuning `CORE` in config): each world picks
  one (`pickCore(seed, choice)`: Void Pit, Volcano, Abyssal Sea, Great Tree,
  Crystal Crater), built at the middle of the central island. The core choice
  (`'random'` or a core id) is a generation input like seed, team count and
  size: the host picks it in the lobby (`lobbyUpdate.core`), it goes to
  clients in `lobby`/`welcome` and is saved (`save.core`). Core radius is
  `CORE.radiusFraction` of the central radius, plus `CORE.buffer`
  (`coreReserveRadius`); `world.reservedZones` keeps villages, the fortress,
  goblins, random structures, ponds, tiny islands, caves and rivers out of
  it, and the regional terrain blends to zero there. One module per core
  with the interface documented in `shared/cores/index.js` (`column` shapes
  terrain inside the reserve, `build` runs before caves, `decorate` last);
  `world.core` records kind, centre, radius and `data` (e.g. the Void Pit's
  orb and lightning anchors). Every core leaves `center`: the spot for a
  future boss or control point. Cores do nothing yet.
- The Great Tree (`shared/cores/greatTree.js`) has tapering, split boughs
  supporting an overlapping, uneven crown with openings for skylight.
  Separate lower limbs keep their tips and forks entirely below the canopy.
  `node scripts/great-tree-check.js` checks the canopy, skylight openings,
  exposed limbs and walk-in chamber at Small and Large scales.
- Core blocks: crystal (light, not a signal source), meteorite, void stone,
  moss, giant leaves (the Great Tree: sky light filters through them
  instead of stopping) and ancient wise wood (the Great Tree's trunk and
  roots; crafts into ancient wise planks, a building block, and burns like
  wood). `skyFilter` on a block def dims sky light per block
  passed through (`LIGHTING.skyFilter`); water uses it, so deep water goes
  dark, and the mesher darkens deep water surfaces too.
- Block textures: tile names in `shared/blockTextures.js` (`TEXTURE_TILES`),
  drawn on canvases in `public/js/render/chunkRenderer.js` (`blockAtlas`) in
  the block's own base colour, and full blocks mapped to a tile in
  `TILE_OF` (`public/js/render/chunkMesher.js`). Every natural terrain block
  has one; ice goes in a see-through textured pass (`frosted`). New natural
  blocks should get a tile too. The canvases are drawn in
  `public/js/render/blockTiles.js` and which tile goes on which face is
  `blockFaceTiles` (shared/blockTextures.js), used by the mesher, item models
  (`createItemModel`) and item icons: block items' icons are pictures of
  their models (`public/js/render/itemIconRenderer.js`; shaped blocks with a
  drawn SVG icon are listed in `rendersIcon` to use the model instead).
  Shaped block item models are built from the same box lists the mesher
  draws (`blockParts.js`, `signalParts.js`, `defenseParts.js`,
  `shared/fluidModels.js`), turned to face the viewer; a part with `tile`
  and `side` puts an atlas tile on one face (gate name plates). Item model
  materials of tiles are shared; free models with `disposeModel`.
- Client core effects (`public/js/render/coreEffects.js`): Void Pit lightning
  arcs with a crackle and a black swarm round the orb, visual and sound only,
  while the camera is near.
- World streaming: the server (`server/worldStream.js`) sends metadata,
  horizontal light rays and the versioned LOD column index before
  `welcome`. Match clients fetch voxels on `chunkRequest`, prioritizing the
  immediate area and prefetching in the direction of view and travel
  (`render/terrainPriority.js`). Once the two-column halo is present, one
  worker lights the samples the mesh needs and builds the mesh. Workers
  receive column buffers and exact-block edits and transfer geometry plus
  entity light samples back. The worker pool leaves two logical cores
  available for the browser and rendering. Block changes apply to held
  columns. World metadata stays plain data. Look and capture still generate
  locally (`worldGeneration.js`). Wire formats are in `shared/worldStream.js`
  and PROTOCOL.md.
- Far terrain (`render/lodRenderer.js`, `lodWorker.js`) reaches
  `FAR_TERRAIN.distance` for every match client. One mesh per 8×8 chunk-column
  region uses 4×4 cells, with compatible cells merged into 8×8 cells farther
  out. Fine boundary cells join regions at both resolutions. Server
  summaries carry block IDs, sky exposure, emission and narrow feature
  spans. Player edits normally refresh the summary within 500 ms, and
  bulk rebuilds have a per-tick budget. Columns retain mixed-material towers,
  tree trunks and crystal features even when the wider runs omit them.
  Exposed construction materials and edited solids carry precise spans, so
  the worker can merge coplanar faces and keep walls, roof lines and openings.
  The server rebuilds edited spans from the saved block changes on load.
  Ground, broad trunks and leaf canopies are separate height spans. The
  8×8 pass combines ground and retains vegetation at 4×4 or its original
  trunk width. Far faces use atlas averages, day/night lighting, weaker
  face contrast at distance and fog from the sky. LOD vertices store
  quarter-block positions relative to the region and byte colours and light.
  Stars use the background depth so far terrain occludes them.
- Handoff is per 16³ chunk. Detail dithers in as chunks finish and fades
  back to LOD across `FAR_TERRAIN.fadeDistance` blocks as the camera leaves.
  Detail meshes stay cached through that band. The packed chunk mask covers
  extra arena bounds and also controls boundary skirts. Duel offers prefetch
  the destination platform, and LOD is suspended inside the duel arena.
- The client skips buried chunks. Worker light caches are trimmed around the
  meshed area and only entity samples are stored on the main thread. The
  creative debug HUD shows recent download, neighbour, lighting, meshing and
  handoff p50/p95. Lighting and meshing timings report worker compute times.
- Graphics presets and Auto vary detailed distance, the distance where
  8×8 LOD cells take over, and pixel ratio. The fixed LOD horizon and sky fog
  are shared across presets. Auto samples after the detail queue settles.
- `node scripts/terrain-benchmark.js [size] [lod] [detail] [pixelRatio]`
  uses external Playwright and port 3017, with the same settings as
  `look-capture.js`. It measures a cold streamed Crystal Crater view
  and fixed flight, with four reported logical cores. `--coverage` verifies
  region geometry and reports its total buffer size. `node scripts/terrain-lod-check.js`
  checks feature summaries, stream encoding and edit broadcasts.
- `node scripts/worldgen-benchmark.js [seeds] [teams] [sizes]` prints
  generation time and memory per size (one child process each).
- Atmosphere and effects scale with the graphics preset (`effects` in
  `GRAPHICS.presets`, 0 Low to 3 Ultra; tuning `ATMOSPHERE`). One set of
  shared uniforms (`ATMOS`, `public/js/render/atmosphere.js`) drives fog
  (haze from the detail edge while far terrain is on, height fog, fog banks,
  desaturation, sun-lit fog colour), the sky dome (`render/sky.js`: horizon is
  the fog colour, Milky Way, aurora, twinkling and shooting stars) and terrain
  light touches in `litMaterial` (sky/ground tint, sun-facing faces, cloud
  shadows, flicker, underwater caustics). Materials that should match the
  world's fog call `patchFog`. Water and lava have their own materials
  (`render/waterMaterial.js`): the mesher gives liquid faces a `waterFlow`
  attribute (direction and foam) and the pattern slides along it. High+
  renders through `render/postFx.js` (bloom from surfaces pushed past white by
  `GLOW_BOOST`, sun glare and flare; Ultra god rays and heat shimmer) and runs
  `render/ambientParticles.js` (fireflies, leaves, snow, embers, wisps,
  fall mist). Clouds: soft sunlit puffs, with a darker second sheet on High+.
- `public/capture.html` renders the fixed Large Great Tree scene in
  `LOBBY_CAPTURE`. The still camera builds full meshes through the world
  bounds for every chunk in view, including small plants beyond the match's
  fade distance, with no LOD. `npm run lobby-shot` (`scripts/capture-lobby.js`) retakes
  `public/img/lobby.png` in one step: its own server on port 3018, Playwright found or
  installed once into `~/.cache/flag-world-tools`, one line of output.

## File layout

```
server.js                    Entry: Express static files, WebSocket server, LAN IP printout
server/
  game.js                    Authoritative game: lobby, match start/reclaim, world, players, 20 Hz tick loop
  player.js                  Server-side player (socket, input queue, physics state, inventory)
  inventory.js               36 slots + cursor stack: pickup, clicks, crafting
  item.js                    Dropped item entity
  arrow.js                   Arrow entity: flight, swept collision, sticking
  cow.js                     Cows and herds: wandering, panic, following players holding wheat
  pathfind.js                A* over standable blocks for walking mobs
  dragon.js                  Dragons: patrol, landing, leash, fire breath
  crawler.js                 Crawlers: wandering, hunting, wall climbing, bites
  eel.js                     Void Eels: patrol under an island, chase exposed players
  provocation.js             Shared grudge (provoked target) and line-of-sight test
  ancients.js                Ancient Monkeys: duels, kneeling, claiming, defense (turret/patrol), raids, saves
  ancientBoss.js             How an Ancient fights: flight, moveset, element abilities, telegraphs
  worldStream.js             World streaming: metadata, ray table, far-terrain summaries, chunk columns
  flag.js                    A player's flag: home / carried / dropped / captured
  hostility.js               Who turrets, guard/lookout monkeys and monkey arrows may target
  merchants.js               Sky Merchant: daily airship visits, trading, depot sales, baby monkeys
  monkeyGuard.js             Guard (patrol, pursuit, melee/bow) and lookout (reports) monkeys
  monkeyAutomation.js        Operator, Rancher and Builder roles, Monkey Signal switch (mixed into MonkeyWorkers)
  signals.js                 Signal wire networks, sources, gates and reactors
  assembler.js               Steam Assembler container: recipe from adjacent inventories on steam, output buffer
  containerPorts.js          Which container slots automation takes from and puts into (monkeys, assembler)
  workLots.js                Shared work lots: leased claims (quarry pits, builder jobs) and the lot score
  blueprints.js              Blueprint registry and library, Blueprint Workbench container
  blueprintLibrary.json      Built-in premade blueprints (data; creative Save to Library writes it)
  quests.js                  Team quest books: completion, rewards, seen marks, depot requests
  explosives.js              Grenades, explosive barrels (fuses, chain reactions) and explosions
  spikes.js                  Iron spike barricades: team ownership, contact, breaking and arrow damage
  drawbridge.js              Steam-powered drawbridge container: sections, steam, controls
  containers.js              Chest and furnace tile entities: slots, shift-click, smelting
shared/                      Runs on server and client
  modifiers.js               Item modifier pools, rolls, names and tooltip lines
  config.js                  Constants: DEBUG, Test world size, chunk size, view distance, physics, gameplay
  blocks.js                  Block type registry and properties
  items.js                   Item registry: blocks as items, tools, ladders, doors
  itemIds.js                 Ids of non-block items
  recipes.js                 Crafting recipes (with stations), smelting and fuel data
  tools.js                   Hammer and sword stats
  world.js                   Sparse chunked voxel storage (World, Chunk), tile entity map
  worldgen.js                World sizes config, seed parsing, generateWorld, the Test world
  cores/                     Central cores: index (registry, pickCore), geometry, util, one module per core
  islands.js                 Floating-island world gen (center, middle ring, outer scatter, bridges)
  structures.js              Keeps, sand shores, trees, seeded PRNG shared by the generators
  physics.js                 Deterministic player/item movement and voxel collision
  raycast.js                 Voxel raycast (crosshair block) and ray/box tests (punch targets)
  protocol.js                Message type names, phases, entity type names
  worldStream.js             Streaming formats: world metadata, chunk column RLE, ray table, LOD runs
  pack.js                    Compact binary packing of plain data (typed arrays, Maps, Sets)
  merchant.js                Merchant prices, requested goods, dock geometry, merchant looks
  quests.js                  Quest book chapters, quests, goals and knowledge text
  spikeGeometry.js           Spike barricade caltrop boxes (four body diagonals)
  signals.js                 Signal block kinds, on/off and attachment encoded in block ids
  blueprints.js              Blueprint layouts: encoding, turning, placement cells, materials
  blueprintEdit.js           Blueprint editing: palette, save check, resize/shift/turn, warnings
public/
  index.html                 Page shell and import map
  css/style.css
  js/
    main.js                  Client entry: screens, networking handlers, fixed-tick input loop, render loop
    graphicsSettings.js      Graphics presets, detailed range, LOD cell size and Auto quality
    lodWorker.js             Builds far-terrain LOD meshes from per-column cell summaries
    net.js                   WebSocket wrapper: JSON and binary frames (held in order while loading)
    worldStreamClient.js     Receives the streamed world; fetches and drops chunk columns around the camera
    input.js                 Keyboard, pointer-lock mouse look, mouse buttons, hotbar selection, key hook
    hotbar.js                Hotbar HUD
    itemIcon.js              DOM item icons for the hotbar and inventory
    hoverTips.js             One floating popup for every [data-tip] hover description
    inventoryScreen.js       Inventory / workbench / furnace / chest screen: slots, cursor, recipes, preview
    hud.js                   Health bar, kill feed, flag grab bar, notifications
    merchantScreen.js        Sky Merchant trade screen
    ancientScreen.js         Ancient Monkey duel offer, countdown, claimed controls and point picking
    ancientMusic.js          Each Ancient's duel song while in its arena
    render/ancientEffects.js Ancient fights: telegraphs, orbs, projectiles, waves, bursts, health bar
    questScreen.js           Ancient Wise Monkey quest book: chapters, graph, details
    challengeEmblems.js      Drawn emblems for quest book challenges
    machinePanels.js         Shared machine/depot screen layout (slots, gauges, recipes, status)
    automationPanels.js      Steam Assembler and Blueprint Workbench screens
    blueprintEditor.js       Full-screen blueprint editor: layer grid, tools, palette, whole-blueprint operations
    blueprintTops.js         Blueprints seen from above: pictures cached by id (tooltips, library, editor minimap)
    lobby.js                 Lobby and match-in-progress screens, remembered name
    spectator.js             Free-fly camera for eliminated players
    localPlayer.js           Client-side prediction and reconciliation
    debug.js                 Debug HUD
    render/
      scene.js               Renderer, camera, lights, fog tied to view distance
      clouds.js              Drifting cloud layers (island worlds)
      sky.js                 Day/night: sun, moon, stars, sky dome and fog color, lights
      atmosphere.js          Shared atmosphere uniforms: fog, sky colour, terrain light touches
      waterMaterial.js       Flowing water and lava materials (reflections, glints, foam), glow boost
      postFx.js              High+ post effects: bloom, glare and flare, god rays, heat shimmer
      ambientParticles.js    High+ particles: fireflies, leaves, snow, embers, wisps, fall mist
      mesher.js              Chunk -> BufferGeometry (visible cube faces; shaped blocks as colored boxes)
      chunkRenderer.js       Prioritizes nearby and visible chunks, installs meshes and fades in detail
      lodRenderer.js         Far-terrain LOD: coarse region meshes past the view distance
      coreEffects.js         Central core effects (Void Pit lightning, crackle, swarm)
      entityRenderer.js      Remote entity models, snapshot interpolation, player animation
      models.js              Player model (body, head, arm), item models (cubes, hammer)
      blockTiles.js          Block texture tiles (canvases) for the atlas, item models and icons
      itemIconRenderer.js    Inventory icons of block items, drawn from their 3D models
      viewModel.js           First-person arm and held item
      blockHighlight.js      Targeted block outline and break progress overlay
      flagRenderer.js        Flags, carried flags on backs, light beams, return puffs
      grappleLine.js         Grappling hook rope and hook head while a pull is on
      merchantModels.js      Sky Merchant (octopus) and airship models
      depotRenderer.js       Lantern signs over Merchant Depots (lit while docked)
      blockParts.js          Box models for the workbench, furnace and chest
      turretRenderer.js      Arrow turret heads (createTurretModel in models.js), aimed from server state
      defenseParts.js        Box models for barrels, spikes, drawbridges and bridge deck
      signalParts.js         Box models for signal blocks (connected wire, gate name plates), the assembler and blueprint bench
      ghostBlocks.js         A Builder's blueprint as translucent blue/red/green cubes
      blueprintPreview.js    The blueprint editor's 3D view (chunk mesher on a small World)
      explosionEffects.js    Explosion fireballs, smoke and debris, fuse sparks, grenade beeps
      drawbridgeEffects.js   Drawbridge sections sliding out and in, and an obstructed bridge's jog
scripts/
  check.js                   `npm run check`
  worldgen-benchmark.js      Generation time and memory per world size
  automation-check.js        Signals, gates, assembler, Monkey Signal rounds, operator/rancher/builder, calves, blueprints, quarry lots
  make-blueprint-library.js  Regenerates the premade blueprints in server/blueprintLibrary.json
PROTOCOL.md                  WebSocket message reference
```
