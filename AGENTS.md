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
  world size (`WORLD_SIZES` in `shared/worldSizes.js`, re-exported by
  `shared/worldgen.js`: Small, Medium, Large); only those three are sent to
  clients. They are floating islands (`shared/islands.js`) and are tuned from
  that config plus the constants at the top of `islands.js`. Sizes differ in
  the center island's width and its gap to the ring (`WORLD_SIZES`);
  `ISLAND_LAYOUT` (ring and scatter thickness, keep spacing) is shared and
  `islandLayout(size)` derives the rest, world width included. Caves are worm tunnels (smooth noise-steered
  paths carving round tubes) carved into each island's buffer (`carveCaves`)
  before structure placement. Use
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
  spatialHash.js             Shared server targeting, push, sensor and interest index
  entityInterest.js          Changed-only mob replication at distance cadence
  provocation.js             Shared grudge (provoked target) and line-of-sight test
  ancients.js                Ancient Monkeys: duels, kneeling, claiming, defense (turret/patrol), raids, saves
  ancientBoss.js             How an Ancient fights: flight, moveset, element abilities, telegraphs
  npcs.js                    NPC entities (Wise/Ancient Monkeys): head turns, sit/stand/stroll, what they say
  teamProgress.js            Per-team items obtained, crafted and placed, for Ancient Wise Monkey hints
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
  worldgen.js                Seed parsing and shared generateWorld entry
  cores/                     Central cores: index (registry, pickCore), geometry, util, one module per core
  worldSizes.js              World size registry (re-exported by worldgen)
  islands.js                 Floating-island world gen (center, middle ring, outer scatter, bridges)
  centralTerrain.js          Seeded highland/lowland regions, curved ridge and eroded height terraces
  riverCave.js               Radius-scaled gorge tunnel with a lined bed, walking shoulders and preserved roof
  structures.js              Keeps, sand shores, trees, seeded PRNG shared by the generators
  ballistics.js             Discrete drag/gravity aim and clear-arc helpers
  physics.js                 Deterministic player/item movement and voxel collision
  raycast.js                 Voxel raycast (crosshair block) and ray/box tests (punch targets)
  torches.js                 Final generated attachment resolution against actual solid faces
  vegetation.js              Seeded biome plants and hanging strands; construction reservations
  npcs.js                    NPC kinds as data: model, box, hp, behavior, voice, dialogue
  npcSites.js                Worldgen: Ancient Wise Monkey shrines, Ancient Monkey seats, the storm cloud
  dialogue.js                Reusable dialogue: voices, subtitle timing, progress conditions, line choice
  npcLines.js                Ancient Wise Monkey hints/clues/stranger lines, Ancient Monkey sound responses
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
    dialogue.js              Subtitles (bottom center), speech synthesis and sound-only NPC voices
    spectator.js             Free-fly camera for eliminated players
    localPlayer.js           Client-side prediction and reconciliation
    debug.js                 Debug HUD
    render/
      scene.js               Renderer, camera, lights, fog tied to view distance
      clouds.js              Drifting cloud layers (island worlds)
      sky.js                 Day/night: sun, moon, stars, sky and fog color, lights
      mesher.js              Chunk -> BufferGeometry (visible cube faces; shaped blocks as colored boxes)
      chunkRenderer.js       Prioritizes nearby and visible chunks, installs meshes and fades in detail
      lodRenderer.js         Far-terrain LOD: coarse region meshes past the view distance
      coreEffects.js         Central core effects (Void Pit lightning, crackle, swarm)
      plantMaterial.js       Alpha-tested plant atlas, shader wind and distance fade
      entityLighting.js      Shared air-cell sampling, smoothing and model/instance shader lighting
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
      monkeyModels.js        Orangutan and gorilla NPC models on one rig; pose blending and idle animation
      stormEffects.js        Storm cloud flashes (additive sprites) and thunder
scripts/
  check.js                   `npm run check`
  worldgen-benchmark.js      Generation time and memory per world size
  automation-check.js        Signals, gates, assembler, Monkey Signal rounds, operator/rancher/builder, calves, blueprints, quarry lots
  make-blueprint-library.js  Regenerates the premade blueprints in server/blueprintLibrary.json
PROTOCOL.md                  WebSocket message reference
```


## Reusable structures and goblin worldgen

- `shared/structures/` is civilization-neutral. `buildability.js` reads the
  central terrain, connected water components, trees and registered structure
  boxes; `site.js` ranks eligible anchors outside caller-supplied reservations;
  `jigsaw.js` resolves weighted connector pools
  with rotation, uniqueness, required pieces, collision and earthwork rejection;
  `density.js` limits local excavation fill; `terrace.js` resolves local pads;
  `walls.js` clusters footprints and smooths axis-aligned outlines;
  `place.js` writes the resolved blocks and registers boxes/loot.
- Rejected jigsaw candidates defer voxel allocation until accepted (or until
  a validator reads their blocks). Accepted plans remain plain data. Density
  checks reuse factored axis intersections with a conservative volume bound;
  the exact local fill limit and deterministic layout remain unchanged.
  Immutable wall outlines reuse membership indexes. Fortress content reuses
  hall/shaft templates and copies only room loot metadata for depth changes.
- `worldSizes.js` holds the size registry; `worldgen.js` remains the seeded
  generation entry. `islands.js` accepts noise functions and a progress callback.
  The server sends `generation` percentages before `welcome`, then streams
  the world (see "World streaming"). Only the look and capture pages generate
  in the browser (`public/js/worldWorker.js` through `worldGeneration.js`).
  `World.fromData` restores prototypes after buffer transfer; worker copies
  omit construction plans. The startup panel stays responsive
  and shows a percentage bar without generation details; generation errors are displayed.
- New worldgen producers must register occupied bounding boxes in
  `world.structures` (including standalone chests and roosts); the existing
  keeps are included by their footprint in buildability. Natural terrain masks
  remain unchanged by construction.
- `shared/goblins/surfacePieces.js` and `fortressPieces.js` provide the content
  pools; `settings.js` scales continuously from the central island radius;
  `fortressLayout.js` chooses a winding spine, random rooms, branches and a
  sealed cliff gallery through the generic jigsaw assembly API.
  `gatehouses.js` supplies timber gatehouse content; `generate.js` assembles
  a complete village and sealed fortress after
  other structures and trees in `islands.js`. All generation tuning is in
  `STRUCTURE_GEN` and `GOBLIN_GEN` in `shared/config.js`, without named world-size branches.
- `world.goblinPlan` retains surface pieces, connections, breadth-first order,
  pad earthworks, roads, rings/gates/posts, buildability and fortress stages.
  The final stage is placed; `fortress.stages.initial` retains the direct
  ladder shaft and Totem Hall for later construction. The final stage plugs
  that lower shaft and winds through random rooms, level hallways and lined
  1×1 ladder shafts into the hall from the side. The former King's room is
  an ordinary unique royal vault; King and Totem occupy the Totem Hall. The Castle's shaft mouth is flush with
  its ground floor. Towers use central hatch ladders, compounds contain small
  seeded building clusters, and wall-post ladders stay on the inside. Raised platforms outside a compound
  must exceed the normal sprint-jump range to its wall. Enclosure outlines
  cannot cut through another building or tower. `fortress.roomOrder` records
  main-route rooms; `routeOrder` records every connected room, hall and shaft.
  `world.goblinPlan.settings` retains scaled constraints; `reserved` marks a
  circular future-use center zone. Cliff galleries have single-block slits
  and brick buttresses. Tree plots, stairs underground, colony AI,
  construction, sieges and creative overlays are absent. Goblin life is described below.
- Goblin Bricks retain historical block ID 60 (hardness 8); hidden poison
  shooters retain IDs 79–82. IDs 59 and 61 stay reserved. Mushroom decoration
  uses new block ID 83. Never reuse deleted IDs.
- `server/fortressTraps.js` pairs concealed wall shooters with floor sensors,
  launches ordinary Arrow entities, excludes goblin factions and applies
  server-owned poison through existing damage messages. Breaking the shooter
  disables its sensor; poison expires and cannot reduce HP below one.
- `shared/blockTextures.js` defines atlas UVs. `chunkRenderer.js` packs all
  textured block materials with extruded gutters and mipmaps, nearest
  magnification and renderer-maximum anisotropy. Shaped blocks retain their
  model geometry. Goblin Brick artwork is the historical 32-pixel drawing
  recovered with `git show`, resampled without smoothing into the same atlas.
- `registeredBlockIds()` and `registeredItemIds()` enumerate the actual
  registries, including air and encoded block variants.
  Creative recipes are generated from that inventory registry. Mushroom
  inventory art is `public/textures/mushroom.svg`, referenced by its definition.
- Crawlers use `pathfind.js` with body-width clearance and partial paths to
  chase targets in the air; target acquisition is separate from reachability.
  `mobSteering.js` resolves overlaps symmetrically with bounded, collision-safe
  pushes using fresh position grids. Player prediction physics remains shared.
- `node scripts/structure-map.js <seed> [small|medium|large]` prints an island
  overview (reserved center and cliff protrusions), detailed compounds,
  gatehouses/Castle, and fortress level slices (`--surface-only` omits slices).
  `node scripts/village-check.js 1 2 3 --maps` checks placed voxels and writes
  ASCII artifacts under `/tmp/structure-<seed>.txt`. Also run `npm run check`.


## Lighting, hydrology and lobby media

- All tuning for these systems lives in `shared/config.js`: `LIGHTING`,
  `SKY_SETTINGS`, `CLOUD_SEA`, `RIVER_SETTINGS`, `GENERATION_PROGRESS`,
  `LOBBY_MEDIA`, and `LOBBY_CAPTURE`. The day/night cycle is 12 minutes.
- `shared/lighting.js` contains bounded opaque-aware block floods, cached
  sky/void boundary rays and bounded opaque-aware open-air floods. Direct
  sky reads the highest opaque block and the filters above each cell. Void
  sources use bottom and side exposure with short spill at cave openings.
  Terrain workers share lighting and mesh jobs. A mesh samples light on
  demand, capped by flood reach, and reuses the worker's nearby caches.
  `render/voxelLighting.js` binds the baked block/sky/void attribute and
  daylight uniforms. Nearby light and edited geometry are rebuilt through
  the same frame budget.
- Torch ids 84–88 are floor/wall variants; never reuse or renumber ids.
  Item 84 drops from every variant and crafts from planks. Atlas torch art and
  `public/textures/torch.svg` provide its texture/icon; held models use a torch.
- `shared/rivers.js` plans lake sources, optional through-lakes and continuous
  noisy downhill curves to the real central-island boundary. A distance field
  carves tapered beds/banks and constant-level reaches with waterfall drops.
  Its first river is a radius-scaled gorge with a winding outward route,
  varying width and steep rock banks. Its former source lake is replaced by
  a river cave bending around the reserved center to a second cliff waterfall.
  `rivers[0].waterfalls` records both outlets. Tributaries can reuse its
  downstream route and levels. The gorge updates the central surface map;
  original natural terrain masks remain unchanged, as for other rivers.
  `finishRiverBanks` runs after village earthworks. Lake footprints respect
  minimum area and the circular central reserve. Natural terrain masks remain
  unchanged. `world.riverGenerationMs` includes bank finishing time.
- `shared/generationProgress.js` maps internal stages to monotonically
  increasing percentages. `generation` carries only `{percent}`. Server build,
  nearby streamed columns and first visible meshes share one loading bar.
- `public/js/lobbyMusic.js` loops the CC0 track in `public/audio/lobby.ogg`
  after a gesture and fades it when loading finishes. Its volume is remembered.
  Source/license and normalization are in `ASSETS.md`.
- `public/js/fullscreen.js` handles fullscreen, optional Keyboard Lock,
  re-entering it on resume (leaving it just opens the pause menu) and close
  confirmation. Keyboard Lock requires localhost/HTTPS;
  ordinary HTTP LAN clients retain the browser's shortcut restrictions.
- `render/capture.js` downloads the current view after host-authorized
  `captureLobby`; it does not enable preserveDrawingBuffer for normal frames.
  `public/capture.html` / `public/js/captureScene.js` render a fixed Large
  Great Tree world without joining a match. The still camera builds full
  meshes through the world bounds for every chunk in view, including
  small plants beyond the match's fade distance. `scripts/capture-lobby.js`
  uses external Playwright to produce `public/img/lobby.png` from that renderer.
- Focused checks: `node scripts/lighting-check.js`, `node scripts/river-check.js`
  (seeds 1–3, optional seed arguments or `--large`), and `npm run check`.
  River checks write overhead SVG maps to `/tmp/river-<seed>.svg`.


## World appearance and entity illumination

- `WORLD_LOOK`, `ISLAND_SHAPE` and `VEGETATION` in `shared/config.js` contain
  appearance/profile/decorations tuning. Height and biome noise use domain
  warping; island outlines stay near-circular. Bottom heights use broad 2D
  lobes anchored to island height, independent of small surface bumps. Only
  the thin outer shell uses extra 3D noise, retaining a sheer upper rim and
  connected rock columns. Sealed fortress galleries may bridge that tapered
  shell; interior rooms retain the full rock-margin requirement.
- `shared/torches.js` resolves generated torches after all construction and
  river bank finishing: prefer a solid wall, otherwise a solid floor. IDs
  84–88 remain unchanged. Floor torches do not acquire a wall orientation
  during jigsaw rotation. Wall models tilt rigidly out from their supporting
  face. Authoritative placement rejects ceilings/non-solid supports; existing
  attachment cleanup also handles broken supports and explosions.
- Plant IDs 89–101 follow the historical torch range; mushroom 83 is retained
  and now uses the same crossed-quads shape. Every plant/strand has unique SVG
  inventory art and enters creative inventory through the canonical item
  registry. No historical/reserved ID is reused. Existing fortress mushroom
  farm decorations remain explicit content rather than biome vegetation.
- `shared/vegetation.js` runs last with its own seeded RNG and noise clusters.
  Surface plants require grass/dirt and clearance; a column mask excludes all
  registered construction, keeps, goblin roads/walls and the circular reserve.
  Roots/vines occupy exposed cliff cells and the upper underside. Their
  emission is data in the registry. `blocksAttack` excludes decorations from
  client aiming and authoritative melee rays while mining still targets them; non-solid registry properties
  already exclude them from projectiles, targeting LOS and collision.
- `render/plantMaterial.js` packs SVG artwork into one alpha-tested atlas.
  The mesher batches two crossed quads per cell into one plant draw per chunk.
  Anchored shader sway and distance fade require no per-plant CPU updates or
  remeshing. Plant item models reuse their SVG textures.
- `render/entityLighting.js` samples the same block/sky/void buffers and uses
  exactly the terrain's tint and time coefficients. Normally one light-grid
  lookup per visible entity/frame; a sample inside solid terrain selects the
  brightest of its six non-solid neighbours. One RGB uniform per entity is
  smoothed over the configured fraction of a second. World-space normals add
  slight up/down shading. Material bindings refresh only when equipment
  changes; shared materials receive independent entity bindings. Players,
  cows, dragons, crawlers, eels, items, arrows, the first-person arm/held item
  and turret models use this helper. Sprites are supported; `lightInstance`
  writes the same smoothed value into an instance attribute for future batches
  (current entity factories do not use instancing). Hit-flash emissive colors
  remain visible. Entity night brightness has no separate visibility floor.
  Empty air chunks are requested through `LightingClient.requestCell` too;
  entities retain their previous illumination while buffers arrive. This
  includes the first-person hand when flying beyond stored terrain chunks.
  Worker floods handle regions outside world bounds without invalid buffer
  allocations or aliased block light. Sea glow fills missing skylight rather
  than adding to full skylight; night sky and void strengths remain separate
  config values, shared by terrain, water, vegetation and entities.
- `public/look.html` / `public/js/lookScene.js` provide an actual-renderer
  review harness. `scripts/look-capture.js before|after 1 2 3` uses externally
  installed Playwright (`PLAYWRIGHT_MODULE`, optional `CHROME_PATH`) and saves
  above/side/below/forest day/night PNGs and timings under `/tmp/look-<label>`.
  It detects shader compilation errors and checks time-only remesh counts.
  The forest camera finds actual standing space after terrain earthworks,
  avoiding old height-map samples inside solid ground or tree trunks.
- Focused checks: `node scripts/world-look-check.js` checks Small seeds 1–3,
  actual torch supports, vegetation exclusions, fortress darkness, creative
  choices, determinism, melee and arrows through plants. It includes the
  existing village check. `node scripts/lighting-check.js` checks sky/void and
  block light, boundary-ray edits, straight cave mouths, real torch placement
  and support drops. Also run `node scripts/river-check.js` and `npm run check`.
  Entity appearance checks are manual at the user's request.

## Central island regions and hanging support

- `CENTRAL_TERRAIN` and `GORGE_SETTINGS` in `shared/config.js` tune the new
  central features. `centralTerrain.js` derives orientation, transition,
  ridge arc/radius and gorge side from an independent seeded stream. Heights,
  noise scales, terrace bands and gorge dimensions scale from the real island
  radius. The circular reserve receives exactly zero regional/terrace blend.
  `islands.js` includes the regional profile in planning bounds and stacked
  island clearance, before voxel allocation. Outline and underside algorithms
  stay shared with other islands. The hot ore pass reads neighbours in its
  current chunk directly; only boundary cells need world lookups. Exposure
  rules and noise calls stay the same.
- `rivers.js` records `world.terrainExclusions` for the gorge and its buffered
  rim and river cave. `riverCave.js` extends the upstream end into a tunnel,
  bending around the circular reserve to another face, and carves
  bounded columns from the existing river distance field, retaining a rock
  roof and dry walking shoulders. The surface gorge remains open; both cliff
  outlets waterfall into the void. `GORGE_SETTINGS` supplies tunnel dimensions
  and the fortress rock margin; `world.gorgeCave` retains entrance/exit data.
  `structures/buildability.js` includes those columns in generic keep-out
  cells; site selection, jigsaw pads, roads, walls and fortress rooms consume
  that same map. `worldStructures.js` respects the mask for other construction.
  `centralTerrain.lowland` is a transferred Float32 map; `structures/site.js`
  scores broad height relief and lowland preference from `STRUCTURE_GEN.score`.
  Fortress cliff selection
  in `goblins/fortressLayout.js` rejects occupied cliff approaches, keeping the
  sealed protrusion clear of reserved terrain and gorge walls.
- `world.reservedZones` holds the center reservation. The shared
  `structures/place.js` policy checks resolved plans and is reused by standalone
  structure, roost and quarry placement. Random structures include the configured
  reservation margin for roof overhangs and earthworks. Tree canopies also respect
  this policy. Forest density, noisy clusters and clearings tune from
  `BIOME_SETTINGS`; lowland forest patch sizes tune from `CENTRAL_TERRAIN`.
  Retain trees in open village space and around its walls; construction
  reserves its footprints and required headroom, without an extra clearing ring.
  Required village/fortress placement precedes optional random structures;
  those structures avoid the resolved pieces and outer enclosure. Trees follow
  construction, with height-aware footprint checks so buried rooms do not
  exclude surface trees. `placePlan` records a transient per-column headroom
  map consumed by tree canopy checks, preserving roads and archer platforms
  while allowing trees in open courtyard space. It is discarded after growth.
  Surface plans defer earthwork allocation until gatehouses validate. Each
  candidate anchor uses a separate repeatable layout seed to avoid retrying
  the same unsuitable branch pattern at every site.
  `structures/walls.js` opens a gate only when a road has opposite approaches,
  avoiding gaps where a terminating road merely touches the enclosure.
- Glowing vegetation frequency and emission tune from `VEGETATION`. The goblin
  song gain is `AUDIO.fortressGain`; sound files and falloff remain shared.
  `public/js/audioMixer.js` registers both gorge waterfalls as ambience sources.
- Hanging definitions in `blocks.js` carry support `[0,1,0]`. `vegetation.js`
  starts a strand only below a solid block or an existing strand. `Game.stepPlace`
  enforces the same rule; generic attachment cleanup drops the remaining chain
  when overhead support disappears. `shared/audio.js` maps all crossed-quad
  plants and strands to grass audio for both breaking and placing.
- `node scripts/central-island-check.js` checks seeds 1–3: structure/river
  reserve exclusions, roofed river cave with walking shoulders, both waterfalls,
  fortress separation, existing village checks and repeat-seed voxel hashes.
  `--large` uses Large worlds. The user owns visual/gameplay checks and the
  three entity appearance checks. Run `npm run check`; compare generation with
  the same Large seeds and team count, and measure the actual dense-forest view.

## Branching forests

- Branch is new block ID 102; all historical and reserved IDs remain intact.
  `branchBoxes` in `shared/blocks.js` caches the 64 six-neighbour shapes: a
  one-third-width core and arms toward Branch/log/leaf faces. The same boxes
  drive chunk meshing, authoritative/client raycasts, predicted player/item
  collision, eel body clearance, placement overlap checks and multipart
  selection overlays.
  Branches are solid but light-transparent. Meshing reuses the bark atlas;
  `public/textures/branch.svg` supplies their unique automatic creative icon.
- `TREE_SETTINGS` in `shared/config.js` holds tree tuning. `shared/trees.js` creates seeded oak, birch,
  pine and ancient skeletons with face-connected diagonal steps, leaning full
  log trunks, forks and leaf clusters. It validates the complete plan before
  writing, respecting keeps, construction headroom, water and the center reserve.
  Crowns obstructed by terrain prune disconnected leaf cells with a local flood;
  unobstructed crowns reuse cached species offsets without that extra work.
  `shared/structures.js` retains the existing forest cell rolls/density and
  exports the shared sapling/tree entry points. Giants precede understorey trees.
  Natural trees register `kind: 'tree'` boxes and retain `world.trees` records;
  tree boxes allow canopy overlap and forest-floor vegetation. A transient
  construction-only obstacle list avoids repeated scans over preceding trees.
- `shared/woodedBiomes.js` overlays Ancient Forest only on the original forest
  mask, retained as `world.regularForest`; `world.ancientWeights` gives a smooth
  transition in trunk height/width, limb length and crown radius. `shared/biomes.js` retains the original
  terrain-weight names and adds the Ancient Forest surface biome code.
  Highlands retain their original terrain and biome selection.
- `shared/fallenTrees.js` places a few supported ground-following old-growth
  logs. Hollow giant bases have a walk-in entrance and short rooted foundations.
- `server/leafDecay.js` handles natural Branches and leaves in the same bounded,
  event-driven queue. Branch support paths traverse only Branches to a log;
  leaf support paths may traverse both leaves and Branches. Reach and work
  budgets are configured; connected-foliage discovery is spread across ticks
  and support searches charge the tick budget by visited nodes. Logs never decay.
  `Game.stepPlace` marks placed
  foliage so it never decays; replacements/removals clear that protection.
- Water uses the original transparent voxel-lit material, with no shimmer
  shader or animation time. Plants retain their existing wind animation.
- `node scripts/tree-biome-check.js` checks Branch geometry/rays/physics,
  creative coverage, hollow entry, natural versus placed decay, all generated
  Branch/leaf support paths, original-forest containment and repeat-seed
  voxel/biome hashes.
  `--large` uses seeds 1–3 and four teams and compares generation against
  `/tmp/trees-before.json` when present, or an explicit `--baseline=PATH`.
  `scripts/look-capture.js LABEL 1 --forests-only
  --size=large` measures dense regular and ancient forest views with the actual
  renderer and checks shader compilation and time-only remesh counts.
  Run `node --experimental-loader ./scripts/client-module-loader.js
  scripts/tree-mesh-check.js` for actual Branch mesh/bark bounds and static leaf
  geometry. Also run existing central-island, world-look, lighting, river and village
  checks and `npm run check`. User playtesting owns appearance/gameplay review.

## Runtime rendering performance

- `render/chunkMesher.js` is the detailed mesher factory. Pages use the
  Three import map and `meshWorker.js` uses the vendor URL. A bounded
  `MeshWorkerClient` dispatches lighting and geometry to persistent
  workers. Block edits and column changes invalidate in-flight results.
  The upload budget keeps the old mesh visible while an edited replacement
  builds. Light and normals use normalized byte attributes. Workers
  terminate on disconnect.
- Chunk face visibility and ambient occlusion share a padded block cache;
  interior rows come directly from the chunk. Static terrain matrices don't
  update per frame. Entire meshes beyond the actual camera-depth fog plane skip
  drawing; culling uses the same depth convention as Three's fog.
- Goblin animation rigs live outside scene traversal. Instance batches compact
  only visible members, upload only their used ranges and hide empty batches.
  Conservative frustum bounds skip animation and light sampling for off-screen
  goblins while leaving room for their weapons and animated limbs.
- `scripts/render-performance-check.js --large` uses external Playwright like
  `look-capture.js`. It verifies actual worker geometry against the synchronous
  mesher, edits during in-flight jobs, chunk boundaries, camera changes, and
  goblin batch visibility/removal/reuse. Also run the client import check,
  existing tree mesh check and `npm run check`. Use the same seeds and views in
  `look-capture.js` for before/after timing comparisons.

## NPCs, the monkeys and spoken dialogue

- NPC kinds are data in `shared/npcs.js` (`NPC_DEFS`): entity type `npc` with
  `npc` naming the kind; model, box, hp (null = cannot be damaged), behavior
  (`seated` or `restless`), voice and dialogue. `server/npcs.js` runs them in
  `Game.npcs` (not `Game.mobs`): no pathfinding or combat, a quantized head
  turn toward the nearest player, and for `restless` a sit -> stand -> walk /
  look -> walk home -> sit cycle whose pose is in the snapshot. The client
  animation (`render/monkeyModels.js`) blends joint targets per pose, so later
  behavior can reuse `stand`, `walk` and `look`. Ancient Monkeys are marked
  "LATER UPDATE": no damage and no abilities yet.
- Dialogue is reusable: `shared/dialogue.js` holds voices (`speech` via the Web
  Speech API with pitch/rate from `DIALOGUE.voices`, or `sound`) and subtitle
  timing. Lines are data in `shared/npcLines.js`: Ancient Wise Monkeys share calm
  sayings with their own team (never tips, world hints or reactions to the
  match) and polite lines with strangers. The server answers `talk` with a
  private `speak`; `public/js/dialogue.js` shows the subtitle and speaks it at
  master x voice volume (the `voice` slider comes from `AUDIO.volumes`).
  Speech is optional; subtitles always show. `node scripts/npc-lines-check.js`
  checks the lines.
- `shared/npcSites.js` runs after the goblin village and before optional
  structures and trees, and registers shrine and cloud boxes in
  `world.structures`. Shrines are 7x7 open platforms with a stepped roof,
  corner logs, pillar torches and a large chair, on a levelled pad
  (`SHRINE_GEN`). The Water Monkey sits in the deepest roomy river cell near the
  middle of `world.gorgeCave` (fallback: `rivers[0]`, flagged `fallback`). The
  storm cloud (`STORM_CLOUD`) is an ellipsoid plus puffs, hollowed above a
  floor, with a doorway facing the island and window gaps; Storm Cloud (id
  120) is solid, soft and light-transparent. Tuning: `NPC`, `DIALOGUE`,
  `SHRINE_GEN`, `STORM_CLOUD` and the monkey/thunder entries of `AUDIO`.
- Monkey and thunder sounds are CC0 recordings in `ASSETS.md`, converted by
  `scripts/prepare-audio.py` (`FLAG_AUDIO_ONLY` limits it to matching files).


## Goblin life, slice 1a

- `shared/goblins/life.js` holds body dimensions recovered from commit
  `5be99f1`, role/duty data, slot scaling, area bounds and timers. Roles do
  not own separate AI implementations. Historical egg ids are restored:
  Worker 295, King 296, Soldier 298, Archer 299, Brute 302; other retired ids
  remain reserved. Creative status is still granted only to the local host.
- `shared/goblins/areas.js` builds a bounded walkable graph from placed plan
  floors, platforms and ladders. Connected components excluding doorways are
  active 3D areas; small components merge through gates, oversized courtyards
  receive brick partitions, and fortress hall cuts scale within configured
  bounds. Added guard rooms provide missing spawn sites. `positionRegion`
  is the single volume query for areas, outskirts and creative egg homes.
  Wall columns are forbidden at their actual surface heights; explicit
  shooting platforms use inside ladder access and never cross the wall.
  Volume footprints also include solid wall, building and shaft columns;
  position queries and block-edit invalidation aren't limited to feet cells.
- `shared/goblins/outskirts.js` builds a band outside active development,
  excludes protected/void/non-walkable ground and follows perimeter arc length
  for sections. Disconnected walkable perimeter components receive physical
  outer gates and correctly oriented timber gatehouses. Isolated patches too
  small for a section, or without a safe gate approach, are excluded.
  `recomputeOutskirts(world)` replaces section data and increments its version;
  garrison removes obsolete section units/slots and creates fresh slots.
  `shared/islands.js` calls it after trees/vegetation finish, so ground routes
  see the final obstacles rather than tree-free intermediate terrain.
- `world.goblinPlan` retains `areas`, `outskirts`, `gates`, graph nodes and
  volume/column memberships. Gates connect exactly two regions. All generated
  areas start active. A future construction caller must set area states then
  call `recomputeOutskirts`; planned regions receive no spawns. Client workers
  continue to discard construction plans before transferring world buffers.
- `server/goblins/garrison.js` owns fixed slots, building release times and
  role-based respawns; no population counters, economy, repairs or building
  AI. Spawn selection uses nearest in-area buildings, then the fewest gate
  crossings to another active area. King/Totem never respawn. Eggs outside
  the village create a small local navigation volume, separate from village
  development; egg units do not respawn.
- `server/goblins/unit.js` is one state machine (idle/work/patrol/post/fight/
  flee/return); see "Goblin combat, slice 1b" for fight and flee. All path
  steering goes through `shared/mobMovement.js` and the existing `stepPlayer`
  gravity/collision/step/jump/ladder physics. `input.climb` is an optional
  server-side mob direction; normal player inputs retain their original
  deterministic behavior. Waypoints advance every physics tick; collinear
  runs are collapsed. Posts pace and look around, workers visit interests,
  and section patrols traverse a graph diameter and retrace it.
- `server/goblins/nav.js` caches surface flow fields and underground
  room-cross/hall-center/shaft waypoint graphs. A field is a reverse Dijkstra
  from its goal grown lazily (`settle`) only until the asking goblin's node is
  settled, over an incoming-edge list cached per area (`reverse`), so a field
  for a one-off work spot costs little. Only-additions refreshes mark an area
  `grownAt` (fields rebuild after `grownTicks`); losses are applied at most
  once per `grownTicks`. Local attachments and
  cross-area searches share a per-tick node budget; ladder edges cost more
  and role data can prohibit them. The first search of a tick runs to
  completion (so routes longer than the budget still finish); later ones
  return null when the budget is spent. Fit checks are cached on graph nodes
  (refresh replaces an edited region's nodes) and `nearest`/`nodesNear` use a
  per-area column-bucket index. Edits are coalesced per area and column until
  the next tick; `refresh` rebuilds only nodes within one column of an edit
  (and ring edges toward them), keeps identical nodes, and only then drops
  route caches and bumps the revision (which re-routes that area's units).
  Wall and roof edits usually change nothing walkable. Stuck recovery
  re-routes first, then permits a short body-clear advance only out of every
  player's line of sight at both endpoints.
- `server/mobSteering.js` retains target approach offsets and applies one
  quadratic soft overlap push after movement for cows, dragons, crawlers,
  eels, goblins and monkeys. It reuses `SpatialHash`; bodies aren't solid to
  each other, pushes obey terrain and never change yaw. Flying destinations
  and ground path steering receive no second separation force. If hallway
  sides block separation, the same pressure tries the length of the hallway.
- `public/js/render/goblinModels.js` restores Worker/Soldier/Archer/Brute/
  King/Totem models and animation from `5be99f1`, with only import adaptation,
  removal of siege gliders and the climbing pose priority fix.
  `goblinInstances.js` batches repeated rig parts by role while retaining the
  historical joint animation. It uses existing entity light samples and
  `instanceLight` shader support. The Totem keeps its original separate model.
- Existing `EntityInterest` supplies distance cadence and changed-only
  snapshots; `sampleSnapshots` handles interpolation. Goblins use compact
  `g` animation state in existing spawn/state messages; see `PROTOCOL.md`.
  No connection or voice-chat flow was added or changed.
- Run `npm run check` and `node scripts/goblin-life-check.js 1`. The latter
  generates one Small world, validates spawn sites, gate endpoints, all slot
  routes, home patrol/interest routes, wall restrictions and King's ladder
  prohibition, and writes labeled ASCII and full geometry maps to `/tmp`.
  Cross-area spawn travel is explicitly checked against the gate-chain
  volumes; home patrol/working routes must remain inside their home volume.

## Goblin combat, slice 1b

- Combat is role data in `shared/goblins/life.js`: `GOBLINS[role].sight`,
  `leash`, `melee` (damage, reach, cooldown, knockback), `ranged` (damage,
  range, cooldown, arrowSpeed, spread), `flee` (workers) and `floorOnly` (the
  King), plus shared `COMBAT` tuning. Roles have no special-case code.
- `server/goblins/garrison.js` rebuilds one `SpatialHash` of enemies per tick
  (players, Crawlers, Void Eels; never dragons; all through `huntable()`, so the
  creative host's invisibility applies). `findTarget` returns the nearest
  visible one. Every `scanTicks` it marks occupied areas (enemy inside a
  volume, via `positionRegion`) and raises alarms; the first alarm of an
  area rallies `reinforceCount` free melee fighters from each adjacent area
  (not gate/tower posts, not the King). `damaged()` (called from
  `Game.hurtMob`) alarms the goblin's area, deploys `reserve` slots when
  within `reserveRadius` of the Castle, and provokes the goblin. Alarms
  expire after `reinforceLinger` without enemies and send rallied units home.
  Occupied areas release no one; spawns come from the nearest safe area by
  gate crossings. Ready slots spawn in `priority` order. Killing the village
  Totem (not an egg Totem) stops all respawns.
- `server/goblins/unit.js`: scans are staggered by id. With a target, melee
  units chase with `chaseRoute` (a nav route into the target's region,
  through gates; false when no node is next to the target, or for the King
  when it leaves his floor) and step straight in within `closeRange`; past
  `leash` from home (or from the rally point) or with no route they give up
  and ignore that target for `unreachableSeconds`. Hits are returned from
  `step()` and landed by `Game.updateMobs` (`meleeHit`, which uses `hurt()`
  for mob targets). Archers never walk off their home: tower archers pick
  the post spot (within `postEdge`, nearest edge first) with a clear shot,
  ground archers step within `archerShift` but stay at least as far from the
  target as the gate guard they stand behind (`slot.guard`). Shots use
  `ballisticAim`/`ballisticClear` from half a block toward the target (so
  shots straight down off a post clear), with lead and spread; goblin arrows
  only hit players and hostile mobs (`Game.updateArrows`). Workers flee
  within their home. Losing a target or a rally sets `return`; `roaming`
  units may leave home (also for overlap pushes in `mobSteering.js`).
- The client plays goblin strikes from `swing` (`swingGoblin`); goblin
  descriptions carry `name` for the kill feed.

## Goblin work orders, slice 1c

- `server/goblins/work.js` (`WorkOrders`, `garrison.work`) is the one system
  for block work; repairs now, construction later (write `targets` for a
  planned area). Tuning is `WORK` in `shared/goblins/life.js`.
- Footprints are every block the village/fortress plans wrote plus each
  piece's box (gatehouses, shaft); their contents at match start are the
  targets. Footprints split into `sectionSize` cubes, each assigned to the
  area holding most of its cells. `Game`'s block change hook calls
  `work.changed`, which marks the section dirty (a worker's own write is
  skipped) and lets waiting jobs in that area retry. No scanning.
- Differences: plants (`shape: 'plant'`), `ignoredBlocks` and flowing
  liquids never count; door open/closed state is ignored; blocks with tile
  entities, turrets and `protectedBlocks` are never removed; tile-entity
  targets are never placed. Wrong blocks are removed with `Game.breakBlock`
  (drops their item), then the target is placed.
- An idle worker asks `nextTask`: the best unclaimed job in its area (or a
  planned adjacent one) not occupied by an enemy, ranked lost-spawn-building
  first, then jobs touching existing structure, then nearest. Otherwise, when
  its area's `inspectSeconds` timer is due, an inspection of a dirty section
  (else a random one). Inspection clusters the differences (6-connected),
  splits them along the longest axis to `maxJobBlocks`, and gives each piece
  the nearest grounded node within `reach` of all its blocks that isn't any
  job's target cell; with no spot, it splits further, and single blocks wait.
- `unit.js` `workStep` walks to the spot (a spot it can't reach makes the job
  wait), then per `swingSeconds` picks the next block (removals top-down,
  then placements bottom-up, skipping cells a body stands in), faces it and
  sets it when the swing lands. `g` is `WORK` while hammering. A job is
  released when its worker dies, flees, or an enemy enters the job's area.

## Goblin construction, slice 1d

- World generation still builds the full village, fortress and outskirts
  (so every later pass sees them), logging the first block each goblin write
  replaced (`world.naturalLog` while the village is placed, and around the
  final `recomputeOutskirts`). `shared/goblins/construction.js`
  `unbuildGoblinVillage` then runs last, on the server and in the client's
  world worker alike: every logged cell's built block becomes a target
  (`plan.construction.targets`, plants as air) and its natural block is
  restored, except inside the Totem Hall's box. The initial shaft's blocks
  inside the hall stand (ladder with its backing lining); above it the dig
  sequence (`plan.construction.dig`) is the 1x1 ladder column up to the
  column's top solid block, with a backing brick wherever it crosses a cave.
- `server/goblins/construction.js` (`garrison.construction`) owns the build
  order. All areas start planned except the hall's; `area.unfinished` makes
  underground routing use the plain graph instead of finished-room waypoints.
  A temporary link area `shaft` (gates `shaft:hall`, then `shaft:surface` and
  `shaft:mid` at the breakthrough) holds the dug column; `linkShaft` adds
  edges to its active neighbours. `nav.chainNodes` lets routes use active link
  areas beside a chain. Only `LIFE.startGroup` (plus King and Totem) spawn in
  the hall until the shaft breaches the surface (`slot.held`); while the
  shaft stands the Totem stands 3 blocks from the hall center and the hall
  spawn point moves beside the lining.
- One digger (an ordered climbing job: `job.climb`, standing on the ladder
  two blocks below its block) digs the shaft; finishing it breaches the
  surface (`announce`). Each other area gets entries `access` (site prep on a
  breadth-first walk from its origin to its spawn building, plus that
  building's footprint), `spawn` (the building; the area becomes active),
  `prep` (remaining cut/fill and the cleared band, `CLEAR` targets), `walls`
  (wall columns and gatehouses), `rest`. An entry starts once its area is
  active or adjacent to an active one; it queues its cells (cuts outward from
  the area's origin, then fills/building bottom-up) and `feed` turns them into
  at most `openJobs` jobs (at most `feedAttempts` seeds per tick), clusters
  grown through queued cells; `work.spotPool` gathers a cluster's standing-spot
  candidates once for all its splits. `nav.reachable` (a search from standing
  spawns through active areas, refreshed every `reachTicks`) filters standing
  spots, so natural caves inside planned volumes are never used.
- Impossible work: a cell with no reachable standing spot, or whose worker
  gave up (no route, `taskTimeout`, blocked by a body for `blockedSwings`), is
  parked in its area's backlog (`backlogOf`, cells bucketed by 8x8 columns).
  It never holds up the build order. `construction.wake(point)` retries only
  the parked cells within reach of a change: nodes that became reachable (an
  area's or a site's) and jobs that ended (`work.drop`, freeing claims and
  spots). Every `backlogRetrySeconds` all parked cells are retried once.
  Construction completes when the Castle is done and the backlogs are quiet
  (drained, with a full retry since the last placed block); anything still
  parked is left to repairs. Placement goes up in layers: `feed` starts no
  placement job above the lowest placement still open in its entry, and a
  placement cluster never leaves its layer (cutting and clearing aren't
  layered). Population grows slowly: one new worker per
  `LIFE.birthSeconds.worker` and one fighter per `birthSeconds.fighter`
  village-wide (King/Totem exempt). An area stays `unfinished` (plain-graph routing)
  until its entries are done and its backlog is empty (`settleAreas`).
- Planned areas are reached through a `Site`: their walkable graph as the
  world stands (no walls), entries where it touches reachable nodes of an
  active neighbour, and a breadth-first flow from them; rebuilt around edited
  columns and refreshed at most every `siteRefreshTicks`; dropped when the
  area becomes active (which rebuilds its nav graph from the world and
  recomputes the outskirts with `{ runtime: true }`: only active surface areas
  count, no new gates are carved).
- Site prep checks pieces against `maxRestore` cut/fill; a skipped piece and
  its jigsaw children lose their targets and the parent's doorway is closed
  with its main block.
- When every underground area is built, one worker relocates the shaft
  (climbing job standing two above its block, approached from the Mid Room):
  the 3x3 lining above the Mid Room, the plug below it and the hall's ceiling,
  then the shaft area is removed. The Castle entry (its box, down to
  `castleDepth` below) goes last.
- Workers check for tasks wherever they stand; `unit.routeTo` walks out of a
  site first when needed. A goblin standing in a cell a worker places into is
  nudged aside (`nudgeSpeed`). Castle jobs are also open to workers of the
  entrance area's neighbours. `spawnAlive` also requires open feet and head cells. While building,
  a goblin whose post is unreachable spawns anyway and waits at its spawn.
- The `maxGoblinFortress` creative action (`completeAll`) places every
  remaining target at once with the per-block hooks off (`garrison.bulk`),
  activates every area, removes the shaft and recomputes the outskirts.

## Chunk simulation, working monkeys and creative eggs

- `server/chunkLoading.js` indexes entities and queued work by horizontal
  chunk column. `CHUNK_LOADING` keeps eight chunks around each live connected
  player and every team island plus its margin active, across the full height.
  `ChunkEntityMap` retains normal Map access for welcome/targeting but exposes
  `activeValues`, `activeEntries` and `nearbyValues` for bounded runtime work.
  Relocate moving entities after physics. Sleeping entities retain their state;
  physics ticks are not replayed on wake. Terrain buffers remain resident.
  Water/foliage queues, containers, sapling timers, quarries, turrets, traps and
  garrison releases obey the same tickets. Player prediction stays unchanged.
- `World.getSurfaceY` skips missing chunks and reads stored column cells
  directly. `server/dragonSurface.js` caches bounded solid-column heights;
  invalidate the edited column in `Game`'s block-change callback. Hidden dragon
  rigs leave scene traversal; static dragon parts merge by material without
  changing geometry, joints or fire. Visible dragons use ten body draw calls.
- `shared/monkeys.js` defines roles (with hover descriptions), the block
  selections each role needs (`monkeyFields`, `MONKEY_FIELDS` with outline
  colors), quarry options, `quarryCells` and `farmBox`. `MONKEY_WORK` tunes
  spawning, reach, climbing, scans and minigames. `server/monkeyTaming.js` owns
  Simon, memory and cup-shuffle answers/timers. `server/monkeyWorkers.js` owns
  taming, settings revisions, gear (tool/armor slots) and work: one task at a
  time (walk within reach, then act), picked deliver-or-work-or-wait, with
  availability checked from afar so idle monkeys never pace. Breaking uses the
  tool slot's `breakingStats` like a player. Paths use `findPath`'s `climb`
  edges (straight up/down open columns beside a wall), stepped kinematically
  in `climbStep`. Quarries skip anything whose removal would open the void
  and recheck small regions every think. Lumberjacks fell connected trees
  (leaves decay normally). Farmers replant the crop they last saw per plot.
- `public/js/monkeyScreen.js`: compact panel; every explanation is a
  `data-tip` hover. Block selection happens in the world (left click select,
  right click remove, Esc back; auto-advance to the next empty field) with
  `render/selectionOutlines.js`. A screen closed by the player ignores
  updates for that monkey until they talk to it again.
- Courier furnace extraction uses output only; insertion prefers fuel then
  input. Preserve stack modifiers everywhere stacks move.
- Glass is block 121, Charcoal item 305. Sand smelts into Glass, logs into
  Charcoal; Charcoal smelts eight items. `ORE_SETTINGS.ironDensity` keeps half
  the original seeded iron candidates without changing generation RNG order.
  `shared/mobEggs.js` supplies every creature/NPC kind, including Totem and all
  monkeys, and automatically enters creative recipes. New eggs use 306–310;
  all historical/reserved ids remain intact.
- Saves: `server/save.js` (format and what's kept are in PROTOCOL.md, Saves).
  Anything new that matters across a restart must be added to
  `serializeGame` and the `Game.load*` methods.
- Run `npm run check`, `node scripts/monkey-check.js`,
  `node scripts/chunk-loading-check.js`, and the existing movement/lighting/tree
  checks. `scripts/runtime-performance-check.js medium large` measures real
  seed-1 matches with two teams and checks all egg constructors.
  `scripts/monkey-browser-check.js` uses externally installed Playwright and
  `BASE_URL` (default localhost:3001) to check GUI actions, colors, geometry and
  dragon culling without joining or changing an existing match.
