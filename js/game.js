'use strict';
// Hearthworks v0.8 — a town that grows by meeting its people's needs. Steam opens new land and heats homes; it never just adds speed.
// Sections: CONFIG · STATE/WORLD · HELPERS · LABOR · PEOPLE AI · HOMES · SIM · RENDER · PLACEMENT · INPUT · UI · SAVE · BOOT
(() => {

// ============================== CONFIG ==============================
const T = 32;            // world px per tile
const W = 192, H = 160;  // map size in tiles: the island sits in the middle, with open sea around it to reclaim (v0.4–0.5 maps were 128×112)
const W0 = 96, H0 = 84, OX = 48, OY = 38;   // the original island frame (v0.3 maps were 96×84), offset inside the bigger sea
const DEEP_MIN = 6, DEEP_VAR = 6;            // the deep-sea band round the map edge: no dredge reaches the seabed there
const CX0 = OX + W0 / 2, CY0 = OY + H0 / 2;
const GS = Math.min(2, Math.sqrt(14e6 / (W0 * T * H0 * T)));   // ground cache scale (per 16-tile chunk, so the map size no longer limits it)
// ?test in the URL: a throwaway island that never touches the real save (for balance runs beside a live game)
const TEST = /[?&]test\b/.test(location.search);
const BOT = /[?&]test=bot\b/.test(location.search);   // Claude's balance runs: a slot of their own, never the player's
const SAVE_KEY = BOT ? 'hearthworks.bot' : TEST ? 'hearthworks.test' : 'hearthworks.v4', OLD_KEY = TEST ? 'hearthworks.test.none' : 'hearthworks.v3';
const SEASON_LEN = 150;  // seconds per season: a year is 10 minutes
const SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter'];
const UPG_BUILD = 8;     // build work to enlarge a home

const RES = ['wood', 'stone', 'food', 'grain', 'flour', 'bread', 'flax', 'cloth', 'ore', 'coal', 'iron', 'copper', 'timber', 'gears', 'gravel',
  'paper', 'honey', 'sugar', 'silver', 'gems'];
const RES_NAME = { wood: 'Wood', stone: 'Stone', food: 'Food', grain: 'Grain', flour: 'Flour', bread: 'Bread', flax: 'Flax', cloth: 'Cloth',
  ore: 'Ore', coal: 'Coal', iron: 'Iron', copper: 'Copper', timber: 'Timber', gears: 'Gears', gravel: 'Gravel',
  paper: 'Paper', honey: 'Honey', sugar: 'Sugar', silver: 'Silver', gems: 'Gems', crowns: 'Crowns' };
const RES_COL = { wood: '#b07a42', stone: '#b4b3aa', food: '#d4483c', grain: '#d8b54a', flour: '#efe6cf', bread: '#c98a3e', flax: '#7f8fd6',
  cloth: '#c9b6e4', ore: '#c96a38', coal: '#45403b', iron: '#9db3c2', copper: '#d07a45', timber: '#e0b27a', gears: '#d9b24a', gravel: '#8f8a80',
  paper: '#f2ecdc', honey: '#e8a62c', sugar: '#f7f3ea', silver: '#cfd6dc', gems: '#3fb5a8', crowns: '#e8c25a' };
// v0.8: what a good is worth in brass crowns. Islands pay around this for what they want; the Exchange pays 40% for anything.
const VAL = { wood: 1, stone: 1, food: 1, grain: 1.5, flour: 2.5, bread: 3, flax: 1.5, cloth: 5, ore: 2, coal: 2, iron: 6, copper: 6, timber: 4, gears: 12, gravel: 0.5,
  paper: 4, honey: 3, sugar: 3, silver: 15, gems: 25 };
const NODE_RES = { tree: 'wood', bush: 'food', stone: 'stone', ore: 'ore', coal: 'coal', copper: 'copper', oak: 'timber' };
const HAND_DUR = { tree: 2.0, bush: 1.1, stone: 3.0, ore: 3.6, coal: 3.6, copper: 3.6, oak: 3.4 };

// homes grow in place when their needs stay met
const HOME = [
  { name: 'Tent', pop: 2, needs: ['food', 'warmth'], upNeeds: ['food', 'warmth'] },
  { name: 'Cottage', pop: 4, needs: ['food', 'warmth', 'bread', 'cloth'], upNeeds: ['food', 'warmth', 'bread', 'cloth', 'tavern', 'market'], cost: { wood: 4, stone: 6 } },
  { name: 'Townhouse', pop: 6, needs: ['food', 'warmth', 'bread', 'cloth', 'tavern', 'market'], upNeeds: ['food', 'warmth', 'bread', 'cloth', 'tavern', 'market', 'clock', 'steam'],
    cost: { wood: 6, stone: 10, copper: 4, iron: 2 } },
  { name: 'Hall', pop: 8, needs: ['food', 'warmth', 'bread', 'cloth', 'tavern', 'market', 'clock', 'steam'], upNeeds: ['food', 'warmth', 'bread', 'cloth', 'tavern', 'market', 'clock', 'steam', 'shops', 'fun'],
    cost: { timber: 10, stone: 12, gears: 4, cloth: 4 } },
  { name: 'Manor', pop: 10, needs: ['food', 'warmth', 'bread', 'cloth', 'tavern', 'market', 'clock', 'steam', 'shops', 'fun'], cost: { timber: 16, stone: 20, gears: 6, crowns: 80 } },
];
const TOP = HOME.length - 1;
const upgWork = b => UPG_BUILD + 4 * b.lvl;
const NEED_NAME = { food: 'Food', warmth: 'Firewood', bread: 'Bread', cloth: 'Cloth', tavern: 'A tavern nearby', market: 'A market nearby', clock: 'A clock tower nearby', steam: 'Steam heat',
  shops: 'Three kinds of shop nearby', fun: 'The Steam Fair in reach' };
const NEED_ICON = { food: '🍎', warmth: '🔥', bread: '🍞', cloth: '🧵', tavern: '🍺', market: '⚖️', clock: '🕰️', steam: '♨️', shops: '🛍️', fun: '🎠' };

// unlock = goal index at which it becomes buildable · prio = labor priority (1 first)
const BT = {
  campfire:   { name: 'Campfire', w: 2, h: 2, storage: 40, pop: 3, desc: 'The first fire. Everything you gather is piled here, and the three founders camp beside it.' },
  woodcutter: { name: "Woodcutter's Hut", w: 2, h: 2, cost: { wood: 8 }, slots: 2, kind: 'gather', node: 'tree', radius: 8, cap: 4, build: 6, unlock: 1, prio: 2,
                desc: 'Workers find their own trees in the ring, carry 4 logs and chop 1.5× faster than bare hands. Homes burn firewood.', shirt: '#4f7a3a' },
  gatherer:   { name: "Gatherer's Hut", w: 2, h: 2, cost: { wood: 6 }, slots: 2, kind: 'gather', node: 'bush', radius: 8, cap: 5, build: 5, unlock: 2, prio: 1,
                desc: 'Workers pick berries in the ring. Bushes stop regrowing in winter.', shirt: '#a8423a' },
  house:      { name: 'Tent', w: 2, h: 2, cost: { wood: 6 }, home: 1, build: 5, unlock: 2,
                desc: 'A home for a family. Kept fed and warm, it grows into a Cottage, then a Townhouse.' },
  fisher:     { name: "Fisher's Hut", w: 2, h: 2, cost: { wood: 10 }, slots: 2, kind: 'produce', res: 'food', dur: 3.2, cap: 3, nearWater: 1, build: 7, unlock: 3, prio: 1,
                desc: 'Must sit on the shore. Fish bite all year round, even in winter.', shirt: '#3f6f8f' },
  quarry:     { name: 'Quarry', w: 2, h: 2, cost: { wood: 15 }, slots: 3, kind: 'produce', res: 'stone', dur: 2.6, cap: 3, near: ['stone'], build: 8, unlock: 4, prio: 4,
                desc: 'Must sit beside grey rock. Cuts stone blocks.', shirt: '#7d7f86' },
  storehouse: { name: 'Storehouse', w: 3, h: 2, cost: { wood: 20, stone: 10 }, storage: 60, build: 10, unlock: 5,
                desc: 'Holds 60 of everything. Winter needs a big woodpile, and haulers walk less when stores are close.' },
  granary:    { name: 'Granary', w: 3, h: 2, cost: { wood: 30, stone: 25 }, storage: 500, holds: ['food', 'grain', 'flour', 'bread'], build: 12, unlock: 7,
                desc: 'A raised stone granary on staddle stones: holds 500 each of food, grain, flour and bread, and nothing else. Fill it in autumn and the town eats through the winter.' },
  farm:       { name: 'Grain Farm', w: 3, h: 3, cost: { wood: 15, stone: 5 }, slots: 2, kind: 'produce', res: 'grain', dur: 2.4, cap: 4, seasonal: 1, build: 8, unlock: 7, prio: 3,
                desc: 'Grows grain from spring to autumn. Fallow in winter, so store some.', shirt: '#c9a23c' },
  flax:       { name: 'Flax Field', w: 3, h: 3, cost: { wood: 12, stone: 4 }, slots: 2, kind: 'produce', res: 'flax', dur: 2.8, cap: 4, seasonal: 1, build: 8, unlock: 7, prio: 3,
                desc: 'Blue-flowered flax for the weaver. Fallow in winter.', shirt: '#5a6ab0' },
  mill:       { name: 'Windmill', w: 2, h: 2, cost: { wood: 20, stone: 10 }, slots: 1, kind: 'craft', recipe: { in: { grain: 2 }, out: 'flour', n: 2, dur: 4 }, build: 10, unlock: 7, prio: 3,
                desc: 'The miller fetches grain and grinds 2 grain into 2 flour.', shirt: '#d8d0bc' },
  bakery:     { name: 'Bakery', w: 2, h: 2, cost: { wood: 12, stone: 12 }, slots: 1, kind: 'craft', recipe: { in: { flour: 1, wood: 1 }, out: 'bread', n: 2, dur: 4 }, build: 10, unlock: 7, prio: 3,
                desc: 'The baker fires the oven: 1 flour + 1 wood make 2 loaves. Cottagers want bread.', shirt: '#e0c9a0' },
  weaver:     { name: "Weaver's Shop", w: 2, h: 2, cost: { wood: 14, stone: 6 }, slots: 1, kind: 'craft', recipe: { in: { flax: 2 }, out: 'cloth', n: 1, dur: 4 }, build: 10, unlock: 7, prio: 3,
                desc: 'Weaves 2 flax into 1 cloth. Cottagers want cloth.', shirt: '#8a6fb0' },
  mine:       { name: 'Mine', w: 2, h: 2, cost: { wood: 20, stone: 15 }, slots: 3, kind: 'produce', res: 'auto', dur: 3.0, cap: 3, near: ['ore', 'coal', 'copper'], build: 10, unlock: 8, prio: 4,
                desc: 'Must sit beside ore (rust red), coal (black) or copper (green-flecked). Digs whichever is closest.', shirt: '#4a4540' },
  forge:      { name: 'Forge', w: 2, h: 2, cost: { wood: 15, stone: 25 }, slots: 2, kind: 'craft', recipe: { in: { ore: 2, coal: 1 }, out: 'iron', n: 1, dur: 5 }, build: 10, unlock: 10, prio: 4,
                desc: 'Smiths fetch 2 ore + 1 coal and smelt 1 iron.', shirt: '#7a4b2a' },
  boiler:     { name: 'Boiler House', w: 3, h: 2, cost: { wood: 10, stone: 30, iron: 12 }, slots: 1, kind: 'boiler', radius: 8, build: 14, unlock: 11, prio: 1,
                desc: 'A stoker feeds it coal (or wood). With steam up, every home in the copper ring is heated and needs no firewood, and steam machines in the ring run.', shirt: '#b8892f' },
  pump:       { name: 'Steam Pump', w: 2, h: 2, cost: { stone: 15, iron: 8 }, kind: 'pump', nearMarsh: 1, steam: 1, build: 10, unlock: 12,
                desc: 'Set it at the marsh edge, inside a boiler ring. Steam drives the beam and drains the marsh, tile by tile, into new land.' },
  tavern:     { name: 'Tavern', w: 3, h: 2, cost: { wood: 20, stone: 20 }, slots: 1, kind: 'service', use: 'grain', radius: 10, build: 12, unlock: 13, prio: 2,
                desc: 'A brewer turns grain into ale. Homes inside the ring have a tavern.', shirt: '#7a3b5a' },
  market:     { name: 'Market', w: 3, h: 2, cost: { wood: 25, stone: 10 }, slots: 2, kind: 'service', radius: 10, build: 12, unlock: 13, prio: 2,
                desc: 'Stalls where neighbors trade. Homes inside the ring have a market.', shirt: '#5c8a4a' },
  guild:      { name: 'Guild Hall', w: 3, h: 2, cost: { wood: 30, stone: 30, iron: 4 }, slots: 1, kind: 'guild', build: 14, unlock: 14, prio: 1,
                desc: 'A foreman keeps the ledgers: while it is staffed, every workplace you have not hand-set gets as many workers as the stores call for, and the builders\' crew grows with the work.', shirt: '#2f4a6a' },
  sawmill:    { name: 'Steam Sawmill', w: 3, h: 2, cost: { wood: 20, stone: 15, iron: 10 }, slots: 2, kind: 'gather', node: 'oak', radius: 7, cap: 2, steam: 1, build: 12, unlock: 15, prio: 3,
                desc: 'A steam saw fells the ancient oaks no axe can touch and cuts them into timber. Needs a boiler ring. Ancient oaks never grow back; oaks a Seed House planted do, unless you set the sawmill to clear the land.', shirt: '#6a5a3a' },
  gearworks:  { name: 'Gearworks', w: 2, h: 2, cost: { stone: 20, iron: 10, copper: 6 }, slots: 2, kind: 'craft', recipe: { in: { iron: 1, copper: 1 }, out: 'gears', n: 2, dur: 5 }, steam: 1, build: 12, unlock: 16, prio: 3,
                desc: 'Steam-driven lathes turn 1 iron + 1 copper into 2 brass gears. Needs a boiler ring.', shirt: '#9a7a3a' },
  clock:      { name: 'Clock Tower', w: 2, h: 2, cost: { stone: 30, timber: 10, gears: 8 }, slots: 1, kind: 'service', radius: 12, build: 16, unlock: 17, prio: 2,
                desc: 'A keeper winds the great clock. Steam-heated Townhouses inside the ring grow into Halls.', shirt: '#4a4a6a' },
  harbor:     { name: 'Harbor', w: 3, h: 2, cost: { wood: 40, stone: 20, cloth: 8 }, slots: 3, kind: 'harbor', nearWater: 1, storage: 240, holds: ['food'], build: 14, unlock: 9, prio: 1,
                desc: 'A quay and a fishing boat. Its crew of three sails out to the deep water where the big shoals run and lands the whole catch here: as much as four or five fishing huts. Boats fish in winter too, on smaller catches.', shirt: '#2f5f7a' },
  wharf:      { name: 'Trade Wharf', w: 4, h: 2, cost: { wood: 60, stone: 30, cloth: 20 }, slots: 4, kind: 'harbor', nearWater: 1, storage: 300, build: 18, unlock: 10, prio: 2,
                desc: 'A warehouse, a crane and a merchant ship. Open the Sea Chart to send the ship out to chart the islands beyond the deep, then give it a trade route: it carries your surplus away and brings home what you are short of, voyage after voyage.', shirt: '#6a4a7a' },
  glasshouse: { name: 'Steam Glasshouse', w: 3, h: 2, cost: { wood: 20, stone: 15, iron: 8 }, slots: 3, kind: 'produce', res: 'food', dur: 1.6, cap: 5, steam: 1, build: 12, unlock: 11, prio: 1,
                desc: 'Glass rows warmed by steam pipes grow greens all year round, winter included. Must sit inside a boiler ring.', shirt: '#4f7a4a' },
  carter:     { name: "Carter's Yard", w: 3, h: 2, cost: { wood: 25, stone: 12 }, slots: 2, kind: 'carter', radius: 14, build: 10, unlock: 9, prio: 2,
                desc: 'Carters drive pickup rounds to every workplace in the ring and haul it all to storage, so workers pile their goods by the door and keep working. Carts run faster on roads.', shirt: '#6b4a2a' },
  crusher:    { name: 'Stone Crusher', w: 2, h: 2, cost: { stone: 25, iron: 12, gears: 6 }, slots: 2, kind: 'craft', recipe: { in: { stone: 2 }, out: 'gravel', n: 3, dur: 4 }, steam: 1, build: 12, unlock: 21, prio: 3,
                desc: 'Steam hammers break 2 stone into 3 gravel: the fill for new land.', shirt: '#6f6a62' },
  dredge:     { name: 'Steam Dredge', w: 3, h: 2, cost: { wood: 20, stone: 20, iron: 20, gears: 10 }, slots: 1, kind: 'dredge', radius: 7, nearWater: 1, steam: 1, build: 16, unlock: 21, prio: 2,
                desc: 'Sits on the shore. It pumps sand up from the seabed and packs it with gravel (2 a tile) into new land, growing the island outward within its ring. Build more to grow in more directions.', shirt: '#4a6a7a' },
  seedhouse:  { name: 'Seed House', w: 3, h: 2, cost: { wood: 25, stone: 15, grain: 10 }, slots: 2, kind: 'seed', radius: 9, build: 12, unlock: 22, prio: 3,
                desc: 'A glasshouse of seedlings. Planters green the bare made ground in its ring, and any beach the new land has cut off from the sea, a tile for a grain of seed, with the crop you choose. What they plant grows back on its own.', shirt: '#5f8a3a' },
  exchange:   { name: 'Trade Hall', w: 3, h: 2, cost: { wood: 30, stone: 30, iron: 6 }, slots: 1, kind: 'exchange', build: 12, unlock: 10, prio: 1,
                desc: 'A clerk at a brass counter sells your surplus for crowns. For each good you choose how much to keep: anything above that is sold here, and it never sells below it. It pays less than the islands do, but it never jams your stores.', shirt: '#3a5a4a' },
  papermill:  { name: 'Paper Mill', w: 3, h: 2, cost: { wood: 25, stone: 20, iron: 6 }, slots: 2, kind: 'craft', recipe: { in: { wood: 2, flax: 1 }, out: 'paper', n: 2, dur: 5 }, build: 12, unlock: 29, prio: 3,
                desc: 'Pulps wood and flax into sheets: 2 wood + 1 flax make 2 paper. The bookshops want it.', shirt: '#8a8f9a' },
  apiary:     { name: 'Apiary', w: 2, h: 2, cost: { wood: 15, stone: 5 }, slots: 1, kind: 'produce', res: 'honey', dur: 4.5, cap: 3, seasonal: 1, build: 8, unlock: 29, prio: 3,
                desc: 'Straw skeps and painted hives. The bees make honey from spring to autumn, and more beside meadows and flower beds. The confectioner wants it.', shirt: '#c9962a' },
  postoffice: { name: 'Post Office', w: 2, h: 2, cost: { stone: 30, timber: 10, crowns: 150 }, kind: 'civic', civic: 0.05, radius: 12, build: 10, unlock: 29,
                desc: 'Letters by steam packet. Homes in reach are a little happier, and islands send contracts twice as often.' },
  firehall:   { name: 'Fire Brigade', w: 3, h: 2, cost: { stone: 30, iron: 15, crowns: 200 }, kind: 'civic', civic: 0.07, radius: 14, build: 12, unlock: 29,
                desc: 'A brass steam pumper and a bell tower. Homes in reach sleep easy: a lift to their mood.' },
  bank:       { name: 'Bank', w: 3, h: 2, cost: { stone: 40, copper: 10, crowns: 300 }, kind: 'civic', civic: 0.04, radius: 12, build: 14, unlock: 29,
                desc: 'Columns, a vault and a gilded clock. Every crown the town earns, it earns 10% more. Homes nearby feel prosperous.' },
  // the Steam Fair: rides run on coal, need an operator, and draw paying visitors from the islands
  carousel:   { name: 'Steam Carousel', w: 2, h: 2, cost: { wood: 30, iron: 10, crowns: 80 }, slots: 1, kind: 'ride', use: 'coal', radius: 16, fame: 2, build: 10, unlock: 31, prio: 2,
                desc: 'Painted horses on brass poles, turned by a little steam engine in the middle. Homes in reach have the fair; visitors pay to ride.', shirt: '#b8452f' },
  swings:     { name: 'Swing Boats', w: 2, h: 2, cost: { timber: 15, iron: 6, crowns: 60 }, slots: 1, kind: 'ride', use: 'coal', radius: 16, fame: 1.5, build: 8, unlock: 31, prio: 2,
                desc: 'Two gondolas swinging high on an iron frame.', shirt: '#b8452f' },
  organ:      { name: 'Steam Calliope', w: 2, h: 2, cost: { copper: 15, gears: 8, crowns: 90 }, slots: 1, kind: 'ride', use: 'coal', radius: 16, fame: 1.5, build: 8, unlock: 31, prio: 2,
                desc: 'A wagon of brass whistles playing the fair\'s tunes in steam. Every ride nearby draws a little better.', shirt: '#b8452f' },
  helter:     { name: 'Helter-Skelter', w: 2, h: 2, cost: { timber: 30, cloth: 10, crowns: 120 }, slots: 1, kind: 'ride', use: 'coal', radius: 16, fame: 2.5, build: 12, unlock: 31, prio: 2,
                desc: 'A striped tower with a slide spiralling round it, mats at the bottom.', shirt: '#b8452f' },
  wheel:      { name: 'Great Wheel', w: 3, h: 3, cost: { iron: 40, gears: 15, crowns: 200 }, slots: 1, kind: 'ride', use: 'coal', radius: 18, fame: 4, build: 16, unlock: 31, prio: 2,
                desc: 'A towering iron wheel of gondolas, turned by a beam engine. You can see the far islands from the top.', shirt: '#b8452f' },
  coaster:    { name: 'Steam Coaster', w: 4, h: 3, cost: { timber: 60, iron: 40, gears: 20, crowns: 400 }, slots: 1, kind: 'ride', use: 'coal', radius: 18, fame: 6, build: 20, unlock: 31, prio: 2,
                desc: 'A timber switchback with a little steam car that hauls itself up and screams down. The talk of every island.', shirt: '#b8452f' },
  skytower:   { name: 'Sky Tower', w: 2, h: 2, cost: { copper: 30, cloth: 30, gears: 20, crowns: 600 }, slots: 1, kind: 'ride', use: 'coal', radius: 20, fame: 8, build: 20, unlock: 31, prio: 2,
                desc: 'A brass lattice tower with a passenger balloon on a tether, rising and sinking all day.', shirt: '#b8452f' },
  // town pieces: no workers, just for laying out the town. Each lends homes close by a little charm (a small lift to their mood).
  bench:      { name: 'Bench', w: 1, h: 1, cost: { wood: 4 }, kind: 'decor', decor: 1, kerb: 1, charm: 0.02, build: 1, unlock: 5,
                desc: 'A wooden bench for watching the town go by.' },
  flowers:    { name: 'Flower Bed', w: 1, h: 1, cost: { wood: 1, stone: 2 }, kind: 'decor', decor: 1, kerb: 1, charm: 0.03, build: 1, unlock: 5,
                desc: 'A stone-edged bed of flowers. Set several side by side for a border.' },
  hedge:      { name: 'Hedge', w: 1, h: 1, cost: { wood: 2 }, kind: 'decor', decor: 1, charm: 0.01, build: 1, unlock: 5, join: 1,
                desc: 'Clipped box hedge. Neighboring hedges grow together into one line.' },
  gwall:      { name: 'Garden Wall', w: 1, h: 1, cost: { stone: 3 }, kind: 'decor', decor: 1, charm: 0.01, build: 1.5, unlock: 5, join: 1,
                desc: 'A low drystone wall. Neighboring stretches join up.' },
  avtree:     { name: 'Avenue Tree', w: 1, h: 1, cost: { wood: 3, food: 2 }, kind: 'decor', decor: 1, kerb: 1, charm: 0.03, build: 1, unlock: 5,
                desc: 'A lime tree planted for shade. Nobody fells it. Line a street with them.' },
  lamp:       { name: 'Steam Lamp', w: 1, h: 1, cost: { stone: 2, iron: 2 }, kind: 'decor', decor: 1, kerb: 1, charm: 0.02, steam: 1, build: 1.5, unlock: 11,
                desc: 'An iron gas lamp. It lights once steam reaches it: inside a boiler ring, or anywhere after the Great Engine strikes.' },
  cross:      { name: 'Market Cross', w: 1, h: 1, cost: { stone: 15 }, kind: 'decor', decor: 1, charm: 0.05, build: 4, unlock: 5,
                desc: 'A carved stone cross on steps, where the town meets.' },
  statue:     { name: 'Statue', w: 1, h: 1, cost: { stone: 25, copper: 4 }, kind: 'decor', decor: 1, charm: 0.06, build: 6, unlock: 13,
                desc: 'A founder in green copper on a stone plinth.' },
  fountain:   { name: 'Fountain', w: 2, h: 2, cost: { stone: 30, iron: 6 }, kind: 'decor', decor: 1, charm: 0.08, build: 8, unlock: 10,
                desc: 'A stone basin with a spout. The heart of a square.' },
  bandstand:  { name: 'Bandstand', w: 3, h: 3, cost: { wood: 40, stone: 20, iron: 6 }, kind: 'decor', decor: 1, charm: 0.1, build: 12, unlock: 13,
                desc: 'An open pavilion under a domed copper roof, for the town band.' },
  engine:     { name: 'The Great Engine', w: 5, h: 3, cost: { stone: 20 }, kind: 'engine', build: 0, unlock: 19,
                desc: 'A clock-cathedral of stone, oak, brass and copper, raised in four stages. The builders haul every load to it. When it strikes its first hour, steam mains reach every home on the island.' },
};
const ENGINE_STAGES = [
  { name: 'Stone foundation', cost: { stone: 90, timber: 20 }, work: 40 },
  { name: 'Oak frame', cost: { timber: 50, iron: 24 }, work: 50 },
  { name: 'Clockwork', cost: { gears: 50, copper: 24, iron: 16 }, work: 55 },
  { name: 'Copper spire and bell', cost: { copper: 30, cloth: 20, gears: 16 }, work: 55 },
];
// notables: as homes grow grand, a resident makes a name for themselves; each lends the whole town a skill
const NOTABLES = [
  { k: 'builder', title: 'Master Builder', perk: 'Builders work 30% faster' },
  { k: 'baker', title: 'Master Baker', perk: 'Windmills and bakeries work 30% faster' },
  { k: 'engineer', title: 'Engineer', perk: 'Boiler rings reach 2 tiles further' },
  { k: 'steward', title: 'Steward', perk: 'Homes use 30% less firewood, bread and cloth' },
  { k: 'smith', title: 'Smith', perk: 'Forges and the Gearworks work 30% faster' },
  { k: 'walker', title: 'Wayfinder', perk: 'Everyone walks 15% faster' },
];
// the foreman's stock targets: past these, a workplace sheds hands
const KEEP = { wood: 150, stone: 120, food: 120, grain: 100, flour: 40, bread: 60, flax: 40, cloth: 40, ore: 60, coal: 80, iron: 40, copper: 40, timber: 60, gears: 40, gravel: 80,
  paper: 40, honey: 30, sugar: 30, silver: 20, gems: 20 };
const BUILD_ORDER = ['woodcutter', 'gatherer', 'house', 'fisher', 'quarry', 'storehouse', 'granary', 'farm', 'flax', 'mill', 'bakery', 'weaver', 'mine', 'forge', 'boiler', 'glasshouse', 'pump', 'tavern', 'market',
  'carter', 'harbor', 'wharf', 'exchange', 'guild', 'sawmill', 'gearworks', 'clock', 'engine', 'crusher', 'dredge', 'seedhouse', 'papermill', 'apiary', 'postoffice', 'firehall', 'bank'];
const FAIR_ORDER = ['carousel', 'swings', 'organ', 'helter', 'wheel', 'coaster', 'skytower'];
// Town Improvements (v0.8): civic upgrades bought with crowns (and a pinch of goods), each one a step the whole town takes at once
const IMPS = [
  { k: 'gilt', name: 'Gilded streets', lv: [{ crowns: 150, copper: 10 }, { crowns: 400, copper: 30 }],
    desc: ['Brass-edged cobbles and squares: 10% quicker underfoot, and they shine.', 'Gold leaf on the squares: 10% quicker again.'] },
  { k: 'refit', name: 'House refits', lv: [{ crowns: 200, timber: 20 }, { crowns: 500, copper: 20, cloth: 20 }],
    desc: ['Window boxes and painted doors on every cottage and up: homes are 4% happier.', 'Brass fittings and bay windows: 4% happier again.'] },
  { k: 'carts', name: 'Longer cart rounds', lv: [{ crowns: 150, iron: 10 }, { crowns: 350, gears: 10 }],
    desc: ['Carter\'s Yards reach 40% farther.', 'Carter\'s Yards reach 80% farther.'] },
  { k: 'stores', name: 'Storehouse extensions', lv: [{ crowns: 120, wood: 60, stone: 60 }, { crowns: 300, timber: 30, stone: 80 }],
    desc: ['Every store holds 50% more.', 'Every store holds twice what it first did.'] },
  { k: 'crane', name: 'Builders\' steam crane', lv: [{ crowns: 150, iron: 15, gears: 5 }], desc: ['Building, enlarging and moving go 40% faster.'] },
  { k: 'omnibus', name: 'Steam omnibus', lv: [{ crowns: 250, iron: 20, gears: 10 }], desc: ['Workers ride to far jobs: everyone gets about 12% quicker.'] },
];
const impLv = k => (S.imp && S.imp[k]) || 0;
// townsfolk businesses (v0.8): once the town prospers, families open shops in the ground floor of Townhouses and Halls on a street.
// Each sells now and then from the town's stores (use), pays a little tax in crowns, and gives homes nearby a comfort.
const SHOPS = {
  furniture:  { name: 'Furniture Maker', use: { timber: 1 }, sign: '#8a5a2a', ware: '#c8945a' },
  smith:      { name: 'Ironmonger', use: { iron: 1 }, sign: '#4f5a64', ware: '#9db3c2' },
  books:      { name: 'Bookshop', use: { paper: 2 }, sign: '#2f5a3a', ware: '#f2ecdc' },
  tailor:     { name: 'Tailor', use: { cloth: 1 }, sign: '#6a4a8a', ware: '#c9b6e4' },
  tearoom:    { name: 'Tearoom', use: { bread: 2 }, sign: '#b8703f', ware: '#f0d9a8' },
  toys:       { name: 'Toymaker', use: { wood: 1, gears: 1 }, sign: '#c8453a', ware: '#e8c84a' },
  clocks:     { name: 'Clockmaker', use: { gears: 1, copper: 1 }, sign: '#8a6a2a', ware: '#d9b24a' },
  apothecary: { name: 'Apothecary', use: { flax: 1, food: 2 }, sign: '#2f6a5e', ware: '#7fc6a8' },
  jeweler:    { name: 'Jeweler', use: { silver: 1, gems: 1 }, sign: '#1f6f68', ware: '#3fb5a8' },
  sweets:     { name: 'Confectioner', use: { sugar: 1 }, alt: { honey: 2 }, sign: '#c4588a', ware: '#f4a6c8' },
};
const SHOP_KEYS = Object.keys(SHOPS), SHOP_R = 9, SHOP_EVERY = 40;
const shopInput = k => canAfford(SHOPS[k].use) ? SHOPS[k].use : SHOPS[k].alt && canAfford(SHOPS[k].alt) ? SHOPS[k].alt : null;
const BASE_STORE = {}; for (const t in BT) if (BT[t].storage) BASE_STORE[t] = BT[t].storage;
const BASE_CART_R = 14;
// apply what has been bought to the building types (on load and after each purchase)
function applyImps() {
  for (const t in BASE_STORE) BT[t].storage = Math.round(BASE_STORE[t] * (1 + 0.5 * impLv('stores')));
  BT.carter.radius = Math.round(BASE_CART_R * (1 + 0.4 * impLv('carts')));
}
const buildMul = () => (noteOn('builder') ? 1.3 : 1) * (impLv('crane') ? 1.4 : 1);
// what a Seed House plants on bare made ground: share of tiles that get a plant, and how long it takes to grow
const TOWN_ORDER = ['bench', 'flowers', 'hedge', 'gwall', 'avtree', 'cross', 'fountain', 'lamp', 'statue', 'bandstand'];
const CHARM_R = 4.5, CHARM_MAX = 0.15;
const CROPS = {
  copse:   { name: 'Copse', node: 'tree', p: 0.6, grow: 60, desc: 'Trees for the woodcutters' },
  thicket: { name: 'Thicket', node: 'bush', p: 0.5, grow: 40, desc: 'Berry bushes for the gatherers' },
  oaks:    { name: 'Oak grove', node: 'oak', p: 0.4, grow: 600, desc: 'Young oaks: a year to grow, then the steam saw can fell them, and they grow back over two years. A sawmill set to clear the land fells them for good' },
  meadow:  { name: 'Meadow', node: null, p: 0, grow: 0, desc: 'Open grass and wildflowers, kept clear for building' },
};
const CROP_KEYS = ['copse', 'thicket', 'oaks', 'meadow'];
const OAK_GROW = 600, OAK_REGROW = 1200;   // a planted oak: a year to grow, then two years to grow back each time it is felled
const cropOf = b => CROPS[b.crop] ? b.crop : 'copse';

const NAMES = ['Ada', 'Bram', 'Cora', 'Dunstan', 'Edda', 'Finn', 'Greta', 'Hal', 'Isolde', 'Jory', 'Kit', 'Linnet', 'Maud', 'Ned',
  'Osric', 'Pell', 'Rowan', 'Sibyl', 'Tam', 'Una', 'Wat', 'Yara', 'Elric', 'Bess', 'Cuthbert', 'Hild', 'Piers', 'Agnes', 'Rook', 'Mercy',
  'Alder', 'Bryony', 'Colm', 'Dora', 'Emmet', 'Fern', 'Godric', 'Hettie', 'Ivo', 'Joan', 'Kester', 'Lettice', 'Merrin', 'Nell', 'Orla', 'Percy'];
const SKINS = ['#f1c9a5', '#d9a57c', '#b07850', '#8a5a3c', '#e8b98f', '#5e3b26'];
const HAIR = ['#4a3423', '#2a1d14', '#7a4a22', '#b9863e', '#6b6058', '#a0402a'];

const drainedFrac = () => S.drained.length / Math.max(1, S.marshTotal);
const GOALS = [
  { text: 'Tap a tree and a villager goes to chop it. Put all three to work on trees and berry bushes. Gather 8 wood.', done: () => total('wood') >= 8 },
  { text: "Build a Woodcutter's Hut near the trees. Your builders raise it, then villagers staff it on their own.", done: () => staffed('woodcutter') },
  { text: "Build a Gatherer's Hut by the berries, and pitch a Tent. Families live in homes, and every home eats and burns firewood.", done: () => staffed('gatherer') && homes().length >= 1 },
  { text: 'Grow to 8 people. A Fisher\'s Hut on the shore feeds more mouths. Tap the fog to send a scout exploring.', done: () => livePeople().length >= 8 },
  { text: 'Build a Quarry beside grey rock. Stockpile 10 stone.', done: () => total('stone') >= 10 },
  { text: 'Lay out your streets: open Roads and lay 15 tiles. People walk faster on dirt tracks, and faster still on cobbles.', done: () => roadCount() >= 15 },
  { text: 'A Tent that stays fed and warm grows into a Cottage, if there is stone to spare. Grow one.', done: () => homes().some(b => b.lvl >= 1) },
  { text: 'Cottagers want bread and cloth. Grain Farm → Windmill → Bakery, and Flax Field → Weaver. Make 5 of each.', done: () => (S.made.bread || 0) >= 5 && (S.made.cloth || 0) >= 5 },
  { text: 'Explore the hills for rust-red ore and black coal, and dig Mines beside them. Get 5 of each.', done: () => total('ore') >= 5 && total('coal') >= 5 },
  { text: "The hills are a long walk. Build a Carter's Yard: carts collect from every workplace in its ring. Cart 40 loads to storage.", done: () => (S.carted || 0) >= 40 },
  { text: 'Build a Forge and smelt 8 iron.', done: () => (S.made.iron || 0) >= 8 },
  { text: 'Raise a Boiler House and build up steam. Homes inside its ring are heated by steam and need no firewood.', done: () => S.steamed },
  { text: 'Set a Steam Pump at the marsh edge, inside a boiler ring, and drain most of the marsh.', done: () => drainedFrac() >= 0.6 },
  { text: 'Copper lies under the old marsh: mine it. Cottages near a Tavern and a Market, with copper to spare, become Townhouses.', done: () => homes().some(b => b.lvl >= 2) },
  { text: 'Running a town this size is a job. Build a Guild Hall: its foreman sets staffing from the stores for you.', done: () => guildActive() },
  { text: 'Explore west for the Old Forest: ancient oaks no axe can fell. Ring them with a boiler, build a Steam Sawmill, and cut 10 timber.', done: () => (S.made.timber || 0) >= 10 },
  { text: 'Build a Gearworks inside a boiler ring: iron + copper make brass gears. Make 10.', done: () => (S.made.gears || 0) >= 10 },
  { text: 'Raise a Clock Tower and keep it wound.', done: () => S.buildings.some(b => b.type === 'clock' && b.active) },
  { text: 'A steam-heated Townhouse in reach of the clock grows into a Hall. Grow one.', done: () => homes().some(b => b.lvl >= 3) },
  { text: 'Lay the stone foundation of the Great Engine. The builders haul every load.', done: () => S.buildings.some(b => b.type === 'engine' && b.stage >= 1) },
  { text: 'Finish the Great Engine: oak frame, clockwork, then the copper spire and bell.', done: () => S.engineDone },
  { text: 'The Engine\'s bell carries over the sea, and settlers are coming. The island will run out of room: build a Stone Crusher and make 40 gravel.', done: () => (S.made.gravel || 0) >= 40 },
  { text: 'Set a Steam Dredge on the shore. It packs seabed sand and gravel into new land. Reclaim 40 tiles from the sea.', done: () => (S.reclaimed || []).length >= 40 },
  { text: 'Bare made ground grows nothing. Build a Seed House: its planters green the new land with what you choose, from copses and berry thickets to oak groves for the steam saw. Green 30 tiles.', done: () => greenCount() >= 30 },
  { text: 'Build a new quarter on the made ground: 6 homes standing on reclaimed land, and 160 people on the island.', done: () => homesOnMade() >= 6 && livePeople().length >= 160 },
  { text: 'Give the town a heart: lay a square of paving (20 tiles), set a Fountain in it, and dress the streets with 8 more town pieces: benches, lamps, flower beds, trees.',
    done: () => { let pv = 0; for (let i = 0; i < road.length; i++) if (road[i] === 3) pv++; const d = S.buildings.filter(b => b.built && BT[b.type].decor);
      return pv >= 20 && d.some(b => b.type === 'fountain') && d.filter(b => b.type !== 'fountain').length >= 8; } },
  { text: 'Other islands lie beyond the deep. Build a Trade Wharf on the open shore, open the Sea Chart, and send its ship to chart an island.', done: () => (S.isles || []).some(o => o && o.charted) },
  { text: 'Give the ship a trade route: pick a deal on the Sea Chart and it sails it again and again on its own. Bring home 300 goods by sea.', done: () => (S.traded || 0) >= 300 },
  { text: 'Sell your surplus. Build a Trade Hall and choose how much of each good to keep (the rest sells itself), or give a ship a voyage plan on the Sea Chart. Earn 300 crowns.', done: () => (S.earned || 0) >= 300 },
  { text: 'Spend crowns on the town: open Town, then Improvements, and buy one.', done: () => Object.keys(S.imp || {}).length > 0 },
  { text: 'Prosperity brings shopkeepers. Families open shops in Townhouses and Halls on busy streets, if the goods they need are in store. Have 3 shops open.', done: () => S.buildings.filter(b => b.shop).length >= 3 },
  { text: 'Build the Steam Fair: put up a Carousel and keep it running. Visitors sail in and pay to ride.', done: () => S.buildings.some(b => b.type === 'carousel' && b.active) },
  { text: 'A Hall with three kinds of shop and the fair in reach grows into a Manor. Grow one.', done: () => homes().some(b => b.lvl >= 4) },
  { text: 'A town that trades for the best price, fills its streets with shops and builds a fair the islands sail to see. End of v0.8. Keep building.', done: () => false },
];
// v0.3 saves: goal index after the two goals v0.4 inserted (roads at 5, carts at 9)
const remapGoal = g => g <= 4 ? g : g <= 7 ? g + 1 : g + 2;
const G_GUILD = 14, G_PUMP = 12, G_GEARS = 16, G_IMP = 28;
const WAGON_COST = { iron: 10, gears: 8 };
const TRAWLER_COST = { iron: 12, copper: 6 }, G_COPPER = 13;
// ---- the islands beyond the deep (v0.7). tier: 1 a short sail, 2 farther, 3 far: only a steam packet carries enough coal to reach them.
// Each island trades two deals from the start, and a third once it trusts you (TRUST voyages). Every voyage betters every deal a little.
const ISLES = [
  { name: 'Fenmoor', wants: ['stone', 'iron', 'cloth', 'timber'], tier: 1, sells: ['grain', 'flour', 'food'], desc: 'Flat fen farms under a hundred windmills. Rich in grain, short of stone and iron.',
    offers: [{ give: { stone: 30 }, get: { grain: 40 } }, { give: { iron: 10 }, get: { food: 70 } }, { give: { cloth: 15 }, get: { flour: 45 } }] },
  { name: 'Saltreach', wants: ['wood', 'timber', 'cloth', 'bread'], tier: 1, sells: ['food'], desc: 'A fishing town of smokehouses and drying racks. Barrels of salt fish, and never enough timber.',
    offers: [{ give: { wood: 40 }, get: { food: 50 } }, { give: { cloth: 10 }, get: { food: 40 } }, { give: { timber: 15 }, get: { food: 100 } }] },
  { name: 'Cinderholm', wants: ['food', 'grain', 'bread', 'flour'], tier: 2, sells: ['coal', 'ore', 'iron'], desc: 'A black mountain of pits and furnaces. Miners who can dig anything, and cannot grow a thing.',
    offers: [{ give: { food: 40 }, get: { coal: 40 } }, { give: { grain: 40 }, get: { ore: 35 } }, { give: { bread: 20 }, get: { iron: 14 } }] },
  { name: 'Loomhaven', wants: ['grain', 'wood', 'gears', 'paper'], tier: 2, sells: ['cloth', 'flax'], desc: 'Weaving sheds and blue flax fields. Their looms eat grain-fed labor and lumber.',
    offers: [{ give: { grain: 40 }, get: { cloth: 16 } }, { give: { wood: 30 }, get: { flax: 30 } }, { give: { gears: 5 }, get: { cloth: 40 } }] },
  { name: 'Brassmoor', wants: ['iron', 'timber', 'coal', 'copper'], tier: 3, sells: ['gears', 'copper'], desc: 'A city of clockmakers under a haze of smoke. They pay for iron and oak in brass.',
    offers: [{ give: { iron: 20 }, get: { gears: 10 } }, { give: { timber: 20 }, get: { copper: 16 } }, { give: { coal: 40 }, get: { gears: 16 } }] },
  { name: 'Thornwood', wants: ['gears', 'bread', 'iron', 'cloth'], tier: 3, sells: ['timber', 'wood'], desc: 'An island of giant trees, with hardly a clearing. They want brass and bread.',
    offers: [{ give: { gears: 8 }, get: { timber: 30 } }, { give: { bread: 30 }, get: { wood: 90 } }, { give: { cloth: 20 }, get: { timber: 40 } }] },
  // v0.8: two more, for the shops' luxuries
  { name: 'Sundermere', wants: ['stone', 'iron', 'timber', 'gears'], tier: 2, sells: ['sugar', 'honey', 'food'], desc: 'A warm island of cane fields and orchards. Sugar by the barrel, and no stone to build with.',
    offers: [{ give: { stone: 40 }, get: { sugar: 30 } }, { give: { iron: 10 }, get: { sugar: 40 } }, { give: { timber: 20 }, get: { honey: 40 } }] },
  { name: 'Glimmerholt', wants: ['bread', 'cloth', 'timber', 'paper'], tier: 3, sells: ['silver', 'gems'], desc: 'Silver mines and gem cutters on a cold rock. Rich, hungry and short of everything soft.',
    offers: [{ give: { bread: 40 }, get: { silver: 8 } }, { give: { cloth: 20 }, get: { gems: 5 } }, { give: { paper: 30 }, get: { gems: 8 } }] },
];
const TRUST = 5, GOODWILL = 0.03, GOODWILL_MAX = 0.3;   // +3% per voyage, up to +30%
const TIER_NAME = ['', 'a short sail', 'two days out', 'far: steam only'];
const SHIP = { sail: { sp: 2.0, hold: 4 }, steam: { sp: 3.2, hold: 8, coal: 4 },   // hold = how many lots of a deal it carries
  leg: [0, 30, 55, 85], steamLeg: 0.6, chartFood: 20 };
const PACKET_COST = { iron: 20, gears: 10, copper: 8 };
const SHIP_NAMES = ['Gull', 'Hearth Rose', 'Tern', 'Bright Ember', 'Kestrel', 'Lantern', 'Saltwren', 'Brass Finch', 'Merrow', 'Good Hope'];

// ============================== STATE / WORLD ==============================
let S = null;            // saved state
let deep;                // Uint8Array: 1 = deep sea (out of every dredge's reach)
let terrain, elev;       // terrain: 0 water 1 sand 2 grass 3 hill 4 marsh 5 fen (drained marsh) 6 made ground (reclaimed from the sea) 7 greened made ground
let road;                // Uint8Array: 0 none, 1 dirt track, 2 cobbles
let seen;                // Uint8Array: explored tiles
let occ;                 // Int32Array building id per tile (-1 none)
let nodeAt = new Map();  // tile key -> node
let byId = new Map();    // building id -> building
let pById = new Map();   // person id -> person
let snowC = null;
let particles = [];
let fogDirty = true;

function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function makeNoise(seed) {
  const r = mulberry32(seed), N = 64, g = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) g[i] = r();
  const v = (x, y) => g[((y % N + N) % N) * N + ((x % N + N) % N)];
  const sm = t => t * t * (3 - 2 * t);
  const n = (x, y) => { const xi = Math.floor(x), yi = Math.floor(y), xf = sm(x - xi), yf = sm(y - yi);
    const a = v(xi, yi), b = v(xi + 1, yi), c = v(xi, yi + 1), d = v(xi + 1, yi + 1);
    return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf; };
  return (x, y) => (n(x, y) * 0.55 + n(x * 2.1 + 7, y * 2.1 + 3) * 0.3 + n(x * 4.3 + 1, y * 4.3 + 9) * 0.15);
}

const marshCenter = () => ({ x: CX0 - W0 * 0.25, y: CY0 + H0 * 0.12 });
// the island is generated in its original 96×84 frame (so v0.3 islands come back tile for tile), set in a bigger sea.
// clip: v0.3 maps cut the island off at that frame's edge; new islands keep their natural coast.
function genTerrain(seed, clip) {
  const n1 = makeNoise(seed), n2 = makeNoise(seed + 11), n3 = makeNoise(seed + 31);
  terrain = new Uint8Array(W * H); elev = new Float32Array(W * H); road = new Uint8Array(W * H); deep = new Uint8Array(W * H);
  const nd = makeNoise(seed + 91);
  const cx = W0 / 2, cy = H0 / 2, mc = marshCenter();
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const lx = x - OX, ly = y - OY;
    const nx = (lx + 0.5 - cx) / (W0 * 0.45), ny = (ly + 0.5 - cy) / (H0 * 0.45);
    const d = Math.hypot(nx, ny);
    const e = 1 - d * 1.05 + (n1(lx * 0.09, ly * 0.09) - 0.5) * 0.6;
    elev[y * W + x] = e;
    let t = 0;
    if (e > 0.1) t = e < 0.16 ? 1 : 2;
    // hills to the north-east
    if (t === 2 && lx > cx + 4 && ly < cy - 2 && n2(lx * 0.14, ly * 0.14) + (lx - cx) / W0 * 0.67 + (cy - ly) / H0 * 0.58 > 0.62) t = 3;
    // the marsh to the south-west
    if (t >= 1 && Math.hypot(x + 0.5 - mc.x, (y + 0.5 - mc.y) * 1.15) < 8.5 + (n3(lx * 0.22, ly * 0.22) - 0.5) * 7) t = 4;
    if (clip && (lx < 2 || ly < 2 || lx >= W0 - 2 || ly >= H0 - 2)) t = 0;
    if (x < 3 || y < 3 || x >= W - 3 || y >= H - 3) t = 0;
    terrain[y * W + x] = t;
    // the deep sea: a ragged band in from the map edge
    const de = Math.min(x, y, W - 1 - x, H - 1 - y);
    if (t === 0 && de < DEEP_MIN + nd(x * 0.08, y * 0.08) * DEEP_VAR * 1.6) deep[y * W + x] = 1;
  }
}
const tAt = (x, y) => (x < 0 || y < 0 || x >= W || y >= H) ? 0 : terrain[y * W + x];
const land = (x, y) => tAt(x, y) >= 1;
const buildable = (x, y) => { const t = tAt(x, y); return t === 1 || t === 2 || t === 3 || t === 5 || t === 6 || t === 7; };
const roadAt = (x, y) => (x < 0 || y < 0 || x >= W || y >= H) ? 0 : road[y * W + x];
const key = (x, y) => y * W + x;
const seenAt = (x, y) => x >= 0 && y >= 0 && x < W && y < H && seen[key(x | 0, y | 0)] === 1;

function reveal(x, y, r) {
  const x0 = Math.max(0, Math.floor(x - r)), x1 = Math.min(W - 1, Math.ceil(x + r));
  const y0 = Math.max(0, Math.floor(y - r)), y1 = Math.min(H - 1, Math.ceil(y + r));
  for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
    const k = j * W + i;
    if (!seen[k] && (i + 0.5 - x) ** 2 + (j + 0.5 - y) ** 2 <= r * r) { seen[k] = 1; fogDirty = true; }
  }
}

function newGame() {
  const seed = (Math.random() * 1e9) | 0;
  S = { v: 6, v8: 1, crowns: 0, earned: 0, imp: {}, limits: {}, seed, t: 0, goal: 0, nextId: 1, nodes: [], buildings: [], people: [], speed: 1, steamed: false,
        popT: 0, eatT: 0, hungry: false, nameI: 0, made: {}, drained: [], marshTotal: 0, crew: 2, copperFound: false,
        notables: [], crewManual: false, engineDone: false, roads: [], roadPlan: [], reclaimed: [], greened: [], grassed: [], carted: 0, clip: false, isles: [], traded: 0 };
  genTerrain(seed, false);
  seen = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) if (terrain[i] === 4) S.marshTotal++;
  const rnd = mulberry32(seed + 5);
  const cx = Math.floor(CX0), cy = Math.floor(CY0);
  // find a cluster center on open, buildable ground near a preferred spot, a set distance from camp and apart from other clusters
  const sites = [];
  const solid = (px, py, t, minD = 5, maxD = 30) => {
    let best = null, bs = 1e9;
    for (let y = 4; y < H - 4; y++) for (let x = 4; x < W - 4; x++) {
      const dc = Math.hypot(x - cx, y - cy);
      if (dc < minD || dc > maxD) continue;
      let ok = true;
      for (let j = -2; j <= 2 && ok; j++) for (let i = -2; i <= 2; i++) if (!buildable(x + i, y + j)) { ok = false; break; }
      if (!ok) continue;
      let sc = Math.hypot(x - px, y - py) + (t !== undefined && tAt(x, y) !== t ? 10 : 0);
      for (const o of sites) if (Math.hypot(x - o[0], y - o[1]) < 7) sc += 40;
      if (sc < bs) { bs = sc; best = [x, y]; }
    }
    best = best || [px, py];
    sites.push(best);
    return best;
  };
  const camp = addBuilding('campfire', cx - 1, cy - 1, true);
  const reserved = (x, y) => Math.abs(x - cx) <= 2 && Math.abs(y - cy) <= 2;
  const addNode = (k, x, y, sunk) => {
    if (!land(x, y) || reserved(x, y) || nodeAt.has(key(x, y)) || occ[key(x, y)] >= 0) return;
    if ((tAt(x, y) === 4) !== !!sunk) return;
    if ((k === 'tree' || k === 'bush') && tAt(x, y) === 1 && rnd() < 0.8) return;
    const amt = k === 'tree' ? 4 : k === 'bush' ? 5 : 9999;
    const nd = { id: S.nextId++, k, x: x + 0.5 + (rnd() - 0.5) * 0.3, y: y + 0.5 + (rnd() - 0.5) * 0.25, tx: x, ty: y, amt, max: amt, rg: 0, claim: 0, v: rnd() };
    if (sunk) nd.sunk = 1;
    S.nodes.push(nd); nodeAt.set(key(x, y), nd);
  };
  const blob = (k, x0, y0, r, p, sunk) => { for (let y = y0 - Math.ceil(r); y <= y0 + Math.ceil(r); y++) for (let x = x0 - Math.ceil(r); x <= x0 + Math.ceil(r); x++)
    if (Math.hypot(x - x0, y - y0) <= r && rnd() < p) addNode(k, x, y, sunk); };
  // resource clusters: food, wood and stone close by; ore and coal out in the hills; copper sunk in the marsh
  sites.push([cx, cy]);
  const [sx, sy] = solid(cx - 9, cy + 8, 2, 7, 13); blob('stone', sx, sy, 2.4, 0.75);
  const [ox, oy] = solid(cx + 18, cy - 11, 3, 15, 26); blob('ore', ox, oy, 2, 0.8);
  const [kx, ky] = solid(cx + 10, cy - 19, 3, 15, 26); blob('coal', kx, ky, 2, 0.8);
  const [bx, by] = solid(cx + 7, cy + 3, 2, 6, 11); blob('bush', bx, by, 2.8, 0.45);
  const [b2x, b2y] = solid(cx - 3, cy + 15, 2, 10, 18); blob('bush', b2x, b2y, 2.6, 0.4);
  const [gx, gy] = solid(cx - 6, cy - 5, 2, 6, 12); blob('tree', gx, gy, 3.5, 0.55);
  const mc = marshCenter();
  blob('copper', Math.round(mc.x), Math.round(mc.y), 1.8, 0.85, true);
  blob('copper', Math.round(mc.x) - 4, Math.round(mc.y) + 2, 1.4, 0.8, true);
  // forests from noise
  const fn = makeNoise(seed + 23);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (tAt(x, y) !== 2) continue;
    if (Math.hypot(x - cx, y - cy) < 4.5) continue;
    if (Math.hypot(x - sx, y - sy) < 4 || Math.hypot(x - bx, y - by) < 3.5 || Math.hypot(x - b2x, y - b2y) < 3.5) continue;
    const f = fn(x * 0.11, y * 0.11);
    if (f > 0.56 && rnd() < 0.72) addNode('tree', x, y);
    else if (f < 0.3 && rnd() < 0.03) addNode('bush', x, y);
    else if (rnd() < 0.012) addNode('tree', x, y);
  }
  // lone rocks on the hills
  for (let i = 0; i < 70; i++) { const x = (rnd() * W) | 0, y = (rnd() * H) | 0; if (tAt(x, y) === 3 && rnd() < 0.5) addNode('stone', x, y); }
  // dock: southern-most land below the camp
  let dy = cy; while (land(cx, dy + 1)) dy++;
  S.dock = { x: cx + 0.5, y: dy + 0.4 };
  // three founders camp by the fire: no avatar, the player is an unseen hand
  addPerson(cx + 0.5, cy + 1.8, camp.id);
  addPerson(cx - 0.6, cy + 1.4, camp.id);
  addPerson(cx + 1.7, cy + 1.2, camp.id);
  camp.store.food = 15;
  reveal(cx + 0.5, cy + 0.5, 11);
  for (let y = Math.floor(S.dock.y) - 1; y <= dy + 3; y++) reveal(cx + 0.5, y, 3);
  plantOldForest();
}
// the Old Forest: a grove of ancient oaks out west that only a steam saw can fell (also added to older saves on load)
function plantOldForest() {
  const rnd = mulberry32(S.seed + 303), cx = Math.floor(CX0), cy = Math.floor(CY0), px = cx - 26, py = cy - 6;
  let best = null, bs = 1e9;
  for (let y = 6; y < H - 6; y++) for (let x = 6; x < W - 6; x++) {
    const dc = Math.hypot(x - cx, y - cy);
    if (dc < 19 || dc > 34) continue;
    let ok = true;
    for (let j = -3; j <= 3 && ok; j++) for (let i = -3; i <= 3; i++) {
      const t = tAt(x + i, y + j), nd = nodeAt.get(key(x + i, y + j));
      if (t !== 2 || occ[key(x + i, y + j)] >= 0 || (nd && nd.k !== 'tree')) { ok = false; break; }
    }
    if (!ok) continue;
    const sc = Math.hypot(x - px, y - py);
    if (sc < bs) { bs = sc; best = [x, y]; }
  }
  if (!best) return;
  const [ox, oy] = best;
  S.oakSite = { x: ox + 0.5, y: oy + 0.5 };
  for (let y = oy - 5; y <= oy + 5; y++) for (let x = ox - 5; x <= ox + 5; x++) {
    const d = Math.hypot(x - ox, y - oy), k = key(x, y);
    if (d > 4.6 || tAt(x, y) !== 2 || occ[k] >= 0) continue;
    const old = nodeAt.get(k);
    if (old && old.k !== 'tree') continue;
    if (old) removeNode(old);
    if (rnd() > (d < 3 ? 0.8 : 0.5)) continue;
    const nd = { id: S.nextId++, k: 'oak', x: x + 0.5 + (rnd() - 0.5) * 0.3, y: y + 0.5 + (rnd() - 0.5) * 0.25, tx: x, ty: y, amt: 6, max: 6, rg: 0, claim: 0, v: rnd() };
    S.nodes.push(nd); nodeAt.set(k, nd);
  }
}

function addBuilding(type, x, y, built, side) {
  const bt = BT[type];
  const b = { id: S.nextId++, type, x, y, w: bt.w, h: bt.h, built: !!built, prog: 0, workers: [], want: bt.slots || 0, store: {}, inv: {}, out: 0,
              res: null, pressure: 0, burn: 0, powered: false, heated: false, active: false, lvl: 0, upg: false, upT: 0, sadT: 0, mood: 0.7, has: {}, acc: {} };
  if (bt.storage) for (const r of RES) b.store[r] = 0;
  if (bt.res === 'auto') b.res = nearestDepositType(b);
  else if (bt.res) b.res = bt.res;
  if (type === 'engine') b.stage = 0;
  if (side >= 0) { b.kerb = side; kerbs.set(key(x, y) * 5 + side, b.id); }
  routeCache.clear();
  S.buildings.push(b); byId.set(b.id, b);
  for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) {
    if (b.kerb === undefined) occ[key(x + i, y + j)] = b.id;
    const nd = nodeAt.get(key(x + i, y + j));
    if (nd) removeNode(nd);
    if (road[key(x + i, y + j)] && !bt.decor) setRoad(x + i, y + j, 0);
  }
  if (S.roadPlan && !bt.decor) S.roadPlan = S.roadPlan.filter(r => occ[r.k] !== b.id);
  return b;
}
function removeBuilding(b) {
  S.buildings = S.buildings.filter(o => o !== b); byId.delete(b.id); routeCache.clear();
  if (b.kerb !== undefined) kerbs.delete(key(b.x, b.y) * 5 + b.kerb);
  if (b.mv && b.mv.side !== undefined) kerbs.delete(key(b.mv.x, b.mv.y) * 5 + b.mv.side);
  for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) occ[key(b.x + i, b.y + j)] = -1;
  if (b.mv) for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) occ[key(b.mv.x + i, b.mv.y + j)] = -1;
  for (const p of S.people) {
    if (p.aboard === b.id) p.aboard = 0;
    if (p.job === b.id) { p.job = 0; p.pinned = false; resetQ(p); } else if (p.q.some(a => a.b === b.id)) resetQ(p);
    if (p.home === b.id) { const h = homeWithRoom(b); if (h) p.home = h.id; else { p.home = 0; sendAway(p); } }
  }
}
function removeNode(nd) { S.nodes = S.nodes.filter(o => o !== nd); nodeAt.delete(key(nd.tx, nd.ty)); }

function addPerson(x, y, home) {
  const r = Math.random;
  const p = { id: S.nextId++, name: NAMES[S.nameI++ % NAMES.length], x, y, job: 0, home: home || 0, crew: false, pinned: false, leaving: false, scout: null,
              carry: { t: null, n: 0 }, q: [], timer: 0, skin: SKINS[(r() * SKINS.length) | 0], hair: HAIR[(r() * HAIR.length) | 0], dir: 1, ph: r() * 6, status: '', order: null };
  S.people.push(p); pById.set(p.id, p);
  return p;
}

// ============================== HELPERS ==============================
const bcx = b => b.x + b.w / 2, bcy = b => b.y + b.h / 2;
const door = b => ({ x: b.x + b.w / 2, y: b.y + b.h + 0.35 });
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
// the stores, gathered once per sim step (asked for hundreds of times a step in a big town); a new or removed building refreshes it
let storeStamp = -1, storeN = -1, storeList = [];
const storages = () => {
  if (storeStamp !== S.t || storeN !== S.buildings.length) { storeStamp = S.t; storeN = S.buildings.length; storeList = S.buildings.filter(b => b.built && BT[b.type].storage); }
  return storeList;
};
const total = r => { if (r === 'crowns') return Math.floor(S.crowns || 0); let n = 0; for (const b of S.buildings) if (b.built && b.store[r]) n += b.store[r]; return n; };
const hasEngine = () => S.buildings.some(b => b.type === 'engine');
const has = type => S.buildings.some(b => b.type === type && b.built);
const staffed = type => S.buildings.some(b => b.type === type && b.built && b.workers.length > 0);
const capOf = (b, r) => { const bt = BT[b.type]; return !bt.storage || (r && bt.holds && !bt.holds.includes(r)) ? 0 : bt.storage; };
// fresh fish on the quay is eaten first, the granary's winter stock last
const takeOrder = b => b.type === 'harbor' ? 0 : b.type === 'granary' ? 2 : 1;
const isSite = b => !b.built || b.upg || !!b.mv;
// where the builders work on a site: the new spot when it is being moved
const siteC = b => b.mv ? { x: b.mv.x + b.w / 2, y: b.mv.y + b.h / 2 } : { x: bcx(b), y: bcy(b) };
const homes = () => S.buildings.filter(b => b.built && BT[b.type].home);
const livePeople = () => S.people.filter(p => !p.leaving);
const homePop = b => b.type === 'campfire' ? BT.campfire.pop : HOME[b.lvl].pop;
const popCap = () => S.buildings.reduce((n, b) => n + (b.built && (BT[b.type].home || b.type === 'campfire') ? homePop(b) : 0), 0);
const unlocked = type => S.goal >= (BT[type].unlock || 0);
const guildActive = () => S.buildings.some(b => b.type === 'guild' && b.built && b.workers.length > 0);
const noteOn = k => S.notables.some(n => n.k === k && pById.has(n.pid) && !pById.get(n.pid).leaving);
const notableOf = p => S.notables.find(n => n.pid === p.id && pById.has(n.pid));
const ringR = () => BT.boiler.radius + (noteOn('engineer') ? 2 : 0);
const seasonIdx = () => Math.floor(S.t / SEASON_LEN) % 4;
const isWinter = () => seasonIdx() === 3;
const yearN = () => Math.floor(S.t / (SEASON_LEN * 4)) + 1;
function canAfford(cost) { for (const r in cost) if (total(r) < cost[r]) return false; return true; }
function spend(cost) {
  const st = storages().slice().sort((a, c) => takeOrder(a) - takeOrder(c));
  for (const r in cost) { if (r === 'crowns') { S.crowns = (S.crowns || 0) - cost[r]; continue; } let need = cost[r]; for (const b of st) { const k = Math.min(need, b.store[r]); b.store[r] -= k; need -= k; if (!need) break; } }
}
function refund(cost, frac) {
  for (const r in cost) { let n = Math.floor(cost[r] * frac); if (r === 'crowns') { S.crowns = (S.crowns || 0) + n; continue; } for (const b of storages()) { const k = Math.min(n, capOf(b, r) - b.store[r]); b.store[r] += k; n -= k; } }
}
function takeGlobal(r, n) { if (total(r) < n) return false; spend({ [r]: n }); return true; }
function nearestStorage(x, y, test) {
  let best = null, bd = 1e9;
  for (const b of storages()) { if (test && !test(b)) continue; const d = dist(x, y, door(b).x, door(b).y); if (d < bd) { bd = d; best = b; } }
  return best;
}
function nearestDepositType(b) {
  let best = null, bd = 1e9;
  for (const nd of S.nodes) if (!nd.sunk && (nd.k === 'ore' || nd.k === 'coal' || nd.k === 'copper')) { const d = rectDist(b, nd.x, nd.y); if (d < bd) { bd = d; best = nd.k; } }
  return best || 'ore';
}
function rectDist(b, x, y) {
  const dx = Math.max(b.x - x, 0, x - (b.x + b.w)), dy = Math.max(b.y - y, 0, y - (b.y + b.h));
  return Math.hypot(dx, dy);
}
function workersOf(b) { return b.workers.map(id => pById.get(id)).filter(Boolean); }
const isIdle = p => !p.job && !p.order && !p.crew && !p.scout && !p.leaving;
function idlePeople() { return S.people.filter(isIdle); }
function residentCounts() { const m = new Map(); for (const p of S.people) if (p.home && !p.leaving) m.set(p.home, (m.get(p.home) || 0) + 1); return m; }
function homeWithRoom(except) {
  const hc = residentCounts();
  const cands = S.buildings.filter(b => b !== except && b.built && (BT[b.type].home || b.type === 'campfire') && (hc.get(b.id) || 0) < homePop(b));
  cands.sort((a, c) => (c.type === 'campfire' ? -1 : c.mood) - (a.type === 'campfire' ? -1 : a.mood));
  return cands[0] || null;
}
function avgMood() {
  const hc = residentCounts(); let n = 0, m = 0;
  for (const b of homes()) { const k = hc.get(b.id) || 0; n += k; m += k * b.mood; }
  return n ? m / n : (S.hungry ? 0.3 : 0.75);
}


// ============================== ROADS & ROUTES ==============================
// Roads are laid tile by tile by the builders' crew. People and carts route along them (A* on the tile grid) and move faster on them.
const ROAD_SPEED = [1, 1.35, 1.75, 1.75];
const ROAD_NAME = ['', 'Dirt track', 'Cobbles', 'Square paving'];   // paving: flagstones laid edge to edge, for squares
const G_ROADS = 5;
let roadN = 0, routeCache = new Map();
const roadCount = () => roadN;
const isMade = (x, y) => { const t = tAt(x, y); return t === 6 || t === 7; };
const homesOnMade = () => homes().filter(b => { for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) if (isMade(b.x + i, b.y + j)) return true; return false; }).length;
function roadOk(x, y) {
  const t = tAt(x, y);
  if (t === 0 || t === 4 || !seenAt(x, y) || x < 3 || y < 3 || x >= W - 3 || y >= H - 3) return false;
  const o = occ[key(x, y)];
  if (o >= 0 && !(byId.get(o) && BT[byId.get(o).type].decor)) return false;   // town pieces can stand on the paving
  const nd = nodeAt.get(key(x, y));
  return !(nd && nd.k !== 'tree' && nd.k !== 'bush');
}
function setRoad(x, y, lvl) {
  const k = key(x, y), was = road[k];
  if (was === lvl) return;
  road[k] = lvl; roadN += (lvl ? 1 : 0) - (was ? 1 : 0);
  if (lvl) { const nd = nodeAt.get(k); if (nd && (nd.k === 'tree' || nd.k === 'bush')) removeNode(nd); }
  routeCache.clear();
  if (chunks.length) repaintTiles(x, y, 1);
}
const planAt = k => S.roadPlan.find(r => r.k === k);
// street pieces: a bench, lamp, avenue tree or flower bed set on a road sits at its edge and takes no tile of its own.
// side 0 N, 1 E, 2 S, 3 W (the edge beside the first non-road neighbor), 4 = the middle of a square (road all round)
const KERB_OFF = [[0, -0.4], [0.4, 0], [0, 0.36], [-0.4, 0], [0, 0]];
let kerbs = new Map();   // key * 5 + side -> building id
const isRoadish = (x, y) => !!roadAt(x, y) || !!planAt(key(x, y));
const kOff = b => b.kerb !== undefined ? KERB_OFF[b.kerb] : KERB_OFF[4];
const kerbOn = (k, self) => { for (let s = 0; s < 5; s++) { const id = kerbs.get(k * 5 + s); if (id && byId.has(id) && !(self && id === self.id)) return byId.get(id); } return null; };
function kerbSide(x, y, self) {
  const k = key(x, y);
  if (occ[k] >= 0 && !(self && occ[k] === self.id)) return -1;
  const free = s => { const id = kerbs.get(k * 5 + s); return !id || !byId.has(id) || (self && id === self.id); };
  const door = S.buildings.some(b => !BT[b.type].decor && doorTile(b)[0] === x && doorTile(b)[1] === y);   // never in front of a door
  const nb = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  const cands = [0, 2, 3, 1].filter(s => !isRoadish(x + nb[s][0], y + nb[s][1]) && !(s === 0 && door));
  if (!cands.length && [0, 1, 2, 3].every(s => isRoadish(x + nb[s][0], y + nb[s][1]))) cands.push(4);
  for (const s of cands) if (free(s)) return s;
  return -1;
}
// A* over the tile grid: a step costs its length divided by the road speed underfoot (water and marsh are slow going)
let rG = null, rPar, rStamp, rClosed, rGen = 0;
const heap = [];
function hPush(k, f) { heap.push([f, k]); let i = heap.length - 1; while (i > 0) { const pi = (i - 1) >> 1; if (heap[pi][0] <= heap[i][0]) break; [heap[pi], heap[i]] = [heap[i], heap[pi]]; i = pi; } }
function hPop() {
  const top = heap[0], last = heap.pop();
  if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = i * 2 + 1, r = l + 1; let m = i;
    if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
    if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } }
  return top;
}
// walkers go around water and buildings. The buildings a walk starts or ends inside don't count (rSkipA/B).
let rSkipA = -1, rSkipB = -1;
const FIELDS = new Set(['farm', 'flax']);   // open fields: fine to walk across
const solidAt = k => { const o = occ[k]; if (o < 0 || o === rSkipA || o === rSkipB) return false; const b = byId.get(o); return !!b && !(b.built && FIELDS.has(b.type)); };
function setSkip(x0, y0, x1, y1) { rSkipA = occ[key(Math.max(0, Math.min(W - 1, x0 | 0)), Math.max(0, Math.min(H - 1, y0 | 0)))]; rSkipB = occ[key(Math.max(0, Math.min(W - 1, x1 | 0)), Math.max(0, Math.min(H - 1, y1 | 0)))]; }
function stepCost(k, avoid) {
  if (avoid && solidAt(k)) return 60;
  const r = road[k]; if (r) return 1 / ROAD_SPEED[r]; const t = terrain[k]; return t === 0 ? (avoid ? 60 : 3) : t === 4 ? 1.6 : 1;
}
// what a straight walk would cut through: 1 a building, 2 open water (the last bit at each end is ignored: docks, dredges and shore jobs stand at the edge)
function crossesBlocked(x0, y0, x1, y1, m = 0.6) {
  const d = Math.hypot(x1 - x0, y1 - y0), n = Math.ceil(d / 0.2); let r = 0;
  for (let i = 1; i < n; i++) {
    const f = i / n; if (f * d < m || (1 - f) * d < m) continue;
    const tx = (x0 + (x1 - x0) * f) | 0, ty = (y0 + (y1 - y0) * f) | 0;
    if (tAt(tx, ty) === 0) r |= 2; else if (solidAt(key(tx, ty))) r |= 1;
    if (r === 3) break;
  }
  return r;
}
const NB = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];
function findRoute(x0, y0, x1, y1, avoid) {
  const sx = Math.max(0, Math.min(W - 1, x0 | 0)), sy = Math.max(0, Math.min(H - 1, y0 | 0)), ex = Math.max(0, Math.min(W - 1, x1 | 0)), ey = Math.max(0, Math.min(H - 1, y1 | 0));
  const s = key(sx, sy), e = key(ex, ey), ck = (s * 32768 + e) * 4 + (avoid | 0), M = avoid & 2 ? 40 : avoid ? 14 : 10;
  rSkipA = occ[s]; rSkipB = occ[e];
  if (routeCache.has(ck)) return routeCache.get(ck);
  if (!rG) { rG = new Float32Array(W * H); rPar = new Int32Array(W * H); rStamp = new Int32Array(W * H); rClosed = new Int32Array(W * H); }
  rGen++; heap.length = 0;
  const bx0 = Math.max(0, Math.min(sx, ex) - M), bx1 = Math.min(W - 1, Math.max(sx, ex) + M), by0 = Math.max(0, Math.min(sy, ey) - M), by1 = Math.min(H - 1, Math.max(sy, ey) + M);
  const hk = 1 / ROAD_SPEED[2];
  const h = k => { const dx = Math.abs(k % W - ex), dy = Math.abs(((k / W) | 0) - ey); return (Math.max(dx, dy) + 0.414 * Math.min(dx, dy)) * hk; };
  rStamp[s] = rGen; rG[s] = 0; rPar[s] = -1; hPush(s, h(s));
  let found = false, n = 0;
  while (heap.length && n < (avoid & 2 ? 30000 : avoid ? 9000 : 5000)) {
    const [, k] = hPop();
    if (rClosed[k] === rGen) continue;
    rClosed[k] = rGen; n++;
    if (k === e) { found = true; break; }
    const kx = k % W, ky = (k / W) | 0;
    for (const [dx, dy, len] of NB) {
      const nx = kx + dx, ny = ky + dy;
      if (nx < bx0 || nx > bx1 || ny < by0 || ny > by1) continue;
      const nk = ny * W + nx;
      if (rClosed[nk] === rGen) continue;
      if (avoid && dx && dy && (terrain[ky * W + nx] === 0 || terrain[ny * W + kx] === 0 || solidAt(ky * W + nx) || solidAt(ny * W + kx))) continue;
      const g = rG[k] + len * (stepCost(nk, avoid) + stepCost(k, avoid)) / 2;
      if (rStamp[nk] !== rGen || g < rG[nk]) { rStamp[nk] = rGen; rG[nk] = g; rPar[nk] = k; hPush(nk, g + h(nk)); }
    }
  }
  let pts = null;
  if (found) {
    const tiles = []; for (let k = e; k !== -1; k = rPar[k]) tiles.push(k);
    tiles.reverse();
    if (tiles.some(k => road[k])) {
      // keep only the turns of the road and the points where the walk joins or leaves it; off-road legs are straight lines
      pts = [];
      const dir = (a, b) => (b % W - a % W) + ',' + (((b / W) | 0) - ((a / W) | 0));
      for (let i = 1; i < tiles.length - 1; i++) {
        const on = !!road[tiles[i]], pOn = !!road[tiles[i - 1]], nOn = !!road[tiles[i + 1]];
        if (on !== pOn || on !== nOn || (on && dir(tiles[i - 1], tiles[i]) !== dir(tiles[i], tiles[i + 1]))) pts.push({ x: tiles[i] % W + 0.5, y: ((tiles[i] / W) | 0) + 0.5, i });
      }
    }
    if (avoid) {
      // off-road legs that would cut across water follow the shore: keep the farthest tile each stretch can see over dry land
      const C = i => ({ x: tiles[i] % W + 0.5, y: ((tiles[i] / W) | 0) + 0.5, i });
      const marks = [{ x: x0, y: y0, i: 0 }, ...(pts || []), { x: x1, y: y1, i: tiles.length - 1 }], out = [];
      for (let m = 0; m < marks.length - 1; m++) {
        const A = marks[m], B = marks[m + 1];
        if (m > 0) out.push(A);
        if (!crossesBlocked(A.x, A.y, B.x, B.y, 0.3)) continue;
        let a = A;
        while (crossesBlocked(a.x, a.y, B.x, B.y, 0.3)) {
          let j = a.i + 1;
          while (j + 1 < B.i && !crossesBlocked(a.x, a.y, tiles[j + 1] % W + 0.5, ((tiles[j + 1] / W) | 0) + 0.5, 0.15)) j++;
          if (j >= B.i) break;
          a = C(j); out.push(a);
        }
      }
      pts = out;
    }
  }
  if (routeCache.size > 4000) routeCache.clear();
  routeCache.set(ck, pts);
  return pts;
}

// ============================== LABOR ==============================
// The town staffs itself: each building has a wanted head-count; free villagers fill the most important jobs first.
const PRIO = b => BT[b.type].prio || 5;
// what a workplace sends to storage; when no store has room for it, the workplace pauses and its people rejoin the pool
function outRes(b) { const bt = BT[b.type]; return bt.kind === 'gather' ? NODE_RES[bt.node] : bt.kind === 'produce' ? b.res : bt.kind === 'craft' ? bt.recipe.out : null; }
const roomFor = r => storages().some(s => s.store[r] <= capOf(s, r) - 4);
const paused = b => { const r = outRes(b); return !!r && !roomFor(r); };
const wantOf = b => (BT[b.type].seasonal && isWinter()) || (b.type === 'wharf' && !wharfBusy(b)) || (paused(b) && !b.manual) || (BT[b.type].steam && !b.powered) ? 0 : Math.min(b.want, BT[b.type].slots || 0);
function detach(p) {
  if (p.aboard) unboard(p);
  if (p.job) { const b = byId.get(p.job); if (b) b.workers = b.workers.filter(id => id !== p.id); }
  p.job = 0; p.order = null; p.crew = false; p.pinned = false; resetQ(p);
}
// nearest idle villager; then a hand worker; then a worker from a less important building
let freePool = null;   // idle villagers, gathered once per staffing pass
function pickFree(x, y, minDonorPrio, forB) {
  const near = arr => { let best = null, bd = 1e9; for (const q of arr) { const d = dist(q.x, q.y, x, y); if (d < bd) { bd = d; best = q; } } return best; };
  let p = near(freePool ? freePool.filter(isIdle) : S.people.filter(isIdle));
  if (p) return p;
  // hand work you ordered goes only to the builders' crew (to build what you placed) or to a hut doing that same work
  const same = forB && BT[forB.type].kind === 'gather' ? BT[forB.type].node : null;
  p = near(S.people.filter(q => q.order && (!forB || q.order.k === same) && !q.job && !q.crew && !q.scout && !q.leaving && !q.pinned));
  if (p) return p;
  let donor = null;
  for (const b of S.buildings) {
    if (!b.built || !b.workers.length || b === forB || PRIO(b) < minDonorPrio) continue;
    if (forB && forB.manual && b.manual) continue;
    if (!workersOf(b).some(q => !q.pinned && !q.scout)) continue;
    if (!donor || PRIO(b) > PRIO(donor) || (PRIO(b) === PRIO(donor) && b.workers.length > donor.workers.length)) donor = b;
  }
  return donor ? workersOf(donor).filter(q => !q.pinned && !q.scout).pop() : null;
}
function staff() {
  freePool = S.people.filter(isIdle);
  staffPass();
  freePool = null;
}
function staffPass() {
  // shed workers above the wanted count (winter sends field hands home)
  for (const b of S.buildings) {
    if (!b.built || !BT[b.type].slots) continue;
    while (b.workers.length > wantOf(b)) { const ws = workersOf(b); const p = ws.find(q => !q.pinned) || ws[ws.length - 1]; if (!p) { b.workers = []; break; } detach(p); }
  }
  // the builders' crew
  const sites = S.buildings.filter(isSite);
  const roadJobs = S.roadPlan.length ? Math.min(4, Math.ceil(S.roadPlan.length / 6)) : 0;
  const crewWant = Math.min(S.crew, sites.reduce((n, b) => n + (b.type === 'engine' ? 10 : 3), 0) + roadJobs);
  const crew = S.people.filter(p => p.crew && !p.leaving);
  while (crew.length > crewWant) { const p = crew.pop(); p.crew = false; resetQ(p); }
  const at = sites[0] ? siteC(sites[0]) : S.roadPlan[0] ? { x: S.roadPlan[0].k % W, y: (S.roadPlan[0].k / W) | 0 } : null;
  while (at && crew.length < crewWant) {
    const p = pickFree(at.x, at.y, 3);
    if (!p) break;
    detach(p); p.crew = true; crew.push(p);
  }
  // open jobs, most important first
  // your hand-set numbers come first and may draw from any foreman-run workplace
  const open = S.buildings.filter(b => b.built && BT[b.type].slots && b.workers.length < wantOf(b)).sort((a, c) => (c.manual ? 1 : 0) - (a.manual ? 1 : 0) || PRIO(a) - PRIO(c));
  for (const b of open) while (b.workers.length < wantOf(b)) {
    const p = pickFree(bcx(b), bcy(b), b.manual ? 0 : PRIO(b) + 1, b);
    if (!p) break;
    if (p.order && livePeople().length < 15) toast(p.name + ' put down the hand work for the ' + BT[b.type].name);
    detach(p); p.job = b.id; b.workers.push(p.id);
  }
}

// the Guild Hall's foreman: sets each workplace's head-count from the stores, unless you set it by hand
function foremanWant(b) {
  const bt = BT[b.type], n = bt.slots;
  if (bt.kind === 'seed') return seedTarget(b) >= 0 && total('grain') + (b.inv.grain || 0) > 0 ? n : 0;
  if (bt.kind === 'boiler' || bt.kind === 'service' || bt.kind === 'guild' || bt.kind === 'carter' || bt.kind === 'dredge' || bt.kind === 'harbor' || bt.kind === 'exchange' || bt.kind === 'ride') return n;
  const r = outRes(b); if (!r) return n;
  if (bt.kind === 'craft') for (const i in bt.recipe.in) if (total(i) + (b.inv[i] || 0) < bt.recipe.in[i]) return Math.min(1, n);
  const k = keepOf(r), have = total(r);
  if (have >= k) return r === 'food' ? 1 : 0;
  if (have >= k * 0.6) return Math.ceil(n / 2);
  return n;
}
// what the foreman tries to keep in store: food and bread scale with the town, enough for a winter
function keepOf(r) {
  const n = livePeople().length;
  if (r === 'food') return Math.max(KEEP.food, n * 4);
  if (r === 'bread') return Math.max(KEEP.bread, Math.round(n * 1.3));
  if (r === 'grain' || r === 'flour') return Math.max(KEEP[r], Math.round(n * 0.6));
  return KEEP[r] || 80;
}
function foreman() {
  for (const b of S.buildings) if (b.built && BT[b.type].slots && !b.manual) b.want = foremanWant(b);
  if (!S.crewManual) {
    const sites = S.buildings.filter(isSite), eng = sites.some(b => b.type === 'engine');
    S.crew = Math.max(2, Math.min(eng ? 10 : 8, 2 + sites.length * 2 + (eng ? 4 : 0) + (S.roadPlan.length ? 2 : 0)));
  }
}

// ============================== HARBOR ==============================
// One boat per harbor. The crew boards at the quay, the boat sails a water path out to the deep sea,
// fishes, sails home and lands the catch in the harbor's own fish store.
const BOAT = { sail: { sp: 2.2, fish: 16, haul: 90 }, steam: { sp: 3.4, fish: 11, haul: 160, coal: 3 } };
function boatOf(b) { if (!b.boat) b.boat = { st: 'dock', t: 0, i: 0, path: null, x: 0, y: 0, dir: 1, n: 0, landed: 0, wait: 0, steam: false }; return b.boat; }
// the water tile beside a footprint where a boat ties up: open water with a way out to the sea (never a pond)
const quayCache = new Map();
function quayFor(x0, y0, w, h) {
  const ck = (y0 * W + x0) * 16 + w * 4 + h, c = quayCache.get(ck);
  if (c && S.t - c.t < 5) return c.q;
  const cands = [];
  for (let y = y0 - 1; y <= y0 + h; y++) for (let x = x0 - 1; x <= x0 + w; x++) {
    if (x >= x0 && x < x0 + w && y >= y0 && y < y0 + h) continue;
    if ((x < x0 || x >= x0 + w) && (y < y0 || y >= y0 + h)) continue;   // corners: the pier runs straight off a side
    if (tAt(x, y) !== 0) continue;
    let n = 0; for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) if (tAt(x + i, y + j) === 0) n++;
    if (y === y0 + h) n += 3;   // the front of the harbor reads best
    cands.push({ x, y, n });
  }
  cands.sort((a, b) => b.n - a.n);
  let q = null;
  for (const cd of cands.slice(0, 4)) if (seaPath(cd)) { q = { x: cd.x, y: cd.y }; break; }
  quayCache.set(ck, { t: S.t, q });
  if (quayCache.size > 400) quayCache.clear();
  return q;
}
function quayTile(b) {
  if (b.quay && tAt(b.quay.x, b.quay.y) === 0) return b.quay;
  b.quay = quayFor(b.x, b.y, b.w, b.h); return b.quay;
}
// which way the pier points (away from the building), and where the boat ties up at its end
function quayDir(b, q) { return q.y >= b.y + b.h ? [0, 1] : q.y < b.y ? [0, -1] : q.x < b.x ? [-1, 0] : [1, 0]; }
function mooring(b) {
  const q = quayTile(b); if (!q) return null;
  const [dx, dy] = quayDir(b, q), far = tAt(q.x + dx, q.y + dy) === 0 ? 0.9 : 0.4;
  // the boat lies alongside the pier's end
  return dy ? { x: q.x + 0.5 + 0.8, y: q.y + 0.5 + dy * far, px: q.x + 0.5, py: q.y + 0.5 + dy * far } : { x: q.x + 0.5 + dx * far, y: q.y + 0.5 + 0.7, px: q.x + 0.5 + dx * far, py: q.y + 0.5 };
}
function quayStand(b) {
  const q = quayTile(b) || { x: b.x + 1, y: b.y + b.h };
  return { x: Math.max(b.x + 0.4, Math.min(b.x + b.w - 0.4, q.x + 0.5)), y: Math.max(b.y + 0.4, Math.min(b.y + b.h + 0.3, q.y + 0.5)) };
}
function unboard(p) {
  const b = byId.get(p.aboard); p.aboard = 0; resetQ(p);
  if (b) { const q = quayStand(b); p.x = q.x + (Math.random() - 0.5) * 0.6; p.y = q.y; }
}
// breadth-first over water to the nearest deep-sea tile (or the map's edge)
function seaPath(q) {
  const prev = new Int32Array(W * H).fill(-2), start = key(q.x, q.y), Q = [start]; prev[start] = -1;
  let end = -1;
  for (let h = 0; h < Q.length; h++) {
    const k = Q[h], x = k % W, y = (k / W) | 0;
    if (deep[k] || x < 3 || y < 3 || x >= W - 3 || y >= H - 3) { end = k; break; }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const nk = key(nx, ny); if (prev[nk] !== -2 || terrain[nk] !== 0) continue;
      if (dx && dy && (terrain[key(x + dx, y)] !== 0 || terrain[key(x, y + dy)] !== 0)) continue;
      prev[nk] = k; Q.push(nk);
    }
  }
  if (end < 0) return null;
  const pts = []; for (let k = end; k >= 0; k = prev[k]) pts.push([k % W + 0.5, ((k / W) | 0) + 0.5]);
  pts.reverse();
  // run a few tiles on into the deep for the shoals
  const out = pts.filter((_, i) => i % 3 === 0 || i === pts.length - 1);
  return out;
}
function harborPlan(p, b) {
  if (p.carry.n) return deliver(p);
  const bo = boatOf(b);
  if (bo.st === 'dock' && quayTile(b)) { const q = quayStand(b); p.status = 'Boarding'; walkTo(p, q.x + (Math.random() - 0.5) * 0.5, q.y); p.q.push({ a: 'board', b: b.id }); return; }
  p.status = b.type === 'wharf' ? 'Minding the warehouse: the ship is at sea' : 'Mending nets: the boat is out';
  const d = door(b); walkTo(p, d.x + (Math.random() - 0.5) * (b.w - 1), d.y - 0.1); p.q.push({ a: 'serve', t: 3 + Math.random() * 3 });
}
function harborTick(b, dt) {
  const bo = boatOf(b), q = quayTile(b);
  if (!q) { bo.st = 'dock'; return; }
  const crew = b.workers.map(id => pById.get(id)).filter(Boolean), aboard = crew.filter(p => p.aboard === b.id);
  const win = isWinter();
  if (bo.st === 'dock') {
    const m = mooring(b); bo.x = m.x; bo.y = m.y;
    if (!aboard.length) { bo.wait = 0; return; }
    bo.wait += dt;
    const room = capOf(b, 'food') - (b.store.food || 0);
    if (room < 20 && !roomFor('food')) { bo.full = true; return; }
    bo.full = false;
    if (bo.wait > 3 && (aboard.length >= crew.length || bo.wait > 10)) {
      const path = seaPath(q);
      if (!path || path.length < 2) { bo.noSea = true; return; }
      bo.noSea = false; bo.path = path; bo.i = 0; bo.n = aboard.length; bo.wait = 0;
      bo.steam = !!b.lvl && takeGlobal('coal', BOAT.steam.coal);
      bo.st = 'out';
    }
    return;
  }
  const K = bo.steam ? BOAT.steam : BOAT.sail, sp = K.sp * (win ? 0.85 : 1);
  if (bo.st === 'out' || bo.st === 'back') {
    const m = mooring(b), tgt = bo.st === 'out' ? bo.path[bo.i] : bo.i >= 0 ? bo.path[bo.i] : [m.x, m.y];
    const dx = tgt[0] - bo.x, dy = tgt[1] - bo.y, d = Math.hypot(dx, dy), st = Math.min(d, sp * dt);
    if (d > 0.001) { bo.x += dx / d * st; bo.y += dy / d * st; if (Math.abs(dx) > 0.01) bo.dir = dx > 0 ? 1 : -1; }
    bo.rv = (bo.rv || 0) - dt; if (bo.rv <= 0) { bo.rv = 0.5; reveal(bo.x, bo.y, 3.5); }   // the boats chart the water they sail
    if (bo.steam && Math.random() < dt * 5) particles.push({ x: bo.x - bo.dir * 0.05, y: bo.y - 0.95, vx: -bo.dir * 0.3, vy: -0.7, g: -0.2, life: 1.4, max: 1.4, s: 0.06, grow: 0.12, c: 'rgba(90,90,95,0.55)' });
    else if (!bo.steam && Math.random() < dt * 3 && d > 0.05) particles.push({ x: bo.x - bo.dir * 0.4, y: bo.y + 0.05, vx: -bo.dir * 0.2, vy: 0, g: 0, life: 0.7, max: 0.7, s: 0.05, c: 'rgba(235,245,250,0.7)' });
    if (d < 0.05) {
      if (bo.st === 'out') { if (++bo.i >= bo.path.length) { bo.st = 'fish'; bo.t = K.fish; } }
      else if (bo.i >= 0) bo.i--;
      else landCatch(b, bo, crew);
    }
    return;
  }
  if (bo.st === 'fish') {
    bo.t -= dt;
    if (Math.random() < dt * 1.5) particles.push({ x: bo.x + bo.dir * 0.5, y: bo.y, vx: (Math.random() - 0.5) * 0.6, vy: -0.8, g: 3, life: 0.5, max: 0.5, s: 0.05, c: '#cfe3ea' });
    if (bo.t <= 0) { bo.catch = Math.round(K.haul * Math.max(1, bo.n) / 3 * (win ? 0.6 : 1)); bo.st = 'back'; bo.i = bo.path.length - 2; }
  }
}
function landCatch(b, bo, crew) {
  // the catch fills the quay's fish store; the fishwives cart what's left up to the granary and storehouses
  let left = bo.catch || 0;
  const st = [b, ...storages().filter(o => o !== b).sort((a, c) => takeOrder(c) - takeOrder(a))];
  for (const o of st) { const k = Math.min(left, capOf(o, 'food') - (o.store.food || 0)); if (k > 0) { o.store.food = (o.store.food || 0) + k; left -= k; } }
  const k = (bo.catch || 0) - left; made('food', k); bo.landed = k; bo.catch = 0; bo.st = 'dock'; bo.trips = (bo.trips || 0) + 1;
  for (let i = 0; i < 8; i++) puff(bo.x + (Math.random() - 0.5), bo.y - 0.3, '#b9c4c9', 1);
  for (const p of crew) if (p.aboard === b.id) unboard(p);
  if (!S.firstCatch) { S.firstCatch = 1; toast(`The first boat is home with ${k} fish`, true); }
}

// ============================== TRADE ==============================
// A Trade Wharf's merchant ship sails out past the deep and off the map to another island, trades, and comes home.
// The player stays on the home island: the Sea Chart shows where the ships are and sets their routes.
const isleSt = i => { S.isles = S.isles || []; return S.isles[i] || (S.isles[i] = { charted: false, trips: 0 }); };
const goodwill = i => Math.min(GOODWILL_MAX, isleSt(i).trips * GOODWILL);
const offersOpen = i => isleSt(i).trips >= TRUST ? 3 : 2;
const canReach = (b, i) => ISLES[i].tier < 3 || !!b.lvl;
const legTime = (b, i) => SHIP.leg[ISLES[i].tier] * (b.lvl ? SHIP.steamLeg : 1);
const holdOf = b => b.lvl ? SHIP.steam.hold : SHIP.sail.hold;
const reserveOf = r => keepOf(r);   // ships carry only surplus: the foreman's stock stays home
const roomTotal = r => storages().reduce((n, o) => n + Math.max(0, capOf(o, r) - (o.store[r] || 0)), 0);
const wharves = () => S.buildings.filter(b => b.type === 'wharf' && b.built).sort((a, c) => a.id - c.id);
// ---- markets (v0.8): every island pays crowns for the goods it wants. Flood a market and its price sinks, then recovers over a few minutes.
// Each island has a hunger that changes with the seasons (pays double), and now and then a notice (triple, for a while). Contracts pay a bonus.
const SELL_HOLD = { sail: 150, steam: 300 };   // goods a ship carries when it sells or buys (single goods, not deal lots)
const sellHold = b => b.lvl ? SELL_HOLD.steam : SELL_HOLD.sail;
const mkt = i => { const st = isleSt(i); st.sat = st.sat || {}; st.bsat = st.bsat || {}; return st; };
const hungerOf = i => { const w = ISLES[i].wants; return w[(seasonIdx() + yearN() + i) % w.length]; };
const crownMult = () => S.buildings.some(b => b.type === 'bank' && b.built) ? 1.1 : 1;
function earn(n) { n *= crownMult(); S.crowns = (S.crowns || 0) + n; S.earned = (S.earned || 0) + n; return n; }
function sellPrice(i, r, extra = 0) {   // crowns a unit, with `extra` more already sold into the market
  if (!ISLES[i].wants.includes(r)) return 0;
  const sat = (mkt(i).sat[r] || 0) + extra * VAL[r] / SAT_K;
  let m = 1.5 * (1 + goodwill(i)) / (1 + sat);
  if (hungerOf(i) === r) m *= 2;
  if (S.notice && S.notice.i === i && S.notice.r === r) m *= S.notice.m;
  return VAL[r] * m;
}
const SAT_K = 1500;   // crowns' worth sold into one market that halves its price (it recovers over a few minutes)
const buyPrice = (i, r, extra = 0) => VAL[r] * 1.3 * (1 - goodwill(i) / 2) * (1 + (mkt(i).bsat[r] || 0) + extra * VAL[r] / SAT_K);
// a whole cargo: the price slides as the market fills, so add it up ten at a time
function saleValue(i, r, n) { let v = 0; for (let k = 0; k < n; k += 10) { const c = Math.min(10, n - k); v += c * sellPrice(i, r, k + c / 2); } return v; }
function buyCost(i, r, n) { let v = 0; for (let k = 0; k < n; k += 10) { const c = Math.min(10, n - k); v += c * buyPrice(i, r, k + c / 2); } return v; }
function affordUnits(i, r, purse, most) { let n = 0; while (n < most && buyCost(i, r, n + 10) <= purse) n += 10; return n; }
const fmtC = n => n >= 100 ? Math.round(n) + '' : n >= 10 ? n.toFixed(1).replace(/\.0$/, '') : n.toFixed(2).replace(/0$/, '');
let mktT = 0;
function marketTick(dt) {
  mktT += dt; if (mktT < 1) return; const st1 = mktT; mktT = 0;
  for (let i = 0; i < ISLES.length; i++) { const st = mkt(i);
    for (const r in st.sat) st.sat[r] *= Math.exp(-st1 / 150);
    for (const r in st.bsat) st.bsat[r] *= Math.exp(-st1 / 150); }
  // now and then one island pays triple for one good for a few minutes: shown on its price list (★), no fanfare
  const charted = ISLES.map((I, i) => i).filter(i => isleSt(i).charted);
  if (!charted.length) return;
  if (S.notice && S.t > S.notice.until) { S.notice = null; S.noticeNext = S.t + 150 + Math.random() * 150; }
  if (!S.notice && S.t > (S.noticeNext || 0)) { const i = charted[Math.floor(Math.random() * charted.length)]; S.notice = { i, r: ISLES[i].wants[Math.floor(Math.random() * 4)], m: 3, until: S.t + 180 }; }
}
function shipName(b) { if (!b.ship) { S.shipN = S.shipN || 0; b.ship = SHIP_NAMES[S.shipN++ % SHIP_NAMES.length]; } return b.ship; }
// island i's place on the chart: six bearings round the compass, shuffled by the island's seed
function isleAngle(i) {
  if (i >= 6) return 0.3 + Math.PI / 6 + (i === 6 ? 1 : 4) * Math.PI / 3;   // the v0.8 islands sit in gaps between the first six
  const r = mulberry32(S.seed + 777), order = [0, 1, 2, 3, 4, 5];
  for (let k = 5; k > 0; k--) { const j = Math.floor(r() * (k + 1)); [order[k], order[j]] = [order[j], order[k]]; }
  return order[i] * Math.PI / 3 + (r() - 0.5) * 0.5 + 0.3;
}
const BEARING = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];
const bearingOf = i => BEARING[Math.round(((isleAngle(i) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) / (Math.PI / 4)) % 8];

// ---- voyage plans (v0.8b): a ship's plan is a short list of stops, then home. Each stop: an island, sell or buy, a good, and a number:
// for a sale, how many to KEEP at home (the ship only takes what is above it); for a purchase, how many to bring home.
const MAX_STOPS = 3;
const planOf = b => (b.plan = b.plan || { stops: [], once: false });
const okStop = (b, s) => s && isleSt(s.i).charted && canReach(b, s.i) && s.r;
const liveStops = b => planOf(b).stops.filter(s => okStop(b, s));
// what the ship would load right now for each sale, in stop order, within its hold
function planLoad(b) {
  const hold = sellHold(b), taken = {}, out = [];
  let room = hold;
  for (const s of planOf(b).stops) {
    if (!okStop(b, s) || s.act !== 'sell') { out.push(0); continue; }
    const spare = Math.max(0, total(s.r) - (s.n || 0) - (taken[s.r] || 0)), n = Math.max(0, Math.min(room, Math.floor(spare)));
    out.push(n); room -= n; taken[s.r] = (taken[s.r] || 0) + n;
  }
  return out;
}
function shipTask(b) {
  if (b.chartTo != null && isleSt(b.chartTo).charted) b.chartTo = null;
  if (b.chartTo != null) return { kind: 'chart', i: b.chartTo };
  const st = liveStops(b); if (!st.length) return null;
  const load = planLoad(b), stops = planOf(b).stops, cargo = load.reduce((a, c) => a + c, 0);
  const sells = stops.some((s, k) => okStop(b, s) && s.act === 'sell'), buys = stops.some(s => okStop(b, s) && s.act === 'buy');
  let why = '';
  if (sells && !buys && cargo < sellHold(b) / 4) why = `waiting for something to sell: every good is at or under what you keep at home`;
  if (!cargo && buys && (S.crowns || 0) < 20) why = 'needs crowns to buy with';
  return { kind: 'voyage', i: st[0].i, load, why };
}
// a wharf keeps its crew while it has a plan, or while the ship is out
const wharfBusy = b => b.chartTo != null || liveStops(b).length > 0 || (!!b.boat && b.boat.st !== 'dock');
function wharfTick(b, dt) {
  const bo = boatOf(b), q = quayTile(b);
  shipName(b);
  if (!q) { if (bo.st === 'dock') return; }
  const crew = workersOf(b), aboard = crew.filter(p => p.aboard === b.id);
  if (bo.st === 'dock') {
    const m = mooring(b); if (m) { bo.x = m.x; bo.y = m.y; }
    const task = shipTask(b);
    bo.why = '';
    if (!task) { bo.wait = 0; return; }
    const far = task.kind === 'chart' ? ISLES[task.i].tier >= 3 : liveStops(b).some(s => ISLES[s.i].tier >= 3);
    if (task.kind === 'chart' && !canReach(b, task.i)) { bo.why = `${ISLES[task.i].name} is too far for sail: refit the ship as a steam packet`; return; }
    if (b.lvl && far && total('coal') < SHIP.steam.coal) { bo.why = `the steam packet needs ${SHIP.steam.coal} coal for the far islands`; return; }
    if (task.kind === 'chart' && total('food') < SHIP.chartFood) { bo.why = `needs ${SHIP.chartFood} food for the voyage`; return; }
    if (task.why) { bo.why = task.why; return; }
    if (!aboard.length) { bo.wait = 0; bo.why = crew.length ? 'the crew is coming aboard' : 'no crew yet'; return; }
    bo.wait += dt;
    if (bo.wait > 3 && (aboard.length >= crew.length || bo.wait > 10)) {
      const path = seaPath(q);
      if (!path || path.length < 2) { bo.noSea = true; return; }
      bo.noSea = false;
      bo.steam = !!b.lvl && takeGlobal('coal', SHIP.steam.coal);
      bo.cargo = []; bo.hold = []; bo.log = []; bo.k = 0;
      if (task.kind === 'chart') { takeGlobal('food', SHIP.chartFood); bo.task = { kind: 'chart', i: task.i }; bo.stops = [{ i: task.i, act: 'chart' }]; }
      else {
        bo.task = { kind: 'voyage' }; bo.stops = planOf(b).stops.filter(s => okStop(b, s)).map(s => ({ ...s }));
        const all = planOf(b).stops; let j = 0;
        all.forEach((s, k) => { if (!okStop(b, s)) return; if (s.act === 'sell' && task.load[k] > 0) { spend({ [s.r]: task.load[k] }); bo.cargo.push({ r: s.r, n: task.load[k], at: j }); } j++; });
        if (planOf(b).once) planOf(b).stops = [];   // a one-off plan is used up once the ship sails
      }
      bo.path = path; bo.i = 0; bo.n = aboard.length; bo.wait = 0; bo.st = 'out';
    }
    return;
  }
  const sp = (bo.steam ? SHIP.steam.sp : SHIP.sail.sp) * (isWinter() ? 0.85 : 1);
  const sailTo = (tx, ty) => {
    const dx = tx - bo.x, dy = ty - bo.y, d = Math.hypot(dx, dy), st = Math.min(d, sp * dt);
    if (d > 0.001) { bo.x += dx / d * st; bo.y += dy / d * st; if (Math.abs(dx) > 0.01) bo.dir = dx > 0 ? 1 : -1; }
    bo.rv = (bo.rv || 0) - dt; if (bo.rv <= 0) { bo.rv = 0.5; reveal(bo.x, bo.y, 3.5); }
    if (bo.steam && Math.random() < dt * 5) particles.push({ x: bo.x + bo.dir * 0.2, y: bo.y - 1.3, vx: -bo.dir * 0.3, vy: -0.7, g: -0.2, life: 1.6, max: 1.6, s: 0.07, grow: 0.14, c: 'rgba(90,90,95,0.55)' });
    else if (Math.random() < dt * 4 && d > 0.05) particles.push({ x: bo.x - bo.dir * 0.9, y: bo.y + 0.1, vx: -bo.dir * 0.2, vy: 0, g: 0, life: 0.8, max: 0.8, s: 0.06, c: 'rgba(235,245,250,0.7)' });
    return d < 0.05;
  };
  if (bo.st === 'out') {
    if (sailTo(...bo.path[bo.i]) && ++bo.i >= bo.path.length) {
      // past the deep: hold a course straight out from the island until the coast drops below the horizon
      const e = bo.path[bo.path.length - 1], vx = e[0] - CX0, vy = e[1] - CY0, vl = Math.hypot(vx, vy) || 1;
      let x = e[0], y = e[1];
      while (x > -3 && y > -3 && x < W + 3 && y < H + 3) { x += vx / vl; y += vy / vl; }
      bo.ex = x; bo.ey = y; bo.st = 'exit';
    }
    return;
  }
  if (bo.st === 'exit') { if (sailTo(bo.ex, bo.ey)) { bo.st = 'away'; bo.k = 0; bo.t = bo.tMax = legTime(b, bo.stops[0].i); } return; }
  if (bo.st === 'away') {
    bo.t -= dt;
    if (bo.t > 0) return;
    if (bo.k < bo.stops.length) {   // made port: trade, then on to the next stop or home
      callAt(b, bo, bo.k); bo.k++;
      bo.t = bo.tMax = bo.k < bo.stops.length ? legTime(b, bo.stops[bo.k].i) * 0.6 : legTime(b, bo.stops[bo.k - 1].i);
      return;
    }
    const q2 = quayTile(b), np = q2 && seaPath(q2); if (np && np.length >= 2) bo.path = np;   // the wharf may have moved
    bo.st = 'enter'; bo.x = bo.ex; bo.y = bo.ey; return;
  }
  if (bo.st === 'enter') { const e = bo.path[bo.path.length - 1]; if (sailTo(e[0], e[1])) { bo.st = 'back'; bo.i = bo.path.length - 2; } return; }
  if (bo.st === 'back') {
    const m = mooring(b) || { x: bo.x, y: bo.y }, tgt = bo.i >= 0 ? bo.path[bo.i] : [m.x, m.y];
    if (sailTo(tgt[0], tgt[1])) { if (bo.i >= 0) bo.i--; else unload(b, bo, crew); }
  }
}
// a port of call: chart it, sell what was loaded for it, or buy with the town's crowns
function callAt(b, bo, k) {
  const s = bo.stops[k], i = s.i, st = isleSt(i), I = ISLES[i];
  if (s.act === 'chart') {
    const first = !st.charted; st.charted = true; b.chartTo = null;
    if (first) { toast(`The ${shipName(b)} has charted ${I.name}`, true); bo.log.push(`charted ${I.name}`); }
    return;
  }
  if (s.act === 'sell') for (const c of bo.cargo) if (c.at === k && c.n) {
    const v = saleValue(i, c.r, c.n) * crownMult(); mkt(i).sat[c.r] = (mkt(i).sat[c.r] || 0) + c.n * VAL[c.r] / SAT_K;
    S.crowns = (S.crowns || 0) + v; S.earned = (S.earned || 0) + v; S.sold = (S.sold || 0) + c.n;
    bo.log.push(`sold ${c.n} ${RES_NAME[c.r].toLowerCase()} at ${I.name} for ${Math.round(v)} ¢`); c.n = 0;
  }
  if (s.act === 'buy') {
    const aboardN = bo.cargo.reduce((a, c) => a + c.n, 0) + bo.hold.reduce((a, c) => a + c.n, 0);
    const want = Math.min(s.n || 0, sellHold(b) - aboardN, roomTotal(s.r) - bo.hold.filter(c => c.r === s.r).reduce((a, c) => a + c.n, 0));
    const n = affordUnits(i, s.r, S.crowns || 0, Math.max(0, want));
    if (n > 0) { const c = buyCost(i, s.r, n); S.crowns -= c; mkt(i).bsat[s.r] = (mkt(i).bsat[s.r] || 0) + n * VAL[s.r] / SAT_K; bo.hold.push({ r: s.r, n });
      bo.log.push(`bought ${n} ${RES_NAME[s.r].toLowerCase()} at ${I.name} for ${Math.round(c)} ¢`); }
    else bo.log.push(`bought nothing at ${I.name}: ${want <= 0 ? 'no room' : 'not enough crowns'}`);
  }
  st.trips++; S.voyages = (S.voyages || 0) + 1;
  if (st.trips === TRUST) toast(`${I.name} trusts your merchants now: better prices there`, true);
}
function unload(b, bo, crew) {
  for (const c of bo.cargo || []) if (c.n) refund({ [c.r]: c.n }, 1);   // anything that found no buyer comes home
  for (const h of bo.hold || []) {
    let left = h.n;
    for (const o of [b, ...storages().filter(o => o !== b).sort((a, c) => takeOrder(c) - takeOrder(a))]) {
      const k = Math.min(left, capOf(o, h.r) - (o.store[h.r] || 0)); if (k > 0) { o.store[h.r] = (o.store[h.r] || 0) + k; left -= k; }
    }
    S.traded = (S.traded || 0) + h.n - left;
  }
  if (bo.log && bo.log.length) { bo.news = bo.log.join(' · '); if (!S.firstSale) { S.firstSale = 1; toast(`The ${shipName(b)} is home: ${bo.news}`, true); } }
  bo.cargo = []; bo.hold = []; bo.st = 'dock'; bo.trips = (bo.trips || 0) + 1;
  for (let i = 0; i < 8; i++) puff(bo.x + (Math.random() - 0.5) * 2, bo.y - 0.3, '#d9c7a0', 1);
  for (const p of crew) if (p.aboard === b.id) unboard(p);
}
// where the ship is on its round, for the chart: which leg (0 = out to the first stop, n = home) and how far along it
function voyagePos(b) {
  const bo = b.boat; if (!bo || bo.st === 'dock' || !bo.stops) return null;
  if (bo.st === 'out' || bo.st === 'exit') return { seg: 0, f: 0.06 };
  if (bo.st === 'away') return { seg: bo.k, f: 1 - Math.max(0, bo.t) / (bo.tMax || 1) };
  return { seg: bo.stops.length, f: 0.94 };
}
function shipLine(b) {
  const bo = boatOf(b), nm = 'The ' + shipName(b), K = b.lvl ? 'steam packet' : 'merchant ship';
  if (!quayTile(b)) return `${nm} has no open water at the quay`;
  if (bo.noSea) return `${nm} has no way out to the open sea from here`;
  if (bo.st !== 'dock' && bo.stops) {
    const nxt = bo.st === 'away' && bo.k < bo.stops.length ? ISLES[bo.stops[bo.k].i].name : null;
    const carry = [...(bo.cargo || []).filter(c => c.n).map(c => `${c.n} ${RES_NAME[c.r].toLowerCase()} to sell`), ...(bo.hold || []).map(c => `${c.n} ${RES_NAME[c.r].toLowerCase()} bought`)].join(', ');
    const where = bo.st === 'out' || bo.st === 'exit' ? `is sailing out for ${ISLES[bo.stops[0].i].name}` : nxt ? `is at sea, bound for ${nxt} · ${Math.ceil(bo.t)} s` : bo.st === 'away' ? `is sailing home · ${Math.ceil(bo.t)} s` : 'is in home waters';
    return `${nm} ${where}${carry ? ' · aboard: ' + carry : ''}`;
  }
  const task = shipTask(b);
  if (!task) return `${nm} (${K}) is tied up: give it a voyage plan below` + (bo.news ? ` · last voyage: ${bo.news}` : '');
  if (bo.why) return `${nm} waits: ${bo.why}`;
  return `${nm} is loading` + (bo.news ? ` · last voyage: ${bo.news}` : '');
}

// ============================== PEOPLE AI ==============================
function resetQ(p) {
  for (const a of p.q) if (a.node) { const nd = S.nodes.find(n => n.id === a.node); if (nd && nd.claim === p.id) nd.claim = 0; }
  p.q = []; p.timer = 0;
}
function walkTo(p, x, y) { p.q.push({ a: 'walk', x, y }); }
function deliver(p) {
  const s = nearestStorage(p.x, p.y, b => b.store[p.carry.t] < capOf(b, p.carry.t));
  if (!s) { p.status = 'Storage full'; if (!helpBuild(p)) p.q.push({ a: 'wait', t: 2 }); return; }
  const d = door(s); walkTo(p, d.x + (Math.random() - 0.5) * 0.8, d.y); p.q.push({ a: 'deposit', b: s.id });
}
function findNode(kind, cx, cy, r, px, py, pid) {
  let best = null, bd = 1e9;
  for (const nd of S.nodes) {
    if (nd.k !== kind || nd.amt <= 0 || nd.sunk || (nd.claim && nd.claim !== pid)) continue;
    if (dist(nd.x, nd.y, cx, cy) > r) continue;
    const d = dist(nd.x, nd.y, px, py); if (d < bd) { bd = d; best = nd; }
  }
  return best;
}
function harvestPlan(p, nd, cap) {
  nd.claim = p.id;
  walkTo(p, nd.x + (p.x < nd.x ? -0.45 : 0.45), nd.y + 0.15);
  p.q.push({ a: 'harvest', node: nd.id, cap });
}
function fetchFor(p, b, r, n) {
  const s = nearestStorage(bcx(b), bcy(b), st => st.store[r] > 0);
  if (!s) return false;
  const d = door(s); walkTo(p, d.x, d.y); p.q.push({ a: 'take', b: s.id, r, n });
  return true;
}
function dropAt(p, b) { const d = door(b); walkTo(p, d.x, d.y); p.q.push({ a: 'drop', b: b.id }); }

function plan(p) {
  p.status = '';
  if (p.leaving) { walkTo(p, S.dock.x, S.dock.y + 0.8); p.q.push({ a: 'leave' }); return; }
  if (p.scout) { walkTo(p, p.scout.x, p.scout.y); p.q.push({ a: 'wait', t: 1.2 }); p.q.push({ a: 'scouted' }); return; }
  if (p.cart && cartLoad(p) && !cartYard(p)) return unloadCart(p);
  if (p.crew) {
    if (p.carry.n) return deliver(p);
    const site = pickSite(p);
    if (site) { p.status = 'Building'; buildPlan(p, site); p.q[p.q.length - 1].stint = 6; return; }
    if (pavePlan(p)) return;
    p.crew = false;
  }
  const b = p.job ? byId.get(p.job) : null;
  if (!b) return p.order ? planOrder(p) : planIdle(p);
  if (!b.built) return buildPlan(p, b);
  const bt = BT[b.type];
  if (bt.steam && !b.powered) { if (p.carry.n) return deliver(p); p.status = 'No steam: needs a working boiler ring'; return idleNear(p, b); }
  if (bt.kind === 'carter') return cartPlan(p, b);
  if (bt.kind === 'harbor') return harborPlan(p, b);
  if (bt.kind === 'dredge') {
    if (p.carry.n) return p.carry.t === 'gravel' ? dropAt(p, b) : deliver(p);
    if ((b.inv.gravel || 0) < 6 && fetchFor(p, b, 'gravel', 8)) { dropAt(p, b); return; }
    if (!(b.inv.gravel >= 2)) p.status = 'No gravel';
    const d = door(b); walkTo(p, d.x + 1, d.y - 0.15); p.q.push({ a: 'stoke', b: b.id, t: 3 });
    return;
  }
  if (bt.kind === 'seed') {
    if (p.carry.n) return p.carry.t === 'grain' ? dropAt(p, b) : deliver(p);
    const k = seedTarget(b, p.id);
    if (k < 0) { p.status = 'No bare made ground in reach'; return idleNear(p, b); }
    if (!((b.inv.grain || 0) >= 1)) { if (fetchFor(p, b, 'grain', 6)) { dropAt(p, b); return; } p.status = 'No seed grain'; return idleNear(p, b); }
    plantClaim.set(k, p.id); p.status = 'Planting';
    const rc = rectAt(k);   // under a building: work it from the front edge
    walkTo(p, k % W + 0.5 + (Math.random() - 0.5) * 0.3, rc ? rc.y + rc.h + 0.3 : ((k / W) | 0) + 0.65); p.q.push({ a: 'plant', k, b: b.id });
    return;
  }
  if (bt.kind === 'gather') {
    if (p.carry.n >= bt.cap || (p.carry.n && p.carry.t !== NODE_RES[bt.node])) return dropOff(p, b);
    const nd = findNode(bt.node, bcx(b), bcy(b), bt.radius, p.x, p.y, p.id);
    if (!nd) { if (p.carry.n) return deliver(p); p.status = { tree: 'No trees in range', bush: 'No berries in range', oak: 'No oaks in range' }[bt.node]; return idleNear(p, b); }
    return harvestPlan(p, nd, bt.cap);
  }
  if (bt.kind === 'produce') {
    if (p.carry.n >= bt.cap || (p.carry.n && p.carry.t !== b.res)) return dropOff(p, b);
    if (bt.seasonal && isWinter()) { if (p.carry.n) return deliver(p); p.status = 'Fallow until spring'; return idleNear(p, b); }
    const d = door(b);
    walkTo(p, d.x + (Math.random() - 0.5) * (b.w - 0.6), d.y - 0.2);
    p.q.push({ a: 'produce', b: b.id, cap: bt.cap });
    return;
  }
  if (bt.kind === 'craft') {
    const rc = bt.recipe;
    if (p.carry.n) {
      if (p.carry.t === rc.out) return deliver(p);
      if (rc.in[p.carry.t]) return dropAt(p, b);
      return deliver(p);
    }
    const can = Object.keys(rc.in).every(r => (b.inv[r] || 0) >= rc.in[r]);
    if (b.served ? b.out >= STASH : (b.out >= 4 || (b.out > 0 && !can))) { const d = door(b); walkTo(p, d.x, d.y); p.q.push({ a: 'pickup', b: b.id }); return; }
    if (can) { const d = door(b); walkTo(p, d.x + (Math.random() - 0.5), d.y - 0.2); p.q.push({ a: 'craft', b: b.id }); return; }
    // fetch the input we are most short of, enough for two batches
    for (const r of Object.keys(rc.in)) {
      const short = rc.in[r] * 2 - (b.inv[r] || 0);
      if (short > 0 && fetchFor(p, b, r, Math.min(short, 4))) return;
    }
    p.status = 'Waiting for ' + Object.keys(rc.in).filter(r => (b.inv[r] || 0) < rc.in[r]).map(r => RES_NAME[r].toLowerCase()).join(' + ');
    return idleNear(p, b);
  }
  if (bt.kind === 'service' || bt.kind === 'guild' || bt.kind === 'ride') {
    if (p.carry.n) return bt.use && p.carry.t === bt.use ? dropAt(p, b) : deliver(p);
    if (bt.use && (b.inv[bt.use] || 0) < 3 && fetchFor(p, b, bt.use, 3)) return;
    if (bt.use && !(b.inv[bt.use] > 0)) p.status = 'No ' + RES_NAME[bt.use].toLowerCase();
    const d = door(b); walkTo(p, d.x + (Math.random() - 0.5) * (b.w - 1), d.y - 0.1); p.q.push({ a: 'serve', t: 4 + Math.random() * 3 });
    return;
  }
  if (bt.kind === 'boiler') {
    if (p.carry.n) return (p.carry.t === 'coal' || p.carry.t === 'wood') ? dropAt(p, b) : deliver(p);
    const fuel = (b.inv.coal || 0) + (b.inv.wood || 0) / 2;
    if (fuel < 3) {
      const r = total('coal') > 0 ? 'coal' : total('wood') > 0 ? 'wood' : null;
      if (r && fetchFor(p, b, r, 4)) return;
      if (!fuel) p.status = 'No fuel';
    }
    const d = door(b); walkTo(p, d.x + 0.9, d.y - 0.15); p.q.push({ a: 'stoke', b: b.id, t: 3 });
    return;
  }
  idleNear(p, b);
}
function pickSite(p) {
  let best = null, bs = 1e9;
  for (const b of S.buildings) {
    if (!isSite(b)) continue;
    const n = S.people.filter(q => q !== p && q.crew && q.q.some(a => a.b === b.id)).length, c = siteC(b);
    const s = dist(p.x, p.y, c.x, c.y) + n * (b.type === 'engine' ? 1.5 : 8);
    if (s < bs) { bs = s; best = b; }
  }
  return best;
}
// a blocked worker lends a hand on the nearest construction site (one build stint, then re-plans)
// helpBuild can come back round to itself (storage full → help the Engine → it sends the load back to storage → full again);
// a second call while one is under way just says no, so the villager waits instead
let helping = false;
function helpBuild(p) {
  if (helping) return false;
  helping = true;
  try { return helpBuild1(p); } finally { helping = false; }
}
function helpBuild1(p) {
  const site = S.buildings.filter(isSite).sort((a, c) => { const A = siteC(a), C = siteC(c); return dist(p.x, p.y, A.x, A.y) - dist(p.x, p.y, C.x, C.y); })[0];
  if (!site) return false;
  buildPlan(p, site); p.q[p.q.length - 1].stint = 4;
  return true;
}
function idleNear(p, b) { if (helpBuild(p)) return; const d = door(b); walkTo(p, d.x + (Math.random() - 0.5) * 2, d.y + Math.random() * 0.8); p.q.push({ a: 'wait', t: 2 + Math.random() * 2 }); }
// the builders' crew lays planned road tiles when no building needs them
function pavePlan(p) {
  let best = null, bd = 1e9;
  for (const r of S.roadPlan) {
    if (r.claim && r.claim !== p.id && pById.has(r.claim) && pById.get(r.claim).q.some(a => a.a === 'pave' && a.k === r.k)) continue;
    const d = dist(p.x, p.y, r.k % W + 0.5, ((r.k / W) | 0) + 0.5); if (d < bd) { bd = d; best = r; }
  }
  if (!best) return false;
  best.claim = p.id; p.status = 'Laying road';
  walkTo(p, best.k % W + 0.5, ((best.k / W) | 0) + 0.6); p.q.push({ a: 'pave', k: best.k });
  return true;
}
// carts: a Carter's Yard serves every workplace in its ring; workers there pile goods by the door and carters collect them
const STASH = 16;
const cartLoad = p => { let n = 0; if (p.cart) for (const r in p.cart) n += p.cart[r]; return n; };
function cartYard(p) { const b = p.job ? byId.get(p.job) : null; return b && b.built && b.type === 'carter' ? b : null; }
function dropOff(p, b) {
  if (b && b.served && p.carry.t === outRes(b) && (b.out || 0) < STASH) { const d = door(b); walkTo(p, d.x + (Math.random() - 0.5) * 0.6, d.y); p.q.push({ a: 'stash', b: b.id }); return; }
  deliver(p);
}
function unloadCart(p) {
  const s = nearestStorage(p.x, p.y, st => Object.keys(p.cart).some(r => st.store[r] < capOf(st, r)));
  if (!s) { p.status = 'Storage full'; p.q.push({ a: 'wait', t: 2 }); return; }
  const d = door(s); walkTo(p, d.x + (Math.random() - 0.5) * 0.8, d.y + 0.2); p.q.push({ a: 'unload', b: s.id, t: 0.8 });
  p.status = 'Unloading';
}
function cartPlan(p, yard) {
  if (p.carry.n) return deliver(p);
  const cap = yard.lvl ? 24 : 12, load = cartLoad(p);
  if (load < cap) {
    let best = null, bs = -1e9;
    for (const b of S.buildings) {
      if (!b.served || !b.built || (b.out || 0) < (load ? 2 : 4)) continue;
      const c = b.cartBy && b.cartBy !== p.id ? pById.get(b.cartBy) : null;
      if (c && c.q.some(a => a.a === 'load' && a.b === b.id)) continue;
      if (dist(bcx(b), bcy(b), bcx(yard), bcy(yard)) > BT.carter.radius) continue;
      const d = dist(p.x, p.y, bcx(b), bcy(b));
      if (load && d > 12) continue;
      const sc = Math.min(b.out, cap - load) * 1.5 - d;
      if (sc > bs) { bs = sc; best = b; }
    }
    if (best) { best.cartBy = p.id; const d = door(best); walkTo(p, d.x, d.y + 0.3); p.q.push({ a: 'load', b: best.id, t: 0.8 }); p.status = 'Collecting'; return; }
  }
  if (load) return unloadCart(p);
  p.status = '';
  const d = door(yard); walkTo(p, d.x + (Math.random() - 0.5) * 2, d.y + 0.4 + Math.random() * 0.5); p.q.push({ a: 'wait', t: 1.5 });
}
function buildPlan(p, b) {
  if (b.type === 'engine' && !b.built) return enginePlan(p, b);
  const o = b.mv || b, ks = b.mv ? b.mv.side : b.kerb;
  let sx = o.x - 0.3 + Math.random() * (b.w + 0.6), sy = o.y + b.h + 0.25;
  if (ks !== undefined) { sx = o.x + 0.5 + KERB_OFF[ks][0] + (Math.random() - 0.5) * 0.7; sy = o.y + 0.8 + KERB_OFF[ks][1]; }
  if (b.mv) p.status = b.type === 'engine' ? 'Carrying the Engine over, piece by piece' : 'Moving the ' + (BT[b.type].home ? HOME[b.lvl].name : BT[b.type].name);
  walkTo(p, sx, sy); p.q.push({ a: 'build', b: b.id });
}
function planIdle(p) {
  if (p.carry.n) return deliver(p);
  if (helpBuild(p)) { p.status = 'Helping build'; return; }
  if (pavePlan(p)) return;
  // a day off: free villagers wander over to the fair, queue and ride
  if (Math.random() < 0.5) { const rides = S.buildings.filter(b => b.active && BT[b.type].kind === 'ride');
    if (rides.length) { const r = rides[Math.floor(Math.random() * rides.length)], d = door(r);
      walkTo(p, d.x + (Math.random() - 0.5) * (r.w + 1.5), d.y + 0.2 + Math.random() * 1.2); p.q.push({ a: 'wait', t: 6 + Math.random() * 8 }); p.status = 'A day at the fair'; return; } }
  const h = (p.home && byId.get(p.home)) || S.buildings.find(b => b.type === 'campfire');
  const a = Math.random() * Math.PI * 2, r = 1.6 + Math.random() * 1.4;
  walkTo(p, bcx(h) + Math.cos(a) * r, bcy(h) + 0.8 + Math.sin(a) * r * 0.6);
  p.q.push({ a: 'wait', t: 3 + Math.random() * 4 });
}
// the Great Engine: builders haul each stage's materials to the site, then raise it
const stocked = b => Object.keys(ENGINE_STAGES[b.stage].cost).every(r => (b.inv[r] || 0) >= ENGINE_STAGES[b.stage].cost[r]);
function inflight(b, r) {
  let n = 0;
  for (const q of S.people) {
    if (!q.q.some(a => a.a === 'drop' && a.b === b.id)) continue;
    if (q.carry.n && q.carry.t === r) n += q.carry.n;
    for (const a of q.q) if (a.a === 'take' && a.r === r) n += a.n;
  }
  return n;
}
function enginePlan(p, b) {
  const st = ENGINE_STAGES[b.stage];
  if (p.carry.n) return st.cost[p.carry.t] && (b.inv[p.carry.t] || 0) < st.cost[p.carry.t] ? dropAt(p, b) : deliver(p);
  if (stocked(b)) { walkTo(p, b.x - 0.3 + Math.random() * (b.w + 0.6), b.y + b.h + 0.25); p.q.push({ a: 'build', b: b.id }); p.status = 'Raising the ' + st.name.toLowerCase(); return; }
  for (const r of Object.keys(st.cost)) {
    const need = st.cost[r] - (b.inv[r] || 0) - inflight(b, r);
    if (need > 0 && total(r) > 0 && fetchFor(p, b, r, Math.min(6, need))) { dropAt(p, b); p.status = 'Hauling ' + RES_NAME[r].toLowerCase(); return; }
  }
  // help on another site meanwhile, but never another Engine still waiting: two of them would hand the builder back and forth forever
  const other = S.buildings.find(o => isSite(o) && o !== b && !(o.type === 'engine' && !o.built));
  if (other) return buildPlan(p, other);
  p.status = 'Waiting for ' + Object.keys(st.cost).filter(r => (b.inv[r] || 0) < st.cost[r]).map(r => RES_NAME[r].toLowerCase()).join(' + ');
  walkTo(p, b.x + Math.random() * b.w, b.y + b.h + 0.6 + Math.random()); p.q.push({ a: 'wait', t: 3 });
}
function finishStage(b) {
  const st = ENGINE_STAGES[b.stage];
  for (const r in st.cost) b.inv[r] -= st.cost[r];
  b.prog = 0; b.stage++;
  for (const p of S.people) if (p.q.some(a => a.b === b.id && a.a === 'build')) resetQ(p);
  for (let i = 0; i < 16; i++) puff(b.x + Math.random() * b.w, b.y + b.h - Math.random(), '#e8d9b0', 1);
  laborT = 0;
  if (b.stage < ENGINE_STAGES.length) { toast(`${st.name} complete. Next: ${ENGINE_STAGES[b.stage].name.toLowerCase()}.`, true); return; }
  b.built = true; S.engineDone = true; b.bellT = 0;
  seen.fill(1); fogDirty = true;
  toast('The Great Engine strikes its first hour! Steam mains reach every home, and from the spire you can see the whole island.', true);
}

// hand work: a villager sent straight to a tree, bush or rock (no hut). Keeps working nearby ones of the same kind.
function planOrder(p) {
  const o = p.order, CAP = 2;
  const res = NODE_RES[o.k];
  if (p.carry.n >= CAP || (p.carry.n && p.carry.t !== res)) return deliver(p);
  let nd = S.nodes.find(n => n.id === o.node && n.amt > 0);
  if (!nd) nd = findNode(o.k, o.x, o.y, 5, p.x, p.y, p.id);
  if (!nd) { p.order = null; if (p.carry.n) return deliver(p); if (livePeople().length < 15) toast(p.name + ' ran out of ' + RES_NAME[res].toLowerCase() + ' nearby'); return; }
  o.node = nd.id; o.x = nd.x; o.y = nd.y;
  return harvestPlan(p, nd, CAP);
}

function workRate(p) {
  let r = S.hungry ? 0.6 : 1;
  const h = p.home ? byId.get(p.home) : null;
  const mood = h && BT[h.type].home ? h.mood : (S.hungry ? 0.3 : 0.8);
  r *= 0.8 + 0.35 * mood;                        // content people work better
  const b = p.job ? byId.get(p.job) : null;
  if (b && b.built && BT[b.type].kind === 'gather') r *= 1.5;   // proper tools beat bare hands
  return r;
}

function made(r, n) { S.made[r] = (S.made[r] || 0) + n; }
function stepPerson(p, dt) {
  if (p.aboard) { const hb = byId.get(p.aboard); if (hb && p.job === hb.id && hb.boat) return; unboard(p); }
  if (!p.q.length) plan(p);
  const a = p.q[0];
  if (!a) return;
  p.working = false;
  switch (a.a) {
    case 'walk': {
      // long walks follow the roads once there are any
      if (a.r === undefined) {
        setSkip(p.x, p.y, a.x, a.y);
        const bl = crossesBlocked(p.x, p.y, a.x, a.y);
        a.r = bl || (roadN && Math.hypot(a.x - p.x, a.y - p.y) > 5) ? findRoute(p.x, p.y, a.x, a.y, bl || 1) || [] : []; a.i = 0;
      }
      const yd = cartYard(p);
      const base = yd ? (yd.lvl ? 3.4 : 2.7) : 2.4 * (S.hungry ? 0.75 : 1) * (noteOn('walker') ? 1.15 : 1);
      const rl = roadAt(p.x | 0, p.y | 0), sp = base * (isWinter() ? 0.85 : 1) * ROAD_SPEED[rl] * (rl >= 2 ? 1 + 0.1 * impLv('gilt') : 1) * (yd ? 1 : 1 + 0.12 * impLv('omnibus'));
      const wp = a.i < a.r.length ? a.r[a.i] : a;
      const dx = wp.x - p.x, dy = wp.y - p.y, d = Math.hypot(dx, dy);
      if (wp !== a && d < 0.2) { a.i++; break; }
      if (d < 0.06) { p.q.shift(); break; }
      const st = Math.min(d, sp * dt);
      p.x += dx / d * st; p.y += dy / d * st; p.ph += dt * 11;
      if (Math.abs(dx) > 0.02) p.dir = dx > 0 ? 1 : -1;
      break;
    }
    case 'wait': a.t -= dt; if (a.t <= 0) p.q.shift(); break;
    case 'board': {
      const hb = byId.get(a.b);
      if (hb && hb.boat && hb.boat.st === 'dock' && p.job === hb.id && !p.carry.n) { p.aboard = hb.id; p.status = 'At sea'; }
      p.q.shift(); break;
    }
    case 'harvest': {
      const nd = S.nodes.find(n => n.id === a.node);
      if (!nd || nd.amt <= 0 || (p.carry.n && p.carry.t !== NODE_RES[nd.k])) { if (nd && nd.claim === p.id) nd.claim = 0; p.q.shift(); break; }
      p.working = true; p.dir = nd.x > p.x ? 1 : -1;
      p.timer += dt * workRate(p);
      if (p.timer >= HAND_DUR[nd.k]) {
        p.timer = 0;
        if (nd.max < 9000) nd.amt--;
        p.carry.t = NODE_RES[nd.k]; p.carry.n++; made(p.carry.t, 1);
        puff(nd.x, nd.y - 0.4, nd.k === 'tree' ? '#c9a46a' : nd.k === 'bush' ? '#d4483c' : '#bdb8ad', 3);
        if (nd.amt <= 0) {
          const jb = p.job && byId.get(p.job);
          if (nd.k === 'oak' && jb && jb.clear) removeNode(nd);   // a sawmill clearing the land: the stump is dug out and nothing grows back
          else { nd.rg = nd.k === 'tree' ? 90 : nd.k === 'oak' ? (nd.planted ? OAK_REGROW : 0) : 45; if (nd.planted && nd.k === 'oak') { nd.young = 1; nd.g0 = OAK_REGROW; } }
        }
        if (nd.amt <= 0 || p.carry.n >= a.cap) { nd.claim = 0; p.q.shift(); }
      }
      break;
    }
    case 'produce': {
      const b = byId.get(a.b); if (!b) { p.q.shift(); break; }
      if (BT[b.type].seasonal && isWinter()) { p.q.shift(); break; }
      p.working = true;
      p.timer += dt * workRate(p);
      if (p.timer >= BT[b.type].dur) {
        p.timer = 0; p.carry.t = b.res; p.carry.n++; made(b.res, 1);
        puff(p.x + p.dir * 0.3, p.y - 0.3, RES_COL[b.res], 3);
        if (p.carry.n >= a.cap) p.q.shift();
      }
      break;
    }
    case 'craft': {
      const b = byId.get(a.b); if (!b) { p.q.shift(); break; }
      const rc = BT[b.type].recipe;
      if (!Object.keys(rc.in).every(r => (b.inv[r] || 0) >= rc.in[r])) { p.q.shift(); break; }
      p.working = true; b.spinT = 0.6;
      const skill = ((b.type === 'mill' || b.type === 'bakery') && noteOn('baker')) || ((b.type === 'forge' || b.type === 'gearworks') && noteOn('smith')) ? 1.3 : 1;
      p.timer += dt * workRate(p) * skill;
      if (p.timer >= rc.dur) {
        p.timer = 0;
        for (const r in rc.in) b.inv[r] -= rc.in[r];
        b.out += rc.n; made(rc.out, rc.n);
        if (b.type === 'forge') sparks(bcx(b), b.y + b.h - 0.2); else puff(bcx(b), b.y + b.h - 0.3, RES_COL[rc.out], 4);
        p.q.shift();
      }
      break;
    }
    case 'stoke': case 'serve': {
      if (a.b && !byId.get(a.b)) { p.q.shift(); break; }
      p.working = true; if (a.a === 'stoke') p.dir = -1;
      a.t -= dt; if (a.t <= 0) p.q.shift();
      break;
    }
    case 'build': {
      const b = byId.get(a.b);
      if (!b || !isSite(b)) { p.q.shift(); break; }
      if (b.mv) {
        p.working = true; p.dir = b.mv.x + b.w / 2 > p.x ? 1 : -1;
        b.mv.prog += dt * workRate(p) * buildMul();
        if (a.stint !== undefined) { a.stint -= dt; if (a.stint <= 0) p.q.shift(); }
        if (Math.random() < dt * 2) puff(p.x + p.dir * 0.3, p.y - 0.2, '#c9b28a', 1);
        if (b.mv.prog >= moveWork(b)) finishMove(b);
        break;
      }
      const eng = b.type === 'engine' && !b.built;
      if (eng && !stocked(b)) { p.q.shift(); break; }
      p.working = true; p.dir = bcx(b) > p.x ? 1 : -1;
      b.prog += dt * workRate(p) * buildMul();
      if (a.stint !== undefined) { a.stint -= dt; if (a.stint <= 0) p.q.shift(); }
      if (Math.random() < dt * 2) puff(p.x + p.dir * 0.3, p.y - 0.2, '#c9b28a', 1);
      if (eng) { if (b.prog >= ENGINE_STAGES[b.stage].work) finishStage(b); }
      else if (b.upg ? b.prog >= upgWork(b) : b.prog >= BT[b.type].build) (b.upg ? finishUpgrade : finishBuilding)(b);
      break;
    }
    case 'deposit': {
      const b = byId.get(a.b); p.q.shift();
      if (!b || !p.carry.n) break;
      const k = Math.min(capOf(b, p.carry.t) - b.store[p.carry.t], p.carry.n);
      b.store[p.carry.t] += k; p.carry.n -= k;
      if (!p.carry.n) p.carry.t = null;
      break;
    }
    case 'take': {
      const b = byId.get(a.b); p.q.shift();
      if (!b || p.carry.n) break;
      const k = Math.min(a.n, b.store[a.r] || 0);
      if (k > 0) { b.store[a.r] -= k; p.carry.t = a.r; p.carry.n = k; }
      break;
    }
    case 'drop': {
      const b = byId.get(a.b); p.q.shift();
      if (!b || !p.carry.n) break;
      b.inv[p.carry.t] = (b.inv[p.carry.t] || 0) + p.carry.n; p.carry.n = 0; p.carry.t = null;
      break;
    }
    case 'pickup': {
      const b = byId.get(a.b); p.q.shift();
      if (!b || !b.out || p.carry.n) break;
      p.carry.t = BT[b.type].recipe.out; p.carry.n = b.out; b.out = 0;
      break;
    }
    case 'stash': {   // a worker piles goods by the hut door for the carts
      const b = byId.get(a.b); p.q.shift();
      if (!b || !p.carry.n) break;
      b.out = (b.out || 0) + p.carry.n; p.carry.n = 0; p.carry.t = null;
      break;
    }
    case 'load': case 'unload': {
      const b = byId.get(a.b);
      if (!b) { p.q.shift(); break; }
      a.t -= dt; if (a.t > 0) break;
      p.q.shift();
      p.cart = p.cart || {};
      if (a.a === 'load') {
        const yd = cartYard(p), cap = yd && yd.lvl ? 24 : 12, r = outRes(b);
        const k = Math.min(cap - cartLoad(p), b.out || 0);
        if (r && k > 0) { p.cart[r] = (p.cart[r] || 0) + k; b.out -= k; }
        b.cartBy = 0;
      } else {
        for (const r in p.cart) { const k = Math.min(p.cart[r], capOf(b, r) - (b.store[r] || 0)); if (k > 0) { b.store[r] += k; p.cart[r] -= k; S.carted = (S.carted || 0) + k; } if (!p.cart[r]) delete p.cart[r]; }
      }
      break;
    }
    case 'pave': {
      const pl = planAt(a.k);
      if (!pl || !roadOk(a.k % W, (a.k / W) | 0)) { if (pl) S.roadPlan = S.roadPlan.filter(r => r !== pl); p.q.shift(); break; }
      p.working = true;
      p.timer += dt * workRate(p) * buildMul();
      if (Math.random() < dt * 3) puff(p.x + p.dir * 0.3, p.y - 0.1, pl.lvl >= 2 ? '#bdb8ad' : '#b8966a', 1);
      if (p.timer >= (pl.lvl >= 2 ? 1.4 : 0.7)) {
        p.timer = 0; p.q.shift();
        S.roadPlan = S.roadPlan.filter(r => r !== pl);
        setRoad(a.k % W, (a.k / W) | 0, pl.lvl);
      }
      break;
    }
    case 'plant': {
      const b = byId.get(a.b), x = a.k % W, y = (a.k / W) | 0;
      if (!b || !plantable(a.k) || !((b.inv.grain || 0) >= 1)) { if (plantClaim.get(a.k) === p.id) plantClaim.delete(a.k); p.q.shift(); break; }
      p.working = true;
      p.timer += dt * workRate(p);
      if (Math.random() < dt * 3) puff(p.x + p.dir * 0.3, p.y - 0.05, '#7a5a3a', 1);
      if (p.timer >= 2.4) {
        p.timer = 0; p.q.shift(); plantClaim.delete(a.k);
        b.inv.grain -= 1; greenTile(x, y, cropOf(b));
      }
      break;
    }
    case 'scouted': p.q.shift(); p.scout = null; break;
    case 'leave': {
      p.q.shift();
      S.people = S.people.filter(o => o !== p); pById.delete(p.id);
      if (sel && sel.p === p.id) closeSheet();
      break;
    }
    default: p.q.shift();
  }
}

function finishBuilding(b) {
  b.built = true; b.prog = BT[b.type].build;
  if (BT[b.type].res === 'auto') b.res = nearestDepositType(b);
  if (livePeople().length < 30 && !BT[b.type].decor) toast(BT[b.type].name + ' finished');
  for (let i = 0; i < 10; i++) puff(b.x + Math.random() * b.w, b.y + b.h - Math.random() * 0.5, '#d9c7a0', 1);
  for (const p of S.people) if (!p.job && p.q.some(a => a.b === b.id)) resetQ(p);
  reveal(bcx(b), bcy(b), 5);
  laborT = 0;
}
// moving a building: the builders carry it to the new spot while it keeps working where it stands; when they are done it is simply there,
// with its workers, stores, residents and upgrades. Costs builders' time, no materials.
const moveWork = b => b.type === 'engine' ? 240 : b.type === 'campfire' ? 4 : BT[b.type].home ? 4 + 3 * b.lvl : BT[b.type].decor ? Math.max(1, BT[b.type].build * 0.6) : Math.max(4, Math.round(BT[b.type].build * 0.6));
const canMove = b => b.built && !b.upg;
const inRect = (o, w, h, x, y) => x >= o.x && x < o.x + w && y >= o.y && y < o.y + h;
function startMove(b, x, y, side) {
  b.mv = { x, y, prog: 0 }; routeCache.clear();
  if (side >= 0) { b.mv.side = side; kerbs.set(key(x, y) * 5 + side, b.id); }
  const decor = BT[b.type].decor;
  for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) {
    const k = key(x + i, y + j);
    if (!(side >= 0)) occ[k] = b.id;
    const nd = nodeAt.get(k); if (nd) removeNode(nd);
    if (road[k] && !decor) setRoad(x + i, y + j, 0);
  }
  if (!decor) S.roadPlan = S.roadPlan.filter(r => occ[r.k] !== b.id);
  laborT = 0;
  toast(b.type === 'engine' ? 'The builders will take the Engine down and raise it again at the new spot. It keeps ticking until then.' : 'The builders will carry it over. It keeps working where it is until then.');
}
function cancelMove(b) {
  if (!b.mv) return;
  routeCache.clear();
  if (b.mv.side !== undefined) kerbs.delete(key(b.mv.x, b.mv.y) * 5 + b.mv.side);
  else for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) { const x = b.mv.x + i, y = b.mv.y + j; if (!inRect(b, b.w, b.h, x, y) || b.kerb !== undefined) occ[key(x, y)] = -1; }
  delete b.mv;
  for (const p of S.people) if (p.crew && p.q.some(a => a.b === b.id)) resetQ(p);
}
function finishMove(b) {
  const m = b.mv; routeCache.clear();
  if (b.kerb !== undefined) { kerbs.delete(key(b.x, b.y) * 5 + b.kerb); delete b.kerb; }
  else for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) { const x = b.x + i, y = b.y + j; if (!inRect(m, b.w, b.h, x, y) || m.side !== undefined) occ[key(x, y)] = -1; }
  for (let i = 0; i < 10; i++) puff(b.x + Math.random() * b.w, b.y + b.h - Math.random() * 0.5, '#d9c7a0', 1);
  b.x = m.x; b.y = m.y; delete b.mv;
  if (m.side !== undefined) b.kerb = m.side;
  else for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) occ[key(b.x + i, b.y + j)] = b.id;
  if (b.type === 'dredge') { b.aim = null; b.none = false; }
  if (b.type === 'harbor' || (b.type === 'wharf' && (!b.boat || b.boat.st === 'dock'))) { for (const p of S.people) if (p.aboard === b.id) unboard(p); b.boat = null; }
  if (b.type === 'harbor' || b.type === 'wharf') b.quay = null;   // a ship at sea finds the new quay when it comes home
  for (const p of S.people) if (p.q.some(a => a.b === b.id)) resetQ(p);
  for (let i = 0; i < 14; i++) puff(b.x + Math.random() * b.w, b.y + b.h - Math.random() * 0.8, '#e8d9b0', 1);
  reveal(bcx(b), bcy(b), 5);
  if (!BT[b.type].decor) toast((b.type === 'engine' ? 'The Great Engine stands in its new place' : 'The ' + (BT[b.type].home ? HOME[b.lvl].name : BT[b.type].name) + ' has moved'), b.type === 'engine');
  laborT = 0;
}
function finishUpgrade(b) {
  b.upg = false; b.prog = 0; b.lvl++; b.upT = 0;
  for (const p of S.people) if (p.q.some(a => a.b === b.id && a.a === 'build')) resetQ(p);
  for (let i = 0; i < 12; i++) puff(b.x + Math.random() * b.w, b.y + b.h - Math.random() * 0.8, '#e8d9b0', 1);
  const n = homes().filter(h => h.lvl >= b.lvl).length;
  toast(`A ${HOME[b.lvl - 1].name} grew into a ${HOME[b.lvl].name}` + (n === 1 ? '. Room for ' + HOME[b.lvl].pop + ' now.' : ''), n === 1);
  laborT = 0;
  // a notable for every other townhouse, and for every hall
  if (b.lvl === 3 || (b.lvl === 2 && homes().filter(h => h.lvl >= 2).length % 2 === 1)) grantNotable(b);
}
function grantNotable(b) {
  S.notables = S.notables.filter(n => pById.has(n.pid));
  const def = NOTABLES.find(d => !S.notables.some(n => n.k === d.k)); if (!def) return;
  const p = S.people.find(q => q.home === b.id && !q.leaving && !notableOf(q)); if (!p) return;
  S.notables.push({ pid: p.id, k: def.k });
  setTimeout(() => toast(`${p.name} of the ${HOME[b.lvl].name} becomes the town's ${def.title}. ${def.perk}.`, true), 1500);
}
// send a villager home on the next boat
function sendAway(p) { if (p.leaving) return; detach(p); p.leaving = true; p.home = 0; resetQ(p); }
function scoutTo(x, y, who) {
  let p = who;
  if (!p) {
    const cands = S.people.filter(q => !q.leaving && !q.scout && !(q.job && byId.get(q.job) && BT[byId.get(q.job).type].kind === 'boiler'));
    const rank = q => isIdle(q) ? 0 : q.order ? 1 : q.crew ? 2 : q.pinned ? 4 : 3;
    cands.sort((a, c) => rank(a) - rank(c) || dist(a.x, a.y, x, y) - dist(c.x, c.y, x, y));
    p = cands[0];
  }
  if (!p) { toast('Nobody can go'); return; }
  p.scout = { x, y }; resetQ(p);
  toast(p.name + ' sets off to explore');
}

// ============================== HOMES ==============================
// active buildings by type, gathered once per sim step (homes ask about taverns, markets and clocks many times a step)
let activeStamp = -1, activeBy = new Map();
// families open shops: a Townhouse or better on a street, in a town doing well, when the goods are in store
function openShops() {
  if (S.goal < G_IMP + 1) return;
  const shops = S.buildings.filter(b => b.shop), cands = homes().filter(b => b.lvl >= 2 && !b.shop && !b.noShop && !b.upg && !b.mv && (b.nres || 0) > 0 && b.mood > 0.6);
  if (!cands.length || shops.length >= Math.floor(homes().filter(h => h.lvl >= 2).length / 4) + 1) return;
  const count = k => shops.filter(b => b.shop.k === k).length;
  const kinds = SHOP_KEYS.filter(k => { const u = SHOPS[k].use, a = SHOPS[k].alt; return Object.keys(u).every(r => total(r) >= u[r] * 10) || (a && Object.keys(a).every(r => total(r) >= a[r] * 10)); })
    .sort((a, c) => count(a) - count(c) || Math.random() - 0.5);
  for (const k of kinds) {
    const same = shops.filter(s => s.shop.k === k);
    const ok = cands.filter(b => { const [dx, dy] = doorTile(b); return (roadAt(dx, dy) || roadAt(dx - 1, dy) || roadAt(dx + 1, dy)) && same.every(s => dist(bcx(s), bcy(s), bcx(b), bcy(b)) > SHOP_R * 1.5); });
    if (!ok.length) continue;
    const b = ok[Math.floor(Math.random() * ok.length)], who = S.people.find(p => p.home === b.id && !p.leaving);
    b.shop = { k, t: 0, stocked: true, sold: 0, by: who ? who.name : '' }; sprites.clear();
    toast(`${who ? who.name + "'s family" : 'A family'} opened a ${SHOPS[k].name} in their ${HOME[b.lvl].name}`, true);
    return;
  }
}
function activeOf(k) {
  if (activeStamp !== S.t) { activeStamp = S.t; activeBy = new Map(); for (const s of S.buildings) if (s.active) { let l = activeBy.get(s.type); if (!l) activeBy.set(s.type, l = []); l.push(s); } }
  return activeBy.get(k) || [];
}
// how many kinds of shop near a home have stock on the shelves
function shopKinds(b) { const ks = new Set(); for (const id of (b.nearSvc && b.nearSvc.shops) || []) { const s = byId.get(id); if (s && s.shop && s.shop.stocked) ks.add(s.shop.k); } return ks.size; }
function covered(b, k) {
  if (k === 'fun' && !b.nearSvc) return false;
  if (b.nearSvc) { for (const id of b.nearSvc[k] || []) { const s = byId.get(id); if (s && s.active) return true; } return false; }
  const r = BT[k].radius, x = bcx(b), y = bcy(b); for (const s of activeOf(k)) if (dist(bcx(s), bcy(s), x, y) <= r) return true; return false;
}
// what stands near a home changes only when something is built, moved or torn down, so each home looks around every few seconds
// (whether those taverns, markets and clocks are open is still checked live)
function lookAround(b) {
  b.nearT = S.t + 3 + (b.id % 13) * 0.08;   // staggered so the homes don't all look at once
  const x = bcx(b), y = bcy(b), ns = { tavern: [], market: [], clock: [], fun: [], shops: [] };
  let ch = 0, cv = 0;
  for (const s of S.buildings) {
    if (!s.built) continue;
    const ok = ns[s.type], bt = BT[s.type], d = dist(bcx(s), bcy(s), x, y);
    if (ok && d <= bt.radius) ok.push(s.id);
    else if (bt.kind === 'ride' && d <= bt.radius) ns.fun.push(s.id);
    else if (bt.civic && d <= bt.radius) cv += bt.civic;
    else if (bt.decor && d <= CHARM_R) ch += bt.charm;
    if (s.shop && d <= SHOP_R) ns.shops.push(s.id);
  }
  b.nearSvc = ns; b.charm = Math.min(CHARM_MAX, ch); b.civic = Math.min(0.12, cv);
}
function needMet(b, k) {
  if (k === 'food') return !S.hungry;
  if (k === 'tavern' || k === 'market' || k === 'clock' || k === 'fun') return covered(b, k);
  if (k === 'shops') return shopKinds(b) >= 3;
  if (k === 'steam') return b.heated;
  if (k === 'warmth' && b.heated) return true;
  return !!b.has[k];
}
const missingNeeds = b => HOME[b.lvl].needs.filter(k => !needMet(b, k));
function homeTick(b, dt, n) {
  const L = HOME[b.lvl], win = isWinter();
  b.nres = n;   // kept for drawing, so the frame needn't recount the town
  if (b.shop) { const sh = b.shop; sh.t = (sh.t || 0) + dt;
    if (sh.t >= SHOP_EVERY) { sh.t = 0; const use = shopInput(sh.k);
      if (use) { spend(use); let v = 0; for (const r in use) v += use[r] * VAL[r]; earn(v * 1.5); sh.sold = (sh.sold || 0) + 1; }
      if (!!use !== sh.stocked) { sh.stocked = !!use; sprites.clear(); } } }
  if (!b.nearSvc || S.t >= b.nearT) lookAround(b);
  if (!n) { b.mood += (0.7 - b.mood) * Math.min(1, dt / 15); b.upT = 0; b.sadT = 0; b.miss = []; return; }
  // firewood: a log a minute, one every 10 s in winter; steam heat makes it free
  if (!b.heated) {
    b.acc.warmth = (b.acc.warmth || 0) + dt * (1 + 0.5 * b.lvl) / (win ? 10 : 60) * (noteOn('steward') ? 0.7 : 1);   // bigger homes burn more
    if (b.acc.warmth >= 1 || b.has.warmth === undefined || (!b.has.warmth && total('wood') > 0)) { b.acc.warmth = 0; b.has.warmth = takeGlobal('wood', 1); }
  }
  // goods: bread and cloth, per resident
  for (const k of ['bread', 'cloth']) {
    if (!L.needs.includes(k)) continue;
    b.acc[k] = (b.acc[k] || 0) + dt * n / (k === 'bread' ? 120 : 240) * (noteOn('steward') ? 0.7 : 1);
    if (b.acc[k] >= 1 || b.has[k] === undefined || (!b.has[k] && total(k) > 0)) { b.acc[k] = 0; b.has[k] = takeGlobal(k, 1); }
  }
  // mood: share of needs met (cold counts triple in winter)
  let ws = 0, met = 0;
  for (const k of L.needs) { const w = k === 'warmth' && win ? 3 : 1; ws += w; if (needMet(b, k)) met += w; }
  // charm: town pieces close by lift the mood a little
  // a nicer town: refits, civic buildings, shops on the street and the fair in reach all lift the mood a little
  b.joy = (b.lvl ? 0.04 * impLv('refit') : 0) + (b.civic || 0) + Math.min(0.08, shopKinds(b) * 0.015) + (covered(b, 'fun') ? 0.05 : 0);
  b.mood += (Math.min(1, met / ws + b.charm + b.joy) - b.mood) * Math.min(1, dt / 12);
  b.miss = missingNeeds(b);
  // growth
  if (b.lvl < TOP && !b.upg && !b.mv) {
    const ok = L.upNeeds.every(k => needMet(b, k)) && b.mood > 0.85;
    b.upT = ok ? b.upT + dt : 0;
    if (b.upT >= 20 && canAfford(HOME[b.lvl + 1].cost)) { spend(HOME[b.lvl + 1].cost); b.upg = true; b.prog = 0; b.upT = 0; laborT = 0; }
  }
  // neglect: an unhappy home loses a resident now and then; a freezing one in winter loses them faster
  b.sadT = b.mood < 0.3 || (win && !needMet(b, 'warmth')) ? b.sadT + dt : 0;
  if (b.sadT > 50) {
    b.sadT = 0;
    const p = S.people.filter(q => q.home === b.id && !q.leaving).sort((a, c) => (notableOf(a) ? 2 : a.crew ? 1 : 0) - (notableOf(c) ? 2 : c.crew ? 1 : 0))[0];
    if (p) { sendAway(p); toast(`${p.name} left a ${L.name}: no ${missingNeeds(b).map(k => NEED_NAME[k].toLowerCase()).join(', ')}`); }
  }
}

// ============================== SIM ==============================
const EX_RATE = 0.4;
let exT = 0, fairT = 0, shopT = 10, goalCheckT = 0, powerT = 0, homeT = 0, laborT = 0, revealT = 0, foremanT = 0, winterWarned = -1;
const SEASON_MSG = [
  'Spring. The fields wake up and the berries grow back.',
  'Summer. Long days: stock up while the fields are full.',
  'Autumn. Winter is coming: fill the woodpile and the granary.',
  'Winter. Fields lie fallow, berries stop growing, snow slows every walk, and homes burn six times the firewood. Freezing homes lose people.',
];
function update(dt) {
  const s0 = seasonIdx();
  S.t += dt;
  const si = seasonIdx(), win = si === 3;
  if (si !== s0) { toast(SEASON_MSG[si], true); laborT = 0; }
  if (si === 2 && S.t % SEASON_LEN > SEASON_LEN - 30 && winterWarned !== yearN()) { winterWarned = yearN(); toast('Thirty seconds until winter', false); }
  for (const nd of S.nodes) if (nd.amt <= 0 && nd.rg > 0) { if (win && nd.k === 'bush') continue; nd.rg -= dt; if (nd.rg <= 0) { nd.amt = nd.max; nd.young = 0; } }
  for (const p of S.people.slice()) stepPerson(p, dt);
  for (const b of S.buildings) if (b.spinT > 0) b.spinT -= dt;
  // boilers: more homes and machines on the ring burn fuel faster
  for (const b of S.buildings) {
    if (b.type !== 'boiler' || !b.built) continue;
    const stoked = b.workers.length > 0;
    if (b.burn <= 0 && stoked) {
      if ((b.inv.coal || 0) > 0) { b.inv.coal--; b.burn = 10; }
      else if ((b.inv.wood || 0) > 0) { b.inv.wood--; b.burn = 4; }
    }
    if (b.burn > 0) { b.burn -= dt * (1 + (b.loads || 0)); b.pressure = Math.min(100, b.pressure + 9 * dt); }
    else b.pressure = Math.max(0, b.pressure - 5 * dt);
    if (b.pressure >= 50 && !S.steamed) { S.steamed = true; toast('The boiler hisses to life. The steam age begins!', true); }
    if (b.pressure > 20 && Math.random() < dt * (2 + b.pressure / 15)) steam(b.x + b.w - 0.55, b.y - 1.9);
  }
  powerT -= dt;
  if (powerT <= 0) {
    powerT = 0.5;
    for (const b of S.buildings) { b.powered = false; b.heated = false; }
    for (const bo of S.buildings) {
      if (bo.type !== 'boiler' || !bo.built) continue;
      bo.loads = 0; bo.nHeat = 0; bo.nPump = 0; bo.nMach = 0;
      if (bo.pressure < 25) continue;
      for (const b of S.buildings) {
        if (!b.built || b === bo || dist(bcx(b), bcy(b), bcx(bo), bcy(bo)) > ringR()) continue;
        if (BT[b.type].home) { if (!b.heated) { b.heated = true; bo.loads += 0.1; bo.nHeat++; } }
        else if (BT[b.type].steam) { if (!b.powered) { b.powered = true; bo.loads += BT[b.type].decor ? 0.02 : b.type === 'pump' ? 0.5 : 0.3; if (b.type === 'pump') bo.nPump++; else if (!BT[b.type].decor) bo.nMach++; } }
      }
    }
    if (S.engineDone) for (const b of S.buildings) if (b.built) { if (BT[b.type].home) b.heated = true; else if (BT[b.type].steam) b.powered = true; }
    for (const b of S.buildings) { const bt = BT[b.type]; if (bt.kind === 'service' || bt.kind === 'ride') b.active = b.built && b.workers.length > 0 && (!bt.use || (b.inv[bt.use] || 0) > 0); }
    // which workplaces the carts serve
    const yards = S.buildings.filter(y => y.type === 'carter' && y.built && y.workers.length);
    for (const b of S.buildings) b.served = b.built && !!outRes(b) && yards.some(y => dist(bcx(y), bcy(y), bcx(b), bcy(b)) <= BT.carter.radius);
  }
  // steam dredges pack seabed sand and gravel into new land
  for (const b of S.buildings) {
    if (b.type !== 'dredge' || !b.built || !b.powered || !b.workers.length) continue;
    if ((b.inv.gravel || 0) < 2) continue;
    b.dT = (b.dT || 0) + dt;
    if (Math.random() < dt * 4) particles.push({ x: b.x - 0.6 + Math.random() * 0.4, y: b.y + b.h - 0.2, vx: -0.8 - Math.random(), vy: -1.4, g: 5, life: 0.5, max: 0.5, s: 0.06, c: '#d9c48f' });
    if (b.dT >= 2.6) { b.dT = 0; const t = dredgeTarget(b); if (t) { b.inv.gravel -= 2; reclaimTile(t[0], t[1]); b.none = false; const n = dredgeTarget(b); b.aim = n ? { x: n[0] + 0.5, y: n[1] + 0.5 } : null; } else { b.none = true; b.aim = null; } }
  }
  // fishing boats
  for (const b of S.buildings) if (b.type === 'harbor' && b.built && !b.mv) harborTick(b, dt);
  // merchant ships (a ship already at sea finishes its voyage even while the wharf is being moved)
  for (const b of S.buildings) if (b.type === 'wharf' && b.built && (!b.mv || (b.boat && b.boat.st !== 'dock'))) wharfTick(b, dt);
  marketTick(dt);
  // the Exchange: anything above the limits you set sells here for crowns, at a low local price
  exT += dt;
  if (exT >= 1) {
    const st1 = exT; exT = 0;
    const clerks = S.buildings.filter(b => b.type === 'exchange' && b.built && b.workers.length).length;
    if (clerks && S.limits) { let budget = 25 * clerks * st1;
      for (const r of RES) { const lim = S.limits[r]; if (!lim || budget <= 0) continue;
        const n = Math.min(Math.floor(total(r) - lim), Math.floor(budget)); if (n <= 0) continue;
        spend({ [r]: n }); budget -= n; const c = earn(n * VAL[r] * EX_RATE); S.exSold = (S.exSold || 0) + n; S.exCrowns = (S.exCrowns || 0) + c; } }
  }
  // steam pumps drain the marsh
  for (const b of S.buildings) {
    if (b.type !== 'pump' || !b.built || !b.powered) continue;
    b.drainT = (b.drainT || 0) + dt;
    if (b.drainT >= 1.1) { b.drainT = 0; drainNear(b); }
    if (Math.random() < dt * 3) particles.push({ x: b.x - 0.1, y: b.y + b.h - 0.3, vx: -1.2 - Math.random(), vy: -1.2, g: 5, life: 0.5, max: 0.5, s: 0.05, c: '#8fc6d6' });
  }
  // the Great Engine tolls the hour
  for (const b of S.buildings) if (b.type === 'engine' && b.built) { b.bellT = (b.bellT || 0) + dt; if (b.bellT >= 30) { b.bellT = 0; b.ring = 1.6; } if (b.ring > 0) b.ring -= dt; }
  // the fair: each ride burns a coal every 45 s while it runs, and visitors pay to come
  fairT += dt;
  if (fairT >= 1) { const st1 = fairT; fairT = 0; let fame = 0, kinds = new Set(), organ = false, sweets = false;
    for (const b of S.buildings) if (BT[b.type].kind === 'ride' && b.active) { fame += BT[b.type].fame; kinds.add(b.type); if (b.type === 'organ') organ = true;
      b.useT = (b.useT || 0) + st1; if (b.useT >= 45) { b.useT = 0; b.inv.coal = Math.max(0, (b.inv.coal || 0) - 1); } }
    for (const b of S.buildings) if (b.shop && b.shop.k === 'sweets' && b.shop.stocked) { sweets = true; break; }
    S.fame = fame * (1 + 0.1 * Math.max(0, kinds.size - 1)) * (organ ? 1.15 : 1) * (sweets ? 1.2 : 1);
    if (S.fame) earn(S.fame * 0.05 * st1); }   // a fame point brings 3 crowns a minute
  // townsfolk open shops when the town prospers, and shops sell from the stores
  shopT -= dt; if (shopT <= 0) { shopT = 45; openShops(); }
  // the tavern pours ale: one grain every 30 s while open
  for (const b of S.buildings) if (b.type === 'tavern' && b.active) { b.useT = (b.useT || 0) + dt; if (b.useT >= 30) { b.useT = 0; b.inv.grain = Math.max(0, (b.inv.grain || 0) - 1); } }
  // homes
  homeT -= dt;
  if (homeT <= 0) {
    const step = 0.5 - homeT; homeT += 0.5;
    const hc = residentCounts();
    for (const b of S.buildings) if (b.built && BT[b.type].home) homeTick(b, step, hc.get(b.id) || 0);
  }
  // eating: everyone eats 1 food per 40 s (bread when the food runs out)
  const live = livePeople();
  S.eatT += dt * live.length / 40;
  while (S.eatT >= 1) {
    S.eatT -= 1;
    if (takeGlobal('food', 1) || takeGlobal('bread', 1)) { if (S.hungry) { S.hungry = false; toast('Bellies full again'); } }
    else if (!S.hungry) { S.hungry = true; toast('Out of food! Everyone works slower and homes grow unhappy.'); }
  }
  // newcomers sail in while there is room, spare food and a happy town
  if (live.length < popCap() && total('food') >= 6 && avgMood() >= 0.5) {
    S.popT += dt;
    if (S.popT >= (S.engineDone ? 4 : 10)) {
      S.popT = 0;
      const h = homeWithRoom();
      if (h) { takeGlobal('food', 2); const p = addPerson(S.dock.x, S.dock.y, h.id); if (live.length < 15) toast(p.name + ' arrived by boat'); laborT = 0; }
    }
  } else S.popT = Math.max(0, S.popT - dt);
  // labor
  foremanT -= dt; if (foremanT <= 0) { foremanT = 3; if (guildActive()) foreman(); }
  laborT -= dt; if (laborT <= 0) { laborT = 2; staff(); }   // every 2 s; anything you change by hand resets it to now
  // exploring
  revealT -= dt; if (revealT <= 0) { revealT = 0.3; for (const p of S.people) reveal(p.x, p.y, 4.2); }
  // goals
  goalCheckT -= dt;
  if (goalCheckT <= 0) {
    goalCheckT = 0.4;
    while (S.goal < GOALS.length - 1 && GOALS[S.goal].done()) {
      S.goal++;
      const un = [...BUILD_ORDER, ...FAIR_ORDER].filter(t => BT[t].unlock === S.goal).map(t => BT[t].name);
      const tn = TOWN_ORDER.filter(t => BT[t].unlock === S.goal && S.goal !== G_ROADS).map(t => BT[t].name);
      if (tn.length) un.push(...tn);
      if (S.goal === G_ROADS) un.unshift('Roads', 'Town pieces');
      toast('Goal complete' + (un.length ? ' · Unlocked: ' + un.join(', ') : ''), true);
      flashGoal();
    }
  }
  for (const q of particles) { q.life -= dt; q.x += q.vx * dt; q.y += q.vy * dt; q.vy += (q.g || 0) * dt; }
  particles = particles.filter(q => q.life > 0);
}
function drainNear(pump) {
  let best = -1, bd = 1e9;
  const px = bcx(pump), py = bcy(pump);
  for (let i = 0; i < W * H; i++) {
    if (terrain[i] !== 4) continue;
    const d = dist((i % W) + 0.5, Math.floor(i / W) + 0.5, px, py);
    if (d < bd) { bd = d; best = i; }
  }
  if (best < 0 || bd > 40) return;
  drainTile(best % W, Math.floor(best / W));
}
function drainTile(x, y) {
  const k = key(x, y);
  terrain[k] = 5; S.drained.push(k);
  paintFen(x, y);
  reveal(x + 0.5, y + 0.5, 2);
  for (let i = 0; i < 3; i++) particles.push({ x: x + Math.random(), y: y + Math.random(), vx: 0, vy: -0.4, life: 1.4, max: 1.4, s: 0.12, grow: 0.25, c: '#e8f0ea', a: 0.5 });
  const nd = nodeAt.get(k);
  if (nd && nd.sunk) {
    nd.sunk = 0;
    if (!S.copperFound) { S.copperFound = true; toast('Copper glints in the drained mud', true); }
  }
}
// the nearest sea tile beside land within the dredge's ring (kept clear of the dock and the map edge)
function dredgeTarget(b) {
  const cx = bcx(b), cy = bcy(b), R = BT.dredge.radius;
  let best = null, bd = 1e9;
  for (let y = Math.floor(cy - R); y <= cy + R; y++) for (let x = Math.floor(cx - R); x <= cx + R; x++) {
    if (x < 4 || y < 4 || x >= W - 4 || y >= H - 4 || tAt(x, y) !== 0 || deep[key(x, y)]) continue;
    if (!(land(x + 1, y) || land(x - 1, y) || land(x, y + 1) || land(x, y - 1))) continue;
    if (dist(x + 0.5, y + 0.5, S.dock.x, S.dock.y + 0.8) < 2.6) continue;
    const d = dist(x + 0.5, y + 0.5, cx, cy); if (d > R || d >= bd) continue;
    bd = d; best = [x, y];
  }
  return best;
}
// a dredge that has run out of shallows: is it facing the deep sea?
function deepInReach(b) {
  const cx = bcx(b), cy = bcy(b), R = BT.dredge.radius;
  for (let y = Math.floor(cy - R); y <= cy + R; y++) for (let x = Math.floor(cx - R); x <= cx + R; x++)
    if (x >= 0 && y >= 0 && x < W && y < H && deep[key(x, y)] && dist(x + 0.5, y + 0.5, cx, cy) <= R + 1.5) return true;
  return false;
}
function reclaimTile(x, y) {
  const k = key(x, y);
  terrain[k] = 6; S.reclaimed.push(k);
  routeCache.clear();
  repaintTiles(x, y, 2); paintSnowTile(x, y);
  reveal(x + 0.5, y + 0.5, 2.5);
  for (let i = 0; i < 4; i++) particles.push({ x: x + Math.random(), y: y + Math.random(), vx: 0, vy: -0.5, life: 1.2, max: 1.2, s: 0.1, grow: 0.25, c: '#e6dcc0', a: 0.55 });
  const n = S.reclaimed.length;
  if (n === 1) toast('New land rises from the sea!', true);
  else if (n % 50 === 0) toast(n + ' tiles of made ground reclaimed');
}
// Seed Houses: planters green bare made ground; what they plant regrows on its own
let plantClaim = new Map();
// bare made ground, or beach the new land has cut off from the sea
const strandedSand = k => { if (terrain[k] !== 1) return false; const x = k % W, y = (k / W) | 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if (tAt(x + i, y + j) === 0) return false; return true; };
const greenCount = () => (S.greened || []).length + (S.grassed || []).length;
const plantable = k => (terrain[k] === 6 || strandedSand(k)) && !road[k] && (occ[k] >= 0 || !nodeAt.has(k)) && !S.roadPlan.some(r => r.k === k);
// the rect a tile's building stands on (its new spot when the tile is reserved for a move)
function rectAt(k) {
  const b = occ[k] >= 0 ? byId.get(occ[k]) : null; if (!b) return null;
  const x = k % W, y = (k / W) | 0;
  return b.mv && x >= b.mv.x && x < b.mv.x + b.w && y >= b.mv.y && y < b.mv.y + b.h ? { x: b.mv.x, y: b.mv.y, w: b.w, h: b.h } : b;
}
function seedTarget(b, pid) {
  const cx = bcx(b), cy = bcy(b), R = BT.seedhouse.radius;
  let best = -1, bd = 1e9;
  for (let y = Math.max(0, Math.floor(cy - R)); y <= Math.min(H - 1, cy + R); y++) for (let x = Math.max(0, Math.floor(cx - R)); x <= Math.min(W - 1, cx + R); x++) {
    const k = key(x, y);
    if (!plantable(k)) continue;
    const d0 = dist(x + 0.5, y + 0.5, cx, cy); if (d0 > R) continue;
    const d = d0 + (occ[k] >= 0 ? 2 * R : 0); if (d >= bd) continue;   // open ground first, then under buildings
    const c = plantClaim.get(k);
    if (c && c !== pid && pById.has(c) && pById.get(c).q.some(a => a.a === 'plant' && a.k === k)) continue;
    bd = d; best = k;
  }
  return best;
}
function bareInReach(b) {
  const cx = bcx(b), cy = bcy(b), R = BT.seedhouse.radius; let n = 0;
  for (let y = Math.max(0, Math.floor(cy - R)); y <= Math.min(H - 1, cy + R); y++) for (let x = Math.max(0, Math.floor(cx - R)); x <= Math.min(W - 1, cx + R); x++)
    if (plantable(key(x, y)) && dist(x + 0.5, y + 0.5, cx, cy) <= R) n++;
  return n;
}
function greenTile(x, y, crop) {
  const k = key(x, y), c = CROPS[crop] || CROPS.copse;
  if (terrain[k] === 1) { terrain[k] = 2; S.grassed.push(k); } else { terrain[k] = 7; S.greened.push(k); }
  if (c.node && occ[k] < 0 && Math.random() < c.p) {
    const nd = { id: S.nextId++, k: c.node, x: x + 0.5 + (Math.random() - 0.5) * 0.3, y: y + 0.5 + (Math.random() - 0.5) * 0.25, tx: x, ty: y,
      amt: 0, max: c.node === 'tree' ? 4 : c.node === 'bush' ? 5 : 6, rg: c.grow, g0: c.grow, young: 1, claim: 0, v: Math.random() };
    if (c.node === 'oak') nd.planted = 1;
    S.nodes.push(nd); nodeAt.set(k, nd);
  }
  repaintTiles(x, y, 1);
  for (let i = 0; i < 3; i++) particles.push({ x: x + Math.random(), y: y + 0.3 + Math.random() * 0.6, vx: (Math.random() - 0.5) * 0.6, vy: -0.7, g: 1.5, life: 0.7, max: 0.7, s: 0.06, c: '#8fd16f' });
  const n = greenCount();
  if (n === 1) toast('The first green takes root on the new ground', true);
  else if (n % 50 === 0) toast(n + ' tiles greened');
}
function puff(x, y, col, n) { for (let i = 0; i < n; i++) particles.push({ x, y, vx: (Math.random() - 0.5) * 1.2, vy: -0.6 - Math.random() * 0.8, g: 2.5, life: 0.5, max: 0.5, s: 0.07, c: col }); }
function sparks(x, y) { for (let i = 0; i < 8; i++) particles.push({ x, y, vx: (Math.random() - 0.5) * 3, vy: -1.5 - Math.random() * 2, g: 6, life: 0.6, max: 0.6, s: 0.05, c: '#ffb43a', glow: 1 }); }
function smoke(x, y, dark) { particles.push({ x: x + (Math.random() - 0.5) * 0.1, y, vx: 0.25 + Math.random() * 0.2, vy: -0.55 - Math.random() * 0.2, life: 3.2, max: 3.2, s: 0.16, grow: 0.22, c: dark ? '#4b4540' : '#9c968c', a: 0.45 }); }
function steam(x, y) { particles.push({ x: x + (Math.random() - 0.5) * 0.2, y, vx: 0.35 + Math.random() * 0.3, vy: -0.9 - Math.random() * 0.4, life: 2.4, max: 2.4, s: 0.22, grow: 0.45, c: '#f4f1ea', a: 0.7 }); }

// ============================== RENDER ==============================
const cv = document.getElementById('c');
const mainCtx = cv.getContext('2d');
let ctx = mainCtx;   // let: sprites borrow it to paint into their own little canvas
let sw = 0, sh = 0, dpr = 1;
const cam = { x: W * T / 2, y: H * T / 2, z: 1 };
function resize() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);   // 2x is plenty, even on a 3x phone (Noah)
  sw = window.innerWidth || document.documentElement.clientWidth || screen.width; sh = window.innerHeight || document.documentElement.clientHeight || screen.height;
  cv.width = Math.round(sw * dpr); cv.height = Math.round(sh * dpr);
}
const zMin = () => Math.max(0.25, sw / (W * T * 0.95));
function clampCam() {
  cam.z = Math.max(zMin(), Math.min(2.6, cam.z));
  cam.x = Math.max(T * 4, Math.min(W * T - T * 4, cam.x));
  cam.y = Math.max(T * 4, Math.min(H * T - T * 2, cam.y));
}
const toWorld = (sx, sy) => ({ x: (sx - sw / 2) / cam.z + cam.x, y: (sy - sh / 2) / cam.z + cam.y });

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16); let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  if (f < 0) { r *= 1 + f; g *= 1 + f; b *= 1 + f; } else { r += (255 - r) * f; g += (255 - g) * f; b += (255 - b) * f; }
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}
function mix(a, b, t) {
  const A = parseInt(a.slice(1), 16), B = parseInt(b.slice(1), 16);
  const r = (A >> 16) + ((B >> 16) - (A >> 16)) * t, g = ((A >> 8) & 255) + (((B >> 8) & 255) - ((A >> 8) & 255)) * t, bl = (A & 255) + ((B & 255) - (A & 255)) * t;
  return `rgb(${r | 0},${g | 0},${bl | 0})`;
}

let groundNoise = null;
function circG(g, x, y, r, c) { g.fillStyle = c; g.beginPath(); g.arc((x + 0.5) * T, (y + 0.5) * T, r * T, 0, 7); g.fill(); }
function paintLand(g, x, y, rnd) {
  const t = tAt(x, y), v = groundNoise(x * 0.25, y * 0.25);
  if (t === 2 || t === 3) {
    circG(g, x, y, 0.73, t === 3 ? mix('#7f8a5f', '#97a072', v) : mix('#5f8f42', '#86b356', v));
    for (let i = 0; i < 4; i++) {
      const px = (x + rnd()) * T, py = (y + rnd()) * T;
      if (t === 3) { g.fillStyle = rnd() < 0.5 ? 'rgba(90,90,80,0.35)' : 'rgba(200,200,180,0.35)'; g.beginPath(); g.ellipse(px, py, 1.5 + rnd() * 2, 1 + rnd(), 0, 0, 7); g.fill(); }
      else { g.strokeStyle = rnd() < 0.5 ? 'rgba(40,80,30,0.35)' : 'rgba(170,210,110,0.35)'; g.lineWidth = 1; g.beginPath(); g.moveTo(px, py); g.lineTo(px - 1, py - 3); g.moveTo(px, py); g.lineTo(px + 1.5, py - 2.5); g.stroke(); }
    }
    if (t === 2 && rnd() < 0.06) { g.fillStyle = ['#f4e6a1', '#f2f2f2', '#d79ad0'][(rnd() * 3) | 0]; for (let i = 0; i < 4; i++) { g.beginPath(); g.arc((x + rnd()) * T, (y + rnd()) * T, 1.3, 0, 7); g.fill(); } }
  } else if (t === 4) {
    circG(g, x, y, 0.75, mix('#4a5e36', '#5c6f42', v));
    if (rnd() < 0.55) { g.fillStyle = 'rgba(70,110,110,0.75)'; g.beginPath(); g.ellipse((x + 0.2 + rnd() * 0.6) * T, (y + 0.3 + rnd() * 0.5) * T, (0.18 + rnd() * 0.25) * T, (0.1 + rnd() * 0.12) * T, 0, 0, 7); g.fill();
      g.strokeStyle = 'rgba(200,230,230,0.25)'; g.lineWidth = 1; g.stroke(); }
    g.strokeStyle = 'rgba(150,140,70,0.8)'; g.lineWidth = 1.1;
    for (let i = 0; i < 5; i++) { const px = (x + rnd()) * T, py = (y + rnd()) * T, h = 4 + rnd() * 5; g.beginPath(); g.moveTo(px, py); g.lineTo(px + (rnd() - 0.5) * 2, py - h); g.stroke();
      if (rnd() < 0.3) { g.fillStyle = '#5a3a22'; g.fillRect(px - 0.8, py - h - 2.5, 1.6, 3); } }
  } else if (t === 6) {   // made ground: packed sand and gravel, with the first grass coming through
    circG(g, x, y, 0.74, mix('#a99a68', '#9aa062', v));
    for (let i = 0; i < 5; i++) { g.fillStyle = rnd() < 0.5 ? 'rgba(120,115,105,0.45)' : 'rgba(225,215,185,0.5)'; g.beginPath(); g.arc((x + rnd()) * T, (y + rnd()) * T, 0.8 + rnd() * 1.2, 0, 7); g.fill(); }
    g.strokeStyle = 'rgba(90,130,60,0.55)'; g.lineWidth = 1;
    for (let i = 0; i < 3; i++) { const px = (x + rnd()) * T, py = (y + rnd()) * T; g.beginPath(); g.moveTo(px, py); g.lineTo(px - 1, py - 3); g.moveTo(px, py); g.lineTo(px + 1.2, py - 2.6); g.stroke(); }
  } else if (t === 7) {   // greened made ground: fresh turf, clover and wildflowers
    circG(g, x, y, 0.74, mix('#679a45', '#8ab95a', v));
    g.strokeStyle = 'rgba(50,95,35,0.4)'; g.lineWidth = 1;
    for (let i = 0; i < 4; i++) { const px = (x + rnd()) * T, py = (y + rnd()) * T; g.beginPath(); g.moveTo(px, py); g.lineTo(px - 1, py - 3); g.moveTo(px, py); g.lineTo(px + 1.4, py - 2.6); g.stroke(); }
    g.fillStyle = 'rgba(150,200,110,0.5)'; for (let i = 0; i < 2; i++) { g.beginPath(); g.arc((x + rnd()) * T, (y + rnd()) * T, 1.6, 0, 7); g.fill(); }
    if (rnd() < 0.3) { g.fillStyle = ['#f4e6a1', '#f2f2f2', '#d79ad0', '#e9a35a'][(rnd() * 4) | 0]; for (let i = 0; i < 3; i++) { g.beginPath(); g.arc((x + rnd()) * T, (y + rnd()) * T, 1.2, 0, 7); g.fill(); } }
  } else if (t === 5) {
    circG(g, x, y, 0.74, mix('#4c7a34', '#62903f', v));
    g.fillStyle = 'rgba(40,30,20,0.3)';
    for (let i = 0; i < 4; i++) { g.beginPath(); g.ellipse((x + rnd()) * T, (y + rnd()) * T, 1.5 + rnd() * 2, 0.8 + rnd(), 0, 0, 7); g.fill(); }
    g.strokeStyle = 'rgba(150,200,100,0.35)'; g.lineWidth = 1;
    for (let i = 0; i < 3; i++) { const px = (x + rnd()) * T, py = (y + rnd()) * T; g.beginPath(); g.moveTo(px, py); g.lineTo(px - 1, py - 3); g.stroke(); }
  }
}
// the ground is cached in 16-tile chunks: only chunks on screen are drawn, and draining a tile repaints just its chunk
// (one giant canvas cost a full re-upload on iPhone every time a pump drained a tile)
const CH = 16, CPX = Math.ceil(CH * T * GS), CS = CPX / (CH * T);
const CW = Math.ceil(W / CH), CHH = Math.ceil(H / CH);
let chunks = [], chunkGrid = [];   // only chunks with land in or near them get a canvas
function tileRnd(x, y) { return mulberry32(S.seed * 31 + key(x, y)); }
// paint every tile in [x0,x1)×[y0,y1) (callers pass a 2-tile margin so shoreline washes and road joins overlap cleanly)
function paintTiles(g, x0, y0, x1, y1) {
  const each = f => { for (let y = Math.max(0, y0); y < Math.min(H, y1); y++) for (let x = Math.max(0, x0); x < Math.min(W, x1); x++) if (land(x, y)) f(x, y); };
  // shallows, foam, sand
  each((x, y) => circG(g, x, y, 1.9, 'rgba(120,205,210,0.10)'));
  each((x, y) => circG(g, x, y, 1.15, 'rgba(150,220,220,0.16)'));
  each((x, y) => circG(g, x, y, 0.9, 'rgba(240,248,240,0.55)'));
  each((x, y) => circG(g, x, y, 0.8, '#d9c48f'));
  each((x, y) => circG(g, x, y, 0.74, '#e3d09b'));
  each((x, y) => paintLand(g, x, y, tileRnd(x, y)));
  // hill ridges
  g.strokeStyle = 'rgba(60,60,40,0.18)'; g.lineWidth = 3;
  each((x, y) => { if (tAt(x, y) === 3 && tAt(x, y + 1) === 2) { g.beginPath(); g.moveTo(x * T + 2, (y + 1) * T); g.lineTo((x + 1) * T - 2, (y + 1) * T); g.stroke(); } });
  paintRoads(g, x0, y0, x1, y1);
  // the dock
  if (S.dock.x > x0 - 2 && S.dock.x < x1 + 2 && S.dock.y > y0 - 3 && S.dock.y < y1 + 2) {
    g.fillStyle = '#7a5434';
    g.fillRect((S.dock.x - 0.35) * T, (S.dock.y) * T, 0.7 * T, 1.6 * T);
    g.strokeStyle = '#4d3420'; g.lineWidth = 1;
    for (let i = 0; i < 6; i++) { g.beginPath(); g.moveTo((S.dock.x - 0.35) * T, (S.dock.y + i * 0.27) * T); g.lineTo((S.dock.x + 0.35) * T, (S.dock.y + i * 0.27) * T); g.stroke(); }
  }
}
// roads: each tile draws its own half of every join, edge pass then surface pass, so tracks and cobbles meet cleanly
function paintRoads(g, x0, y0, x1, y1) {
  const tiles = [];
  for (let y = Math.max(0, y0); y < Math.min(H, y1); y++) for (let x = Math.max(0, x0); x < Math.min(W, x1); x++) if (road[key(x, y)]) tiles.push([x, y, road[key(x, y)]]);
  if (!tiles.length) return;
  const shape = (x, y, w) => {
    const c = (1 - w) / 2;
    g.fillRect((x + c) * T, (y + c) * T, w * T, w * T);
    if (roadAt(x + 1, y)) g.fillRect((x + 0.5) * T, (y + c) * T, 0.5 * T + 0.5, w * T);
    if (roadAt(x - 1, y)) g.fillRect(x * T - 0.5, (y + c) * T, 0.5 * T + 0.5, w * T);
    if (roadAt(x, y + 1)) g.fillRect((x + c) * T, (y + 0.5) * T, w * T, 0.5 * T + 0.5);
    if (roadAt(x, y - 1)) g.fillRect((x + c) * T, y * T - 0.5, w * T, 0.5 * T + 0.5);
  };
  const RW = [0, 0.66, 0.8, 1.04], RW2 = [0, 0.54, 0.68, 0.94];
  for (const [x, y, l] of tiles) { g.fillStyle = l === 3 ? '#7d766a' : l === 2 ? '#6c675d' : 'rgba(96,70,40,0.45)'; shape(x, y, RW[l]); }
  const gilt = impLv('gilt');
  if (gilt) for (const [x, y, l] of tiles) if (l >= 2) { g.fillStyle = '#c9a548'; shape(x, y, RW2[l] + 0.08); }   // brass kerbs on gilded streets
  for (const [x, y, l] of tiles) { g.fillStyle = l === 3 ? '#c4baa6' : l === 2 ? '#a7a196' : '#b8976a'; shape(x, y, RW2[l]); }
  for (const [x, y, l] of tiles) {
    const rnd = mulberry32(S.seed * 7 + key(x, y));
    if (l === 3) {   // flagstones: big slabs in staggered courses, each a slightly different stone
      for (let r = 0; r < 2; r++) for (let c = -1; c < 2; c++) {
        const sx = x + (c + (r ? 0.5 : 0)) * 0.5 + 0.03, sy = y + r * 0.5 + 0.03;
        const x0 = Math.max(x, sx), x1 = Math.min(x + 1, sx + 0.47); if (x1 - x0 < 0.05) continue;
        const v = rnd();
        g.fillStyle = gilt >= 2 && v > 0.8 ? '#e3c877' : v < 0.33 ? '#cfc6b3' : v < 0.66 ? '#bdb29d' : '#d6cdb9'; g.fillRect(x0 * T, sy * T, (x1 - x0) * T, 0.44 * T);
        g.fillStyle = 'rgba(90,80,65,0.16)'; g.fillRect(x0 * T, (sy + 0.4) * T, (x1 - x0) * T, 0.04 * T);
      }
      g.fillStyle = 'rgba(110,100,80,0.25)'; for (let i = 0; i < 3; i++) { g.beginPath(); g.arc((x + rnd()) * T, (y + rnd()) * T, 0.8, 0, 7); g.fill(); }
    } else if (l === 2) {   // cobbles
      for (let i = 0; i < 9; i++) { const px = (x + 0.2 + rnd() * 0.6) * T, py = (y + 0.2 + rnd() * 0.6) * T; g.fillStyle = rnd() < 0.5 ? '#bdb7ab' : '#8f897e'; g.beginPath(); g.ellipse(px, py, 2.4, 1.8, 0, 0, 7); g.fill(); }
    } else {         // wheel ruts and pebbles
      g.fillStyle = 'rgba(80,55,30,0.3)';
      for (let i = 0; i < 4; i++) { g.beginPath(); g.arc((x + 0.25 + rnd() * 0.5) * T, (y + 0.25 + rnd() * 0.5) * T, 1 + rnd(), 0, 7); g.fill(); }
    }
  }
}
function chunkCtx(c) { const g = c.cv.getContext('2d'); if (!g) return null; g.setTransform(CS, 0, 0, CS, -c.cx * CH * T * CS, -c.cy * CH * T * CS); return g; }
function makeChunk(cx, cy) {
  const c = { cx, cy, cv: document.createElement('canvas') };
  c.cv.width = CPX; c.cv.height = CPX;
  const cg = chunkCtx(c); if (cg) paintTiles(cg, cx * CH - 2, cy * CH - 2, cx * CH + CH + 2, cy * CH + CH + 2);
  chunks.push(c); chunkGrid[cy * CW + cx] = c;
  return c;
}
function chunkHasLand(cx, cy) {
  for (let y = cy * CH - 2; y < cy * CH + CH + 2; y++) for (let x = cx * CH - 2; x < cx * CH + CH + 2; x++) if (land(x, y)) return true;
  return false;
}
function buildGround() {
  groundNoise = makeNoise(S.seed + 41);
  chunks = []; chunkGrid = new Array(CW * CHH).fill(null);
  for (let cy = 0; cy < CHH; cy++) for (let cx = 0; cx < CW; cx++) if (chunkHasLand(cx, cy)) makeChunk(cx, cy);
  // snow cover, faded in during winter
  snowC = document.createElement('canvas'); snowC.width = W * SN; snowC.height = H * SN;
  snowNoise = makeNoise(S.seed + 77);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (land(x, y)) paintSnowTile(x, y);
  // the deep sea: darker water, deepening toward the map edge, blurred so its line is soft and ragged
  const sm = document.createElement('canvas'); sm.width = W; sm.height = H;
  const g = sm.getContext('2d'), im = g.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; if (!deep[i]) continue;
    const de = Math.min(x, y, W - 1 - x, H - 1 - y);
    im.data[i * 4] = 14; im.data[i * 4 + 1] = 48; im.data[i * 4 + 2] = 74; im.data[i * 4 + 3] = Math.min(255, 110 + (14 - Math.min(14, de)) * 11);
  }
  g.putImageData(im, 0, 0);
  deepC = document.createElement('canvas'); deepC.width = W * FS; deepC.height = H * FS;
  const d = deepC.getContext('2d'); d.filter = 'blur(5px)'; d.imageSmoothingEnabled = true; d.drawImage(sm, 0, 0, W * FS, H * FS); d.filter = 'none';
  // the blur fades out at the canvas border: lay a solid rim so the band meets the open ocean past the edge without a seam
  const rim = 3 * FS, cw = W * FS, chh = H * FS, gr = (x0, y0, x1, y1) => { const q = d.createLinearGradient(x0, y0, x1, y1); q.addColorStop(0, 'rgb(14,48,74)'); q.addColorStop(1, 'rgba(14,48,74,0)'); return q; };
  d.fillStyle = gr(0, 0, 0, rim); d.fillRect(0, 0, cw, rim); d.fillStyle = gr(0, chh, 0, chh - rim); d.fillRect(0, chh - rim, cw, rim);
  d.fillStyle = gr(0, 0, rim, 0); d.fillRect(0, 0, rim, chh); d.fillStyle = gr(cw, 0, cw - rim, 0); d.fillRect(cw - rim, 0, rim, chh);
}
let deepC = null;
const SN = 4;
let snowNoise = null;
function paintSnowTile(tx, ty) {
  if (!snowC) return;
  const s = snowC.getContext('2d');
  for (let y = ty * SN; y < ty * SN + SN; y++) for (let x = tx * SN; x < tx * SN + SN; x++) {
    s.fillStyle = `rgba(246,249,252,${(0.55 + snowNoise(x * 0.12, y * 0.12) * 0.4).toFixed(2)})`; s.fillRect(x, y, 1, 1);
  }
}
// repaint the tiles within r of (x, y) in every chunk they touch (made ground, roads)
function repaintTiles(x, y, r) {
  const x0 = x - r, y0 = y - r, x1 = x + r + 1, y1 = y + r + 1;
  for (let cy = Math.max(0, Math.floor(y0 / CH)); cy <= Math.min(CHH - 1, Math.floor((y1 - 1) / CH)); cy++)
    for (let cx = Math.max(0, Math.floor(x0 / CH)); cx <= Math.min(CW - 1, Math.floor((x1 - 1) / CH)); cx++) {
      const c = chunkGrid[cy * CW + cx];
      if (!c) { makeChunk(cx, cy); continue; }
      const rx0 = Math.max(x0, cx * CH), ry0 = Math.max(y0, cy * CH), rx1 = Math.min(x1, cx * CH + CH), ry1 = Math.min(y1, cy * CH + CH);
      // clip and clear on whole canvas pixels so the repaint leaves no seam
      const g = c.cv.getContext('2d'), k = T * CS, ox = cx * CH, oy = cy * CH;
      if (!g) continue;
      const px0 = Math.floor((rx0 - ox) * k), py0 = Math.floor((ry0 - oy) * k), px1 = Math.ceil((rx1 - ox) * k), py1 = Math.ceil((ry1 - oy) * k);
      g.save(); g.setTransform(1, 0, 0, 1, 0, 0);
      g.beginPath(); g.rect(px0, py0, px1 - px0, py1 - py0); g.clip(); g.clearRect(px0, py0, px1 - px0, py1 - py0);
      chunkCtx(c);
      paintTiles(g, rx0 - 3, ry0 - 3, rx1 + 3, ry1 + 3);
      g.restore();
    }
}
function paintFen(x, y) { repaintTiles(x, y, 0); }

// fog of war: a 1-pixel-per-tile mask, blurred into a soft 4-pixel-per-tile canvas whenever new ground is explored
let fogC = null, fogSmall = null, fogT = -1;
const FS = 4;
function drawFog() {
  if (!fogC) { fogC = document.createElement('canvas'); fogC.width = W * FS; fogC.height = H * FS; fogSmall = document.createElement('canvas'); fogSmall.width = W; fogSmall.height = H; fogDirty = true; }
  if (fogDirty && frameT - fogT > 0.33) {
    fogDirty = false; fogT = frameT;
    const g = fogSmall.getContext('2d'), im = g.createImageData(W, H);
    for (let i = 0; i < W * H; i++) { im.data[i * 4] = 30; im.data[i * 4 + 1] = 52; im.data[i * 4 + 2] = 60; im.data[i * 4 + 3] = seen[i] ? 0 : 232; }
    g.putImageData(im, 0, 0);
    const f = fogC.getContext('2d');
    f.clearRect(0, 0, fogC.width, fogC.height);
    f.filter = 'blur(3px)'; f.imageSmoothingEnabled = true;
    f.drawImage(fogSmall, 0, 0, W * FS, H * FS);
    f.filter = 'none';
  }
  ctx.imageSmoothingEnabled = true;
  drawVisible(fogC, toWorld(0, 0), toWorld(sw, sh));
}
// draw only the on-screen part of a whole-island overlay (snow, fog)
function drawVisible(img, v0, v1) {
  const k = img.width / (W * T);
  const x0 = Math.max(0, Math.floor(v0.x * k) - 2), y0 = Math.max(0, Math.floor(v0.y * k) - 2);
  const x1 = Math.min(img.width, Math.ceil(v1.x * k) + 2), y1 = Math.min(img.height, Math.ceil(v1.y * k) + 2);
  if (x1 <= x0 || y1 <= y0) return;
  ctx.drawImage(img, x0, y0, x1 - x0, y1 - y0, x0 / k, y0 / k, (x1 - x0) / k, (y1 - y0) / k);
}
function snowAmt() {
  const into = S.t % SEASON_LEN, si = seasonIdx();
  if (si === 3) return Math.min(1, into / 12);
  if (si === 0 && S.t > SEASON_LEN) return Math.max(0, 1 - into / 12);
  return 0;
}

let frameT = 0;
function draw() {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = 'rgb(14,48,74)'; ctx.fillRect(0, 0, sw, sh);   // the open ocean past the map edge: as deep as the deep-sea band
  ctx.setTransform(cam.z * dpr, 0, 0, cam.z * dpr, (sw / 2 - cam.x * cam.z) * dpr, (sh / 2 - cam.y * cam.z) * dpr);
  const v0 = toWorld(0, 0), v1 = toWorld(sw, sh);
  worldM = ctx.getTransform(); xformN = 0; spriteFrameStart(worldM.a);
  ctx.fillStyle = isWinter() ? '#2d5f72' : '#2b6b81'; ctx.fillRect(0, 0, W * T, H * T);
  // water glints
  ctx.strokeStyle = 'rgba(255,255,255,0.13)'; ctx.lineWidth = 1.5;
  const wr = mulberry32(7);
  for (let i = 0; i < 400; i++) {
    const x = wr() * W * T, y = wr() * H * T, ph = wr() * 6;
    if (x < v0.x - 20 || x > v1.x + 20 || y < v0.y - 20 || y > v1.y + 20) continue;
    const s = Math.sin(frameT * 1.3 + ph); if (s < 0.2) continue;
    ctx.globalAlpha = s; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 7, y); ctx.stroke();
  }
  ctx.globalAlpha = 1;
  if (deepC) { ctx.imageSmoothingEnabled = true; drawVisible(deepC, v0, v1); }
  for (const c of chunks) {
    const x = c.cx * CH * T, y = c.cy * CH * T;
    if (x > v1.x || y > v1.y || x + CH * T < v0.x || y + CH * T < v0.y) continue;
    ctx.drawImage(c.cv, x, y, CH * T + 0.75, CH * T + 0.75);   // a hair of overlap hides the seams
  }
  const sa = snowAmt();
  if (sa > 0) { ctx.globalAlpha = sa; ctx.imageSmoothingEnabled = true; drawVisible(snowC, v0, v1); ctx.globalAlpha = 1; }

  // rings + pipes (ground level)
  const sb = sel && sel.b ? byId.get(sel.b) : null;
  const ringB = placing ? { type: placing.type, x: placing.x, y: placing.y, w: BT[placing.type].w, h: BT[placing.type].h } : sb;
  if (ringB && BT[ringB.type].radius) {
    const boil = ringB.type === 'boiler', r = (boil ? ringR() : BT[ringB.type].radius) * T;
    ctx.fillStyle = boil ? 'rgba(210,140,60,0.10)' : 'rgba(255,240,200,0.10)';
    ctx.strokeStyle = boil ? 'rgba(220,150,70,0.8)' : 'rgba(255,240,200,0.7)';
    ctx.setLineDash([6, 5]); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(bcx(ringB) * T, bcy(ringB) * T, r, 0, 7); ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
  }
  // when placing a pump or home, show where the steam reaches
  if (placing && (placing.type === 'pump' || placing.type === 'house' || placing.type === 'glasshouse')) for (const bo of S.buildings) if (bo.type === 'boiler' && bo.built) {
    ctx.strokeStyle = 'rgba(220,150,70,0.55)'; ctx.setLineDash([6, 5]); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(bcx(bo) * T, bcy(bo) * T, ringR() * T, 0, 7); ctx.stroke(); ctx.setLineDash([]);
  }
  drawPipes();
  drawRoadPlans();

  // depth-sorted objects
  const items = [];
  const inView = (x, y, m) => x > v0.x / T - m && x < v1.x / T + m && y > v0.y / T - m && y < v1.y / T + m + 1;
  for (const nd of S.nodes) if (!nd.sunk && inView(nd.x, nd.y, 2)) items.push({ y: nd.y, f: () => drawNode(nd) });
  for (const b of S.buildings) {
    if (inView(bcx(b), bcy(b), b.type === 'engine' || b.type === 'wheel' || b.type === 'skytower' || b.type === 'coaster' ? 9 : 4)) { items.push({ y: b.y + b.h + kOff(b)[1], f: () => drawBuilding(b) }); if (b.mv) items.push({ y: b.y + b.h + kOff(b)[1] + 0.001, f: () => drawMoving(b) }); }
    if (b.mv && inView(b.mv.x + b.w / 2, b.mv.y + b.h / 2, 6)) items.push({ y: b.mv.y + b.h + KERB_OFF[b.mv.side ?? 4][1] - 0.01, f: () => drawMoveSite(b) });
  }
  for (const p of S.people) if (!p.aboard && inView(p.x, p.y, 1)) items.push({ y: p.y, f: () => drawPerson(p) });
  for (const b of S.buildings) if (b.type === 'harbor' && b.built && b.boat && inView(b.boat.x, b.boat.y, 2)) items.push({ y: b.boat.y, f: () => drawBoat(b) });
  for (const b of S.buildings) if (b.type === 'wharf' && b.built && b.boat && b.boat.st !== 'away' && inView(b.boat.x, b.boat.y, 3)) items.push({ y: b.boat.y, f: () => drawShip(b) });
  items.sort((a, b) => a.y - b.y);
  for (const it of items) it.f();

  // particles
  for (const q of particles) {
    if (q.x * T < v0.x - 40 || q.x * T > v1.x + 40 || q.y * T < v0.y - 40 || q.y * T > v1.y + 40) continue;
    const t = 1 - q.life / q.max;
    const s = (q.s + (q.grow || 0) * t) * T;
    ctx.globalAlpha = (q.a || 1) * Math.min(1, q.life / q.max * 2);
    ctx.fillStyle = q.c;
    ctx.beginPath(); ctx.arc(q.x * T, q.y * T, s, 0, 7); ctx.fill();
  }
  ctx.globalAlpha = 1;
  drawLampGlow(v0, v1);
  // falling snow
  if (sa > 0.05) {
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    const fr = mulberry32(3);
    for (let i = 0; i < 160; i++) {
      const x0 = fr() * sw, sp = 20 + fr() * 25, ph = fr() * 1000;
      const sy = ((frameT * sp + ph) % (sh + 20)) - 10, sx = x0 + Math.sin(frameT * 0.8 + ph) * 12;
      const w = toWorld(sx, sy);
      ctx.globalAlpha = sa * 0.8; ctx.beginPath(); ctx.arc(w.x, w.y, (1 + fr() * 1.2) / cam.z, 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  drawFog();

  // overlays
  if (placing) drawGhost();
  if (dragAssign && dragAssign.active) {
    const p = pById.get(dragAssign.pid);
    if (p) {
      ctx.strokeStyle = 'rgba(240,210,130,0.9)'; ctx.lineWidth = 2.5 / cam.z; ctx.setLineDash([6 / cam.z, 4 / cam.z]);
      ctx.beginPath(); ctx.moveTo(p.x * T, (p.y - 0.4) * T); ctx.lineTo(dragAssign.wx, dragAssign.wy); ctx.stroke(); ctx.setLineDash([]);
      const hb = buildingAt(dragAssign.wx / T, dragAssign.wy / T);
      if (hb && BT[hb.type].slots) { ctx.strokeStyle = '#f0d28a'; ctx.lineWidth = 3 / cam.z; ctx.strokeRect(hb.x * T - 3, (hb.y - 1) * T, hb.w * T + 6, (hb.h + 1) * T + 4); }
      else if (!hb) { const nd = nodeAtPt(dragAssign.wx / T, dragAssign.wy / T); if (nd && nd.amt > 0) { ctx.strokeStyle = '#f0d28a'; ctx.lineWidth = 3 / cam.z; ctx.beginPath(); ctx.ellipse(nd.x * T, nd.y * T, 13, 6, 0, 0, 7); ctx.stroke(); } }
    }
  }
  for (const b of S.buildings) if (b.mv && b !== sb) {   // every move in progress: a faint line to where it is going
    const ko = kOff(b), mo = KERB_OFF[b.mv.side ?? 4];
    ctx.strokeStyle = 'rgba(240,210,130,0.45)'; ctx.lineWidth = 1.5 / cam.z; ctx.setLineDash([5 / cam.z, 5 / cam.z]);
    ctx.beginPath(); ctx.moveTo((bcx(b) + ko[0]) * T, (bcy(b) + ko[1]) * T); ctx.lineTo((b.mv.x + b.w / 2 + mo[0]) * T, (b.mv.y + b.h / 2 + mo[1]) * T); ctx.stroke(); ctx.setLineDash([]);
  }
  if (sb && sb.mv) {   // where it is going
    ctx.strokeStyle = 'rgba(240,210,130,0.9)'; ctx.lineWidth = 2 / cam.z; ctx.setLineDash([7 / cam.z, 5 / cam.z]);
    ctx.beginPath(); ctx.moveTo(bcx(sb) * T, bcy(sb) * T); ctx.lineTo((sb.mv.x + sb.w / 2) * T, (sb.mv.y + sb.h / 2) * T); ctx.stroke(); ctx.setLineDash([]);
    ctx.strokeRect(sb.mv.x * T - 3, (sb.mv.y - 1) * T, sb.w * T + 6, (sb.h + 1) * T + 4);
  }
  if (sb) { ctx.strokeStyle = 'rgba(240,210,130,0.85)'; ctx.lineWidth = 2 / cam.z; ctx.strokeRect(sb.x * T - 3, (sb.y - 1) * T, sb.w * T + 6, (sb.h + 1) * T + 4); }
  worldM = null;
}

// no day and night: the game is a time lapse of seasons. Lit lamps just give off a soft warm glow (warmer in winter's grey light).
function glow(x, y, r, col, a) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(${col},${a})`); g.addColorStop(1, `rgba(${col},0)`);
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill();
}
function drawLampGlow(v0, v1) {
  const a = isWinter() ? 0.3 : 0.16;
  ctx.globalCompositeOperation = 'lighter';
  for (const b of S.buildings) {
    if (b.type !== 'lamp' || !b.built || !b.powered) continue;
    const X = (bcx(b) + kOff(b)[0]) * T, Y = (b.y + kOff(b)[1]) * T - 5;
    if (X < v0.x - 60 || X > v1.x + 60 || Y < v0.y - 60 || Y > v1.y + 60) continue;
    glow(X, Y, 44, '255,200,120', a);
  }
  ctx.globalCompositeOperation = 'source-over';
}
function drawPipes() {
  for (const bo of S.buildings) {
    if (bo.type !== 'boiler' || !bo.built) continue;
    const on = bo.pressure >= 25;
    const sx = bcx(bo) * T, sy = (bo.y + bo.h + 0.15) * T;
    for (const b of S.buildings) {
      if (b === bo || !b.built || !(BT[b.type].home || BT[b.type].steam) || dist(bcx(b), bcy(b), bcx(bo), bcy(bo)) > ringR()) continue;
      const ex = bcx(b) * T, ey = (b.y + b.h + 0.15) * T;
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(sx + 2, sy + 3); ctx.lineTo(ex + 2, sy + 3); ctx.lineTo(ex + 2, ey + 3); ctx.stroke();
      ctx.strokeStyle = on ? '#c87a3e' : '#8a6448'; ctx.lineWidth = 4.5;
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, sy); ctx.lineTo(ex, ey); ctx.stroke();
      ctx.strokeStyle = on ? 'rgba(255,210,150,0.6)' : 'rgba(255,255,255,0.15)'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(sx, sy - 1.2); ctx.lineTo(ex, sy - 1.2); ctx.stroke();
      ctx.fillStyle = '#d6a64e';
      const steps = Math.floor(Math.abs(ex - sx) / 24);
      for (let i = 1; i <= steps; i++) { const x = sx + Math.sign(ex - sx) * i * 24; ctx.fillRect(x - 1.5, sy - 3.5, 3, 7); }
      ctx.fillRect(ex - 3.5, sy - 3.5, 7, 7);
    }
  }
}

function shadowRect(x, y, w, h, lift) {
  ctx.fillStyle = 'rgba(20,30,10,0.22)';
  ctx.beginPath();
  ctx.moveTo(x + 4, y + h); ctx.lineTo(x + w + lift * 0.7, y + h); ctx.lineTo(x + w + lift * 0.7, y - lift * 0.4 + 6); ctx.lineTo(x + w, y - lift * 0.4); ctx.lineTo(x + w, y + h);
  ctx.fill();
  ctx.fillRect(x + 2, y + h - 2, w + lift * 0.7, 5);
}
// a timber-framed / stone block with a gabled roof, 3/4 view
function block(X, Y, Wp, Hp, o) {   // cached: a block looks the same every frame for the same size, look, season and snow
  const lift = o.lift || 14, key = 'b' + Wp + 'x' + Hp + (isWinter() ? 'w' : '') + Math.round(snowAmt() * 20) + JSON.stringify(o);
  const r = spriteDraw(key, X, Y, -6, -lift - 4, Wp + lift + 12, Hp + lift + 10, (X, Y) => blockPaint(X, Y, Wp, Hp, o));
  return { ry0: Y + r.ry0, ry1: Y + r.ry1, wy: Y + r.wy };
}
function blockPaint(X, Y, Wp, Hp, o) {
  const wallH = o.wallH || 18, lift = o.lift || 14;
  shadowRect(X, Y - lift, Wp, Hp + lift, lift);
  const wy = Y + Hp - wallH;
  ctx.fillStyle = o.wall; ctx.fillRect(X, wy, Wp, wallH);
  if (o.stone) {
    ctx.strokeStyle = 'rgba(0,0,0,0.18)'; ctx.lineWidth = 1;
    for (let r = 0; r < wallH / 6; r++) { const yy = wy + r * 6; ctx.beginPath(); ctx.moveTo(X, yy); ctx.lineTo(X + Wp, yy); ctx.stroke();
      for (let c = (r % 2) * 6; c < Wp; c += 12) { ctx.beginPath(); ctx.moveTo(X + c, yy); ctx.lineTo(X + c, yy + 6); ctx.stroke(); } }
  }
  if (o.timber) {
    ctx.strokeStyle = o.timber; ctx.lineWidth = 2.2;
    ctx.strokeRect(X + 1, wy + 1, Wp - 2, wallH - 2);
    for (let c = 1; c < Wp / 16; c++) { ctx.beginPath(); ctx.moveTo(X + c * 16, wy); ctx.lineTo(X + c * 16, wy + wallH); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(X, wy + wallH * 0.45); ctx.lineTo(X + Wp, wy + wallH * 0.45); ctx.stroke();
  }
  ctx.fillStyle = 'rgba(0,0,0,0.18)'; ctx.fillRect(X, Y + Hp - 3, Wp, 3);
  if (o.door !== false) {
    const dw = o.doorW || 9, dx = X + (o.doorX !== undefined ? o.doorX : Wp / 2 - dw / 2);
    ctx.fillStyle = o.doorCol || '#3b2717'; ctx.beginPath(); ctx.moveTo(dx, Y + Hp); ctx.lineTo(dx, Y + Hp - 11); ctx.arc(dx + dw / 2, Y + Hp - 11, dw / 2, Math.PI, 0); ctx.lineTo(dx + dw, Y + Hp); ctx.fill();
    if (o.glow) { ctx.fillStyle = o.glow; ctx.fillRect(dx + 1.5, Y + Hp - 10, dw - 3, 10); }
  }
  const win = o.winGlow || (isWinter() ? 'rgba(255,200,110,0.85)' : 'rgba(255,210,120,0.55)');
  if (o.windows) for (const wx of o.windows) { ctx.fillStyle = '#2b2118'; ctx.fillRect(X + wx, wy + 4, 6, 6); ctx.fillStyle = win; ctx.fillRect(X + wx + 1, wy + 5, 4, 4); }
  if (o.windows2) for (const wx of o.windows2) { ctx.fillStyle = '#2b2118'; ctx.fillRect(X + wx, wy + 16, 6, 6); ctx.fillStyle = win; ctx.fillRect(X + wx + 1, wy + 17, 4, 4); }
  const ry0 = Y - lift, ry1 = wy, rh = ry1 - ry0;
  ctx.fillStyle = shade(o.roof, -0.25); ctx.fillRect(X - 3, ry1 - 1, Wp + 6, 4);
  ctx.fillStyle = shade(o.roof, 0.12); ctx.fillRect(X - 3, ry0, Wp + 6, rh * 0.48);
  ctx.fillStyle = o.roof; ctx.fillRect(X - 3, ry0 + rh * 0.48, Wp + 6, rh * 0.52);
  ctx.fillStyle = shade(o.roof, -0.35); ctx.fillRect(X - 3, ry0 + rh * 0.46, Wp + 6, 2);
  if (o.thatch) {
    ctx.strokeStyle = 'rgba(90,60,20,0.25)'; ctx.lineWidth = 1;
    for (let i = 0; i < Wp + 6; i += 4) { ctx.beginPath(); ctx.moveTo(X - 3 + i, ry0 + 2); ctx.lineTo(X - 3 + i + 1, ry0 + rh * 0.45); ctx.moveTo(X - 3 + i + 2, ry0 + rh * 0.52); ctx.lineTo(X - 3 + i + 1, ry1 - 1); ctx.stroke(); }
  }
  if (o.tiles) {
    ctx.strokeStyle = 'rgba(0,0,0,0.2)'; ctx.lineWidth = 1;
    for (let yy = ry0 + 4; yy < ry1; yy += 4) { ctx.beginPath(); ctx.moveTo(X - 3, yy); ctx.lineTo(X + Wp + 3, yy); ctx.stroke(); }
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 1; ctx.strokeRect(X - 3 + 0.5, ry0 + 0.5, Wp + 5, rh);
  // snow on the roof
  const sa = snowAmt();
  if (sa > 0) { ctx.globalAlpha = sa * 0.9; ctx.fillStyle = '#f4f7fa'; ctx.fillRect(X - 3, ry0, Wp + 6, rh * 0.44); ctx.globalAlpha = 1; }
  return { ry0: ry0 - Y, ry1: ry1 - Y, wy: wy - Y };   // relative to Y
}
function chimney(x, y, w, h, col) {
  ctx.fillStyle = col; ctx.fillRect(x, y - h, w, h);
  ctx.fillStyle = shade(col, -0.3); ctx.fillRect(x + w * 0.6, y - h, w * 0.4, h);
  ctx.fillStyle = shade(col, 0.15); ctx.fillRect(x - 1, y - h - 2, w + 2, 3);
}
function logPile(x, y, n) {
  n = Math.min(n, 9);
  let i = 0;
  for (let row = 0; i < n; row++) for (let c = 0; c < 4 - row && i < n; c++, i++) {
    const lx = x + c * 5 + row * 2.5, ly = y - row * 4.2;
    ctx.fillStyle = '#7a5130'; ctx.fillRect(lx - 9, ly - 2, 9, 4.4);
    ctx.fillStyle = '#d7b07a'; ctx.beginPath(); ctx.arc(lx, ly + 0.2, 2.3, 0, 7); ctx.fill();
    ctx.strokeStyle = '#8a5f37'; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.arc(lx, ly + 0.2, 1.1, 0, 7); ctx.stroke();
  }
}
function stonePile(x, y, n, col) {
  n = Math.min(n, 10);
  for (let i = 0; i < n; i++) {
    const row = i < 4 ? 0 : i < 7 ? 1 : i < 9 ? 2 : 3, c = i < 4 ? i : i < 7 ? i - 4 : i < 9 ? i - 7 : 0;
    const bx = x + c * 5.5 + row * 2.7, by = y - row * 4;
    ctx.fillStyle = shade(col, -0.25); ctx.fillRect(bx, by - 3, 5, 4);
    ctx.fillStyle = col; ctx.fillRect(bx, by - 4, 5, 2.5);
  }
}
function basket(x, y, n, col) {
  ctx.fillStyle = '#8f6a3a'; ctx.beginPath(); ctx.ellipse(x, y, 6, 3, 0, 0, 7); ctx.fill();
  ctx.fillStyle = '#a9824b'; ctx.fillRect(x - 6, y - 5, 12, 5);
  ctx.strokeStyle = '#6e4f2a'; ctx.lineWidth = 0.7; for (let i = -4; i <= 4; i += 2.5) { ctx.beginPath(); ctx.moveTo(x + i, y - 5); ctx.lineTo(x + i, y); ctx.stroke(); }
  const k = Math.min(7, Math.ceil(n / 3));
  ctx.fillStyle = col;
  for (let i = 0; i < k; i++) { ctx.beginPath(); ctx.arc(x - 4 + (i % 4) * 2.7, y - 5.5 - Math.floor(i / 4) * 2, 1.7, 0, 7); ctx.fill(); }
}
function sacks(x, y, n, col) {
  for (let i = 0; i < Math.min(4, n); i++) {
    const sx = x + (i % 2) * 6, sy = y - Math.floor(i / 2) * 4;
    ctx.fillStyle = shade(col, -0.2); ctx.beginPath(); ctx.ellipse(sx, sy, 3.6, 3, 0, 0, 7); ctx.fill();
    ctx.fillStyle = col; ctx.beginPath(); ctx.ellipse(sx - 0.5, sy - 0.8, 2.8, 2.2, 0, 0, 7); ctx.fill();
  }
}
function storePiles(b, X, Y) {
  const s = b.store;
  const q = r => Math.ceil(s[r] / (capOf(b, r) || 1) * 9);
  let x = X;
  if (s.wood) logPile(x + 10, Y, q('wood')); x += 24;
  if (s.stone) stonePile(x, Y + 1, q('stone') + 1, '#b9b7ae'); x += 22;
  if (s.food) basket(x + 6, Y + 1, s.food, RES_COL.food); x += 15;
  for (const r of ['grain', 'flour', 'bread', 'flax', 'cloth']) if (s[r]) { sacks(x + 3, Y + 1, q(r) / 2 + 1, RES_COL[r]); x += 13; }
  if (s.ore) { stonePile(x, Y + 1, q('ore') + 1, RES_COL.ore); x += 20; }
  if (s.coal) { stonePile(x, Y + 1, q('coal') + 1, '#3d3935'); x += 20; }
  if (s.copper) { stonePile(x, Y + 1, q('copper') + 1, RES_COL.copper); x += 20; }
  if (s.iron) { for (let i = 0; i < Math.min(6, q('iron') + 1); i++) { ctx.fillStyle = '#7f95a3'; ctx.fillRect(x + (i % 3) * 6, Y - 2 - Math.floor(i / 3) * 3, 5, 3); ctx.fillStyle = '#c3d3dc'; ctx.fillRect(x + (i % 3) * 6, Y - 2 - Math.floor(i / 3) * 3, 5, 1); } }
}
function fieldRows(X, Y, Wp, Hp, stem, head) {
  const winter = isWinter();
  ctx.fillStyle = winter ? '#6d5a44' : '#7a5532'; ctx.fillRect(X + 2, Y + 20, Wp - 4, Hp - 22);
  for (let r = 0; r < 7; r++) {
    const yy = Y + 25 + r * 10;
    ctx.strokeStyle = '#5e3f22'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(X + 5, yy + 3); ctx.lineTo(X + Wp - 5, yy + 3); ctx.stroke();
    if (winter) continue;
    ctx.strokeStyle = stem; ctx.lineWidth = 3;
    for (let c = X + 6; c < X + Wp - 6; c += 4) { const sw2 = Math.sin(frameT * 2 + c * 0.2 + r) * 0.8; ctx.beginPath(); ctx.moveTo(c, yy + 3); ctx.lineTo(c + sw2, yy - 3); ctx.stroke();
      if (head) { ctx.fillStyle = head; ctx.fillRect(c + sw2 - 1, yy - 5, 2.2, 2.2); } }
  }
  ctx.strokeStyle = '#8a6b45'; ctx.lineWidth = 1.3; ctx.strokeRect(X + 2, Y + 20, Wp - 4, Hp - 22);
}
function moodCol(m) { return m > 0.75 ? '#7cc061' : m > 0.45 ? '#e2c04f' : '#e0573f'; }

// something a Seed House planted, still growing (f: 0 → 1)
function drawSapling(nd, x, y, sa) {
  const f = Math.max(0, Math.min(1, 1 - nd.rg / (nd.g0 || 60))), sway = Math.sin(frameT * 1.4 + nd.v * 9) * 0.6;
  ctx.fillStyle = 'rgba(20,40,10,0.22)'; ctx.beginPath(); ctx.ellipse(x + 2, y + 1, 4 + 5 * f, 2 + 2 * f, 0, 0, 7); ctx.fill();
  if (nd.k === 'bush') {
    const r = 2 + 3.5 * f;
    ctx.fillStyle = mix('#4f8a3a', '#6d6a4a', sa * 0.6); ctx.beginPath(); ctx.arc(x - r * 0.6, y - r, r, 0, 7); ctx.arc(x + r * 0.6, y - r, r, 0, 7); ctx.fill();
    return;
  }
  const big = nd.k === 'oak' ? 1.7 : 1, h = (5 + 13 * f) * big, w = (3 + 7 * f) * big;
  ctx.fillStyle = '#5a3c22'; ctx.fillRect(x - 0.8 - f * big, y - h * 0.55, 1.6 + 2 * f * big, h * 0.55 + 1);
  if (nd.k === 'oak' && f < 0.15) { ctx.strokeStyle = '#8a6a3a'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x - 3, y + 1); ctx.lineTo(x - 3, y - 6); ctx.stroke(); }
  ctx.fillStyle = mix(nd.k === 'oak' ? '#3f7a3a' : '#4f8f3e', '#7d7650', sa * 0.6);
  ctx.beginPath(); ctx.arc(x + sway, y - h * 0.7, w, 0, 7); ctx.fill();
  ctx.fillStyle = sa > 0.5 ? '#f2f5f8' : (nd.k === 'oak' ? '#5a9a48' : '#6aae52'); ctx.beginPath(); ctx.arc(x - w * 0.35 + sway, y - h * 0.8, w * 0.45, 0, 7); ctx.fill();
}
function drawBoat(b) {
  const bo = b.boat, home = bo.st === 'dock', bob = Math.sin(frameT * 2.2 + b.id) * (home ? 0.8 : 1.4);
  xformN++; ctx.save(); ctx.translate(bo.x * T, bo.y * T + bob); ctx.scale(bo.dir, 1);
  ctx.fillStyle = 'rgba(10,40,60,0.25)'; ctx.beginPath(); ctx.ellipse(0, 5, 22, 5, 0, 0, 7); ctx.fill();
  const steamer = !!b.lvl;
  // hull
  ctx.fillStyle = steamer ? '#2f3438' : '#7a4f2c';
  ctx.beginPath(); ctx.moveTo(-19, -4); ctx.lineTo(21, -5); ctx.lineTo(15, 5); ctx.lineTo(-15, 5); ctx.closePath(); ctx.fill();
  ctx.fillStyle = steamer ? '#a8432f' : '#a87a4c'; ctx.fillRect(-18, -5, 38, 2.2);
  ctx.fillStyle = steamer ? '#1f2326' : '#5e3b20'; ctx.fillRect(-15, 2.5, 30, 2.5);
  if (steamer) {
    ctx.fillStyle = '#d8d1bf'; ctx.fillRect(-12, -13, 14, 8); ctx.fillStyle = '#2b2118'; ctx.fillRect(-9, -11, 3, 3); ctx.fillRect(-4, -11, 3, 3);
    ctx.fillStyle = '#a8432f'; ctx.fillRect(5, -19, 5, 14); ctx.fillStyle = '#1f1f22'; ctx.fillRect(4.5, -21, 6, 3);
  } else {
    ctx.strokeStyle = '#4e3520'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(2, -5); ctx.lineTo(2, -32); ctx.stroke();
    if (!home) {
      ctx.fillStyle = '#efe6cf'; ctx.beginPath(); ctx.moveTo(1, -31); ctx.quadraticCurveTo(-8, -18, -15, -7); ctx.lineTo(1, -7); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#e2d6b8'; ctx.beginPath(); ctx.moveTo(3, -29); ctx.lineTo(17, -7); ctx.lineTo(3, -7); ctx.closePath(); ctx.fill();
    } else { ctx.fillStyle = '#d9cdb0'; ctx.fillRect(-12, -8, 14, 3); }
  }
  // the crew
  if (!home || bo.n) for (let i = 0; i < Math.max(1, Math.min(3, bo.n || 0)); i++) {
    const cx = steamer ? 13 - i * 4 : -10 + i * 6 + (i > 0 ? 4 : 0);
    ctx.fillStyle = '#3f6f8f'; ctx.fillRect(cx - 1.6, -9, 3.2, 4); ctx.fillStyle = '#e0b48c'; ctx.beginPath(); ctx.arc(cx, -10.5, 1.8, 0, 7); ctx.fill();
  }
  if (bo.st === 'fish') { ctx.strokeStyle = 'rgba(40,40,40,0.55)'; ctx.lineWidth = 0.8; ctx.setLineDash([2, 2]); ctx.beginPath(); ctx.moveTo(-17, -3); ctx.quadraticCurveTo(-26, 2, -30, 8); ctx.stroke(); ctx.setLineDash([]); }
  ctx.restore(); xformN--;
}
function drawPier(b, ko, wide) {
  const qt = quayTile(b), stn = quayStand(b);
  if (qt) {   // the pier runs out to where the boat ties up
    const mo = mooring(b), qd = quayDir(b, qt), ox = ko[0] * T, oy = ko[1] * T, sx0 = stn.x * T + ox, sy0 = stn.y * T + oy;
    const qx = mo.px * T + ox, qy = mo.py * T + oy;
    const vert = qd[1] !== 0;
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    if (vert) ctx.fillRect(qx - 6, Math.min(sy0, qy) + 3, 14, Math.abs(qy - sy0) + 8); else ctx.fillRect(Math.min(sx0, qx) - 4, qy - 2, Math.abs(qx - sx0) + 8, 12);
    ctx.fillStyle = wide ? '#7d5c3c' : '#8a6440';
    if (vert) ctx.fillRect(qx - 6, Math.min(sy0, qy) - 2, 12, Math.abs(qy - sy0) + 8); else ctx.fillRect(Math.min(sx0, qx) - 4, qy - 6, Math.abs(qx - sx0) + 8, 12);
    ctx.strokeStyle = 'rgba(50,30,15,0.45)'; ctx.lineWidth = 1;
    if (vert) for (let yy = Math.min(sy0, qy) - 2; yy < Math.max(sy0, qy) + 6; yy += 3) { ctx.beginPath(); ctx.moveTo(qx - 6, yy); ctx.lineTo(qx + 6, yy); ctx.stroke(); }
    else for (let xx = Math.min(sx0, qx) - 4; xx < Math.max(sx0, qx) + 4; xx += 3) { ctx.beginPath(); ctx.moveTo(xx, qy - 6); ctx.lineTo(xx, qy + 6); ctx.stroke(); }
    ctx.fillStyle = '#4e3520';
    for (const [px, py] of vert ? [[qx - 7, qy + 5], [qx + 6, qy + 5]] : [[qx - 1, qy + 5], [qx + 1, qy - 7]]) ctx.fillRect(px, py, 2.4, 4);
  }
}
// a merchant ship: two masts of square sails, or once refitted a paddle steamer with a tall funnel
function drawShip(b) {
  const bo = b.boat, home = bo.st === 'dock', bob = Math.sin(frameT * 1.8 + b.id) * (home ? 0.7 : 1.3), steamer = !!b.lvl;
  xformN++; ctx.save(); ctx.translate(bo.x * T, bo.y * T + bob); ctx.scale(bo.dir, 1);
  ctx.fillStyle = 'rgba(10,40,60,0.25)'; ctx.beginPath(); ctx.ellipse(0, 7, 36, 7, 0, 0, 7); ctx.fill();
  // hull, with a raised stern
  ctx.fillStyle = steamer ? '#2c3135' : '#5e3a20';
  ctx.beginPath(); ctx.moveTo(-31, -9); ctx.lineTo(-18, -7); ctx.lineTo(36, -9); ctx.lineTo(27, 7); ctx.lineTo(-26, 7); ctx.closePath(); ctx.fill();
  if (!steamer) { ctx.fillStyle = '#6e4628'; ctx.fillRect(-31, -15, 13, 7); ctx.fillStyle = '#3e2614'; ctx.fillRect(-31, -16, 13, 1.6); }
  ctx.fillStyle = steamer ? '#a8432f' : '#c9a24a'; ctx.fillRect(-30, -8, 64, 2.4);
  ctx.fillStyle = steamer ? '#1c2023' : '#3e2614'; ctx.fillRect(-25, 3.5, 51, 3.5);
  if (!steamer) for (let i = 0; i < 6; i++) { ctx.fillStyle = '#2a1a0e'; ctx.fillRect(-20 + i * 8, -3, 3, 2.5); }
  // cargo on deck
  const goods = [...(bo.cargo || []), ...(bo.hold || [])].filter(c => c && c.n).map(c => c.r);
  if (goods.length) for (let i = 0; i < 4; i++) { ctx.fillStyle = RES_COL[goods[i % goods.length]]; ctx.fillRect(-14 + i * 6 + (i > 1 ? 10 : 0), -13, 5, 4.5); ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.fillRect(-14 + i * 6 + (i > 1 ? 10 : 0), -9, 5, 0.8); }
  if (steamer) {
    // paddle box, deckhouse, funnel, and a foremast
    ctx.fillStyle = '#d8d1bf'; ctx.fillRect(-22, -18, 16, 9); ctx.fillStyle = '#2b2118'; for (let i = 0; i < 3; i++) ctx.fillRect(-20 + i * 5, -16, 3, 3);
    ctx.fillStyle = '#8f3a28'; ctx.beginPath(); ctx.arc(2, -3, 9, Math.PI, 0); ctx.fill();
    ctx.strokeStyle = '#d9b24a'; ctx.lineWidth = 1; for (let k = 0; k < 5; k++) { const a = Math.PI + (k + 0.5) * Math.PI / 5; ctx.beginPath(); ctx.moveTo(2, -3); ctx.lineTo(2 + Math.cos(a) * 8, -3 + Math.sin(a) * 8); ctx.stroke(); }
    ctx.fillStyle = '#a8432f'; ctx.fillRect(9, -30, 6, 22); ctx.fillStyle = '#1f1f22'; ctx.fillRect(8.4, -33, 7.2, 4);
    ctx.strokeStyle = '#3e2614'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(25, -8); ctx.lineTo(25, -38); ctx.stroke();
    if (!home) { ctx.fillStyle = '#efe6cf'; ctx.beginPath(); ctx.moveTo(25, -36); ctx.lineTo(34, -10); ctx.lineTo(25, -10); ctx.closePath(); ctx.fill(); }
  } else {
    for (const [mx, mh] of [[-6, 58], [17, 50]]) {
      ctx.strokeStyle = '#3e2614'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(mx, -8); ctx.lineTo(mx, -mh); ctx.stroke();
      ctx.lineWidth = 1.2;
      for (let k = 0; k < 3; k++) {
        const yy = -mh + 6 + k * 13, ww = 13 - k * 0 + k * 2;
        ctx.strokeStyle = '#3e2614'; ctx.beginPath(); ctx.moveTo(mx - ww, yy); ctx.lineTo(mx + ww, yy); ctx.stroke();
        if (!home) {   // square sails, bellied out by the wind
          ctx.fillStyle = k === 1 ? '#efe6cf' : '#e6dbbf';
          ctx.beginPath(); ctx.moveTo(mx - ww, yy); ctx.lineTo(mx + ww, yy); ctx.lineTo(mx + ww - 1, yy + 11); ctx.quadraticCurveTo(mx + 3, yy + 15, mx - ww + 1, yy + 11); ctx.closePath(); ctx.fill();
        } else { ctx.fillStyle = '#d9cdb0'; ctx.fillRect(mx - ww + 1, yy, ww * 2 - 2, 2.4); }
      }
    }
    ctx.strokeStyle = 'rgba(62,38,20,0.6)'; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(-6, -58); ctx.lineTo(36, -9); ctx.moveTo(-6, -58); ctx.lineTo(-30, -15); ctx.stroke();
    ctx.fillStyle = BT.wharf.shirt; ctx.beginPath(); ctx.moveTo(-6, -58); ctx.lineTo(-6 - 10, -55); ctx.lineTo(-6, -52); ctx.closePath(); ctx.fill();
  }
  // the crew on deck
  if (!home || bo.n) for (let i = 0; i < Math.max(1, Math.min(4, bo.n || 0)); i++) {
    const cx = -24 + i * 13;
    ctx.fillStyle = '#4a3a5a'; ctx.fillRect(cx - 1.6, -13 + (i === 0 && !steamer ? -6 : 0), 3.2, 4); ctx.fillStyle = '#e0b48c'; ctx.beginPath(); ctx.arc(cx, -14.5 + (i === 0 && !steamer ? -6 : 0), 1.8, 0, 7); ctx.fill();
  }
  ctx.restore(); xformN--;
}
function drawBuilding(b) {
  const bt = BT[b.type], ko = kOff(b);
  const X = (b.x + ko[0]) * T, Y = (b.y + ko[1]) * T, Wp = b.w * T, Hp = b.h * T;
  if (b.type === 'engine') return drawEngine(b, X, Y, Wp, Hp);
  if (bt.decor) return b.built ? drawDecor(b, X, Y, Wp, Hp) : drawDecorSite(b, X, Y, Wp, Hp, b.prog / bt.build);
  if (!b.built) return drawSite(b, X, Y, Wp, Hp);
  const busy = workersOf(b).some(p => p.working);
  switch (b.type) {
    case 'campfire': {
      const cx = X + Wp / 2, cy = Y + Hp / 2 + 4;
      ctx.fillStyle = 'rgba(80,60,30,0.25)'; ctx.beginPath(); ctx.ellipse(cx, cy, 26, 18, 0, 0, 7); ctx.fill();
      const fl = 0.85 + Math.sin(frameT * 13) * 0.08 + Math.sin(frameT * 7.3) * 0.07;
      const gr = ctx.createRadialGradient(cx, cy - 3, 2, cx, cy - 3, 46);
      gr.addColorStop(0, 'rgba(255,190,90,0.38)'); gr.addColorStop(1, 'rgba(255,170,70,0)');
      ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(cx, cy - 3, 46, 0, 7); ctx.fill();
      for (let i = 0; i < 9; i++) { const a = i / 9 * Math.PI * 2; ctx.fillStyle = i % 2 ? '#8d8a82' : '#a5a199'; ctx.beginPath(); ctx.ellipse(cx + Math.cos(a) * 9, cy + Math.sin(a) * 6, 3.2, 2.4, 0, 0, 7); ctx.fill(); }
      ctx.strokeStyle = '#5c3b22'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(cx - 6, cy + 2); ctx.lineTo(cx + 6, cy - 3); ctx.moveTo(cx + 6, cy + 2); ctx.lineTo(cx - 6, cy - 3); ctx.stroke();
      ctx.fillStyle = '#e9692c'; ctx.beginPath(); ctx.moveTo(cx - 6, cy); ctx.quadraticCurveTo(cx, cy - 18 * fl, cx + 6, cy); ctx.fill();
      ctx.fillStyle = '#ffc94a'; ctx.beginPath(); ctx.moveTo(cx - 3, cy); ctx.quadraticCurveTo(cx + 1, cy - 11 * fl, cx + 3, cy); ctx.fill();
      if (Math.random() < 0.06) smoke(cx / T, (cy - 14) / T);
      storePiles(b, X - 18, Y + Hp + 4);
      break;
    }
    case 'woodcutter': {
      block(X + 4, Y + 6, Wp - 14, Hp - 6, { wall: '#8a5a33', timber: '#4e321d', roof: '#c49a52', thatch: 1, windows: [4] });
      logPile(X + Wp - 6, Y + Hp - 2, 5);
      ctx.fillStyle = '#6e4a2b'; ctx.beginPath(); ctx.ellipse(X + 2, Y + Hp + 2, 5, 3, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = '#3a2a1c'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(X + 1, Y + Hp); ctx.lineTo(X + 4, Y + Hp - 9); ctx.stroke();
      ctx.fillStyle = '#9aa3a8'; ctx.fillRect(X + 2, Y + Hp - 11, 5, 3);
      break;
    }
    case 'gatherer': {
      block(X + 4, Y + 6, Wp - 10, Hp - 6, { wall: '#a67b4c', timber: '#5a3a1f', roof: '#d3b066', thatch: 1 });
      basket(X + 2, Y + Hp + 2, 12, RES_COL.food);
      basket(X + Wp - 2, Y + Hp + 3, 6, '#5b4ab0');
      break;
    }
    case 'house': drawHome(b, X, Y, Wp, Hp); break;
    case 'fisher': {
      block(X + 2, Y + 8, Wp - 22, Hp - 8, { wall: '#9b7650', timber: '#4e3520', roof: '#5e7f8f', tiles: 1, windows: [6], wallH: 16, lift: 12 });
      // drying rack with fish
      ctx.strokeStyle = '#5a3c22'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(X + Wp - 18, Y + Hp); ctx.lineTo(X + Wp - 18, Y + Hp - 22); ctx.moveTo(X + Wp - 2, Y + Hp); ctx.lineTo(X + Wp - 2, Y + Hp - 22); ctx.moveTo(X + Wp - 20, Y + Hp - 20); ctx.lineTo(X + Wp, Y + Hp - 20); ctx.stroke();
      for (let i = 0; i < 4; i++) { ctx.fillStyle = '#b9c4c9'; ctx.beginPath(); ctx.ellipse(X + Wp - 15 + i * 4, Y + Hp - 15, 1.6, 4, 0, 0, 7); ctx.fill(); }
      // net
      ctx.strokeStyle = 'rgba(60,50,40,0.6)'; ctx.lineWidth = 0.7;
      for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.moveTo(X + 4 + i * 4, Y + Hp + 2); ctx.lineTo(X + 8 + i * 4, Y + Hp + 8); ctx.moveTo(X + 8 + i * 4, Y + Hp + 2); ctx.lineTo(X + 4 + i * 4, Y + Hp + 8); ctx.stroke(); }
      basket(X + Wp - 10, Y + Hp + 4, 9, '#9fb3bd');
      break;
    }
    case 'quarry': {
      ctx.fillStyle = '#76746c'; ctx.beginPath(); ctx.ellipse(X + Wp / 2, Y + Hp / 2 + 4, Wp / 2 - 2, Hp / 2 - 6, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#5f5d57'; ctx.beginPath(); ctx.ellipse(X + Wp / 2, Y + Hp / 2 + 7, Wp / 2 - 10, Hp / 2 - 12, 0, 0, 7); ctx.fill();
      stonePile(X + 6, Y + Hp + 1, 8, '#c4c2b9');
      ctx.strokeStyle = '#6a4626'; ctx.lineWidth = 2.5; ctx.beginPath();
      ctx.moveTo(X + Wp - 18, Y + Hp - 2); ctx.lineTo(X + Wp - 12, Y - 10); ctx.lineTo(X + Wp - 6, Y + Hp - 2);
      ctx.moveTo(X + Wp - 12, Y - 10); ctx.lineTo(X + Wp / 2 - 4, Y + 2); ctx.stroke();
      ctx.strokeStyle = '#3a3026'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(X + Wp / 2 - 4, Y + 2); ctx.lineTo(X + Wp / 2 - 4, Y + 18); ctx.stroke();
      ctx.fillStyle = '#c4c2b9'; ctx.fillRect(X + Wp / 2 - 8, Y + 18, 8, 6);
      break;
    }
    case 'granary': {
      // raised on staddle stones to keep the rats out
      ctx.fillStyle = 'rgba(0,0,0,0.22)'; ctx.fillRect(X + 6, Y + Hp - 7, Wp - 12, 6);
      for (let i = 0; i < 5; i++) { const sx = X + 9 + i * (Wp - 18) / 4; ctx.fillStyle = '#8d877b'; ctx.fillRect(sx - 1.5, Y + Hp - 6, 3, 6); ctx.fillStyle = '#a9a396'; ctx.beginPath(); ctx.ellipse(sx, Y + Hp - 6.5, 4, 1.8, 0, 0, 7); ctx.fill(); }
      block(X + 4, Y + 2, Wp - 8, Hp - 9, { wall: '#c9b48a', timber: '#6a4a2a', roof: '#8a6a3a', thatch: 1, wallH: 18, lift: 18, doorW: 10, windows: [10, Wp - 26] });
      ctx.fillStyle = '#6a4a2a'; for (let i = 0; i < 3; i++) ctx.fillRect(X + Wp / 2 - 6 + i, Y + Hp - 6 + i * 2, 12 - i * 2, 1.6);
      const gs = b.store, q = r => Math.ceil((gs[r] || 0) / 500 * 4);
      let sx = X - 4;
      for (const r of ['food', 'grain', 'flour', 'bread']) if (gs[r]) { if (r === 'food') basket(sx + 6, Y + Hp + 5, gs[r], RES_COL.food); else sacks(sx + 3, Y + Hp + 5, q(r), RES_COL[r]); sx += 14; }
      break;
    }
    case 'harbor': {
      drawPier(b, ko);
      block(X + 2, Y + 6, Wp - 28, Hp - 6, { wall: '#7d5a3c', timber: '#3f2a18', roof: '#3f5f70', tiles: 1, wallH: 18, lift: 14, doorW: 14, windows: [6] });
      // fish barrels by the store
      const nb = Math.ceil((b.store.food || 0) / capOf(b, 'food') * 6);
      for (let i = 0; i < 6; i++) {
        const bx = X + Wp - 20 + (i % 3) * 7, by = Y + Hp - 2 - Math.floor(i / 3) * 7;
        ctx.fillStyle = '#6e4a2a'; ctx.fillRect(bx - 3, by - 6, 6, 7); ctx.fillStyle = '#3a2a1a'; ctx.fillRect(bx - 3, by - 4, 6, 1); ctx.fillRect(bx - 3, by - 1, 6, 1);
        ctx.fillStyle = i < nb ? '#b9c4c9' : '#4a3422'; ctx.beginPath(); ctx.ellipse(bx, by - 6, 3, 1.3, 0, 0, 7); ctx.fill();
      }
      // net on poles
      ctx.strokeStyle = '#5a3c22'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(X + Wp - 24, Y + 14); ctx.lineTo(X + Wp - 24, Y - 4); ctx.moveTo(X + Wp - 4, Y + 14); ctx.lineTo(X + Wp - 4, Y - 4); ctx.stroke();
      ctx.strokeStyle = 'rgba(60,50,40,0.55)'; ctx.lineWidth = 0.6;
      for (let i = 0; i < 6; i++) { ctx.beginPath(); ctx.moveTo(X + Wp - 24 + i * 4, Y - 3); ctx.lineTo(X + Wp - 20 + i * 4, Y + 9); ctx.moveTo(X + Wp - 20 + i * 4, Y - 3); ctx.lineTo(X + Wp - 24 + i * 4, Y + 9); ctx.stroke(); }
      break;
    }
    case 'wharf': {
      drawPier(b, ko, true);
      const ww = Wp - 40;
      block(X + 2, Y + 6, ww, Hp - 6, { wall: '#8a6a4a', timber: '#3f2a18', roof: '#4e3f5e', tiles: 1, wallH: 22, lift: 18, doorW: 18, windows: [8, ww - 16], windows2: [] });
      // goods on the quay: crates in the colors of what the warehouse holds most of
      const top = RES.filter(r => b.store[r]).sort((a, c) => b.store[c] - b.store[a]).slice(0, 3);
      for (let i = 0; i < 6; i++) {
        const r = top[i % Math.max(1, top.length)], cx = X + ww + 6 + (i % 3) * 9, cy = Y + Hp - 2 - Math.floor(i / 3) * 8;
        if (!r || b.store[r] < (i < 3 ? 1 : 60)) continue;
        ctx.fillStyle = '#6e4a2a'; ctx.fillRect(cx, cy - 8, 8, 8); ctx.fillStyle = RES_COL[r]; ctx.fillRect(cx + 1.5, cy - 6.5, 5, 5);
      }
      // the crane: a timber post, a jib, a rope and a swinging crate
      const px = X + Wp - 8, sw = Math.sin(frameT * 1.3 + b.id) * 2;
      ctx.fillStyle = '#4e3520'; ctx.fillRect(px - 2, Y - 22, 4, Hp + 20);
      ctx.strokeStyle = '#4e3520'; ctx.lineWidth = 2.4; ctx.beginPath(); ctx.moveTo(px, Y - 20); ctx.lineTo(px - 30, Y - 26); ctx.moveTo(px, Y - 4); ctx.lineTo(px - 22, Y - 24); ctx.stroke();
      ctx.fillStyle = '#6b5a3a'; ctx.beginPath(); ctx.arc(px, Y - 2, 4, 0, 7); ctx.fill(); ctx.fillStyle = '#d9b24a'; ctx.beginPath(); ctx.arc(px, Y - 2, 1.5, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(40,30,20,0.8)'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(px - 29, Y - 25); ctx.lineTo(px - 29 + sw, Y - 4); ctx.stroke();
      ctx.fillStyle = '#7a5530'; ctx.fillRect(px - 33 + sw, Y - 4, 8, 7); ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.strokeRect(px - 33 + sw + 0.5, Y - 3.5, 7, 6);
      break;
    }
    case 'glasshouse': {
      const on = b.powered && b.workers.length > 0, top = Y - 8, wallY = Y + Hp - 16;
      shadowRect(X + 2, top, Wp - 4, Hp - 2 + 8, 8);
      ctx.fillStyle = '#7a4a34'; ctx.fillRect(X + 2, Y + Hp - 4, Wp - 4, 4);   // brick footing
      // beds seen through the glass
      ctx.fillStyle = '#5a4130'; ctx.fillRect(X + 4, top + 2, Wp - 8, wallY - top - 2);
      for (let r = 0; r < 4; r++) for (let c = 0; c < 10; c++) {
        const px = X + 8 + c * (Wp - 16) / 9, py = top + 7 + r * 8;
        ctx.fillStyle = (r + c) % 3 ? '#6fae4f' : '#8cc35a'; ctx.beginPath(); ctx.arc(px, py, 2.6, 0, 7); ctx.fill();
      }
      for (let c = 0; c < 9; c++) { ctx.fillStyle = c % 2 ? '#7cba55' : '#5e9a45'; ctx.beginPath(); ctx.arc(X + 8 + c * (Wp - 16) / 8, wallY + 9, 3, 0, 7); ctx.fill(); }
      // the glass, warm-lit when the steam is on
      ctx.fillStyle = on && isWinter() ? 'rgba(255,214,150,0.28)' : 'rgba(200,232,236,0.38)'; ctx.fillRect(X + 2, top, Wp - 4, Y + Hp - 4 - top);
      ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.fillRect(X + 2, top, Wp - 4, (wallY - top) * 0.45);
      ctx.strokeStyle = '#e9eee9'; ctx.lineWidth = 1.2;
      ctx.strokeRect(X + 2.5, top + 0.5, Wp - 5, Y + Hp - 4.5 - top);
      ctx.beginPath(); ctx.moveTo(X + 2, wallY); ctx.lineTo(X + Wp - 2, wallY); ctx.moveTo(X + 2, top + (wallY - top) * 0.45); ctx.lineTo(X + Wp - 2, top + (wallY - top) * 0.45); ctx.stroke();
      ctx.lineWidth = 0.8;
      for (let xx = X + 2 + 8; xx < X + Wp - 4; xx += 8) { ctx.beginPath(); ctx.moveTo(xx, top); ctx.lineTo(xx, Y + Hp - 4); ctx.stroke(); }
      // brick boiler end with its steam pipe
      ctx.fillStyle = '#8a4a34'; ctx.fillRect(X + Wp - 14, wallY - 6, 12, 22); ctx.fillStyle = '#6a3626'; ctx.fillRect(X + Wp - 14, wallY - 8, 12, 3);
      chimney(X + Wp - 10, wallY - 8, 4, 12, '#6f6f74');
      if (on && Math.random() < 0.06) steam(b.x + b.w - 0.25, b.y + 0.1);
      break;
    }
    case 'storehouse': {
      block(X + 2, Y + 4, Wp - 4, Hp - 4, { wall: '#7b5532', timber: '#4a311b', roof: '#59656a', tiles: 1, doorW: 16, wallH: 20, lift: 16 });
      storePiles(b, X - 6, Y + Hp + 5);
      break;
    }
    case 'farm': {
      fieldRows(X, Y, Wp, Hp, '#d8b54a', null);
      block(X + 2, Y + 2, 34, 22, { wall: '#9c3d2b', timber: '#5b2216', roof: '#6c5b46', tiles: 1, wallH: 12, lift: 8, doorW: 7 });
      break;
    }
    case 'flax': {
      fieldRows(X, Y, Wp, Hp, '#6f9a4a', '#7f8fd6');
      block(X + 2, Y + 2, 30, 22, { wall: '#c3b08a', timber: '#5b3a22', roof: '#7a6a8a', thatch: 1, wallH: 12, lift: 8, doorW: 7 });
      break;
    }
    case 'mill': {
      const cx = X + Wp / 2, base = Y + Hp - 2;
      shadowRect(cx - 14, base - 44, 28, 44, 20);
      ctx.fillStyle = '#d6ccb4'; ctx.beginPath(); ctx.moveTo(cx - 15, base); ctx.lineTo(cx - 9, base - 40); ctx.lineTo(cx + 9, base - 40); ctx.lineTo(cx + 15, base); ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,0.12)'; ctx.beginPath(); ctx.moveTo(cx + 4, base); ctx.lineTo(cx + 3, base - 40); ctx.lineTo(cx + 9, base - 40); ctx.lineTo(cx + 15, base); ctx.fill();
      ctx.fillStyle = '#3b2717'; ctx.fillRect(cx - 4, base - 12, 8, 12);
      ctx.fillStyle = '#2b2118'; ctx.fillRect(cx - 3, base - 28, 5, 6);
      ctx.fillStyle = '#7a4b2e'; ctx.beginPath(); ctx.moveTo(cx - 12, base - 39); ctx.quadraticCurveTo(cx, base - 56, cx + 12, base - 39); ctx.fill();
      if (snowAmt() > 0) { ctx.globalAlpha = snowAmt(); ctx.fillStyle = '#f4f7fa'; ctx.beginPath(); ctx.moveTo(cx - 9, base - 43); ctx.quadraticCurveTo(cx, base - 56, cx + 9, base - 43); ctx.fill(); ctx.globalAlpha = 1; }
      // sails turn while the miller grinds
      b.ang = (b.ang || 0) + (b.spinT > 0 ? 0.03 : 0.004);
      const hx = cx, hy = base - 40;
      for (let i = 0; i < 4; i++) {
        const a = b.ang + i * Math.PI / 2, ex = hx + Math.cos(a) * 30, ey = hy + Math.sin(a) * 30;
        ctx.strokeStyle = '#5a3a22'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(ex, ey); ctx.stroke();
        const nx = -Math.sin(a) * 6, ny = Math.cos(a) * 6;
        ctx.fillStyle = 'rgba(240,232,212,0.9)'; ctx.beginPath();
        ctx.moveTo(hx + Math.cos(a) * 9, hy + Math.sin(a) * 9); ctx.lineTo(ex, ey); ctx.lineTo(ex + nx, ey + ny); ctx.lineTo(hx + Math.cos(a) * 9 + nx, hy + Math.sin(a) * 9 + ny); ctx.fill();
        ctx.strokeStyle = 'rgba(90,60,30,0.6)'; ctx.lineWidth = 0.6; ctx.stroke();
      }
      ctx.fillStyle = '#3b2717'; ctx.beginPath(); ctx.arc(hx, hy, 2.5, 0, 7); ctx.fill();
      if (b.inv.grain) sacks(X + 2, Y + Hp + 3, Math.ceil(b.inv.grain / 2), RES_COL.grain);
      if (b.out) sacks(X + Wp - 6, Y + Hp + 3, Math.ceil(b.out / 2), RES_COL.flour);
      break;
    }
    case 'bakery': {
      const r = block(X + 3, Y + 6, Wp - 6, Hp - 6, { wall: '#c9b79a', stone: 1, roof: '#8a4a2a', tiles: 1, doorW: 11, windows: [Wp - 18],
        glow: busy ? 'rgba(255,150,60,0.9)' : 'rgba(255,130,50,0.35)' });
      chimney(X + 9, r.ry0 + 10, 7, 14, '#8b4b35');
      if (busy && Math.random() < 0.1) smoke((X + 12) / T, (r.ry0 - 6) / T);
      if (b.out) { for (let i = 0; i < Math.min(4, b.out); i++) { ctx.fillStyle = RES_COL.bread; ctx.beginPath(); ctx.ellipse(X + Wp + 2, Y + Hp - 2 - i * 3.5, 4, 2, 0, 0, 7); ctx.fill(); } }
      if (b.inv.flour) sacks(X - 6, Y + Hp + 2, b.inv.flour, RES_COL.flour);
      break;
    }
    case 'weaver': {
      block(X + 3, Y + 6, Wp - 6, Hp - 6, { wall: '#b8a07a', timber: '#5a3a22', roof: '#5a6a8a', tiles: 1, windows: [5, Wp - 17] });
      ctx.strokeStyle = '#5a3c22'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(X - 2, Y + Hp + 4); ctx.lineTo(X - 2, Y + Hp - 14); ctx.lineTo(X + 16, Y + Hp - 14); ctx.lineTo(X + 16, Y + Hp + 4); ctx.stroke();
      const cols = ['#c9b6e4', '#f0ead8', '#9b86c9'];
      for (let i = 0; i < 3; i++) { ctx.fillStyle = cols[i]; ctx.fillRect(X + i * 6 - 1, Y + Hp - 13, 5, 10 + Math.sin(frameT * 2 + i) * 1); }
      if (b.inv.flax) sacks(X + Wp - 2, Y + Hp + 3, Math.ceil(b.inv.flax / 2), RES_COL.flax);
      break;
    }
    case 'mine': {
      ctx.fillStyle = '#6f6b52'; ctx.beginPath(); ctx.ellipse(X + Wp / 2, Y + Hp - 10, Wp / 2 + 2, Hp / 2 + 4, 0, Math.PI, 0); ctx.fill();
      ctx.fillStyle = '#7d795d'; ctx.beginPath(); ctx.ellipse(X + Wp / 2 - 4, Y + Hp - 14, Wp / 2 - 8, Hp / 2 - 4, 0, Math.PI, 0); ctx.fill();
      ctx.fillStyle = '#6f6b52'; ctx.fillRect(X - 2, Y + Hp - 10, Wp + 4, 8);
      ctx.fillStyle = '#1b1612'; ctx.beginPath(); ctx.moveTo(X + Wp / 2 - 10, Y + Hp - 2); ctx.lineTo(X + Wp / 2 - 10, Y + Hp - 20); ctx.arc(X + Wp / 2, Y + Hp - 20, 10, Math.PI, 0); ctx.lineTo(X + Wp / 2 + 10, Y + Hp - 2); ctx.fill();
      ctx.strokeStyle = '#7a5230'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(X + Wp / 2 - 11, Y + Hp - 2); ctx.lineTo(X + Wp / 2 - 11, Y + Hp - 24); ctx.lineTo(X + Wp / 2 + 11, Y + Hp - 24); ctx.lineTo(X + Wp / 2 + 11, Y + Hp - 2); ctx.stroke();
      ctx.strokeStyle = '#555'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(X + Wp / 2 - 4, Y + Hp - 2); ctx.lineTo(X + Wp / 2 - 6, Y + Hp + 10); ctx.moveTo(X + Wp / 2 + 4, Y + Hp - 2); ctx.lineTo(X + Wp / 2 + 6, Y + Hp + 10); ctx.stroke();
      ctx.fillStyle = '#5a4030'; ctx.fillRect(X + Wp / 2 - 7, Y + Hp + 1, 14, 7);
      ctx.fillStyle = RES_COL[b.res] || '#777'; ctx.beginPath(); ctx.ellipse(X + Wp / 2, Y + Hp + 1, 6, 2.5, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#ffcf6a'; ctx.beginPath(); ctx.arc(X + Wp / 2 + 13, Y + Hp - 18, 2, 0, 7); ctx.fill();
      break;
    }
    case 'forge': {
      const r = block(X + 3, Y + 6, Wp - 6, Hp - 6, { wall: '#8d8a84', stone: 1, roof: '#5a5250', tiles: 1, doorW: 12,
        glow: busy ? 'rgba(255,140,40,0.95)' : 'rgba(255,120,40,0.45)' });
      chimney(X + 8, r.ry0 + 10, 8, 16, '#8b4b35');
      if (Math.random() < 0.08) smoke((X + 12) / T, (r.ry0 - 8) / T, true);
      ctx.fillStyle = '#3c3c40'; ctx.fillRect(X + Wp - 14, Y + Hp - 2, 10, 4); ctx.fillRect(X + Wp - 11, Y + Hp + 2, 4, 3);
      if (b.inv.ore) stonePile(X - 10, Y + Hp + 2, Math.min(6, b.inv.ore), RES_COL.ore);
      if (b.inv.coal) stonePile(X - 10, Y + Hp - 6, Math.min(6, b.inv.coal), '#3d3935');
      for (let i = 0; i < Math.min(3, b.out); i++) { ctx.fillStyle = '#9db3c2'; ctx.fillRect(X + Wp - 2, Y + Hp - 2 - i * 3, 6, 2.5); }
      break;
    }
    case 'boiler': {
      const r = block(X + 2, Y + 8, Wp - 4, Hp - 8, { wall: '#8b857c', stone: 1, roof: '#4f5a5e', tiles: 1, doorW: 12, windows: [6, Wp - 18] });
      const sx = X + Wp - 22;
      ctx.fillStyle = '#9a5a33'; ctx.fillRect(sx, r.ry0 - 44, 11, 52);
      ctx.fillStyle = '#c47b47'; ctx.fillRect(sx + 1, r.ry0 - 44, 4, 52);
      ctx.fillStyle = '#d9a24e'; for (let i = 0; i < 4; i++) ctx.fillRect(sx - 1.5, r.ry0 - 40 + i * 13, 14, 2.5);
      ctx.fillStyle = '#6f3f24'; ctx.fillRect(sx - 2, r.ry0 - 47, 15, 4);
      const bx = X + 8, by = Y + Hp - 10, bw = Wp - 40;
      ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.ellipse(bx + bw / 2 + 3, by + 9, bw / 2 + 4, 4, 0, 0, 7); ctx.fill();
      const gr = ctx.createLinearGradient(0, by - 10, 0, by + 8);
      gr.addColorStop(0, '#f3d27a'); gr.addColorStop(0.45, '#c9963a'); gr.addColorStop(1, '#7a5520');
      ctx.fillStyle = gr; ctx.beginPath(); ctx.roundRect(bx, by - 10, bw, 18, 9); ctx.fill();
      ctx.fillStyle = '#8a6224'; for (let i = 1; i < 4; i++) ctx.fillRect(bx + i * bw / 4 - 1, by - 10, 2, 18);
      ctx.fillStyle = '#5c3f17'; for (let i = 0; i < 9; i++) ctx.fillRect(bx + 4 + i * (bw - 8) / 8, by - 8, 1.2, 1.2);
      const lit = b.burn > 0;
      ctx.fillStyle = '#2a2420'; ctx.fillRect(bx + bw + 2, by - 6, 9, 12);
      ctx.fillStyle = lit ? `rgba(255,${120 + Math.sin(frameT * 20) * 30 | 0},40,0.95)` : 'rgba(80,40,20,0.8)'; ctx.fillRect(bx + bw + 3.5, by - 3, 6, 8);
      const gx = bx + bw / 2, gy = by - 16;
      ctx.fillStyle = '#d9a24e'; ctx.beginPath(); ctx.arc(gx, gy, 6.5, 0, 7); ctx.fill();
      ctx.fillStyle = '#f5ecd8'; ctx.beginPath(); ctx.arc(gx, gy, 5, 0, 7); ctx.fill();
      ctx.strokeStyle = '#c33'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(gx, gy, 4, -Math.PI * 0.25, 0); ctx.stroke();
      const ang = Math.PI * (0.75 + 1.5 * b.pressure / 100);
      ctx.strokeStyle = '#222'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx + Math.cos(ang) * 4.2, gy + Math.sin(ang) * 4.2); ctx.stroke();
      ctx.strokeStyle = '#b98a3c'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(gx, gy + 6.5); ctx.lineTo(gx, by - 10); ctx.stroke();
      if (b.inv.coal) stonePile(X + Wp - 2, Y + Hp + 3, Math.min(6, b.inv.coal), '#3d3935');
      if (b.inv.wood) logPile(X + Wp + 6, Y + Hp + 1, Math.min(5, b.inv.wood));
      if (b.pressure > 5 && Math.random() < 0.05 * b.pressure / 30) smoke((sx + 5.5) / T, (r.ry0 - 50) / T, true);
      break;
    }
    case 'pump': {
      const r = block(X + 14, Y + 8, Wp - 16, Hp - 8, { wall: '#9a6a52', stone: 1, roof: '#4f5a5e', tiles: 1, doorW: 8, wallH: 22, lift: 12, windows: [Wp - 28] });
      // copper stack
      ctx.fillStyle = '#b8703f'; ctx.fillRect(X + Wp - 10, r.ry0 - 26, 7, 30); ctx.fillStyle = '#d9a24e'; ctx.fillRect(X + Wp - 11, r.ry0 - 28, 9, 3);
      // walking beam rocking on an A-frame
      const tilt = b.powered ? Math.sin(frameT * 2.4) * 0.28 : 0.18;
      const px = X + 12, py = Y - 4;
      ctx.strokeStyle = '#4a4540'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(px - 6, Y + Hp - 4); ctx.lineTo(px, py); ctx.lineTo(px + 6, Y + Hp - 4); ctx.stroke();
      const bx1 = px - Math.cos(tilt) * 16, by1 = py - Math.sin(tilt) * 16, bx2 = px + Math.cos(tilt) * 16, by2 = py + Math.sin(tilt) * 16;
      ctx.strokeStyle = '#2f2b28'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(bx1, by1); ctx.lineTo(bx2, by2); ctx.stroke();
      ctx.strokeStyle = '#6b6560'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(bx1, by1); ctx.lineTo(bx1, Y + Hp - 2); ctx.stroke();
      ctx.fillStyle = '#d9a24e'; ctx.beginPath(); ctx.arc(px, py, 2.4, 0, 7); ctx.fill();
      // outflow pipe
      ctx.fillStyle = '#8a6448'; ctx.fillRect(X - 6, Y + Hp - 9, 14, 5); ctx.fillStyle = '#c87a3e'; ctx.fillRect(X - 6, Y + Hp - 9, 14, 1.5);
      if (b.powered && Math.random() < 0.15) steam(X + Wp - 6, r.ry0 - 30);
      break;
    }
    case 'tavern': {
      const r = block(X + 3, Y + 6, Wp - 6, Hp - 6, { wall: '#e2d3b0', timber: '#4a2e1c', roof: '#7d3b2f', tiles: 1, wallH: 22, lift: 16, doorW: 12,
        windows: [6, 22, Wp - 30, Wp - 18], winGlow: b.active ? 'rgba(255,190,90,0.9)' : 'rgba(120,100,80,0.6)', glow: b.active ? 'rgba(255,170,70,0.7)' : null });
      chimney(X + Wp - 24, r.ry0 + 8, 7, 12, '#8f8a83');
      if (b.active && Math.random() < 0.05) smoke((X + Wp - 20) / T, (r.ry0 - 6) / T);
      // hanging sign with a mug
      ctx.strokeStyle = '#3b2717'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(X + 2, Y + Hp - 2); ctx.lineTo(X + 2, Y + Hp - 26); ctx.lineTo(X + 12, Y + Hp - 26); ctx.stroke();
      ctx.fillStyle = '#6b4325'; ctx.fillRect(X + 5, Y + Hp - 24, 10, 9);
      ctx.fillStyle = '#e0b85c'; ctx.fillRect(X + 8, Y + Hp - 22, 4, 5); ctx.fillStyle = '#f5ecd8'; ctx.fillRect(X + 8, Y + Hp - 23, 4, 1.5);
      // barrels
      for (let i = 0; i < 2; i++) { ctx.fillStyle = '#7a5130'; ctx.beginPath(); ctx.ellipse(X + Wp + 2 - i * 8, Y + Hp + 1, 3.5, 4.5, 0, 0, 7); ctx.fill(); ctx.strokeStyle = '#3b2717'; ctx.lineWidth = 0.8; ctx.stroke(); }
      break;
    }
    case 'guild': {
      const r = block(X + 3, Y + 4, Wp - 6, Hp - 4, { wall: '#e4d6b6', timber: '#3a2a1e', roof: '#3f4f63', tiles: 1, wallH: 26, lift: 18, doorW: 12,
        windows: [6, 20, Wp - 32, Wp - 20], windows2: [6, Wp - 20] });
      // guild banners and a crossed-hammers sign
      for (const [bx, col] of [[X + 30, '#2f4a6a'], [X + Wp - 38, '#8a3a2a']]) {
        ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(bx, r.wy + 2); ctx.lineTo(bx + 8, r.wy + 2); ctx.lineTo(bx + 8, r.wy + 18); ctx.lineTo(bx + 4, r.wy + 14 + Math.sin(frameT * 2 + bx) * 0.8); ctx.lineTo(bx, r.wy + 18); ctx.fill();
        ctx.fillStyle = '#d9b24a'; ctx.fillRect(bx, r.wy + 2, 8, 1.5); ctx.beginPath(); ctx.arc(bx + 4, r.wy + 9, 1.8, 0, 7); ctx.fill();
      }
      ctx.strokeStyle = '#3b2717'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(X + 2, Y + Hp - 2); ctx.lineTo(X + 2, Y + Hp - 28); ctx.lineTo(X + 14, Y + Hp - 28); ctx.stroke();
      ctx.fillStyle = '#6b4325'; ctx.fillRect(X + 5, Y + Hp - 26, 11, 10);
      ctx.strokeStyle = '#d9b24a'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(X + 7, Y + Hp - 24); ctx.lineTo(X + 14, Y + Hp - 18); ctx.moveTo(X + 14, Y + Hp - 24); ctx.lineTo(X + 7, Y + Hp - 18); ctx.stroke();
      if (b.workers.length && Math.random() < 0.02) smoke((X + Wp / 2) / T, (r.ry0 - 2) / T);
      break;
    }
    case 'sawmill': {
      const run = b.powered && busy;
      const r = block(X + 2, Y + 8, Wp - 44, Hp - 8, { wall: '#9a7650', timber: '#4a311b', roof: '#5a5250', tiles: 1, wallH: 18, lift: 12, doorW: 10, windows: [5] });
      // copper steam line and a little stack
      ctx.fillStyle = '#b8703f'; ctx.fillRect(X + 10, r.ry0 - 14, 5, 18); ctx.fillStyle = '#d9a24e'; ctx.fillRect(X + 9, r.ry0 - 16, 7, 3);
      if (run && Math.random() < 0.12) steam((X + 12) / T, (r.ry0 - 18) / T);
      // the saw bench with a log and a spinning blade
      const sx = X + Wp - 38, sy = Y + Hp - 6;
      ctx.fillStyle = 'rgba(20,30,10,0.22)'; ctx.fillRect(sx + 3, sy + 2, 36, 5);
      ctx.fillStyle = '#6b4a2c'; ctx.fillRect(sx, sy - 10, 36, 6); ctx.fillRect(sx + 2, sy - 4, 3, 6); ctx.fillRect(sx + 31, sy - 4, 3, 6);
      ctx.fillStyle = '#5a3c22'; ctx.fillRect(sx + 2, sy - 17, 22, 7); ctx.fillStyle = '#d7b07a'; ctx.beginPath(); ctx.ellipse(sx + 2, sy - 13.5, 2, 3.5, 0, 0, 7); ctx.fill();
      b.ang = (b.ang || 0) + (run ? 0.5 : 0);
      const bx = sx + 27, by = sy - 14;
      ctx.fillStyle = '#c3ccd2'; ctx.beginPath();
      for (let i = 0; i < 16; i++) { const a = b.ang + i / 16 * Math.PI * 2, rr = i % 2 ? 7 : 8.6; ctx.lineTo(bx + Math.cos(a) * rr, by + Math.sin(a) * rr); }
      ctx.fill(); ctx.fillStyle = '#7a8a94'; ctx.beginPath(); ctx.arc(bx, by, 2, 0, 7); ctx.fill();
      if (run && Math.random() < 0.3) puff(bx / T, (by + 4) / T, '#e8cf9a', 1);
      // stacked timber
      const n = Math.min(6, Math.ceil(total('timber') / 10));
      for (let i = 0; i < n; i++) { ctx.fillStyle = i % 2 ? '#d9a868' : '#e6b97a'; ctx.fillRect(X + Wp - 40 + (i % 3) * 2, Y + Hp + 4 - i * 3, 22, 2.6); }
      break;
    }
    case 'carter': {
      const r = block(X + 2, Y + 6, Wp - 44, Hp - 6, { wall: '#8a6440', timber: '#4a311b', roof: '#b58f4a', thatch: 1, doorW: 14, windows: [Wp - 62] });
      // paddock fence, hay and a trough
      ctx.strokeStyle = '#6b4a2c'; ctx.lineWidth = 1.6;
      const fx = X + Wp - 40;
      ctx.beginPath(); ctx.moveTo(fx, Y + Hp - 2); ctx.lineTo(X + Wp - 2, Y + Hp - 2); ctx.moveTo(fx, Y + Hp - 8); ctx.lineTo(X + Wp - 2, Y + Hp - 8);
      for (let i = 0; i <= 4; i++) { ctx.moveTo(fx + i * 9.5, Y + Hp); ctx.lineTo(fx + i * 9.5, Y + Hp - 11); } ctx.stroke();
      ctx.fillStyle = '#d8b65a'; ctx.beginPath(); ctx.roundRect(fx + 3, Y + 18, 13, 9, 3); ctx.fill(); ctx.fillStyle = '#c39e45'; ctx.beginPath(); ctx.roundRect(fx + 18, Y + 21, 11, 8, 3); ctx.fill();
      ctx.fillStyle = '#5a3c22'; ctx.fillRect(X + Wp - 12, Y + 26, 9, 5); ctx.fillStyle = '#7ab0c0'; ctx.fillRect(X + Wp - 11, Y + 26.5, 7, 1.5);
      if (b.lvl) { ctx.fillStyle = '#c47b47'; ctx.fillRect(X + 6, r.ry0 - 12, 5, 16); ctx.fillStyle = '#d9a24e'; ctx.fillRect(X + 5, r.ry0 - 14, 7, 3); if (Math.random() < 0.03) steam((X + 8) / T, (r.ry0 - 16) / T); }
      const home = workersOf(b).filter(q => dist(q.x, q.y, bcx(b), b.y + b.h + 0.6) < 1.6).length;
      if (!home) { ctx.fillStyle = '#7a5434'; ctx.fillRect(fx + 6, Y + Hp + 4, 20, 5); ctx.fillStyle = '#3b2a1c'; ctx.beginPath(); ctx.arc(fx + 16, Y + Hp + 10, 4, 0, 7); ctx.fill(); }
      break;
    }
    case 'crusher': {
      const run = b.powered && busy;
      const r = block(X + 2, Y + 8, Wp - 24, Hp - 8, { wall: '#8d8a84', stone: 1, roof: '#4f5a5e', tiles: 1, doorW: 9, wallH: 20, lift: 12 });
      chimney(X + 6, r.ry0 + 8, 7, 22, '#8b4b35');
      if (run && Math.random() < 0.1) smoke((X + 9.5) / T, (r.ry0 - 16) / T, true);
      // stamp frame with a steam hammer that drops on the stone
      const sx = X + Wp - 20, top = Y - 10;
      ctx.strokeStyle = '#3c3a38'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(sx, Y + Hp - 2); ctx.lineTo(sx, top); ctx.lineTo(sx + 16, top); ctx.lineTo(sx + 16, Y + Hp - 2); ctx.stroke();
      const hy = run ? Math.abs(Math.sin(frameT * 5)) * 14 : 10;
      ctx.fillStyle = '#5a5654'; ctx.fillRect(sx + 3, top + 3 + (14 - hy), 10, 12);
      ctx.fillStyle = '#d9a24e'; ctx.fillRect(sx + 7, top, 2, 3 + 14 - hy);
      ctx.fillStyle = '#6f6a62'; ctx.fillRect(sx + 1, Y + Hp - 6, 14, 5);
      if (run && hy < 2 && Math.random() < 0.6) puff((sx + 8) / T, (Y + Hp - 6) / T, '#bdb8ad', 2);
      if (b.out) stonePile(X + Wp + 4, Y + Hp + 4, Math.min(8, b.out), '#8f8a80');
      if (b.inv.stone) stonePile(X - 8, Y + Hp + 3, Math.min(6, b.inv.stone), '#c4c2b9');
      break;
    }
    case 'dredge': {
      const run = b.powered && b.workers.length && (b.inv.gravel || 0) >= 2 && !b.none;
      // a floating pipe on pontoons runs out to the tile being filled
      if (!b.aim && !b.none) { const t = dredgeTarget(b); b.aim = t ? { x: t[0] + 0.5, y: t[1] + 0.5 } : null; }
      const sx = X + Wp / 2, sy = Y + Hp - 4;
      if (b.aim) {
        const ex = b.aim.x * T, ey = b.aim.y * T, len = Math.hypot(ex - sx, ey - sy);
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(sx + 2, sy + 3); ctx.lineTo(ex + 2, ey + 3); ctx.stroke();
        ctx.strokeStyle = '#7a5a40'; ctx.lineWidth = 4.5; ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke();
        ctx.strokeStyle = '#c87a3e'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(sx, sy - 1.2); ctx.lineTo(ex, ey - 1.2); ctx.stroke();
        for (let i = 1; i < len / 22; i++) { const f = i * 22 / len; ctx.fillStyle = '#5a3c22'; ctx.fillRect(sx + (ex - sx) * f - 3.5, sy + (ey - sy) * f - 2.5, 7, 5); }
        if (run && Math.random() < 0.6) particles.push({ x: b.aim.x + (Math.random() - 0.5) * 0.3, y: b.aim.y, vx: (Math.random() - 0.5) * 1.4, vy: -1.2 - Math.random(), g: 5, life: 0.6, max: 0.6, s: 0.06, c: Math.random() < 0.6 ? '#d9c48f' : '#9cc9d4' });
      }
      const r = block(X + 3, Y + 8, Wp - 6, Hp - 8, { wall: '#7d6a58', timber: '#3a2a1e', roof: '#3f5560', tiles: 1, wallH: 18, lift: 12, doorW: 10, windows: [6, Wp - 18] });
      ctx.fillStyle = '#9a5a33'; ctx.fillRect(X + Wp / 2 - 4, r.ry0 - 24, 8, 30); ctx.fillStyle = '#d9a24e'; ctx.fillRect(X + Wp / 2 - 5, r.ry0 - 26, 10, 3);
      // the pump's flywheel turns while it works
      b.ang = (b.ang || 0) + (run ? 0.12 : 0);
      drawGear(X + Wp - 12, r.wy + 6, 6, 8, b.ang, '#d9b24a');
      if (run && Math.random() < 0.15) steam((X + Wp / 2) / T, (r.ry0 - 28) / T);
      if (b.inv.gravel) stonePile(X - 4, Y + Hp + 4, Math.min(8, Math.ceil(b.inv.gravel / 2)), '#8f8a80');
      break;
    }
    case 'seedhouse': {
      // potting shed on the left, a brass-framed glasshouse on the right, seed sacks and a crop sign
      block(X + 2, Y + 8, 26, Hp - 8, { wall: '#8a6a48', timber: '#4e321d', roof: '#7a5a3a', tiles: 1, wallH: 16, lift: 10, doorW: 8 });
      const gx = X + 30, gw = Wp - 32, gy = Y + 6, gh = Hp - 6;
      shadowRect(gx, gy - 8, gw, gh + 8, 8);
      ctx.fillStyle = '#9a6a4a'; ctx.fillRect(gx, gy + gh - 6, gw, 6);   // brick plinth
      ctx.fillStyle = 'rgba(190,225,215,0.55)'; ctx.fillRect(gx + 1, gy + 2, gw - 2, gh - 8);
      ctx.beginPath(); ctx.moveTo(gx - 1, gy + 3); ctx.quadraticCurveTo(gx + gw / 2, gy - 14, gx + gw + 1, gy + 3); ctx.fill();
      // seedlings behind the glass
      for (let i = 0; i < 6; i++) { const px = gx + 5 + i * (gw - 10) / 5, ph = 5 + ((i * 7) % 4); ctx.fillStyle = '#4f8f3e'; ctx.beginPath(); ctx.arc(px, gy + gh - 9 - ph, 3.2, 0, 7); ctx.fill(); ctx.fillStyle = '#6aae52'; ctx.beginPath(); ctx.arc(px - 1, gy + gh - 10 - ph, 1.8, 0, 7); ctx.fill(); }
      ctx.strokeStyle = '#c9a24e'; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(gx - 1, gy + 3); ctx.quadraticCurveTo(gx + gw / 2, gy - 14, gx + gw + 1, gy + 3); ctx.stroke();
      for (let i = 0; i <= 4; i++) { const px = gx + i * gw / 4; ctx.beginPath(); ctx.moveTo(px, gy + gh - 6); ctx.lineTo(px, gy + 3 - (i > 0 && i < 4 ? 7 * Math.sin(i / 4 * Math.PI) : 0)); ctx.stroke(); }
      ctx.beginPath(); ctx.moveTo(gx, gy + gh * 0.45); ctx.lineTo(gx + gw, gy + gh * 0.45); ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(gx + 3, gy + 4, 3, gh - 14);
      // seed sacks by the door, and a little sign showing the crop
      if ((b.inv.grain || 0) > 0) for (let i = 0; i < Math.min(3, Math.ceil(b.inv.grain / 2)); i++) { ctx.fillStyle = '#c9b27a'; ctx.beginPath(); ctx.ellipse(X + 2 + i * 6, Y + Hp + 3, 3.2, 4, 0, 0, 7); ctx.fill(); ctx.fillStyle = RES_COL.grain; ctx.fillRect(X + i * 6, Y + Hp - 1, 4, 1.5); }
      const sc = { copse: '#2f6a33', thicket: '#d4483c', oaks: '#6a4a2a', meadow: '#e9c95a' }[cropOf(b)];
      ctx.fillStyle = '#5a3c22'; ctx.fillRect(X + Wp - 3, Y + Hp - 6, 1.5, 10);
      ctx.fillStyle = sc; ctx.fillRect(X + Wp - 8, Y + Hp - 9, 10, 6); ctx.strokeStyle = '#3a2a1c'; ctx.lineWidth = 0.8; ctx.strokeRect(X + Wp - 8, Y + Hp - 9, 10, 6);
      break;
    }
    case 'gearworks': {
      const run = b.powered && busy;
      const r = block(X + 3, Y + 6, Wp - 6, Hp - 6, { wall: '#a8584a', stone: 1, roof: '#4f5a5e', tiles: 1, wallH: 22, doorW: 10, doorX: 4, windows: [Wp - 18] });
      chimney(X + Wp - 18, r.ry0 + 8, 7, 14, '#8b4b35');
      if (run && Math.random() < 0.08) smoke((X + Wp - 14.5) / T, (r.ry0 - 8) / T, true);
      b.ang = (b.ang || 0) + (run ? 0.05 : 0);
      drawGear(X + Wp / 2 + 2, r.wy + 8, 9, 10, b.ang, '#d9b24a');
      drawGear(X + Wp / 2 + 15, r.wy + 13, 5.5, 7, -b.ang * 1.6 + 0.2, '#c08a3a');
      if (b.inv.iron) for (let i = 0; i < Math.min(4, b.inv.iron); i++) { ctx.fillStyle = '#7f95a3'; ctx.fillRect(X - 8, Y + Hp - 2 - i * 3, 6, 2.5); }
      if (b.inv.copper) stonePile(X - 10, Y + Hp + 6, Math.min(4, b.inv.copper), RES_COL.copper);
      if (b.out) for (let i = 0; i < Math.min(4, b.out); i++) drawGear(X + Wp + 3, Y + Hp - 2 - i * 4, 2.6, 6, i, '#d9b24a');
      break;
    }
    case 'clock': {
      const cx = X + Wp / 2, base = Y + Hp - 2, tw = 34, top = base - 78;
      shadowRect(cx - tw / 2, top, tw, base - top, 26);
      ctx.fillStyle = '#b9b2a2'; ctx.fillRect(cx - tw / 2, top, tw, base - top);
      ctx.fillStyle = 'rgba(0,0,0,0.13)'; ctx.fillRect(cx + 4, top, tw / 2 - 4, base - top);
      ctx.strokeStyle = 'rgba(0,0,0,0.16)'; ctx.lineWidth = 1;
      for (let yy = top + 6; yy < base; yy += 7) { ctx.beginPath(); ctx.moveTo(cx - tw / 2, yy); ctx.lineTo(cx + tw / 2, yy); ctx.stroke(); }
      ctx.fillStyle = '#3b2717'; ctx.beginPath(); ctx.moveTo(cx - 5, base); ctx.lineTo(cx - 5, base - 11); ctx.arc(cx, base - 11, 5, Math.PI, 0); ctx.lineTo(cx + 5, base); ctx.fill();
      // belfry
      ctx.fillStyle = '#2b2118'; for (const ox of [-9, 3]) { ctx.beginPath(); ctx.moveTo(cx + ox, top + 16); ctx.lineTo(cx + ox, top + 8); ctx.arc(cx + ox + 3, top + 8, 3, Math.PI, 0); ctx.lineTo(cx + ox + 6, top + 16); ctx.fill(); }
      // clock face: hands sweep with the in-game day
      const fy = top + 32;
      ctx.fillStyle = '#d9b24a'; ctx.beginPath(); ctx.arc(cx, fy, 11.5, 0, 7); ctx.fill();
      ctx.fillStyle = b.active && isWinter() ? '#fff3cf' : '#f5ecd8'; ctx.beginPath(); ctx.arc(cx, fy, 10, 0, 7); ctx.fill();
      ctx.fillStyle = '#3a2f25'; for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; ctx.fillRect(cx + Math.cos(a) * 8 - 0.6, fy + Math.sin(a) * 8 - 0.6, 1.2, 1.2); }
      const tt = b.active ? S.t : 0, ha = tt / 60 * Math.PI * 2 - Math.PI / 2, ma = tt / 5 * Math.PI * 2 - Math.PI / 2;
      ctx.strokeStyle = '#2a2320'; ctx.lineCap = 'round';
      ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(cx, fy); ctx.lineTo(cx + Math.cos(ha) * 5, fy + Math.sin(ha) * 5); ctx.stroke();
      ctx.lineWidth = 1.1; ctx.beginPath(); ctx.moveTo(cx, fy); ctx.lineTo(cx + Math.cos(ma) * 7.5, fy + Math.sin(ma) * 7.5); ctx.stroke(); ctx.lineCap = 'butt';
      // slate spire with a copper finial
      ctx.fillStyle = '#4a5560'; ctx.beginPath(); ctx.moveTo(cx - tw / 2 - 4, top + 1); ctx.lineTo(cx, top - 34); ctx.lineTo(cx + tw / 2 + 4, top + 1); ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,0.2)'; ctx.beginPath(); ctx.moveTo(cx, top - 34); ctx.lineTo(cx + tw / 2 + 4, top + 1); ctx.lineTo(cx + 3, top + 1); ctx.fill();
      const sa = snowAmt(); if (sa > 0) { ctx.globalAlpha = sa * 0.85; ctx.fillStyle = '#f4f7fa'; ctx.beginPath(); ctx.moveTo(cx - 8, top - 18); ctx.lineTo(cx, top - 34); ctx.lineTo(cx + 8, top - 18); ctx.fill(); ctx.globalAlpha = 1; }
      ctx.fillStyle = '#5fb08e'; ctx.fillRect(cx - 1, top - 42, 2, 9); ctx.beginPath(); ctx.arc(cx, top - 43, 2, 0, 7); ctx.fill();
      break;
    }
    case 'exchange': {
      // a stone counting house: columns, a gilded sign, crates waiting on the step
      const r = block(X + 2, Y + 6, Wp - 4, Hp - 6, { wall: '#d6ccb6', stone: 1, roof: '#3f5a52', tiles: 1, wallH: 22, lift: 16, doorW: 12, windows: [8, Wp - 20], glow: b.workers.length ? 'rgba(255,200,110,0.6)' : null });
      ctx.fillStyle = '#f0e8d6'; for (const px of [X + 6, X + Wp / 2 - 12, X + Wp / 2 + 9, X + Wp - 10]) ctx.fillRect(px, r.wy + 2, 3, Y + Hp - r.wy - 2);
      ctx.fillStyle = '#2a3a34'; ctx.fillRect(X + Wp / 2 - 16, r.wy - 7, 32, 7); ctx.fillStyle = '#e8c25a'; ctx.font = 'bold 5px serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('Trade Hall', X + Wp / 2, r.wy - 3.3);
      ctx.fillStyle = '#e8c25a'; ctx.beginPath(); ctx.arc(X + Wp / 2, r.ry0 + 6, 4, 0, 7); ctx.fill(); ctx.fillStyle = '#b8913a'; ctx.beginPath(); ctx.arc(X + Wp / 2, r.ry0 + 6, 2.4, 0, 7); ctx.fill();
      const rs = RES.filter(q => S.limits && S.limits[q]).slice(0, 4);
      rs.forEach((q, i) => { ctx.fillStyle = RES_COL[q]; ctx.fillRect(X - 6 + (i % 2) * 7, Y + Hp - 6 - Math.floor(i / 2) * 6, 6, 5.5); ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 0.6; ctx.strokeRect(X - 6 + (i % 2) * 7, Y + Hp - 6 - Math.floor(i / 2) * 6, 6, 5.5); });
      break;
    }
    case 'papermill': {
      block(X + 2, Y + 6, Wp - 34, Hp - 6, { wall: '#a8a294', timber: '#4e3a26', roof: '#6a7078', tiles: 1, wallH: 18, lift: 14, windows: [5] });
      // drying racks of white sheets
      const rx = X + Wp - 30;
      ctx.strokeStyle = '#5a3c22'; ctx.lineWidth = 1.4; for (const px of [rx, rx + 26]) { ctx.beginPath(); ctx.moveTo(px, Y + Hp); ctx.lineTo(px, Y + Hp - 26); ctx.stroke(); }
      for (let row = 0; row < 3; row++) { const ly = Y + Hp - 24 + row * 8; ctx.strokeStyle = 'rgba(60,40,20,0.6)'; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(rx, ly); ctx.lineTo(rx + 26, ly); ctx.stroke();
        for (let k = 0; k < 4; k++) { const sw = busy ? Math.sin(frameT * 2 + k + row) * 0.6 : 0; ctx.fillStyle = k % 2 ? '#f4efe2' : '#e8e1cf'; ctx.fillRect(rx + 2 + k * 6 + sw, ly, 5, 6); } }
      if (b.inv.wood) logPile(X - 6, Y + Hp + 1, Math.min(5, b.inv.wood));
      break;
    }
    case 'apiary': {
      // a little bee garden: a bench of straw skeps among flowers, bees about in season
      ctx.fillStyle = 'rgba(20,30,10,0.18)'; ctx.fillRect(X + 2, Y + Hp - 6, Wp - 2, 7);
      const fr = mulberry32(b.id * 13);
      for (let i = 0; i < 14; i++) { ctx.fillStyle = ['#e0567a', '#f0c040', '#9a6ad0', '#f4f1ea'][(fr() * 4) | 0]; ctx.beginPath(); ctx.arc(X + 3 + fr() * (Wp - 6), Y + 8 + fr() * (Hp - 14), 1.5, 0, 7); ctx.fill(); }
      ctx.fillStyle = '#6a4a2a'; ctx.fillRect(X + 6, Y + Hp - 12, Wp - 12, 3); ctx.fillRect(X + 8, Y + Hp - 9, 2, 7); ctx.fillRect(X + Wp - 10, Y + Hp - 9, 2, 7);
      for (const sx of [X + 14, X + 32, X + 50]) { ctx.fillStyle = '#d9b05a'; ctx.beginPath(); ctx.ellipse(sx, Y + Hp - 17, 7, 9, 0, Math.PI, 0); ctx.fill(); ctx.fillRect(sx - 7, Y + Hp - 17, 14, 5);
        ctx.strokeStyle = 'rgba(120,80,20,0.6)'; ctx.lineWidth = 0.8; for (let k = 0; k < 4; k++) { ctx.beginPath(); ctx.moveTo(sx - 7 + k, Y + Hp - 13 - k * 3.4); ctx.lineTo(sx + 7 - k, Y + Hp - 13 - k * 3.4); ctx.stroke(); }
        ctx.fillStyle = '#3a2a1a'; ctx.beginPath(); ctx.arc(sx, Y + Hp - 13.5, 1.6, Math.PI, 0); ctx.fill(); }
      if (busy && !isWinter()) { ctx.fillStyle = '#2a2018'; for (let i = 0; i < 6; i++) { const a = frameT * (1.5 + i * 0.3) + i * 2; ctx.fillRect(X + Wp / 2 + Math.cos(a) * (14 + i * 3) - 0.6, Y + Hp - 26 + Math.sin(a * 1.7) * 6 - 0.6, 1.3, 1.3); } }
      if (snowAmt() > 0) { ctx.globalAlpha = snowAmt() * 0.85; ctx.fillStyle = '#f4f7fa'; for (const sx of [X + 14, X + 32, X + 50]) { ctx.beginPath(); ctx.ellipse(sx, Y + Hp - 24, 5, 2.4, 0, 0, 7); ctx.fill(); } ctx.globalAlpha = 1; }
      break;
    }
    case 'postoffice': {
      const r = block(X + 3, Y + 6, Wp - 6, Hp - 6, { wall: '#a8503a', stone: 1, roof: '#3f4a5a', tiles: 1, wallH: 20, lift: 14, windows: [5, Wp - 17], doorCol: '#2a3a5a' });
      ctx.fillStyle = '#c8302a'; ctx.fillRect(X + Wp - 3, Y + Hp - 12, 5, 11); ctx.beginPath(); ctx.arc(X + Wp - 0.5, Y + Hp - 12, 2.5, Math.PI, 0); ctx.fill();   // pillar box
      ctx.fillStyle = '#1a1410'; ctx.fillRect(X + Wp - 2.5, Y + Hp - 10, 4, 0.8);
      ctx.fillStyle = '#e8c25a'; ctx.fillRect(X + Wp / 2 - 9, r.wy - 6, 18, 5); ctx.fillStyle = '#3a2418'; ctx.font = 'bold 4px serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('POST', X + Wp / 2, r.wy - 3.4);
      break;
    }
    case 'firehall': {
      const r = block(X + 2, Y + 6, Wp - 22, Hp - 6, { wall: '#9a3a2c', stone: 1, roof: '#4a3a34', tiles: 1, wallH: 24, lift: 16, door: false });
      for (const dx of [X + 6, X + 30]) { ctx.fillStyle = '#6a1e16'; ctx.beginPath(); ctx.moveTo(dx, Y + Hp); ctx.lineTo(dx, Y + Hp - 14); ctx.arc(dx + 9, Y + Hp - 14, 9, Math.PI, 0); ctx.lineTo(dx + 18, Y + Hp); ctx.fill();
        ctx.strokeStyle = '#e8c25a'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.arc(dx + 9, Y + Hp - 14, 9, Math.PI, 0); ctx.stroke(); }
      // bell tower
      const tx = X + Wp - 18; ctx.fillStyle = '#8a3428'; ctx.fillRect(tx, Y - 18, 14, Hp + 18); ctx.fillStyle = '#2a1a14'; ctx.fillRect(tx + 3, Y - 12, 8, 9);
      ctx.fillStyle = '#d9b24a'; ctx.beginPath(); ctx.arc(tx + 7, Y - 7, 3, Math.PI, 0); ctx.fill(); ctx.fillStyle = '#4a3a34'; ctx.beginPath(); ctx.moveTo(tx - 2, Y - 18); ctx.lineTo(tx + 7, Y - 28); ctx.lineTo(tx + 16, Y - 18); ctx.fill();
      // the brass steam pumper out front
      const px = X + 10, py = Y + Hp + 6; ctx.fillStyle = '#7a1e16'; ctx.fillRect(px, py - 7, 22, 5); const gr = ctx.createLinearGradient(0, py - 16, 0, py - 6); gr.addColorStop(0, '#f3d27a'); gr.addColorStop(1, '#8a6224');
      ctx.fillStyle = gr; ctx.beginPath(); ctx.roundRect(px + 12, py - 17, 9, 11, 3); ctx.fill(); ctx.fillStyle = '#3b2a1c'; for (const wx of [px + 4, px + 18]) { ctx.beginPath(); ctx.arc(wx, py - 2, 3, 0, 7); ctx.fill(); }
      break;
    }
    case 'bank': {
      // a temple of money: steps, six columns, a pediment with a gilded clock
      ctx.fillStyle = 'rgba(20,30,10,0.2)'; ctx.fillRect(X + 6, Y - 4, Wp, Hp + 6);
      ctx.fillStyle = '#c9bfa9'; ctx.fillRect(X, Y + Hp - 6, Wp, 6); ctx.fillStyle = '#d8cfba'; ctx.fillRect(X + 3, Y + Hp - 9, Wp - 6, 3);
      ctx.fillStyle = '#e8e0cc'; ctx.fillRect(X + 5, Y - 14, Wp - 10, Hp + 5);
      ctx.fillStyle = 'rgba(0,0,0,0.12)'; for (let i = 0; i < 6; i++) ctx.fillRect(X + 8 + i * (Wp - 18) / 5 + 3.5, Y - 10, 2, Hp - 1);
      ctx.fillStyle = '#f6f0e0'; for (let i = 0; i < 6; i++) ctx.fillRect(X + 8 + i * (Wp - 18) / 5, Y - 10, 4, Hp - 1);
      ctx.fillStyle = '#2a2018'; ctx.fillRect(X + Wp / 2 - 6, Y + Hp - 22, 12, 13);
      ctx.fillStyle = '#ddd4bf'; ctx.beginPath(); ctx.moveTo(X + 2, Y - 13); ctx.lineTo(X + Wp / 2, Y - 30); ctx.lineTo(X + Wp - 2, Y - 13); ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = '#e8c25a'; ctx.beginPath(); ctx.arc(X + Wp / 2, Y - 19, 5, 0, 7); ctx.fill(); ctx.fillStyle = '#f5ecd8'; ctx.beginPath(); ctx.arc(X + Wp / 2, Y - 19, 3.6, 0, 7); ctx.fill();
      ctx.strokeStyle = '#2a2320'; ctx.lineWidth = 0.7; ctx.beginPath(); ctx.moveTo(X + Wp / 2, Y - 19); ctx.lineTo(X + Wp / 2 + Math.cos(S.t / 5) * 2.8, Y - 19 + Math.sin(S.t / 5) * 2.8); ctx.stroke();
      if (snowAmt() > 0) { ctx.globalAlpha = snowAmt() * 0.85; ctx.fillStyle = '#f4f7fa'; ctx.beginPath(); ctx.moveTo(X + 4, Y - 14); ctx.lineTo(X + Wp / 2, Y - 29); ctx.lineTo(X + Wp - 4, Y - 14); ctx.lineTo(X + Wp / 2, Y - 25); ctx.fill(); ctx.globalAlpha = 1; }
      break;
    }
    case 'carousel': {
      const run = b.active, cx = X + Wp / 2, cy = Y + Hp - 12, a0 = run ? frameT * 0.9 : 0;
      ctx.fillStyle = 'rgba(20,30,10,0.25)'; ctx.beginPath(); ctx.ellipse(cx + 3, cy + 6, 30, 9, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#7a4a2a'; ctx.beginPath(); ctx.ellipse(cx, cy + 3, 29, 8, 0, 0, 7); ctx.fill(); ctx.fillStyle = '#c9a25a'; ctx.beginPath(); ctx.ellipse(cx, cy, 29, 8, 0, 0, 7); ctx.fill();
      const horse = (k, back) => { const a = a0 + k * Math.PI / 3, sn = Math.sin(a); if ((sn < 0) !== back) return; const hx = cx + Math.cos(a) * 22, hy = cy + sn * 6, bob = run ? Math.sin(frameT * 3 + k) * 2.5 : 0;
        ctx.strokeStyle = '#d9b24a'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(hx, cy - 30); ctx.stroke();
        ctx.fillStyle = ['#f4efe4', '#c8453a', '#3f6f8f', '#f4efe4', '#d8a23a', '#5c8a4a'][k]; ctx.beginPath(); ctx.ellipse(hx, hy - 12 + bob, 5, 3, 0, 0, 7); ctx.fill();
        ctx.fillRect(hx + 3, hy - 18 + bob, 2.5, 6); ctx.fillStyle = '#3a2a1c'; ctx.fillRect(hx - 3, hy - 10 + bob, 1, 5); ctx.fillRect(hx + 2, hy - 10 + bob, 1, 5); };
      for (let k = 0; k < 6; k++) horse(k, true);
      ctx.fillStyle = '#8a6224'; ctx.fillRect(cx - 4, cy - 32, 8, 32); ctx.fillStyle = '#d9b24a'; ctx.fillRect(cx - 5, cy - 18, 10, 3);
      for (let k = 0; k < 6; k++) horse(k, false);
      // striped canopy
      for (let i = 0; i < 12; i++) { const a1 = a0 * 0.999 + i * Math.PI / 6, a2 = a1 + Math.PI / 6; ctx.fillStyle = i % 2 ? '#f4efe4' : '#c8453a';
        ctx.beginPath(); ctx.moveTo(cx, cy - 52); ctx.lineTo(cx + Math.cos(a1) * 31, cy - 32 + Math.sin(a1) * 8); ctx.lineTo(cx + Math.cos(a2) * 31, cy - 32 + Math.sin(a2) * 8); ctx.fill(); }
      ctx.fillStyle = '#d9b24a'; ctx.beginPath(); ctx.ellipse(cx, cy - 32, 31, 8, 0, 0, Math.PI); ctx.lineTo(cx - 31, cy - 30); ctx.fill(); ctx.fillRect(cx - 1, cy - 60, 2, 8); ctx.beginPath(); ctx.arc(cx, cy - 61, 2.5, 0, 7); ctx.fill();
      if (run && Math.random() < 0.06) steam((cx + 4) / T, (cy - 54) / T);
      break;
    }
    case 'swings': {
      const run = b.active, cx = X + Wp / 2, top = Y + Hp - 46;
      ctx.fillStyle = 'rgba(20,30,10,0.22)'; ctx.fillRect(X + 6, Y + Hp - 4, Wp - 6, 6);
      ctx.strokeStyle = '#4a4e52'; ctx.lineWidth = 2.4; ctx.beginPath(); ctx.moveTo(X + 4, Y + Hp); ctx.lineTo(cx - 4, top); ctx.lineTo(cx + 4, top); ctx.lineTo(X + Wp - 4, Y + Hp); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx - 4, top); ctx.lineTo(cx - 4, Y + Hp); ctx.moveTo(cx + 4, top); ctx.lineTo(cx + 4, Y + Hp); ctx.stroke();
      [[-1, '#c8453a'], [1, '#3f6f8f']].forEach(([d, col], k) => { const an = run ? Math.sin(frameT * 1.6 + k * Math.PI) * 0.9 : 0, L = 30, gx = cx + d * 2 + Math.sin(an) * L, gy = top + Math.cos(an) * L;
        ctx.strokeStyle = '#8a8e92'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(cx + d * 2, top); ctx.lineTo(gx, gy); ctx.stroke();
        ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(gx - 9, gy - 3); ctx.quadraticCurveTo(gx, gy + 6, gx + 9, gy - 3); ctx.lineTo(gx + 7, gy - 5); ctx.lineTo(gx - 7, gy - 5); ctx.fill();
        ctx.fillStyle = '#e8c25a'; ctx.fillRect(gx - 8, gy - 5, 16, 1.2); });
      ctx.fillStyle = '#d9b24a'; ctx.beginPath(); ctx.arc(cx, top, 3, 0, 7); ctx.fill();
      break;
    }
    case 'organ': {
      const run = b.active, bx = X + 6, by = Y + Hp - 8;
      ctx.fillStyle = 'rgba(20,30,10,0.25)'; ctx.fillRect(bx + 2, by + 2, Wp - 8, 5);
      ctx.fillStyle = '#7a2a3a'; ctx.fillRect(bx, by - 18, Wp - 12, 16); ctx.fillStyle = '#d9b24a'; ctx.fillRect(bx, by - 18, Wp - 12, 2); ctx.fillRect(bx, by - 4, Wp - 12, 1.5);
      for (let i = 0; i < 7; i++) { const h = 10 + (i % 4) * 4 + (i === 3 ? 6 : 0), px = bx + 4 + i * 6; ctx.fillStyle = '#e3c06a'; ctx.fillRect(px, by - 18 - h, 3.5, h); ctx.fillStyle = '#8a6224'; ctx.fillRect(px, by - 18 - h, 3.5, 1.5);
        if (run && Math.random() < 0.025) steam((px + 1.7) / T, (by - 20 - h) / T); }
      ctx.fillStyle = '#3b2a1c'; for (const wx of [bx + 7, bx + Wp - 19]) { ctx.beginPath(); ctx.arc(wx, by, 4.5, 0, 7); ctx.fill(); ctx.fillStyle = '#c9a25a'; ctx.beginPath(); ctx.arc(wx, by, 1.5, 0, 7); ctx.fill(); ctx.fillStyle = '#3b2a1c'; }
      if (run) { ctx.fillStyle = '#3a2a1c'; ctx.font = '8px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('♪', bx + Wp / 2 + Math.sin(frameT * 2) * 8, by - 40 - (frameT * 8 % 10)); }
      break;
    }
    case 'helter': {
      const cx = X + Wp / 2, base = Y + Hp - 4, H0 = 62;
      ctx.fillStyle = 'rgba(20,30,10,0.25)'; ctx.beginPath(); ctx.ellipse(cx + 6, base + 2, 22, 6, 0, 0, 7); ctx.fill();
      for (let i = 0; i < 8; i++) { ctx.fillStyle = i % 2 ? '#f4efe4' : '#c8453a'; const y0 = base - i * H0 / 8, w0 = 11 - i * 0.6; ctx.fillRect(cx - w0, y0 - H0 / 8, w0 * 2, H0 / 8 + 0.5); }
      ctx.fillStyle = '#3f6f8f'; ctx.beginPath(); ctx.moveTo(cx - 9, base - H0); ctx.lineTo(cx, base - H0 - 14); ctx.lineTo(cx + 9, base - H0); ctx.fill(); ctx.fillStyle = '#e8c25a'; ctx.fillRect(cx - 0.6, base - H0 - 20, 1.2, 6);
      // the slide, spiralling round
      ctx.strokeStyle = '#d9b24a'; ctx.lineWidth = 3; ctx.beginPath();
      for (let t = 0; t <= 1; t += 0.02) { const a = t * Math.PI * 5, y = base - H0 + 6 + t * (H0 - 8), r = 13 + t * 4, px = cx + Math.cos(a) * r; if (Math.sin(a) < -0.2 && t > 0) ctx.moveTo(px, y); else ctx.lineTo(px, y); }
      ctx.stroke();
      if (b.active) { const t = (frameT * 0.25) % 1, a = t * Math.PI * 5; if (Math.sin(a) >= -0.2) { ctx.fillStyle = '#e8c86a'; ctx.beginPath(); ctx.arc(cx + Math.cos(a) * (13 + t * 4), base - H0 + 3 + t * (H0 - 8), 2.6, 0, 7); ctx.fill(); } }
      ctx.fillStyle = '#8a5a3a'; ctx.fillRect(cx + 10, base - 2, 10, 3);
      break;
    }
    case 'wheel': {
      const cx = X + Wp / 2, base = Y + Hp - 4, R = 50, hy = base - R - 10, a0 = b.active ? frameT * 0.18 : 0;
      ctx.fillStyle = 'rgba(20,30,10,0.22)'; ctx.beginPath(); ctx.ellipse(cx + 10, base + 2, 34, 7, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = '#4a4e52'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(cx - 26, base); ctx.lineTo(cx, hy); ctx.lineTo(cx + 26, base); ctx.stroke();
      ctx.strokeStyle = '#6a6e72'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.arc(cx, hy, R, 0, 7); ctx.stroke(); ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(cx, hy, R - 6, 0, 7); ctx.stroke();
      ctx.lineWidth = 0.8; ctx.beginPath(); for (let k = 0; k < 12; k++) { const a = a0 + k * Math.PI / 6; ctx.moveTo(cx, hy); ctx.lineTo(cx + Math.cos(a) * R, hy + Math.sin(a) * R); } ctx.stroke();
      for (let k = 0; k < 12; k++) { const a = a0 + k * Math.PI / 6, gx = cx + Math.cos(a) * R, gy = hy + Math.sin(a) * R;
        ctx.strokeStyle = '#4a4e52'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(gx, gy); ctx.lineTo(gx, gy + 4); ctx.stroke();
        ctx.fillStyle = ['#c8453a', '#3f6f8f', '#d8a23a', '#5c8a4a'][k % 4]; ctx.beginPath(); ctx.roundRect(gx - 4, gy + 3, 8, 6, 2); ctx.fill(); ctx.fillStyle = '#e8c25a'; ctx.fillRect(gx - 4.5, gy + 2.6, 9, 1); }
      ctx.fillStyle = '#d9b24a'; ctx.beginPath(); ctx.arc(cx, hy, 4, 0, 7); ctx.fill();
      // the beam engine that turns it
      ctx.fillStyle = '#5a4a3a'; ctx.fillRect(X + 2, base - 12, 16, 12); ctx.fillStyle = '#8a6224'; ctx.fillRect(X + 13, base - 22, 4, 10);
      if (b.active && Math.random() < 0.08) steam((X + 15) / T, (base - 24) / T);
      break;
    }
    case 'coaster': {
      const base = Y + Hp - 2, x0 = X + 2, x1 = X + Wp - 2;
      const tr = t => { const x = x0 + t * (x1 - x0); return [x, base - 14 - Math.max(0, Math.sin(t * Math.PI * 3 - 0.3)) * 30 - (t < 0.3 ? t / 0.3 * 26 : t < 0.38 ? 26 : 0) * 0 - 34 * Math.exp(-Math.pow((t - 0.18) / 0.12, 2))]; };
      ctx.fillStyle = 'rgba(20,30,10,0.2)'; ctx.fillRect(X + 4, base - 2, Wp, 6);
      ctx.strokeStyle = '#8a6440'; ctx.lineWidth = 1; for (let t = 0; t <= 1; t += 0.05) { const [x, y] = tr(t); ctx.beginPath(); ctx.moveTo(x, base); ctx.lineTo(x, y); ctx.stroke(); if (t > 0) { const [px, py] = tr(t - 0.05); ctx.beginPath(); ctx.moveTo(px, base - (base - py) / 2); ctx.lineTo(x, y); ctx.stroke(); } }
      ctx.strokeStyle = '#5a3a22'; ctx.lineWidth = 2.6; ctx.beginPath(); for (let t = 0; t <= 1.0001; t += 0.02) { const [x, y] = tr(t); t ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.stroke();
      ctx.strokeStyle = '#c9a25a'; ctx.lineWidth = 0.8; ctx.beginPath(); for (let t = 0; t <= 1.0001; t += 0.02) { const [x, y] = tr(t); t ? ctx.lineTo(x, y - 1.5) : ctx.moveTo(x, y - 1.5); } ctx.stroke();
      if (b.active) { const t = (frameT * 0.12) % 1, [cxp, cyp] = tr(t); ctx.fillStyle = '#c8453a'; ctx.beginPath(); ctx.roundRect(cxp - 6, cyp - 7, 12, 6, 2); ctx.fill(); ctx.fillStyle = '#e8c25a'; ctx.fillRect(cxp - 6, cyp - 7, 12, 1.2);
        ctx.fillStyle = '#f1c9a5'; ctx.beginPath(); ctx.arc(cxp - 2, cyp - 9, 1.6, 0, 7); ctx.arc(cxp + 3, cyp - 9, 1.6, 0, 7); ctx.fill(); if (Math.random() < 0.15) smoke(cxp / T, (cyp - 9) / T); }
      ctx.fillStyle = '#7a5130'; ctx.fillRect(X + 2, base - 12, 16, 12); ctx.fillStyle = '#c8453a'; for (let s = 0; s < 4; s++) ctx.fillRect(X + 1 + s * 4.5, base - 16, 4.5, 4);
      break;
    }
    case 'skytower': {
      const cx = X + Wp / 2, base = Y + Hp - 4, H1 = 70, bal = b.active ? (Math.sin(frameT * 0.25) * 0.5 + 0.5) : 0;
      ctx.fillStyle = 'rgba(20,30,10,0.22)'; ctx.beginPath(); ctx.ellipse(cx + 8, base + 2, 20, 6, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = '#c98a3e'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(cx - 14, base); ctx.lineTo(cx - 3, base - H1); ctx.lineTo(cx + 3, base - H1); ctx.lineTo(cx + 14, base); ctx.stroke();
      ctx.lineWidth = 0.8; ctx.beginPath(); for (let i = 1; i < 8; i++) { const y = base - i * H1 / 8, w = 14 - i * 11 / 8; ctx.moveTo(cx - w, y); ctx.lineTo(cx + w, y); if (i < 7) { ctx.moveTo(cx - w, y); ctx.lineTo(cx + w - 1.4, y - H1 / 8); } } ctx.stroke();
      ctx.fillStyle = '#d9b24a'; ctx.fillRect(cx - 5, base - H1 - 4, 10, 4);
      const by = base - H1 - 14 - bal * 46, bx = cx + Math.sin(frameT * 0.4) * 3;
      ctx.strokeStyle = 'rgba(60,40,20,0.7)'; ctx.lineWidth = 0.6; ctx.beginPath(); ctx.moveTo(cx, base - H1 - 4); ctx.lineTo(bx, by + 10); ctx.stroke();
      ctx.fillStyle = '#7a4a2a'; ctx.fillRect(bx - 4, by + 9, 8, 4);
      for (let i = 0; i < 6; i++) { ctx.fillStyle = i % 2 ? '#f4efe4' : '#3f6f8f'; ctx.beginPath(); ctx.ellipse(bx, by - 4, 11 - i * 1.9, 13, 0, 0, 7); ctx.fill(); }
      ctx.strokeStyle = 'rgba(60,40,20,0.5)'; ctx.beginPath(); ctx.moveTo(bx - 8, by + 4); ctx.lineTo(bx - 4, by + 9); ctx.moveTo(bx + 8, by + 4); ctx.lineTo(bx + 4, by + 9); ctx.stroke();
      break;
    }
    case 'market': {
      // a paved market yard filling the whole plot: three stalls along the back, two at the front corners, crates and a barrel between
      const rnd = mulberry32(b.id * 31 + 7);
      ctx.fillStyle = 'rgba(20,30,10,0.18)'; ctx.fillRect(X + 1, Y + 3, Wp - 2, Hp - 1);
      ctx.fillStyle = '#b9ae98'; ctx.fillRect(X + 2, Y + 2, Wp - 4, Hp - 4);
      for (let j = 0; j < 6; j++) for (let i = 0; i < 9; i++) {
        const off = j % 2 ? 5 : 0, fx = X + 3 + i * 10.5 - off, fy = Y + 3 + j * 9.7;
        if (fx < X + 2 || fx + 9 > X + Wp - 2) continue;
        ctx.fillStyle = ['#c9bfa9', '#bfb49d', '#d0c6b0', '#b3a891'][(rnd() * 4) | 0]; ctx.fillRect(fx, fy, 9.5, 8.7);
      }
      ctx.strokeStyle = 'rgba(70,55,35,0.45)'; ctx.lineWidth = 1; ctx.strokeRect(X + 2.5, Y + 2.5, Wp - 5, Hp - 5);
      const cols = [['#c8453a', '#f2e6cc'], ['#3f6f8f', '#f2e6cc'], ['#d8a23a', '#7a3b2a'], ['#5c8a4a', '#f2e6cc'], ['#8a4a7a', '#f2e6cc']];
      const goods = [RES_COL.bread, RES_COL.cloth, RES_COL.food, RES_COL.grain];
      const stall = (sx, sy, c) => {
        ctx.fillStyle = 'rgba(20,30,10,0.22)'; ctx.fillRect(sx + 4, sy - 2, 24, 5);
        ctx.fillStyle = '#7a5130'; ctx.fillRect(sx, sy - 11, 24, 9);
        ctx.strokeStyle = '#4a311b'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(sx + 1, sy); ctx.lineTo(sx + 1, sy - 24); ctx.moveTo(sx + 23, sy); ctx.lineTo(sx + 23, sy - 24); ctx.stroke();
        for (let s = 0; s < 6; s++) { ctx.fillStyle = cols[c][s % 2]; ctx.fillRect(sx - 2 + s * 4.7, sy - 30, 4.7, 8); }
        ctx.fillStyle = 'rgba(0,0,0,0.15)'; ctx.fillRect(sx - 2, sy - 22, 28, 2);
        for (let g = 0; g < 4; g++) { ctx.fillStyle = goods[(g + c) % 4]; ctx.beginPath(); ctx.arc(sx + 4 + g * 5.5, sy - 12, 2, 0, 7); ctx.fill(); }
        if (snowAmt() > 0) { ctx.globalAlpha = snowAmt() * 0.8; ctx.fillStyle = '#f4f7fa'; ctx.fillRect(sx - 2, sy - 32, 28, 3); ctx.globalAlpha = 1; }
      };
      for (let i = 0; i < 3; i++) stall(X + 5 + i * 30, Y + 27, i);
      // the middle: crates, sacks and a water barrel
      const mx = X + Wp / 2, my = Y + Hp - 10;
      ctx.fillStyle = '#8a6238'; ctx.fillRect(mx - 13, my - 7, 9, 8); ctx.fillRect(mx - 9, my - 14, 8, 7);
      ctx.strokeStyle = '#4a311b'; ctx.lineWidth = 0.8; ctx.strokeRect(mx - 13, my - 7, 9, 8); ctx.strokeRect(mx - 9, my - 14, 8, 7);
      ctx.fillStyle = '#d9c79a'; ctx.beginPath(); ctx.ellipse(mx + 2, my - 2, 4, 3.5, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#6f4a2a'; ctx.fillRect(mx + 7, my - 10, 8, 11);
      ctx.fillStyle = '#3d2a18'; ctx.fillRect(mx + 7, my - 8, 8, 1.2); ctx.fillRect(mx + 7, my - 2, 8, 1.2);
      ctx.fillStyle = '#5d8fa8'; ctx.beginPath(); ctx.ellipse(mx + 11, my - 10, 4, 1.4, 0, 0, 7); ctx.fill();
      stall(X + 3, Y + Hp - 3, 3); stall(X + Wp - 27, Y + Hp - 3, 4);
      break;
    }
  }
  // goods piled by the door for the carts
  if (b.out && (bt.kind === 'gather' || bt.kind === 'produce')) {
    const r = outRes(b), n = Math.min(8, Math.ceil(b.out / 2));
    for (let i = 0; i < n; i++) { const gx = X + Wp - 4 + (i % 4) * 5, gy = Y + Hp + 2 - Math.floor(i / 4) * 4; ctx.fillStyle = RES_COL[r]; ctx.fillRect(gx, gy, 4.5, 4); ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 0.6; ctx.strokeRect(gx, gy, 4.5, 4); }
  }
  // staffing pips: filled = at work, ring = wanted
  if (bt.slots) {
    const n = bt.slots, wkr = b.workers.length, want = wantOf(b);
    for (let i = 0; i < n; i++) {
      const px = X + Wp / 2 + (i - (n - 1) / 2) * 7, py = Y + Hp + 12;
      ctx.fillStyle = i < wkr ? '#f0d28a' : 'rgba(0,0,0,0.35)';
      ctx.beginPath(); ctx.arc(px, py, 2.4, 0, 7); ctx.fill();
      if (i >= wkr && i < want) { ctx.strokeStyle = 'rgba(240,210,138,0.8)'; ctx.lineWidth = 0.8; ctx.stroke(); }
    }
  }
}

// ---- sprites: something that looks the same frame to frame is painted once into a small image, then stamped ----
// box (bx, by, bw, bh) is where the painting can reach, in world px relative to X, Y. paint(X, Y) draws it and may return a value, kept with the sprite.
// Two kinds of copy: one per zoom step (a quarter-octave apart, scaled to fit), used while zooming, and an exact one for the
// current zoom once it has settled (sharp, and houses keep half-pixel copies so fine lines stay put).
// Only a few are painted per frame, so a zoom never makes the whole town repaint at once; until a copy exists it falls back.
const sprites = new Map();
let spriteKPrev = 0, steadyN = 0, useSprites = true, inSprite = false, spritePx = 0, worldM = null, xformN = 0, spriteBudget = 0, spriteFrame = 0;
const PHONE = /iPhone|iPad|iPod|Android/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));
const SPRITE_PX = PHONE ? 6e6 : 20e6, SPRITES_PER_FRAME = 30, spriteStat = { made: 0, direct: 0 };
// a cheap check that nothing (a ship's turn) has changed the transform since the frame began
const xformOk = () => xformN === 0;
const zoomStep = k => Math.pow(2, Math.ceil(Math.log2(k) * 4 - 1e-6) / 4);
function makeSprite(sk, K, fx, fy, bx, by, bw, bh, paint) {
  const c = document.createElement('canvas');
  c.width = Math.ceil(bw * K) + 3; c.height = Math.ceil(bh * K) + 3;
  const g = c.getContext('2d');
  if (!g) { c.width = c.height = 0; dropSprites(); useSprites = false; spriteOffT = frameT; return null; }
  spritePx += c.width * c.height;
  const keep = ctx; ctx = g;
  ctx.setTransform(K, 0, 0, K, 1 + fx - bx * K, 1 + fy - by * K);
  inSprite = true;
  let sp;
  try { sp = { c, v: paint(0, 0), w: c.width / K, h: c.height / K, K, used: spriteFrame }; } finally { ctx = keep; inSprite = false; }
  sprites.set(sk, sp); spriteStat.made++;
  return sp;
}
function spriteDraw(key, X, Y, bx, by, bw, bh, paint, sub = true) {   // sub: false = one copy snapped to the nearest pixel (trees, rocks)
  if (!useSprites || inSprite) return paint(X, Y);
  const m = worldM && ctx === mainCtx ? worldM : null;
  if (!m || !xformOk()) return paint(X, Y);
  const k = m.a;
  if (steadyN >= 8) {   // the zoom has settled: the exact copy
    const dx = k * (X + bx) + m.e, dy = k * (Y + by) + m.f;
    const ix = sub ? Math.floor(dx) : Math.round(dx), iy = sub ? Math.floor(dy) : Math.round(dy);
    const fx = sub ? Math.round((dx - ix) * 2) / 2 : 0, fy = sub ? Math.round((dy - iy) * 2) / 2 : 0;
    const sk = key + '#' + k + (sub ? '@' + fx + ',' + fy : '');
    let sp = sprites.get(sk);
    if (!sp && spriteBudget > 0) { spriteBudget--; sp = makeSprite(sk, k, fx, fy, bx, by, bw, bh, paint); }
    if (sp) { sp.used = spriteFrame; ctx.drawImage(sp.c, (ix - 1 - m.e) / k, (iy - 1 - m.f) / k, sp.w, sp.h); return sp.v; }
  }
  // zooming (or the exact copy isn't made yet): the zoom-step copy, scaled to fit
  const K = zoomStep(k), sk = key + '~' + K;
  let sp = sprites.get(sk);
  if (!sp && spriteBudget > 0) { spriteBudget--; sp = makeSprite(sk, K, 0, 0, bx, by, bw, bh, paint); }
  if (!sp) { spriteStat.direct++; return paint(X, Y); }
  sp.used = spriteFrame;
  ctx.drawImage(sp.c, X + bx - 1 / K, Y + by - 1 / K, sp.w, sp.h);
  return sp.v;
}
// once a frame: count how long the zoom has held still, refill the paint budget, and let go of copies not seen lately
function spriteFrameStart(k) {
  steadyN = k === spriteKPrev ? steadyN + 1 : 0; spriteKPrev = k;
  spriteFrame++; spriteBudget = SPRITES_PER_FRAME;
  if (spritePx > SPRITE_PX) for (const [sk, sp] of sprites) {
    if (spritePx < SPRITE_PX * 0.7) break;
    if (sp.used < spriteFrame - 2) { sprites.delete(sk); spritePx -= sp.c.width * sp.c.height; sp.c.width = sp.c.height = 0; }
  }
  // the cache was dropped for lack of memory: try again after a while, smaller
  if (!useSprites && spriteOffT >= 0 && frameT - spriteOffT > 30) { spriteOffT = -1; useSprites = true; }
}
// let go of every cached copy; zeroing the size frees the memory at once on iPhone (it otherwise waits for garbage collection)
let spriteOffT = -1;
function dropSprites() { for (const sp of sprites.values()) sp.c.width = sp.c.height = 0; sprites.clear(); spritePx = 0; }
function homeBody(lvl, X, Y, Wp, Hp, n, fire) {
  const warm = fire;
  if (lvl === 0) {
    const base = Y + Hp - 4;
    ctx.fillStyle = 'rgba(20,30,10,0.25)'; ctx.beginPath(); ctx.moveTo(X + 6, base + 2); ctx.lineTo(X + Wp + 4, base + 2); ctx.lineTo(X + Wp - 4, base - 10); ctx.fill();
    const L = X + 6, P = X + 24, R = X + 42, top = Y + 6;
    ctx.fillStyle = '#c4b896'; ctx.beginPath(); ctx.moveTo(P, top); ctx.lineTo(X + Wp - 6, top + 6); ctx.lineTo(X + Wp - 2, base - 2); ctx.lineTo(R, base); ctx.fill();
    ctx.fillStyle = '#e3d8b9'; ctx.beginPath(); ctx.moveTo(L, base); ctx.lineTo(P, top); ctx.lineTo(R, base); ctx.fill();
    ctx.strokeStyle = 'rgba(90,70,40,0.35)'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(P, top); ctx.lineTo(P, base); ctx.stroke();
    ctx.fillStyle = '#5b4a35'; ctx.beginPath(); ctx.moveTo(P, top + 14); ctx.lineTo(P - 6, base); ctx.lineTo(P + 6, base); ctx.fill();
    if (warm && n) { ctx.fillStyle = 'rgba(255,170,70,0.5)'; ctx.beginPath(); ctx.moveTo(P, top + 18); ctx.lineTo(P - 4, base); ctx.lineTo(P + 4, base); ctx.fill(); }
    ctx.strokeStyle = '#5a3c22'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(P, top); ctx.lineTo(P - 2, top - 5); ctx.moveTo(P, top); ctx.lineTo(P + 2, top - 5); ctx.stroke();
    const sa = snowAmt(); if (sa > 0) { ctx.globalAlpha = sa * 0.85; ctx.fillStyle = '#f4f7fa'; ctx.beginPath(); ctx.moveTo(P, top); ctx.lineTo(X + Wp - 6, top + 6); ctx.lineTo(X + Wp - 5, top + 12); ctx.lineTo(P + 2, top + 7); ctx.fill(); ctx.globalAlpha = 1; }
    // a little fire ring when warm
    if (warm && n) { ctx.fillStyle = '#8d8a82'; ctx.beginPath(); ctx.ellipse(X + Wp - 8, base + 6, 5, 2.5, 0, 0, 7); ctx.fill(); }
    return 0;
  } else if (lvl === 1) {
    const r = block(X + 3, Y + 6, Wp - 6, Hp - 6, { wall: '#e8dcc0', timber: '#5a3a22', roof: '#9e4b33', tiles: 1, windows: [5, Wp - 17], winGlow: n ? null : 'rgba(60,50,40,0.6)' });
    chimney(X + Wp - 16, r.ry0 + 8, 6, 12, '#8f8a83');
    return r.ry0 - Y;
  } else if (lvl === 2) {
    const r = block(X + 2, Y + 4, Wp - 4, Hp - 4, { wall: '#ddd0b2', timber: '#4a3020', roof: '#6b3a2c', tiles: 1, wallH: 30, lift: 18,
      windows: [5, Wp - 15], windows2: [5, Wp / 2 + 6, Wp - 15], doorX: Wp / 2 - 10, winGlow: n ? null : 'rgba(60,50,40,0.6)' });
    ctx.fillStyle = '#b8703f'; ctx.fillRect(X + Wp - 14, r.ry0 - 10, 5, 16); ctx.fillStyle = '#d9a24e'; ctx.fillRect(X + Wp - 15, r.ry0 - 12, 7, 3);
    // little balcony
    ctx.fillStyle = '#5a3a22'; ctx.fillRect(X + 4, r.wy + 13, 16, 2); ctx.strokeStyle = '#5a3a22'; ctx.lineWidth = 0.8;
    for (let i = 0; i < 5; i++) { ctx.beginPath(); ctx.moveTo(X + 5 + i * 3.5, r.wy + 13); ctx.lineTo(X + 5 + i * 3.5, r.wy + 9); ctx.stroke(); }
    ctx.fillStyle = '#c8453a'; ctx.fillRect(X + 6, r.wy + 7, 3, 2); ctx.fillStyle = '#e8c84a'; ctx.fillRect(X + 13, r.wy + 7, 3, 2);
    return r.ry0 - Y;
  } else if (lvl === 4) {
    // the Manor: pale dressed stone, a slate roof with a cupola, a columned porch and clipped bay trees by the steps
    const r = block(X + 1, Y, Wp - 2, Hp, { wall: '#e4d8c2', stone: 1, roof: '#4a5866', tiles: 1, wallH: 40, lift: 24,
      windows: [4, Wp - 14], windows2: [4, Wp - 14], doorX: Wp / 2 - 6, doorW: 12, doorCol: '#3a2a20', winGlow: n ? null : 'rgba(60,50,40,0.6)' });
    ctx.fillStyle = '#f2ead8'; ctx.fillRect(X + 1, r.wy, Wp - 2, 3); ctx.fillRect(X + 1, r.wy + 14, Wp - 2, 2);
    const cx = X + Wp / 2;
    ctx.fillStyle = '#f4ecdc'; for (const px of [cx - 10, cx + 7]) ctx.fillRect(px, r.wy + 16, 3, Y + Hp - r.wy - 16);   // porch columns
    ctx.fillStyle = '#d8ccb4'; ctx.beginPath(); ctx.moveTo(cx - 12, r.wy + 17); ctx.lineTo(cx, r.wy + 9); ctx.lineTo(cx + 12, r.wy + 17); ctx.fill();   // pediment
    ctx.fillStyle = '#c9a548'; ctx.fillRect(cx - 4, r.ry0 - 12, 8, 12); ctx.fillStyle = '#5f8a7a'; ctx.beginPath(); ctx.arc(cx, r.ry0 - 12, 5, Math.PI, 0); ctx.fill();   // cupola
    ctx.fillStyle = '#c9a548'; ctx.fillRect(cx - 0.6, r.ry0 - 22, 1.2, 6);
    for (const px of [X + 2, X + Wp - 6]) { ctx.fillStyle = '#4a3a2a'; ctx.fillRect(px + 1.5, Y + Hp - 4, 1.2, 4); ctx.fillStyle = '#3f7a3a'; ctx.beginPath(); ctx.arc(px + 2, Y + Hp - 7, 3.6, 0, 7); ctx.fill(); }
    ctx.fillStyle = '#b8703f'; ctx.fillRect(X + Wp - 12, r.ry0 - 8, 5, 14); ctx.fillStyle = '#d9a24e'; ctx.fillRect(X + Wp - 13, r.ry0 - 10, 7, 3);
    return r.ry0 - Y;
  } else {
    // the Hall: brick, a patinated copper roof, a little clock in the gable and a steam vent
    const r = block(X + 1, Y + 2, Wp - 2, Hp - 2, { wall: '#b0614c', stone: 1, roof: '#4f8a7a', tiles: 1, wallH: 36, lift: 22,
      windows: [4, Wp - 14], windows2: [4, Wp / 2 + 5, Wp - 14], doorX: Wp / 2 - 12, doorCol: '#2a3a3a', winGlow: n ? null : 'rgba(60,50,40,0.6)' });
    ctx.fillStyle = '#e8dcc0'; ctx.fillRect(X + 1, r.wy, Wp - 2, 2.5);
    const cx = X + Wp / 2, cy = r.ry0 + 8;
    ctx.fillStyle = '#d9b24a'; ctx.beginPath(); ctx.arc(cx, cy, 5.5, 0, 7); ctx.fill();
    ctx.fillStyle = '#f5ecd8'; ctx.beginPath(); ctx.arc(cx, cy, 4.2, 0, 7); ctx.fill();
    ctx.fillStyle = '#b8703f'; ctx.fillRect(X + Wp - 12, r.ry0 - 12, 5, 16); ctx.fillStyle = '#d9a24e'; ctx.fillRect(X + Wp - 13, r.ry0 - 14, 7, 3);
    ctx.fillStyle = '#4a3020'; ctx.fillRect(X + 4, r.wy + 15, 14, 2); ctx.fillRect(X + Wp - 18, r.wy + 15, 14, 2);
    return r.ry0 - Y;
  }
}
// what a home wears on top of its walls: refits (window boxes, then brass trim) and a shopfront if a family runs a shop there
const HOME_WIN = [null, { x: 3, w: [5, -17], w2: null }, { x: 2, w: [5, -15], w2: [5, 0.5, -15] }, { x: 1, w: [4, -14], w2: [4, 0.5, -14] }, { x: 1, w: [4, -14], w2: [4, -14] }];
const HOME_WALL = [0, 18, 30, 36, 40];
function homeDress(lvl, X, Y, Wp, Hp, rf, shop) {
  if (!lvl) return;
  const L = HOME_WIN[lvl], wy = Y + Hp - HOME_WALL[lvl], wx = v => v < 0 ? Wp - L.x * 2 + v : v > 0 && v < 1 ? Wp * v + 6 - L.x : v;
  if (rf >= 1) {   // window boxes of flowers under every window
    const box = (x, y) => { ctx.fillStyle = '#6a4a2a'; ctx.fillRect(x - 1, y, 8, 2.2); ctx.fillStyle = '#4f8a3a'; ctx.fillRect(x - 0.5, y - 1.4, 7, 1.6);
      ctx.fillStyle = '#d8485a'; ctx.fillRect(x + 0.5, y - 2, 1.4, 1.4); ctx.fillStyle = '#f0c040'; ctx.fillRect(x + 3, y - 2.2, 1.4, 1.4); ctx.fillStyle = '#d8485a'; ctx.fillRect(x + 5, y - 2, 1.4, 1.4); };
    for (const v of L.w) box(X + L.x + wx(v), wy + 10.5);
    if (L.w2) for (const v of L.w2) box(X + L.x + wx(v), wy + 22.5);
  }
  if (rf >= 2) {   // brass trim under the eaves and round the door
    ctx.fillStyle = '#d4af52'; ctx.fillRect(X + L.x - 1, wy - 1.5, Wp - L.x * 2 + 2, 1.5);
    ctx.fillStyle = 'rgba(212,175,82,0.9)'; ctx.fillRect(X + Wp / 2 - 7, Y + Hp - 14, 1.2, 12); ctx.fillRect(X + Wp / 2 + 6, Y + Hp - 14, 1.2, 12);
  }
  if (shop) {   // a striped awning over a shop window, and a hanging sign
    const D = SHOPS[shop.k], ax = X + 4, aw = Math.min(22, Wp / 2 - 6), ay = Y + Hp - 15;
    ctx.fillStyle = '#2b2118'; ctx.fillRect(ax + 1, ay + 3, aw - 2, 10);
    ctx.fillStyle = shop.stocked ? D.ware : '#5a5048'; for (let i = 0; i < 4; i++) ctx.fillRect(ax + 3 + i * (aw - 6) / 4, ay + 8, (aw - 6) / 4 - 1.5, 4);
    if (shop.stocked) { for (let i = 0; i < Math.ceil(aw / 4); i++) { ctx.fillStyle = i % 2 ? '#f4efe4' : D.sign; ctx.fillRect(ax - 1 + i * 4, ay - 2, 4, 5); }
      ctx.fillStyle = 'rgba(0,0,0,0.2)'; ctx.fillRect(ax - 1, ay + 3, aw + 2, 1); }
    else { ctx.fillStyle = D.sign; ctx.fillRect(ax - 1, ay - 2, aw + 2, 2); }
    const sx = X + Wp - 10, sy = Y + Hp - 24;
    ctx.strokeStyle = '#2b2118'; ctx.lineWidth = 0.8; ctx.beginPath(); ctx.moveTo(sx - 3, sy - 3); ctx.lineTo(sx + 6, sy - 3); ctx.moveTo(sx, sy - 3); ctx.lineTo(sx, sy); ctx.moveTo(sx + 5, sy - 3); ctx.lineTo(sx + 5, sy); ctx.stroke();
    ctx.fillStyle = D.sign; ctx.fillRect(sx - 2, sy, 9, 6); ctx.fillStyle = '#e8c25a'; ctx.fillRect(sx - 1, sy + 1, 7, 0.8); ctx.fillStyle = D.ware; ctx.beginPath(); ctx.arc(sx + 2.5, sy + 3.5, 1.6, 0, 7); ctx.fill();
  }
}
// a home's walls and roof look the same frame to frame, so each look (level, lit, snow) is painted once and reused;
// smoke, the tent fire's flicker and the Hall's clock hand are drawn live on top
function drawHome(b, X, Y, Wp, Hp) {
  const n = b.nres || 0;
  const warm = b.heated || b.has.warmth, lit = n > 0, fire = !!(warm && n), sa = snowAmt();
  const rf = b.lvl ? impLv('refit') : 0, sh = b.shop ? b.shop.k + (b.shop.stocked ? '+' : '-') : '';
  const key = 'h' + b.lvl + (lit ? 'l' : '') + (fire && b.lvl === 0 ? 'f' : '') + Math.round(sa * 20) + ':' + Wp + 'x' + Hp + 'r' + rf + sh;
  const ry0 = spriteDraw(key, X, Y, -14, -100, Wp + 44, Hp + 120, (X, Y) => { const v = homeBody(b.lvl, X, Y, Wp, Hp, lit, fire); homeDress(b.lvl, X, Y, Wp, Hp, rf, b.shop); return v; });
  if (b.lvl === 0) {
    if (fire) { const base = Y + Hp - 4; ctx.fillStyle = '#e9692c'; ctx.beginPath(); ctx.arc(X + Wp - 8, base + 4.5, 2 + Math.sin(frameT * 12) * 0.5, 0, 7); ctx.fill(); }
  } else if (b.lvl === 1) {
    if (fire && Math.random() < 0.03) smoke((X + Wp - 13) / T, (Y + ry0 - 6) / T);
  } else if (b.lvl === 2) {
    if (fire && Math.random() < 0.04) (b.heated ? steam : smoke)((X + Wp - 11.5) / T, (Y + ry0 - 12) / T);
  } else if (b.lvl === 4) {
    if (n && Math.random() < 0.05) steam((X + Wp - 8) / T, (Y + ry0 - 16) / T);
  } else {
    const cx = X + Wp / 2, cy = Y + ry0 + 8;
    ctx.strokeStyle = '#2a2320'; ctx.lineWidth = 0.9; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(S.t / 8) * 3.4, cy + Math.sin(S.t / 8) * 3.4); ctx.moveTo(cx, cy); ctx.lineTo(cx, cy - 2.4); ctx.stroke();
    if (n && Math.random() < 0.05) steam((X + Wp - 9.5) / T, (Y + ry0 - 14) / T);
  }
  if (b.upg) {
    // scaffolding while it grows
    const t = b.prog / upgWork(b);
    ctx.strokeStyle = '#8a6440'; ctx.lineWidth = 1.6;
    for (const px of [X + 1, X + Wp - 1]) { ctx.beginPath(); ctx.moveTo(px, Y + Hp); ctx.lineTo(px, Y - 14); ctx.stroke(); }
    for (let yy = Y + Hp - 10; yy > Y - 14; yy -= 12) { ctx.beginPath(); ctx.moveTo(X + 1, yy); ctx.lineTo(X + Wp - 1, yy); ctx.stroke(); }
    ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(X + 4, Y - 22, Wp - 8, 5);
    ctx.fillStyle = '#e0b85c'; ctx.fillRect(X + 4, Y - 22, (Wp - 8) * t, 5);
  }
  // mood pennant and a bubble naming what is missing
  if (n) {
    const fx = X + 4, fy = Y - [8, 20, 30, 40, 48][b.lvl];
    ctx.strokeStyle = '#3b2717'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(fx, fy + 12); ctx.lineTo(fx, fy - 2); ctx.stroke();
    ctx.fillStyle = moodCol(b.mood); ctx.beginPath(); ctx.moveTo(fx, fy - 2); ctx.lineTo(fx + 8 + Math.sin(frameT * 3 + b.id) * 1, fy + 1); ctx.lineTo(fx, fy + 4); ctx.fill();
    const miss = b.miss || [];
    if (miss.length && Math.sin(frameT * 2 + b.id) > -0.3) {
      const k = miss[Math.floor(frameT / 1.5 + b.id) % miss.length], icon = k === 'warmth' && isWinter() ? '❄️' : NEED_ICON[k];
      spriteDraw('bub' + icon, X + Wp / 2, fy - 10, -9, -9, 18, 21, (bx, by) => {   // emoji text is slow to draw: cached
        ctx.fillStyle = 'rgba(243,232,208,0.95)'; ctx.beginPath(); ctx.arc(bx, by, 7, 0, 7); ctx.fill();
        ctx.beginPath(); ctx.moveTo(bx - 3, by + 5); ctx.lineTo(bx, by + 10); ctx.lineTo(bx + 3, by + 5); ctx.fill();
        ctx.font = '9px -apple-system, "Apple Color Emoji", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(icon, bx, by + 0.5);
      });
    }
  }
}

function drawGear(x, y, r, teeth, ang, col) {
  ctx.fillStyle = shade(col, -0.3); ctx.beginPath();
  for (let i = 0; i < teeth * 2; i++) { const a = ang + i / (teeth * 2) * Math.PI * 2, rr = i % 2 ? r * 0.8 : r; ctx.lineTo(x + Math.cos(a) * rr + 0.6, y + Math.sin(a) * rr + 0.6); }
  ctx.fill();
  ctx.fillStyle = col; ctx.beginPath();
  for (let i = 0; i < teeth * 2; i++) { const a = ang + i / (teeth * 2) * Math.PI * 2, rr = i % 2 ? r * 0.8 : r; ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
  ctx.fill();
  ctx.fillStyle = shade(col, -0.45); ctx.beginPath(); ctx.arc(x, y, r * 0.28, 0, 7); ctx.fill();
}
// the Great Engine grows through its stages: foundation, oak frame, clockwork, copper spire and bell
function drawEngine(b, X, Y, Wp, Hp) {
  const stage = b.built ? 4 : b.stage, st = ENGINE_STAGES[Math.min(stage, 3)];
  const t = b.built ? 1 : stocked(b) ? b.prog / st.work : 0;
  const part = i => stage > i ? 1 : stage === i ? t : 0;      // how far stage i has risen
  const base = Y + Hp - 2, cx = X + Wp / 2;
  const f0 = part(0), f1 = part(1), f2 = part(2), f3 = part(3);
  const plH = 14, bodyL = X + 12, bodyR = X + Wp - 12, bodyH = 64, towW = 46, towH = 52;
  const bodyTop = base - plH - bodyH, towTop = bodyTop - towH;
  // ground plan
  ctx.fillStyle = 'rgba(140,110,70,0.35)'; ctx.fillRect(X + 2, Y + 4, Wp - 4, Hp - 4);
  if (f0 < 1) { ctx.strokeStyle = 'rgba(80,55,30,0.7)'; ctx.setLineDash([4, 3]); ctx.lineWidth = 1.2; ctx.strokeRect(X + 2, Y + 4, Wp - 4, Hp - 4); ctx.setLineDash([]); }
  if (stage >= 1) shadowRect(bodyL, towTop, bodyR - bodyL, base - towTop, 30);
  // stone foundation
  if (f0 > 0) {
    const h = plH * f0;
    ctx.fillStyle = '#a8a395'; ctx.fillRect(X + 4, base - h, Wp - 8, h);
    ctx.strokeStyle = 'rgba(0,0,0,0.18)'; ctx.lineWidth = 1;
    for (let yy = base - 6; yy > base - h; yy -= 6) { ctx.beginPath(); ctx.moveTo(X + 4, yy); ctx.lineTo(X + Wp - 4, yy); ctx.stroke(); }
    ctx.fillStyle = '#c4bfb0'; ctx.fillRect(X + 4, base - h, Wp - 8, 2);
  }
  // oak frame: posts rise, then walls with tall arched windows
  if (f1 > 0) {
    const bt0 = base - plH;
    if (stage >= 2) {
      ctx.fillStyle = '#d6cdb6'; ctx.fillRect(bodyL, bodyTop, bodyR - bodyL, bodyH);
      ctx.fillStyle = 'rgba(0,0,0,0.1)'; ctx.fillRect(cx + towW / 2, bodyTop, bodyR - cx - towW / 2, bodyH);
      ctx.strokeStyle = '#4a311b'; ctx.lineWidth = 2.4; ctx.strokeRect(bodyL + 1, bodyTop + 1, bodyR - bodyL - 2, bodyH - 2);
      for (const wx of [bodyL + 8, bodyL + 22, bodyL + 36, bodyR - 44, bodyR - 30, bodyR - 16]) {
        ctx.fillStyle = '#2b2118'; ctx.beginPath(); ctx.moveTo(wx, bt0 - 10); ctx.lineTo(wx, bodyTop + 16); ctx.arc(wx + 4, bodyTop + 16, 4, Math.PI, 0); ctx.lineTo(wx + 8, bt0 - 10); ctx.fill();
        ctx.fillStyle = b.built ? 'rgba(255,200,110,0.75)' : 'rgba(255,210,120,0.3)'; ctx.fillRect(wx + 1.5, bodyTop + 16, 5, bt0 - 10 - bodyTop - 16);
      }
      // roof over the nave
      ctx.fillStyle = '#5a4a3e'; ctx.fillRect(bodyL - 4, bodyTop - 14, bodyR - bodyL + 8, 15);
      ctx.fillStyle = shade('#5a4a3e', 0.15); ctx.fillRect(bodyL - 4, bodyTop - 14, bodyR - bodyL + 8, 6);
      const sa = snowAmt(); if (sa > 0) { ctx.globalAlpha = sa * 0.9; ctx.fillStyle = '#f4f7fa'; ctx.fillRect(bodyL - 4, bodyTop - 14, bodyR - bodyL + 8, 6); ctx.globalAlpha = 1; }
    } else {
      const h = bodyH * f1;
      ctx.strokeStyle = '#6b4a2c'; ctx.lineWidth = 3;
      for (let px = bodyL; px <= bodyR; px += (bodyR - bodyL) / 6) { ctx.beginPath(); ctx.moveTo(px, bt0); ctx.lineTo(px, bt0 - h); ctx.stroke(); }
      if (f1 > 0.5) { ctx.beginPath(); ctx.moveTo(bodyL, bt0 - h); ctx.lineTo(bodyR, bt0 - h); ctx.moveTo(bodyL, bt0 - h * 0.5); ctx.lineTo(bodyR, bt0 - h * 0.5); ctx.stroke(); }
    }
  }
  // the tower: rises with the clockwork, carries the clock face and turning brass gears
  if (f2 > 0) {
    const h = (bodyH + towH) * (stage >= 3 ? 1 : f2), tl = cx - towW / 2, bt0 = base - plH;
    ctx.fillStyle = '#c9c1aa'; ctx.fillRect(tl, bt0 - h, towW, h);
    ctx.fillStyle = 'rgba(0,0,0,0.12)'; ctx.fillRect(cx + 4, bt0 - h, towW / 2 - 4, h);
    ctx.strokeStyle = 'rgba(0,0,0,0.15)'; ctx.lineWidth = 1;
    for (let yy = bt0 - 7; yy > bt0 - h; yy -= 7) { ctx.beginPath(); ctx.moveTo(tl, yy); ctx.lineTo(tl + towW, yy); ctx.stroke(); }
    ctx.fillStyle = '#2a2018'; ctx.beginPath(); ctx.moveTo(cx - 8, bt0); ctx.lineTo(cx - 8, bt0 - 18); ctx.arc(cx, bt0 - 18, 8, Math.PI, 0); ctx.lineTo(cx + 8, bt0); ctx.fill();
    if (b.built) { ctx.fillStyle = 'rgba(255,180,90,0.55)'; ctx.fillRect(cx - 6, bt0 - 18, 12, 18); }
    if (stage >= 3 || f2 > 0.7) {
      const fy = towTop + 22, run = b.built ? frameT : S.t * 0.2;
      ctx.fillStyle = '#d9b24a'; ctx.beginPath(); ctx.arc(cx, fy, 16, 0, 7); ctx.fill();
      ctx.fillStyle = '#f5ecd8'; ctx.beginPath(); ctx.arc(cx, fy, 13.5, 0, 7); ctx.fill();
      ctx.fillStyle = '#3a2f25'; for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; ctx.fillRect(cx + Math.cos(a) * 11 - 0.8, fy + Math.sin(a) * 11 - 0.8, 1.6, 1.6); }
      ctx.strokeStyle = '#2a2320'; ctx.lineCap = 'round';
      const ha = S.t / 60 * Math.PI * 2 - Math.PI / 2, ma = S.t / 5 * Math.PI * 2 - Math.PI / 2;
      ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(cx, fy); ctx.lineTo(cx + Math.cos(ha) * 7, fy + Math.sin(ha) * 7); ctx.stroke();
      ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(cx, fy); ctx.lineTo(cx + Math.cos(ma) * 10.5, fy + Math.sin(ma) * 10.5); ctx.stroke(); ctx.lineCap = 'butt';
      // exposed clockwork on the nave walls
      drawGear(bodyL + 14, bodyTop + 14, 10, 12, run * 0.6, '#d9b24a');
      drawGear(bodyL + 28, bodyTop + 22, 6.5, 9, -run * 0.92 + 0.3, '#c08a3a');
      drawGear(bodyR - 16, bodyTop + 16, 9, 11, -run * 0.5, '#d9b24a');
      ctx.strokeStyle = '#b8703f'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(bodyL + 2, bt0 - 4); ctx.lineTo(bodyL + 2, bodyTop + 30); ctx.lineTo(tl, bodyTop + 30); ctx.stroke();
    }
  }
  // copper spire, belfry and bell
  if (f3 > 0) {
    const sh = 92 * f3, tl = cx - towW / 2;
    ctx.fillStyle = '#6e7a72'; ctx.fillRect(tl - 3, towTop - 4, towW + 6, 5);
    ctx.fillStyle = '#2a2018'; ctx.fillRect(tl + 6, towTop - 22 * Math.min(1, f3 * 2), towW - 12, 18 * Math.min(1, f3 * 2));
    if (f3 >= 0.5 || stage >= 4) {
      const swing = b.ring > 0 ? Math.sin(b.ring * 9) * 0.5 : 0;
      ctx.save(); ctx.translate(cx, towTop - 20); ctx.rotate(swing);
      ctx.fillStyle = '#d9a24e'; ctx.beginPath(); ctx.moveTo(-6, 12); ctx.quadraticCurveTo(-6, 0, 0, 0); ctx.quadraticCurveTo(6, 0, 6, 12); ctx.fill();
      ctx.fillStyle = '#9a6a2a'; ctx.fillRect(-7, 11, 14, 2.5); ctx.restore();
    }
    const sb = towTop - 22;
    ctx.fillStyle = '#4f8a7a'; ctx.beginPath(); ctx.moveTo(tl - 4, sb); ctx.lineTo(cx, sb - sh); ctx.lineTo(tl + towW + 4, sb); ctx.fill();
    ctx.fillStyle = 'rgba(0,0,0,0.18)'; ctx.beginPath(); ctx.moveTo(cx, sb - sh); ctx.lineTo(tl + towW + 4, sb); ctx.lineTo(cx + 3, sb); ctx.fill();
    ctx.strokeStyle = 'rgba(200,240,220,0.35)'; ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) { const yy = sb - sh * i / 4, ww = (towW / 2 + 4) * (1 - i / 4); ctx.beginPath(); ctx.moveTo(cx - ww, yy); ctx.lineTo(cx + ww, yy); ctx.stroke(); }
    if (stage >= 4) { ctx.fillStyle = '#d9b24a'; ctx.fillRect(cx - 1.2, sb - sh - 12, 2.4, 12); ctx.beginPath(); ctx.arc(cx, sb - sh - 13, 2.6, 0, 7); ctx.fill(); }
    // steam stacks either side of the tower
    for (const sx of [bodyL + 4, bodyR - 12]) { ctx.fillStyle = '#9a5a33'; ctx.fillRect(sx, bodyTop - 34, 8, 22); ctx.fillStyle = '#d9a24e'; ctx.fillRect(sx - 1, bodyTop - 36, 10, 3); if (b.built && Math.random() < 0.15) steam((sx + 4) / T, (bodyTop - 38) / T); }
  }
  // the bell rings out
  if (b.built && b.ring > 0) {
    const k = 1 - b.ring / 1.6;
    ctx.strokeStyle = `rgba(255,230,160,${(1 - k) * 0.6})`; ctx.lineWidth = 2;
    for (const rr of [k * 60, k * 110]) { ctx.beginPath(); ctx.arc(cx, towTop - 14, rr, 0, 7); ctx.stroke(); }
  }
  if (b.built) return;
  // scaffolding around whatever is rising, and the delivered loads
  if (stocked(b) || stage > 0) {
    const top = stage === 0 ? base - 18 : stage === 1 ? bodyTop - 4 : stage === 2 ? towTop : towTop - 60;
    ctx.strokeStyle = '#8a6440'; ctx.lineWidth = 1.6;
    for (const px of [X + 3, X + Wp - 3, cx - towW / 2 - 4, cx + towW / 2 + 4]) { ctx.beginPath(); ctx.moveTo(px, base); ctx.lineTo(px, Math.max(top, px < X + 10 || px > X + Wp - 10 ? bodyTop - 4 : top)); ctx.stroke(); }
    for (let yy = base - 14; yy > top; yy -= 14) { ctx.beginPath(); ctx.moveTo(cx - towW / 2 - 4, yy); ctx.lineTo(cx + towW / 2 + 4, yy); ctx.stroke(); }
  }
  let lx = X - 4;
  const inv = b.inv;
  if (inv.stone) { stonePile(lx, base + 10, Math.ceil(Math.min(10, inv.stone / 6)), '#b9b7ae'); lx += 24; }
  if (inv.timber) { for (let i = 0; i < Math.min(6, Math.ceil(inv.timber / 5)); i++) { ctx.fillStyle = i % 2 ? '#d9a868' : '#e6b97a'; ctx.fillRect(lx, base + 10 - i * 3, 20, 2.6); } lx += 24; }
  if (inv.iron) { for (let i = 0; i < Math.min(6, Math.ceil(inv.iron / 3)); i++) { ctx.fillStyle = '#7f95a3'; ctx.fillRect(lx + (i % 3) * 6, base + 8 - Math.floor(i / 3) * 3, 5, 3); } lx += 22; }
  if (inv.gears) { for (let i = 0; i < Math.min(5, Math.ceil(inv.gears / 6)); i++) drawGear(lx + 4 + (i % 3) * 7, base + 8 - Math.floor(i / 3) * 6, 3.2, 7, i, '#d9b24a'); lx += 24; }
  if (inv.copper) { stonePile(lx, base + 10, Math.ceil(Math.min(8, inv.copper / 4)), RES_COL.copper); lx += 24; }
  if (inv.cloth) { sacks(lx + 3, base + 10, Math.ceil(inv.cloth / 4), RES_COL.cloth); }
  // stage progress
  const done = (stage + t) / ENGINE_STAGES.length;
  ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(X + 4, Y - 8, Wp - 8, 5);
  ctx.fillStyle = '#e0b85c'; ctx.fillRect(X + 4, Y - 8, (Wp - 8) * done, 5);
}

// ---- town pieces
const sameAt = (b, dx, dy) => { const o = occ[key(b.x + dx, b.y + dy)]; const n = o >= 0 ? byId.get(o) : null; return !!n && n.type === b.type && n.built && n.x === b.x + dx && n.y === b.y + dy; };
function softShadow(x, y, rx, ry, a) { ctx.fillStyle = `rgba(20,30,10,${a || 0.22})`; ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, 7); ctx.fill(); }
// a box seen in 3/4 view: top face, front face; joins run on into matching neighbors
function joinedBox(b, X, Y, inset, h, top, front, tex) {
  const L = sameAt(b, -1, 0), R = sameAt(b, 1, 0), U = sameAt(b, 0, -1), D = sameAt(b, 0, 1);
  const x0 = X + (L ? 0 : inset), x1 = X + T - (R ? 0 : inset), y0 = Y + (U ? 0 : inset + 4), y1 = Y + T - (D ? 0 : inset);
  ctx.fillStyle = 'rgba(20,30,10,0.22)'; ctx.fillRect(x0 + 3, y1 - 2, x1 - x0, 5);
  ctx.fillStyle = front; ctx.fillRect(x0, y1 - h, x1 - x0, h);
  ctx.fillStyle = top; ctx.fillRect(x0, y0 - h, x1 - x0, y1 - y0);
  if (tex) tex(x0, y0 - h, x1, y1 - h, y1);
}
function drawDecorSite(b, X, Y, Wp, Hp, t) {
  ctx.fillStyle = 'rgba(140,110,70,0.35)'; ctx.fillRect(X + 3, Y + 3, Wp - 6, Hp - 6);
  ctx.strokeStyle = 'rgba(80,55,30,0.75)'; ctx.setLineDash([3, 3]); ctx.lineWidth = 1.2; ctx.strokeRect(X + 3, Y + 3, Wp - 6, Hp - 6); ctx.setLineDash([]);
  ctx.fillStyle = '#7a5434'; ctx.fillRect(X + 3, Y + 1, 2, 6); ctx.fillRect(X + Wp - 5, Y + Hp - 7, 2, 6);
  ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(X + 3, Y - 4, Wp - 6, 3);
  ctx.fillStyle = '#e0b85c'; ctx.fillRect(X + 3, Y - 4, (Wp - 6) * Math.min(1, t), 3);
}
function drawDecor(b, X, Y, Wp, Hp) {
  const sa = snowAmt(), r = mulberry32(b.id * 977);
  const cx = X + Wp / 2;
  switch (b.type) {
    case 'bench': {
      softShadow(cx + 3, Y + 22, 13, 3.5);
      ctx.fillStyle = '#3c2c1e'; for (const lx of [cx - 10, cx + 8]) ctx.fillRect(lx, Y + 14, 2, 8);
      ctx.fillStyle = '#7a5130'; ctx.fillRect(cx - 12, Y + 7, 24, 3); ctx.fillRect(cx - 12, Y + 11, 24, 2);   // backrest slats
      ctx.fillStyle = '#9a6a3e'; ctx.fillRect(cx - 13, Y + 15, 26, 4);
      ctx.fillStyle = '#b8844f'; ctx.fillRect(cx - 13, Y + 15, 26, 1.5);
      ctx.fillStyle = '#2d241c'; ctx.fillRect(cx - 13, Y + 6, 2, 13); ctx.fillRect(cx + 11, Y + 6, 2, 13);   // iron ends
      if (sa > 0) { ctx.globalAlpha = sa * 0.9; ctx.fillStyle = '#f4f7fa'; ctx.fillRect(cx - 13, Y + 14, 26, 2); ctx.globalAlpha = 1; }
      break;
    }
    case 'flowers': {
      const L = sameAt(b, -1, 0), R = sameAt(b, 1, 0);
      const x0 = X + (L ? 0 : 3), x1 = X + T - (R ? 0 : 3);
      ctx.fillStyle = 'rgba(20,30,10,0.2)'; ctx.fillRect(x0 + 2, Y + 27, x1 - x0, 3);
      ctx.fillStyle = '#9b958a'; ctx.fillRect(x0, Y + 9, x1 - x0, 19);
      ctx.fillStyle = '#b9b3a6'; ctx.fillRect(x0, Y + 9, x1 - x0, 2);
      ctx.fillStyle = '#5a3f28'; ctx.fillRect(x0 + (L ? 0 : 2), Y + 11, x1 - x0 - (L ? 0 : 2) - (R ? 0 : 2), 14);
      const pal = [['#e25a6a', '#f2c84a'], ['#9a6ad0', '#f2f2f2'], ['#f08a3a', '#f4e070'], ['#e86aa8', '#c9e0f0']][(b.id * 7) % 4];
      if (sa < 0.6) for (let i = 0; i < 16; i++) {
        const fx = x0 + 3 + r() * (x1 - x0 - 6), fy = Y + 13 + r() * 10;
        ctx.fillStyle = '#3f7a32'; ctx.fillRect(fx - 0.5, fy, 1, 3);
        ctx.fillStyle = pal[i % 2]; ctx.beginPath(); ctx.arc(fx, fy, 1.7, 0, 7); ctx.fill();
      }
      if (sa > 0) { ctx.globalAlpha = sa * 0.85; ctx.fillStyle = '#f4f7fa'; ctx.fillRect(x0, Y + 9, x1 - x0, 16); ctx.globalAlpha = 1; }
      break;
    }
    case 'hedge': {
      joinedBox(b, X, Y, 4, 9, mix('#3f7a34', '#e8eef2', sa * 0.8), '#2c5a27', (x0, y0, x1, y1, yb) => {
        ctx.fillStyle = 'rgba(120,180,90,0.35)'; for (let i = 0; i < 7; i++) { ctx.beginPath(); ctx.arc(x0 + r() * (x1 - x0), y0 + r() * (y1 - y0), 1.6, 0, 7); ctx.fill(); }
        ctx.fillStyle = 'rgba(15,40,15,0.35)'; for (let i = 0; i < 5; i++) ctx.fillRect(x0 + r() * (x1 - x0 - 2), y1 + 2 + r() * 5, 2, 2);
      });
      break;
    }
    case 'gwall': {
      joinedBox(b, X, Y, 8, 8, mix('#b3ada0', '#eef2f4', sa * 0.8), '#8d877b', (x0, y0, x1, y1, yb) => {
        ctx.strokeStyle = 'rgba(50,45,40,0.35)'; ctx.lineWidth = 1;
        for (let yy = y1 + 1; yy < yb; yy += 4) for (let xx = x0 + ((yy | 0) % 8 ? 0 : 3); xx < x1; xx += 6) { ctx.strokeRect(xx + 0.5, yy + 0.5, 5, 3); }
      });
      break;
    }
    case 'avtree': {
      const sway = Math.sin(frameT * 1.1 + b.id) * 0.7;
      softShadow(cx + 7, Y + 24, 12, 5);
      ctx.fillStyle = '#5d4330'; ctx.fillRect(cx - 2, Y + 6, 4, 18);
      ctx.fillStyle = '#7a5a40'; ctx.fillRect(cx - 2, Y + 6, 1.5, 18);
      const c1 = mix('#4f8a3a', '#9a8a52', sa * 0.6), c2 = mix('#6aa448', '#b3a060', sa * 0.6);
      ctx.fillStyle = c1; ctx.beginPath(); ctx.ellipse(cx + sway, Y - 2, 12, 14, 0, 0, 7); ctx.fill();
      ctx.fillStyle = c2; ctx.beginPath(); ctx.ellipse(cx - 3 + sway, Y - 6, 8, 9, 0, 0, 7); ctx.fill();
      ctx.fillStyle = sa > 0.5 ? '#f2f5f8' : '#86bd5c'; ctx.beginPath(); ctx.arc(cx - 5 + sway, Y - 10, 3.5, 0, 7); ctx.fill();
      break;
    }
    case 'lamp': {
      softShadow(cx + 4, Y + 24, 6, 2.5);
      ctx.fillStyle = '#4a4a48'; ctx.fillRect(cx - 4, Y + 20, 8, 4);
      ctx.fillStyle = '#2a2a2a'; ctx.fillRect(cx - 1.2, Y - 8, 2.4, 29);
      ctx.fillStyle = '#b8892f'; ctx.fillRect(cx - 3, Y + 2, 6, 2);
      const lit = b.powered;
      ctx.fillStyle = '#2a2a2a'; ctx.beginPath(); ctx.moveTo(cx - 5, Y - 9); ctx.lineTo(cx + 5, Y - 9); ctx.lineTo(cx, Y - 14); ctx.fill();
      ctx.fillStyle = lit ? '#ffe6a0' : '#a7b2b4'; ctx.fillRect(cx - 3.5, Y - 9, 7, 7);
      ctx.strokeStyle = '#2a2a2a'; ctx.lineWidth = 1; ctx.strokeRect(cx - 3.5, Y - 9, 7, 7); ctx.beginPath(); ctx.moveTo(cx, Y - 9); ctx.lineTo(cx, Y - 2); ctx.stroke();
      ctx.fillStyle = '#2a2a2a'; ctx.fillRect(cx - 4.5, Y - 2.5, 9, 1.5);
      break;
    }
    case 'cross': {
      softShadow(cx + 4, Y + 25, 13, 4);
      ctx.fillStyle = '#8f897d'; ctx.fillRect(cx - 13, Y + 18, 26, 7); ctx.fillStyle = '#aaa395'; ctx.fillRect(cx - 13, Y + 16, 26, 3);
      ctx.fillStyle = '#9a9488'; ctx.fillRect(cx - 9, Y + 11, 18, 6); ctx.fillStyle = '#b6af9f'; ctx.fillRect(cx - 9, Y + 9, 18, 3);
      ctx.fillStyle = '#a49d8f'; ctx.fillRect(cx - 2.5, Y - 14, 5, 24); ctx.fillStyle = '#c1baa9'; ctx.fillRect(cx - 2.5, Y - 14, 1.6, 24);
      ctx.fillStyle = '#a49d8f'; ctx.fillRect(cx - 7, Y - 9, 14, 4); ctx.fillStyle = '#c1baa9'; ctx.fillRect(cx - 7, Y - 9, 14, 1.4);
      if (sa > 0) { ctx.globalAlpha = sa * 0.85; ctx.fillStyle = '#f4f7fa'; ctx.fillRect(cx - 13, Y + 16, 26, 2); ctx.fillRect(cx - 9, Y + 9, 18, 2); ctx.globalAlpha = 1; }
      break;
    }
    case 'statue': {
      softShadow(cx + 6, Y + 25, 13, 4);
      ctx.fillStyle = '#9a9488'; ctx.fillRect(cx - 9, Y + 6, 18, 19); ctx.fillStyle = '#b8b1a2'; ctx.fillRect(cx - 10, Y + 4, 20, 3); ctx.fillRect(cx - 10, Y + 22, 20, 3);
      ctx.fillStyle = 'rgba(60,55,50,0.35)'; ctx.fillRect(cx - 5, Y + 11, 10, 6);
      const cu = '#4f9a84', cud = '#3a7a68', cul = '#74bba3';
      ctx.fillStyle = cud; ctx.fillRect(cx - 4, Y - 8, 3.5, 12); ctx.fillRect(cx + 0.5, Y - 8, 3.5, 12);   // legs
      ctx.fillStyle = cu; ctx.beginPath(); ctx.moveTo(cx - 6, Y - 6); ctx.lineTo(cx + 6, Y - 6); ctx.lineTo(cx + 4.5, Y - 21); ctx.lineTo(cx - 4.5, Y - 21); ctx.fill();   // coat
      ctx.fillStyle = cul; ctx.fillRect(cx - 4.5, Y - 21, 2, 15);
      ctx.strokeStyle = cu; ctx.lineWidth = 2.6; ctx.beginPath(); ctx.moveTo(cx + 4, Y - 19); ctx.lineTo(cx + 9, Y - 27); ctx.stroke();   // raised arm
      ctx.beginPath(); ctx.moveTo(cx - 4, Y - 19); ctx.lineTo(cx - 6, Y - 11); ctx.stroke();
      ctx.fillStyle = cu; ctx.beginPath(); ctx.arc(cx, Y - 25, 3.8, 0, 7); ctx.fill(); ctx.fillStyle = cul; ctx.beginPath(); ctx.arc(cx - 1.2, Y - 26, 1.6, 0, 7); ctx.fill();
      if (sa > 0) { ctx.globalAlpha = sa * 0.85; ctx.fillStyle = '#f4f7fa'; ctx.fillRect(cx - 10, Y + 4, 20, 2); ctx.fillRect(cx - 3, Y - 29, 6, 2); ctx.globalAlpha = 1; }
      break;
    }
    case 'fountain': {
      const fy = Y + Hp / 2 + 4;
      softShadow(cx + 5, fy + 8, 30, 14, 0.2);
      ctx.fillStyle = '#8f897c'; ctx.beginPath(); ctx.ellipse(cx, fy + 4, 28, 16, 0, 0, 7); ctx.fill();   // basin wall
      ctx.fillStyle = '#c2bba9'; ctx.beginPath(); ctx.ellipse(cx, fy, 28, 16, 0, 0, 7); ctx.fill();       // rim
      const wc = sa > 0.6 && isWinter() ? '#cfe3ec' : '#4f9db8';
      ctx.fillStyle = wc; ctx.beginPath(); ctx.ellipse(cx, fy, 23, 12, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 1;
      for (let i = 0; i < 2; i++) { const k = ((frameT * 0.6 + i * 0.5) % 1); ctx.globalAlpha = 1 - k; ctx.beginPath(); ctx.ellipse(cx, fy, 5 + k * 16, 2.5 + k * 8, 0, 0, 7); ctx.stroke(); }
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#a7a090'; ctx.fillRect(cx - 3, fy - 18, 6, 18);   // pillar
      ctx.fillStyle = '#c2bba9'; ctx.beginPath(); ctx.ellipse(cx, fy - 18, 9, 4, 0, 0, 7); ctx.fill();
      ctx.fillStyle = wc; ctx.beginPath(); ctx.ellipse(cx, fy - 18.5, 6.5, 2.6, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#b8892f'; ctx.fillRect(cx - 1, fy - 26, 2, 8);   // brass spout
      if (!(sa > 0.6 && isWinter())) {
        ctx.strokeStyle = 'rgba(200,235,245,0.8)'; ctx.lineWidth = 1.3;
        for (const d of [-1, 1]) { ctx.beginPath(); ctx.moveTo(cx, fy - 26); ctx.quadraticCurveTo(cx + d * 6, fy - 33, cx + d * 9, fy - 18); ctx.stroke(); }
        if (Math.random() < 0.3) particles.push({ x: cx / T + (Math.random() - 0.5) * 0.5, y: (fy - 26) / T, vx: (Math.random() - 0.5) * 0.8, vy: -0.6, g: 3, life: 0.45, max: 0.45, s: 0.03, c: '#d8f0f6' });
      }
      break;
    }
    case 'bandstand': {
      const by = Y + Hp - 10;
      softShadow(cx + 8, by + 4, 44, 16, 0.22);
      const oct = (rx, ry, yy) => { ctx.beginPath(); for (let i = 0; i < 8; i++) { const a = (i + 0.5) / 8 * Math.PI * 2; ctx[i ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * rx, yy + Math.sin(a) * ry); } ctx.closePath(); };
      ctx.fillStyle = '#8f897c'; oct(42, 18, by + 3); ctx.fill();
      ctx.fillStyle = '#b6ae9c'; oct(42, 18, by - 3); ctx.fill();
      ctx.fillStyle = '#9b6b40'; oct(36, 15, by - 4); ctx.fill();   // boards
      ctx.strokeStyle = 'rgba(60,40,20,0.3)'; ctx.lineWidth = 1; for (let i = -30; i <= 30; i += 6) { ctx.beginPath(); ctx.moveTo(cx + i, by - 16); ctx.lineTo(cx + i, by + 8); ctx.stroke(); }
      // posts (back ones first, front after)
      const posts = []; for (let i = 0; i < 8; i++) { const a = (i + 0.5) / 8 * Math.PI * 2; posts.push([cx + Math.cos(a) * 33, by - 4 + Math.sin(a) * 13.5]); }
      ctx.fillStyle = '#e8e2d2';
      for (const [px, py] of posts) ctx.fillRect(px - 1.5, py - 34, 3, 34);
      ctx.strokeStyle = '#e8e2d2'; ctx.lineWidth = 1.2;   // railing
      ctx.beginPath(); for (let i = 0; i <= 8; i++) { const [px, py] = posts[i % 8]; if (i === 0 || i === 2) { ctx.moveTo(px, py - 8); continue; } ctx.lineTo(px, py - 8); } ctx.stroke();
      // copper dome roof
      const ry = by - 40;
      ctx.fillStyle = '#3a7a68'; oct(40, 16, ry + 2); ctx.fill();
      ctx.fillStyle = mix('#4f9a84', '#eef2f4', sa * 0.85); ctx.beginPath(); ctx.ellipse(cx, ry, 40, 16, 0, Math.PI, 0); ctx.quadraticCurveTo(cx + 22, ry - 34, cx, ry - 36); ctx.quadraticCurveTo(cx - 22, ry - 34, cx - 40, ry); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.beginPath(); ctx.moveTo(cx - 30, ry - 4); ctx.quadraticCurveTo(cx - 18, ry - 28, cx - 2, ry - 34); ctx.lineTo(cx - 6, ry - 26); ctx.quadraticCurveTo(cx - 18, ry - 18, cx - 22, ry - 3); ctx.fill();
      ctx.fillStyle = '#b8892f'; ctx.fillRect(cx - 1.5, ry - 46, 3, 11); ctx.beginPath(); ctx.arc(cx, ry - 47, 2.6, 0, 7); ctx.fill();
      break;
    }
  }
}
// a building being moved: scaffolding rises at the new spot as the builders carry it over
// a building waiting to move: a pulsing gold frame where it stands now and a badge with an arrow, so it reads as "on its way" at a glance
function drawMoving(b) {
  const ko = kOff(b), X = (b.x + ko[0]) * T, Y = (b.y + ko[1]) * T, Wp = b.w * T, Hp = b.h * T, pu = 0.55 + 0.45 * Math.sin(frameT * 4);
  const up = b.w === 1 ? 14 : b.type === 'engine' ? 70 : 26;   // frame the drawing, which rises above its tiles
  ctx.fillStyle = `rgba(240,200,90,${0.12 + 0.1 * pu})`; ctx.fillRect(X + 1, Y - up, Wp - 2, Hp + up - 1);
  ctx.strokeStyle = `rgba(245,205,95,${0.55 + 0.45 * pu})`; ctx.lineWidth = 2.5; ctx.setLineDash([6, 4]); ctx.lineDashOffset = -frameT * 12;
  ctx.strokeRect(X + 1, Y - up, Wp - 2, Hp + up - 1); ctx.setLineDash([]); ctx.lineDashOffset = 0;
  const bx = X + Wp - 2, by = Y - up;
  ctx.fillStyle = '#e0b85c'; ctx.beginPath(); ctx.arc(bx, by, 7, 0, 7); ctx.fill(); ctx.strokeStyle = '#24190c'; ctx.lineWidth = 1.2; ctx.stroke();
  const a = Math.atan2(b.mv.y - b.y, b.mv.x - b.x);
  ctx.save(); ctx.translate(bx, by); ctx.rotate(a); ctx.fillStyle = '#24190c';
  ctx.fillRect(-4, -1, 5, 2); ctx.beginPath(); ctx.moveTo(4.5, 0); ctx.lineTo(0.5, -3.5); ctx.lineTo(0.5, 3.5); ctx.fill(); ctx.restore();
}
function drawMoveSite(b) {
  const m = b.mv, mo = KERB_OFF[m.side ?? 4], X = (m.x + mo[0]) * T, Y = (m.y + mo[1]) * T, Wp = b.w * T, Hp = b.h * T, t = Math.min(1, m.prog / moveWork(b));
  ctx.fillStyle = 'rgba(240,210,130,0.16)'; ctx.fillRect(X + 2, Y + 2, Wp - 4, Hp - 4);
  ctx.strokeStyle = 'rgba(240,210,130,0.85)'; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.5; ctx.strokeRect(X + 2, Y + 2, Wp - 4, Hp - 4); ctx.setLineDash([]);
  if (b.w > 1) {
    const hgt = (b.type === 'engine' ? 80 : 26) * t;
    ctx.strokeStyle = '#8a6440'; ctx.lineWidth = 2.5;
    for (const px of [X + 5, X + Wp - 5, X + Wp / 2]) { ctx.beginPath(); ctx.moveTo(px, Y + Hp); ctx.lineTo(px, Y + Hp - 4 - hgt); ctx.stroke(); }
    if (t > 0.3) { ctx.beginPath(); ctx.moveTo(X + 5, Y + Hp - hgt); ctx.lineTo(X + Wp - 5, Y + Hp - hgt); ctx.stroke(); }
  }
  ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(X + 4, Y - 6, Wp - 8, 5);
  ctx.fillStyle = '#e0b85c'; ctx.fillRect(X + 4, Y - 6, (Wp - 8) * t, 5);
}
function drawSite(b, X, Y, Wp, Hp) {
  const t = b.prog / BT[b.type].build;
  ctx.fillStyle = 'rgba(140,110,70,0.45)'; ctx.fillRect(X + 2, Y + 4, Wp - 4, Hp - 4);
  ctx.strokeStyle = 'rgba(80,55,30,0.7)'; ctx.setLineDash([4, 3]); ctx.lineWidth = 1.2; ctx.strokeRect(X + 2, Y + 4, Wp - 4, Hp - 4); ctx.setLineDash([]);
  const hgt = 26 * t;
  ctx.strokeStyle = '#8a6440'; ctx.lineWidth = 2.5;
  for (const px of [X + 5, X + Wp - 5, X + Wp / 2]) { ctx.beginPath(); ctx.moveTo(px, Y + Hp); ctx.lineTo(px, Y + Hp - 4 - hgt); ctx.stroke(); }
  if (t > 0.3) { ctx.beginPath(); ctx.moveTo(X + 5, Y + Hp - hgt); ctx.lineTo(X + Wp - 5, Y + Hp - hgt); ctx.stroke(); }
  logPile(X + Wp - 10, Y + Hp + 2, 3);
  ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(X + 4, Y - 6, Wp - 8, 5);
  ctx.fillStyle = '#e0b85c'; ctx.fillRect(X + 4, Y - 6, (Wp - 8) * t, 5);
}

// trees, bushes and rocks are stills (Noah: the sway only showed up close), painted once per look and stamped.
// Their size and shape are rounded to a few steps so neighbours share images.
const NODE_BOX = { oak: [-48, -98, 104, 108], tree: [-28, -62, 60, 70], bush: [-14, -18, 30, 24] };
function drawNode(nd) {
  const sa = snowAmt();
  if (nd.young && nd.amt <= 0) return drawSapling(nd, nd.x * T, nd.y * T, sa);
  const vq = Math.round(nd.v * 16) / 16, fr = nd.max ? Math.round(nd.amt / nd.max * 4) / 4 : 1;
  const tree = nd.k === 'tree' || nd.k === 'oak';
  const look = tree ? (nd.amt <= 0 ? 'x' : vq + ',' + fr) : nd.k === 'bush' ? vq + ',' + nd.amt : nd.id;
  const bx = NODE_BOX[nd.k] || [-22, -24, 44, 30];
  spriteDraw('n' + nd.k + look + 's' + Math.round(sa * 20), nd.x * T, nd.y * T, bx[0], bx[1], bx[2], bx[3], (x, y) => nodePaint(nd, x, y, vq, fr, sa), false);
}
function nodePaint(nd, x, y, v, fr, sa) {
  if (nd.k === 'tree') {
    if (nd.amt <= 0) {
      ctx.fillStyle = '#6b4a2c'; ctx.beginPath(); ctx.ellipse(x, y, 4.5, 3, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#c9a46a'; ctx.beginPath(); ctx.ellipse(x, y - 1, 3.5, 2, 0, 0, 7); ctx.fill();
      return;
    }
    const s = (0.8 + v * 0.35) * (0.7 + 0.3 * fr);
    ctx.fillStyle = 'rgba(20,40,10,0.28)'; ctx.beginPath(); ctx.ellipse(x + 6 * s, y + 1, 11 * s, 5 * s, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#5a3c22'; ctx.fillRect(x - 2, y - 9 * s, 4, 9 * s + 1);
    const sway = 0;
    if (v > 0.62) {
      for (let i = 0; i < 3; i++) {
        const ty = y - 8 * s - i * 8 * s, tw = (12 - i * 3) * s;
        ctx.fillStyle = i === 0 ? '#2f5a33' : i === 1 ? '#376a3a' : '#437a43';
        ctx.beginPath(); ctx.moveTo(x - tw + sway, ty + 4 * s); ctx.lineTo(x + sway * 1.5, ty - 10 * s); ctx.lineTo(x + tw + sway, ty + 4 * s); ctx.fill();
        if (sa > 0) { ctx.globalAlpha = sa * 0.85; ctx.fillStyle = '#f2f5f8'; ctx.beginPath(); ctx.moveTo(x - tw * 0.5 + sway, ty - 2 * s); ctx.lineTo(x + sway * 1.5, ty - 10 * s); ctx.lineTo(x + tw * 0.5 + sway, ty - 2 * s); ctx.fill(); ctx.globalAlpha = 1; }
      }
    } else {
      const cy = y - 17 * s;
      const c1 = mix('#356b2e', '#7a6a3a', sa * 0.7), c2 = mix('#4a8638', '#8f7a46', sa * 0.7);
      ctx.fillStyle = c1; ctx.beginPath(); ctx.arc(x + sway, cy + 2 * s, 11 * s, 0, 7); ctx.fill();
      ctx.fillStyle = c2; ctx.beginPath(); ctx.arc(x - 3 * s + sway, cy - 2 * s, 8 * s, 0, 7); ctx.fill();
      ctx.fillStyle = sa > 0.5 ? '#f2f5f8' : '#5f9c45'; ctx.beginPath(); ctx.arc(x - 4 * s + sway, cy - 5 * s, 4.5 * s, 0, 7); ctx.fill();
    }
    return;
  }
  if (nd.k === 'oak') {
    if (nd.amt <= 0) {
      ctx.fillStyle = 'rgba(20,40,10,0.25)'; ctx.beginPath(); ctx.ellipse(x + 3, y + 2, 13, 5, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#5a3c22'; ctx.beginPath(); ctx.ellipse(x, y, 10, 5.5, 0, 0, 7); ctx.fill();
      ctx.fillStyle = '#c9a46a'; ctx.beginPath(); ctx.ellipse(x, y - 2, 8.5, 4, 0, 0, 7); ctx.fill();
      ctx.strokeStyle = '#9a7442'; ctx.lineWidth = 0.7; for (const r of [2.5, 5, 7]) { ctx.beginPath(); ctx.ellipse(x, y - 2, r, r * 0.47, 0, 0, 7); ctx.stroke(); }
      return;
    }
    const s = (1.45 + v * 0.35) * (0.8 + 0.2 * fr), sway = 0;
    ctx.fillStyle = 'rgba(20,40,10,0.3)'; ctx.beginPath(); ctx.ellipse(x + 9 * s, y + 2, 17 * s, 7 * s, 0, 0, 7); ctx.fill();
    // gnarled trunk and roots
    ctx.fillStyle = '#4a3220';
    ctx.beginPath(); ctx.moveTo(x - 7 * s, y + 1); ctx.quadraticCurveTo(x - 3 * s, y - 4 * s, x - 3 * s, y - 16 * s); ctx.lineTo(x + 3 * s, y - 16 * s); ctx.quadraticCurveTo(x + 3 * s, y - 4 * s, x + 8 * s, y + 1); ctx.fill();
    ctx.fillStyle = 'rgba(255,230,180,0.12)'; ctx.fillRect(x - 2.5 * s, y - 15 * s, 1.6 * s, 13 * s);
    ctx.fillStyle = '#5f7f3a'; ctx.fillRect(x - 3 * s, y - 9 * s, 2 * s, 3 * s);   // moss
    const cy = y - 27 * s;
    const c1 = mix('#24452a', '#5e5a3c', sa * 0.6), c2 = mix('#2f5a30', '#6f6a46', sa * 0.6), c3 = mix('#3f6d38', '#7d7650', sa * 0.6);
    ctx.fillStyle = c1;
    for (const [ox, oy, r] of [[-11, 4, 11], [11, 4, 11], [0, 6, 12], [-6, -6, 11], [7, -6, 11]]) { ctx.beginPath(); ctx.arc(x + (ox + sway) * s, cy + oy * s, r * s, 0, 7); ctx.fill(); }
    ctx.fillStyle = c2;
    for (const [ox, oy, r] of [[-7, -2, 8], [6, -3, 8], [0, -10, 8]]) { ctx.beginPath(); ctx.arc(x + (ox + sway) * s, cy + oy * s, r * s, 0, 7); ctx.fill(); }
    ctx.fillStyle = sa > 0.5 ? '#f2f5f8' : c3;
    for (const [ox, oy, r] of [[-8, -6, 4], [3, -13, 4.5], [8, -6, 3.5]]) { ctx.beginPath(); ctx.arc(x + (ox + sway) * s, cy + oy * s, r * s, 0, 7); ctx.fill(); }
    return;
  }
  if (nd.k === 'bush') {
    ctx.fillStyle = 'rgba(20,40,10,0.25)'; ctx.beginPath(); ctx.ellipse(x + 3, y + 1, 9, 4, 0, 0, 7); ctx.fill();
    ctx.fillStyle = mix('#3f6e31', '#6d6a4a', sa * 0.6); ctx.beginPath(); ctx.arc(x - 4, y - 4, 6, 0, 7); ctx.arc(x + 4, y - 4, 6, 0, 7); ctx.arc(x, y - 8, 6, 0, 7); ctx.fill();
    ctx.fillStyle = sa > 0.5 ? '#eef2f5' : '#558a3f'; ctx.beginPath(); ctx.arc(x - 2, y - 9, 3.5, 0, 7); ctx.fill();
    ctx.fillStyle = RES_COL.food;
    for (let i = 0; i < nd.amt; i++) { const a = v * 9 + i * 1.9; ctx.beginPath(); ctx.arc(x + Math.cos(a) * 5, y - 6 + Math.sin(a) * 3.5, 1.7, 0, 7); ctx.fill(); }
    return;
  }
  const col = nd.k === 'stone' ? '#a4a39b' : nd.k === 'ore' ? '#8d6e5c' : nd.k === 'copper' ? '#9a6a4c' : '#4a4642';
  ctx.fillStyle = 'rgba(20,30,10,0.28)'; ctx.beginPath(); ctx.ellipse(x + 4, y + 1, 12, 5, 0, 0, 7); ctx.fill();
  const r = mulberry32(nd.id * 7);
  for (let i = 0; i < 3; i++) {
    const ox = (r() - 0.5) * 12, oy = -r() * 5, s = 6 + r() * 4;
    ctx.fillStyle = shade(col, -0.22); ctx.beginPath(); ctx.moveTo(x + ox - s, y + oy); ctx.lineTo(x + ox - s * 0.6, y + oy - s * 1.1); ctx.lineTo(x + ox + s * 0.5, y + oy - s * 1.2); ctx.lineTo(x + ox + s, y + oy); ctx.fill();
    ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(x + ox - s * 0.6, y + oy - s * 1.1); ctx.lineTo(x + ox + s * 0.5, y + oy - s * 1.2); ctx.lineTo(x + ox + s * 0.2, y + oy - s * 0.5); ctx.lineTo(x + ox - s * 0.7, y + oy - s * 0.4); ctx.fill();
    if (nd.k === 'ore') { ctx.fillStyle = '#e07a3c'; for (let j = 0; j < 3; j++) ctx.fillRect(x + ox + (r() - 0.5) * s, y + oy - r() * s, 2, 2); }
    if (nd.k === 'copper') { for (let j = 0; j < 4; j++) { ctx.fillStyle = j % 2 ? '#5fb08e' : '#e08a4a'; ctx.fillRect(x + ox + (r() - 0.5) * s, y + oy - r() * s, 2, 2); } }
    if (nd.k === 'coal') { ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.fillRect(x + ox - 1, y + oy - s * 0.9, 2, 1.2); }
    if (sa > 0 && nd.k !== 'coal') { ctx.globalAlpha = sa * 0.7; ctx.fillStyle = '#f2f5f8'; ctx.fillRect(x + ox - s * 0.5, y + oy - s * 1.15, s, 2); ctx.globalAlpha = 1; }
  }
}

// a carter drives a horse cart, or a steam wagon once the yard is fitted with them
function drawCart(p, yd) {
  const x = p.x * T, y = p.y * T, d = p.dir, moving = p.q[0] && p.q[0].a === 'walk', ph = p.ph;
  ctx.fillStyle = 'rgba(20,30,10,0.3)'; ctx.beginPath(); ctx.ellipse(x + 2, y + 1, 17, 3.2, 0, 0, 7); ctx.fill();
  const bx = x - d * 6;
  // load on the bed
  const goods = []; if (p.cart) for (const r in p.cart) for (let i = 0; i < Math.ceil(p.cart[r] / 4); i++) goods.push(r);
  // wheels
  const wheel = (wx, r) => {
    ctx.fillStyle = '#3b2a1c'; ctx.beginPath(); ctx.arc(wx, y - r, r, 0, 7); ctx.fill();
    ctx.strokeStyle = '#9a7a52'; ctx.lineWidth = 0.8; const a0 = moving ? -ph * 0.5 * d : 0;
    for (let i = 0; i < 3; i++) { const a = a0 + i * Math.PI / 3; ctx.beginPath(); ctx.moveTo(wx - Math.cos(a) * r, y - r - Math.sin(a) * r); ctx.lineTo(wx + Math.cos(a) * r, y - r + Math.sin(a) * r); ctx.stroke(); }
  };
  if (yd.lvl) {   // steam wagon: a brass boiler up front, cargo bed behind
    ctx.fillStyle = '#4a3a2c'; ctx.fillRect(bx - 12, y - 11, 30, 4);
    const gr = ctx.createLinearGradient(0, y - 18, 0, y - 9); gr.addColorStop(0, '#f3d27a'); gr.addColorStop(1, '#8a6224');
    ctx.fillStyle = gr; ctx.beginPath(); ctx.roundRect(x + d * 4 - 7, y - 19, 14, 9, 4); ctx.fill();
    ctx.fillStyle = '#5a3f22'; ctx.fillRect(x + d * 8 - 1.5, y - 27, 3, 9); ctx.fillStyle = '#d9a24e'; ctx.fillRect(x + d * 8 - 2.5, y - 28, 5, 2);
    if (moving && Math.random() < 0.18) smoke((x + d * 8) / T, (y - 29) / T);
    ctx.fillStyle = '#6b4a2c'; ctx.fillRect(bx - 12, y - 15, 13, 5);
    wheel(bx - 8, 4); wheel(x + d * 6, 5);
  } else {        // horse and cart
    const hx = x + d * 12, legs = moving ? Math.sin(ph * 0.9) * 2.5 : 0;
    ctx.strokeStyle = '#4a3020'; ctx.lineWidth = 1.6;
    ctx.beginPath(); for (const [lx, s] of [[-5, 1], [-2, -1], [3, 1], [6, -1]]) { ctx.moveTo(hx + lx * d, y - 9); ctx.lineTo(hx + lx * d + legs * s, y); } ctx.stroke();
    ctx.fillStyle = '#7a4e2c'; ctx.beginPath(); ctx.ellipse(hx, y - 11, 8.5, 4.5, 0, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.moveTo(hx + d * 5, y - 13); ctx.lineTo(hx + d * 9, y - 20); ctx.lineTo(hx + d * 12, y - 18); ctx.lineTo(hx + d * 8, y - 11); ctx.fill();
    ctx.fillStyle = '#3a2418'; ctx.fillRect(hx + d * 6 - 1, y - 21, 2, 6); ctx.beginPath(); ctx.moveTo(hx - d * 8, y - 13); ctx.lineTo(hx - d * 11, y - 6); ctx.lineTo(hx - d * 9, y - 6); ctx.fill();
    ctx.strokeStyle = '#5a3c22'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(bx + d * 10, y - 10); ctx.lineTo(hx - d * 2, y - 11); ctx.stroke();
    ctx.fillStyle = '#7a5434'; ctx.fillRect(bx - 11, y - 14, 22, 6);
    ctx.fillStyle = '#5a3c22'; ctx.fillRect(bx - 11, y - 9, 22, 1.6);
    wheel(bx, 5);
  }
  for (let i = 0; i < Math.min(8, goods.length); i++) {
    const gx = bx - 9 + (i % 4) * 5, gy = y - 19 - Math.floor(i / 4) * 4;
    ctx.fillStyle = RES_COL[goods[i]]; ctx.fillRect(gx, gy, 4.5, 4); ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 0.6; ctx.strokeRect(gx, gy, 4.5, 4);
  }
  // the driver
  const dx = yd.lvl ? bx + d * 4 : bx + d * 9, dy = y - 15;
  ctx.fillStyle = BT.carter.shirt; ctx.beginPath(); ctx.roundRect(dx - 3, dy - 8, 6, 8, 2); ctx.fill();
  ctx.fillStyle = p.skin; ctx.beginPath(); ctx.arc(dx, dy - 11, 3.1, 0, 7); ctx.fill();
  ctx.fillStyle = '#3a2a1c'; ctx.fillRect(dx - 4, dy - 14, 8, 1.6); ctx.fillRect(dx - 2.6, dy - 17, 5.2, 3);
  if (sel && sel.p === p.id) { ctx.strokeStyle = '#f0d28a'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.ellipse(x, y, 18, 4, 0, 0, 7); ctx.stroke(); }
}
function drawPerson(p) {
  const yd = cartYard(p);
  if (yd) return drawCart(p, yd);
  const x = p.x * T, y = p.y * T;
  const b = p.job ? byId.get(p.job) : null;
  const shirt = p.crew ? '#b88a4a' : b && BT[b.type].shirt ? BT[b.type].shirt : '#c9b48e';
  const moving = p.q[0] && p.q[0].a === 'walk';
  const bob = moving ? Math.abs(Math.sin(p.ph)) * 1.2 : 0;
  ctx.fillStyle = 'rgba(20,30,10,0.3)'; ctx.beginPath(); ctx.ellipse(x + 1.5, y + 0.5, 4.5, 1.8, 0, 0, 7); ctx.fill();
  ctx.strokeStyle = '#3b2c20'; ctx.lineWidth = 2;
  const lg = moving ? Math.sin(p.ph) * 2.2 : 0;
  ctx.beginPath(); ctx.moveTo(x - 1.5, y - 5); ctx.lineTo(x - 1.5 + lg, y); ctx.moveTo(x + 1.5, y - 5); ctx.lineTo(x + 1.5 - lg, y); ctx.stroke();
  ctx.fillStyle = shirt; ctx.beginPath(); ctx.roundRect(x - 3.5, y - 13 - bob, 7, 9, 2.5); ctx.fill();
  if (isWinter()) { ctx.fillStyle = 'rgba(120,70,50,0.8)'; ctx.fillRect(x - 3.8, y - 13 - bob, 7.6, 3); }
  if (p.working) {
    const sw2 = Math.sin(S.t * 12 + p.id) * 0.9;
    const ax = x + p.dir * 3, ay = y - 10 - bob;
    const ex = ax + Math.cos(-0.6 + sw2) * 6 * p.dir, ey = ay + Math.sin(-0.6 + sw2) * 6;
    ctx.strokeStyle = '#5a3a22'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(ex, ey); ctx.stroke();
    ctx.fillStyle = '#a5adb3'; ctx.fillRect(ex - 1.5, ey - 1.5, 3, 3);
  }
  ctx.fillStyle = p.skin; ctx.beginPath(); ctx.arc(x, y - 16 - bob, 3.4, 0, 7); ctx.fill();
  ctx.fillStyle = p.hair || '#4a3423'; ctx.beginPath(); ctx.arc(x, y - 17.2 - bob, 3.5, Math.PI, Math.PI * 2); ctx.fill();
  if (notableOf(p)) {   // a notable wears a brass-banded top hat
    ctx.fillStyle = '#2a2320'; ctx.fillRect(x - 4.6, y - 19.6 - bob, 9.2, 1.8); ctx.fillRect(x - 3, y - 26 - bob, 6, 6.6);
    ctx.fillStyle = '#d9b24a'; ctx.fillRect(x - 3, y - 21.4 - bob, 6, 1.3);
  }
  if (p.scout) { ctx.strokeStyle = '#6a4626'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(x + 4 * p.dir, y); ctx.lineTo(x + 5 * p.dir, y - 15); ctx.stroke(); }
  if (p.leaving) { ctx.fillStyle = '#8a7258'; ctx.beginPath(); ctx.arc(x - 4 * p.dir, y - 12 - bob, 3, 0, 7); ctx.fill(); }
  if (p.carry.n) {
    const cy = y - (notableOf(p) ? 29 : 23) - bob;
    ctx.fillStyle = RES_COL[p.carry.t]; ctx.beginPath(); ctx.roundRect(x - 4, cy - 3, 8, 5, 1.5); ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 0.8; ctx.stroke();
    if (p.carry.n > 1) { ctx.fillStyle = shade(RES_COL[p.carry.t], 0.2); ctx.beginPath(); ctx.roundRect(x - 3, cy - 6, 6, 3.5, 1.2); ctx.fill(); }
  }
  if (p.status && p.status !== 'Helping build' && p.status !== 'Building' && p.status !== 'Fallow until spring' && !/^(Hauling|Raising|Laying|Collecting|Unloading|Planting|A day)/.test(p.status)) {
    const by = y - 32 - bob;
    ctx.fillStyle = '#f3e8d0'; ctx.beginPath(); ctx.arc(x, by, 4.5, 0, 7); ctx.fill();
    ctx.fillStyle = '#b3372f'; ctx.font = 'bold 7px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('!', x, by + 0.5);
  }
  if (S.hungry && Math.sin(S.t * 3 + p.id) > 0.6) { ctx.fillStyle = 'rgba(255,140,100,0.9)'; ctx.font = '7px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('hungry', x, y - 26); }
  if (sel && sel.p === p.id) { ctx.strokeStyle = '#f0d28a'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.ellipse(x, y, 7, 3, 0, 0, 7); ctx.stroke(); }
}

function drawGhost() {
  const bt = BT[placing.type];
  const ok = placeCheck(placing.type, placing.x, placing.y, placeSelf());
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = ok.ok ? 'rgba(240,210,130,0.35)' : 'rgba(230,80,60,0.35)';
  ctx.strokeStyle = ok.ok ? '#f0d28a' : '#e65a44'; ctx.lineWidth = 2;
  if (ok.side !== undefined) {   // a street piece: show the edge it will stand on
    const o = KERB_OFF[ok.side];
    ctx.fillRect((placing.x + 0.2 + o[0]) * T, (placing.y + 0.2 + o[1]) * T, 0.6 * T, 0.6 * T);
    ctx.strokeRect((placing.x + 0.2 + o[0]) * T, (placing.y + 0.2 + o[1]) * T, 0.6 * T, 0.6 * T);
    ctx.globalAlpha = 1; return;
  }
  ctx.fillRect(placing.x * T, placing.y * T, bt.w * T, bt.h * T);
  ctx.strokeRect(placing.x * T, placing.y * T, bt.w * T, bt.h * T);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 1;
  for (let i = 1; i < bt.w; i++) { ctx.beginPath(); ctx.moveTo((placing.x + i) * T, placing.y * T); ctx.lineTo((placing.x + i) * T, (placing.y + bt.h) * T); ctx.stroke(); }
  for (let j = 1; j < bt.h; j++) { ctx.beginPath(); ctx.moveTo(placing.x * T, (placing.y + j) * T); ctx.lineTo((placing.x + bt.w) * T, (placing.y + j) * T); ctx.stroke(); }
}

// ============================== PLACEMENT ==============================
let placing = null;   // {type, x, y}
function ringTouches(x, y, w, h, test) {
  for (let j = y - 1; j <= y + h; j++) for (let i = x - 1; i <= x + w; i++) if ((j === y - 1 || j === y + h || i === x - 1 || i === x + w) && test(tAt(i, j))) return true;
  return false;
}
// the tile right in front of a building's door (town pieces may stand anywhere else, but never block a door)
const doorTile = b => [Math.floor(b.x + b.w / 2), b.y + b.h];
// the building a street piece would stand in front of, if this tile is part of one
function frontHost(x, y) { const o = occ[key(x, y)], b = o >= 0 && byId.get(o); return b && !BT[b.type].decor && b.kerb === undefined ? b : null; }
function placeCheck(type, x, y, self) {   // self: a building being moved (its own tiles don't count against it)
  const bt = BT[type];
  if (type === 'engine' && !self && hasEngine()) return { ok: false, why: 'The island has its Great Engine. There is only one.' };
  // a street piece set on a building's front row stands in front of it, on the pavement edge, taking no tile
  const host = bt.kerb && seenAt(x, y) && frontHost(x, y);
  if (host && host !== self) {
    if (y !== host.y + host.h - 1) return { ok: false, why: 'Set it on the front row of the building' };
    if (doorTile(host)[0] === x) return { ok: false, why: 'Keep the door clear: one tile to the side' };
    const id = kerbs.get(key(x, y) * 5 + 2); if (id && byId.has(id) && !(self && id === self.id)) return { ok: false, why: 'Something already stands here' };
    if (!self && !canAfford(bt.cost)) return { ok: false, why: 'Not enough materials' };
    return { ok: true, why: `In front of the ${(BT[host.type].home ? HOME[host.lvl].name : BT[host.type].name).toLowerCase()}: takes no space`, side: 2 };
  }
  const onStreet = bt.kerb && seenAt(x, y) && isRoadish(x, y), side = onStreet ? kerbSide(x, y, self) : -1;
  if (onStreet && side < 0) return { ok: false, why: 'No room left on this bit of street' };
  for (let j = 0; j < bt.h; j++) for (let i = 0; i < bt.w; i++) {
    const tx = x + i, ty = y + j;
    const kb = !onStreet && kerbOn(key(tx, ty), self);
    if (kb) return { ok: false, why: `A ${BT[kb.type].name.toLowerCase()} stands on the street here` };
    if (!seenAt(tx, ty)) return { ok: false, why: 'Unexplored. Tap the fog to send a scout.' };
    if (tAt(tx, ty) === 4) return { ok: false, why: 'Marsh: too wet to build on' };
    if (!buildable(tx, ty)) return { ok: false, why: 'Needs solid ground' };
    const o = occ[key(tx, ty)];
    if (o >= 0 && !(self && o === self.id)) return { ok: false, why: 'Something is already built here' };
    const nd = nodeAt.get(key(tx, ty));
    if (nd && (nd.k === 'stone' || nd.k === 'ore' || nd.k === 'coal' || nd.k === 'copper')) return { ok: false, why: 'Rock in the way' };
    // only a standing oak blocks: a felled one (a stump, or a planted oak's sapling growing back) is cleared by whatever is built on it
    if (nd && nd.k === 'oak' && nd.amt > 0) return { ok: false, why: nd.planted ? 'A planted oak grows here: fell it first' : 'An ancient oak stands here' };
  }
  const other = o => o >= 0 && !(self && o === self.id) && byId.get(o) && !BT[byId.get(o).type].decor;
  if (!bt.decor) { const dx = Math.floor(x + bt.w / 2), o = occ[key(dx, y + bt.h)]; if (o >= 0 && !(self && o === self.id)) return { ok: false, why: 'Leave room in front of the door' }; }
  if (!bt.decor) { const id = kerbs.get(key(Math.floor(x + bt.w / 2), y + bt.h) * 5), kb = id && byId.get(id); if (kb && kb !== self) return { ok: false, why: `Leave room in front of the door: a ${BT[kb.type].name.toLowerCase()} is in the way` }; }
  if (!bt.decor) for (let i = 0; i < bt.w; i++) if (other(occ[key(x + i, y + bt.h)])) return { ok: false, why: 'Leave room in front of the door' };
  if (!onStreet) for (const b of S.buildings) {
    if (b === self || BT[b.type].decor) continue;
    const [dx, dy] = doorTile(b);
    if (bt.decor ? (dx >= x && dx < x + bt.w && dy >= y && dy < y + bt.h) : (b.x < x + bt.w && b.x + b.w > x && b.y + b.h === y)) return { ok: false, why: 'Too close: it would block a door' };
  }
  if (bt.near) {
    const near = S.nodes.some(nd => !nd.sunk && bt.near.includes(nd.k) && rectDist({ x, y, w: bt.w, h: bt.h }, nd.x, nd.y) <= 1.6);
    if (!near) return { ok: false, why: type === 'quarry' ? 'Must be right beside grey rock' : 'Must be right beside ore, coal or copper' };
  }
  if (bt.nearWater && !ringTouches(x, y, bt.w, bt.h, t => t === 0)) return { ok: false, why: 'Must touch the shore' };
  if ((type === 'harbor' || type === 'wharf') && !quayFor(x, y, bt.w, bt.h)) return { ok: false, why: 'Needs water with a way out to the open sea, not a pond' };
  if (bt.nearMarsh && !ringTouches(x, y, bt.w, bt.h, t => t === 4)) return { ok: false, why: 'Must touch the marsh' };
  if (!self && !canAfford(bt.cost)) return { ok: false, why: 'Not enough materials' };
  let hint = '';
  const cx = x + bt.w / 2, cy = y + bt.h / 2;
  if (type === 'mine') hint = 'Will dig ' + RES_NAME[nearestDepositType({ x, y, w: bt.w, h: bt.h })].toLowerCase();
  if (bt.kind === 'gather') { const n = S.nodes.filter(nd => nd.k === bt.node && nd.amt > 0 && dist(nd.x, nd.y, cx, cy) <= bt.radius).length; hint = n + { tree: ' trees', bush: ' bushes', oak: ' ancient oaks' }[bt.node] + ' in range'; }
  const inSteam = S.buildings.some(bo => bo.type === 'boiler' && bo.built && dist(bcx(bo), bcy(bo), cx, cy) <= ringR());
  if (bt.steam && !S.engineDone) hint = (hint ? hint + ' · ' : '') + (inSteam ? 'Inside a boiler ring: it will ' + (bt.decor ? 'light' : 'run') : 'Outside every boiler ring: it will not ' + (bt.decor ? 'light' : 'run') + ' yet');
  if (bt.decor) { const n = homes().filter(h => dist(bcx(h), bcy(h), cx, cy) <= CHARM_R).length; hint = (hint ? hint + ' · ' : '') + (n ? `Brightens ${n} home${n > 1 ? 's' : ''} nearby` : 'No homes close by to enjoy it'); }
  if (onStreet) hint = (side === 4 ? 'On the square: takes no space' : 'At the edge of the street: takes no space') + (hint ? ' · ' + hint : '');
  else if (bt.kerb) hint = (hint ? hint + ' · ' : '') + 'Set it on a road, or on the front of a building, to keep the tile free';
  if (type === 'house' && inSteam) hint = 'Steam heated: no firewood needed';
  if (bt.kind === 'service') { const n = homes().filter(h => dist(bcx(h), bcy(h), cx, cy) <= bt.radius).length; hint = n + ' homes in reach'; }
  if (bt.kind === 'carter') { const n = S.buildings.filter(o => o.built && outRes(o) && dist(bcx(o), bcy(o), cx, cy) <= bt.radius).length; hint = n + ' workplaces in reach'; }
  if (bt.kind === 'dredge') hint = 'Fills the sea inside the ring, nearest first';
  if (bt.kind === 'seed') { const n = bareInReach({ x, y, w: bt.w, h: bt.h }); hint = n ? n + ' bare tiles in reach to green' : 'No bare made ground or stranded beach in reach yet'; }
  if (outRes({ type }) && S.buildings.some(y => y.type === 'carter' && y.built && dist(bcx(y), bcy(y), cx, cy) <= BT.carter.radius)) hint = (hint ? hint + ' · ' : '') + 'Carts will collect here';
  return { ok: true, why: hint, side: onStreet ? side : undefined };
}
function startPlacing(type, mover) {
  closeSheet();
  const c = toWorld(sw / 2, sh * 0.45);
  placing = mover ? { type, x: mover.x, y: mover.y, move: mover.id, n: 0 } : { type, x: Math.floor(c.x / T - BT[type].w / 2), y: Math.floor(c.y / T - BT[type].h / 2), n: 0 };
  $('placebar').classList.remove('hidden');
  updatePlaceBar();
}
const placeSelf = () => placing && placing.move ? byId.get(placing.move) : null;
function updatePlaceBar() {
  if (!placing) return;
  const mv = placeSelf(), c = placeCheck(placing.type, placing.x, placing.y, mv);
  const same = mv && placing.x === mv.x && placing.y === mv.y;
  const nm = mv ? 'Move the ' + (BT[placing.type].home ? HOME[mv.lvl].name : BT[placing.type].name.replace(/^The /, '')) : BT[placing.type].name;
  $('placeMsg').innerHTML = `<b>${nm}</b> · ` + (same ? 'Tap where it should go' : c.ok ? (c.why || 'Tap the map to move it') : `<span style="color:#ff8a6a">${c.why}</span>`) +
    (placing.n ? ` <span style="color:var(--dim)">· ${placing.n} placed</span>` : '');
  $('placeOk').disabled = !c.ok || same;
  $('placeOk').textContent = mv ? 'Move it here' : 'Place';
  $('placeCancel').textContent = placing.n ? 'Done' : 'Cancel';
}
function confirmPlace() {
  if (!placing) return;
  const mv = placeSelf();
  const c = placeCheck(placing.type, placing.x, placing.y, mv);
  if (!c.ok) return;
  if (mv) { if (mv.mv) cancelMove(mv); startMove(mv, placing.x, placing.y, c.side); cancelPlace(); return; }
  spend(BT[placing.type].cost);
  addBuilding(placing.type, placing.x, placing.y, false, c.side);
  laborT = 0;
  // town pieces: stay in placing mode so you can set down a row of them, one tap each
  if (BT[placing.type].decor) { placing.n++; updatePlaceBar(); return; }
  cancelPlace();
  toast('Construction started. The builders are on their way.');
}
function cancelPlace() { placing = null; $('placebar').classList.add('hidden'); $('placeCancel').textContent = 'Cancel'; $('placeOk').textContent = 'Place'; }


// ---- roads: tap where a road starts, then where it ends; it runs straight, with one bend. "Lay it" plans the tiles and the next tap carries on from the end.
let roading = null;   // {lvl: 1 track | 2 cobbles | 0 remove, a: [x,y] | null, b: [x,y] | null}
function roadLine(a, b) {
  if (!a) return [];
  if (!b) return [a];
  const out = [], bend = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]) ? [b[0], a[1]] : [a[0], b[1]];
  const seg = (p, q) => { const sx = Math.sign(q[0] - p[0]), sy = Math.sign(q[1] - p[1]); let x = p[0], y = p[1]; while (x !== q[0] || y !== q[1]) { out.push([x, y]); x += sx; y += sy; } };
  seg(a, bend); seg(bend, b); out.push([b[0], b[1]]);
  return out;
}
// what laying the current line would do: tiles that change, and stone needed
// square paving fills the rectangle between the two taps
function roadRect(a, b) {
  if (!a) return []; if (!b) return [a];
  const out = [];
  for (let y = Math.min(a[1], b[1]); y <= Math.max(a[1], b[1]); y++) for (let x = Math.min(a[0], b[0]); x <= Math.max(a[0], b[0]); x++) out.push([x, y]);
  return out;
}
function roadJob(rd = roading) {
  if (!rd) return { tiles: [], bad: [], stone: 0 };
  const tiles = [], bad = []; let stone = 0;
  for (const [x, y] of (rd.lvl === 3 ? roadRect : roadLine)(rd.a, rd.b)) {
    const k = key(x, y), cur = road[k], pl = planAt(k);
    if (rd.lvl === 0) { if (cur || pl) tiles.push([x, y]); continue; }
    if (!roadOk(x, y)) { bad.push([x, y]); continue; }
    const want = pl ? pl.lvl : cur;
    if (want === rd.lvl || (rd.lvl === 1 && want >= 2)) continue;   // already that, or a track would only lower stone
    tiles.push([x, y]); if (rd.lvl >= 2) stone++;
  }
  return { tiles, bad, stone };
}
function startRoads() {
  closeSheet(); if (placing) cancelPlace();
  roading = { lvl: S.goal >= 4 && total('stone') > 0 ? 2 : 1, a: null, b: null };
  $('roadbar').classList.remove('hidden'); updateRoadBar();
}
function endRoads() { roading = null; $('roadbar').classList.add('hidden'); }
function updateRoadBar() {
  if (!roading) return;
  for (const el of $('roadbar').querySelectorAll('[data-r]')) el.classList.toggle('on', +el.dataset.r === roading.lvl);
  const j = roadJob(), what = roading.lvl === 0 ? 'Remove' : ROAD_NAME[roading.lvl];
  let msg;
  if (!roading.a) msg = `<b>${what}</b> · ` + (roading.lvl === 3 ? 'Tap one corner of the square. Flagstones cost 1 stone a tile.' : 'Tap where it starts. ' + (roading.lvl === 1 ? 'Tracks are free: the builders just tread them in.' : roading.lvl === 2 ? 'Cobbles cost 1 stone a tile.' : 'Tap along a road to take it up.'));
  else if (!roading.b) msg = `<b>${what}</b> · ` + (roading.lvl === 3 ? 'Now tap the opposite corner.' : 'Now tap where it ends. It runs straight, with one bend.') + ' New start begins somewhere else.';
  else if (roading.lvl === 0) msg = `<b>Remove</b> · ${j.tiles.length} tiles of road`;
  else msg = `<b>${what}</b> · ${j.tiles.length} tiles` + (j.stone ? ` · ${j.stone} stone` : '') + (j.bad.length ? ` · <span style="color:#ff8a6a">${j.bad.length} blocked</span>` : '') +
    (j.stone > total('stone') ? ` · <span style="color:#ff8a6a">not enough stone</span>` : '');
  $('roadMsg').innerHTML = msg + ` <span style="color:var(--dim)">· ${S.roadPlan.length} tiles waiting for the builders</span>`;
  $('roadOk').disabled = !roading.b || !j.tiles.length || j.stone > total('stone');
  $('roadOk').textContent = roading.lvl === 0 ? 'Remove it' : 'Lay it';
  $('roadNew').disabled = !roading.a;
}
function roadTap(tx, ty) {
  const t = [Math.floor(tx), Math.floor(ty)];
  if (roading.a && !roading.b && t[0] === roading.a[0] && t[1] === roading.a[1]) roading.a = null;   // tap the start again to drop it
  else if (!roading.a) roading.a = t; else roading.b = t;
  updateRoadBar();
}
function layRoad() {
  if (!roading || !planRoad(roading)) return;
  roading.a = roading.lvl === 3 ? null : roading.b; roading.b = null;
  updateRoadBar();
}
function planRoad(rd) {
  const j = roadJob(rd); if (!rd.b || !j.tiles.length || j.stone > total('stone')) return false;
  if (rd.lvl === 0) {
    let back = 0;
    for (const [x, y] of j.tiles) { const k = key(x, y), pl = planAt(k); if (pl) { if (pl.lvl >= 2) back++; S.roadPlan = S.roadPlan.filter(r => r !== pl); } setRoad(x, y, 0); }
    if (back) refund({ stone: back }, 1);
  } else {
    if (j.stone) spend({ stone: j.stone });
    for (const [x, y] of j.tiles) { const k = key(x, y), pl = planAt(k); if (pl) pl.lvl = rd.lvl; else S.roadPlan.push({ k, lvl: rd.lvl }); }
    laborT = 0;
  }
  return true;
}
function drawRoadPlans() {
  if (!S.roadPlan.length && !roading) return;
  ctx.lineWidth = 1.5;
  for (const r of S.roadPlan) {
    const x = (r.k % W) * T, y = ((r.k / W) | 0) * T;
    ctx.fillStyle = r.lvl === 3 ? 'rgba(215,205,185,0.32)' : r.lvl === 2 ? 'rgba(200,195,185,0.28)' : 'rgba(184,151,106,0.3)'; ctx.fillRect(x + 5, y + 5, T - 10, T - 10);
    ctx.strokeStyle = 'rgba(90,60,30,0.75)'; ctx.setLineDash([3, 3]); ctx.strokeRect(x + 5, y + 5, T - 10, T - 10); ctx.setLineDash([]);
    ctx.fillStyle = '#7a5434'; ctx.fillRect(x + 4, y + 3, 2, 6); ctx.fillRect(x + T - 6, y + T - 9, 2, 6);   // surveyor's stakes
  }
  if (!roading) return;
  const j = roadJob();
  ctx.lineWidth = 2;
  for (const [x, y] of j.tiles) { ctx.fillStyle = roading.lvl === 0 ? 'rgba(230,90,60,0.35)' : 'rgba(240,210,130,0.4)'; ctx.fillRect(x * T + 2, y * T + 2, T - 4, T - 4); ctx.strokeStyle = roading.lvl === 0 ? '#e65a44' : '#f0d28a'; ctx.strokeRect(x * T + 2, y * T + 2, T - 4, T - 4); }
  for (const [x, y] of j.bad) { ctx.fillStyle = 'rgba(230,80,60,0.3)'; ctx.fillRect(x * T + 6, y * T + 6, T - 12, T - 12); }
  if (roading.a) { const [x, y] = roading.a; ctx.strokeStyle = '#fff3c8'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc((x + 0.5) * T, (y + 0.5) * T, T * 0.42, 0, 7); ctx.stroke(); }
}

// ============================== INPUT ==============================
let sel = null;          // {p: id} or {b: id}
let dragAssign = null;   // {pid, active, wx, wy}
let assignPick = 0;      // person id waiting for a tap
const ptrs = new Map();
let gesture = null;

function personAt(wx, wy) {
  const r = Math.max(0.5, 20 / (T * cam.z));
  let best = null, bd = r;
  for (const p of S.people) { if (p.aboard) continue; const d = dist(wx, wy, p.x, p.y - 0.4); if (d < bd) { bd = d; best = p; } }
  return best;
}
function buildingAt(wx, wy) {
  let kb = null, kd = 0.5;   // street pieces first: they sit on the edge of a road, partly over their neighbors
  for (const b of S.buildings) {
    for (const o of b.mv && b.mv.side !== undefined ? [b, b.mv] : [b]) {
      const sd = o === b ? b.kerb : o.side; if (sd === undefined) continue;
      const d = dist(wx, wy, o.x + 0.5 + KERB_OFF[sd][0], o.y + 0.35 + KERB_OFF[sd][1]); if (d < kd) { kd = d; kb = b; }
    }
  }
  if (kb) return kb;
  const hit = (o, b) => wx >= o.x && wx <= o.x + b.w && wy >= o.y - (b.w === 1 ? 0.5 : 0.8) && wy <= o.y + b.h + 0.2;
  for (const b of S.buildings) if ((b.kerb === undefined && hit(b, b)) || (b.mv && b.mv.side === undefined && hit(b.mv, b))) return b;
  return null;
}
function nodeAtPt(wx, wy) {
  let best = null, bd = 0.85;
  for (const nd of S.nodes) {
    if (nd.sunk || !seenAt(nd.tx, nd.ty)) continue;
    const oy = nd.k === 'tree' ? 0.45 : 0.15;
    const d = dist(wx, wy, nd.x, nd.y - oy); if (d < bd) { bd = d; best = nd; }
  }
  return best;
}

cv.addEventListener('pointerdown', e => {
  camGoal = null;
  cv.setPointerCapture(e.pointerId);
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ptrs.size === 2) {
    const [a, b] = [...ptrs.values()];
    gesture = { kind: 'pinch', d: Math.hypot(a.x - b.x, a.y - b.y), z: cam.z, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, cx: cam.x, cy: cam.y };
    dragAssign = null;
    return;
  }
  const w = toWorld(e.clientX, e.clientY);
  const p = placing || roading ? null : personAt(w.x / T, w.y / T);
  gesture = { kind: 'maybe', sx: e.clientX, sy: e.clientY, cx: cam.x, cy: cam.y, moved: false };
  if (p) dragAssign = { pid: p.id, active: false, wx: w.x, wy: w.y };
});
cv.addEventListener('pointermove', e => {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (gesture && gesture.kind === 'pinch' && ptrs.size >= 2) {
    const [a, b] = [...ptrs.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const before = { x: (gesture.mx - sw / 2) / gesture.z + gesture.cx, y: (gesture.my - sh / 2) / gesture.z + gesture.cy };
    cam.z = Math.max(zMin(), Math.min(2.6, gesture.z * d / gesture.d));
    cam.x = before.x - (mx - sw / 2) / cam.z; cam.y = before.y - (my - sh / 2) / cam.z;
    clampCam();
    return;
  }
  if (!gesture) return;
  const dx = e.clientX - gesture.sx, dy = e.clientY - gesture.sy;
  if (!gesture.moved && Math.hypot(dx, dy) > 8) gesture.moved = true;
  if (!gesture.moved) return;
  if (dragAssign) {
    dragAssign.active = true;
    const w = toWorld(e.clientX, e.clientY); dragAssign.wx = w.x; dragAssign.wy = w.y;
    return;
  }
  cam.x = gesture.cx - dx / cam.z; cam.y = gesture.cy - dy / cam.z; clampCam();
});
const endPtr = e => {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.delete(e.pointerId);
  if (gesture && gesture.kind === 'pinch') { if (ptrs.size === 0) gesture = null; return; }
  if (!gesture) return;
  if (dragAssign && dragAssign.active) {
    const tx = dragAssign.wx / T, ty = dragAssign.wy / T;
    const p = pById.get(dragAssign.pid);
    const b = buildingAt(tx, ty);
    if (p && !seenAt(tx, ty)) scoutTo(tx, ty, p);
    else if (b && p) assign(p, b);
    else if (p) { const nd = nodeAtPt(tx, ty); if (nd) orderGather(p, nd); }
  } else if (!gesture.moved && e.type === 'pointerup') {
    tap(toWorld(e.clientX, e.clientY));
  }
  dragAssign = null; gesture = null;
};
cv.addEventListener('pointerup', endPtr);
cv.addEventListener('pointercancel', endPtr);
cv.addEventListener('wheel', e => {
  e.preventDefault();
  const before = toWorld(e.clientX, e.clientY);
  cam.z = Math.max(zMin(), Math.min(2.6, cam.z * Math.exp(-e.deltaY * 0.0015)));
  cam.x = before.x - (e.clientX - sw / 2) / cam.z; cam.y = before.y - (e.clientY - sh / 2) / cam.z;
  clampCam();
}, { passive: false });

function tap(w) {
  const tx = w.x / T, ty = w.y / T;
  if (roading) { roadTap(tx, ty); return; }
  if (placing) {
    const bt = BT[placing.type];
    placing.x = Math.floor(tx - bt.w / 2 + 0.5); placing.y = Math.floor(ty - bt.h / 2 + 0.5);
    const host = bt.kerb && frontHost(placing.x, placing.y);   // a street piece tapped onto a building snaps to its front edge
    if (host) placing.y = host.y + host.h - 1;
    updatePlaceBar(); return;
  }
  if (!seenAt(tx, ty)) {
    const ap = assignPick ? pById.get(assignPick) : null; assignPick = 0;
    if (tAt(tx | 0, ty | 0) === 0 && !ap) { const near = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([a, c]) => land((tx | 0) + a * 2, (ty | 0) + c * 2)); if (!near) return; }
    scoutTo(tx, ty, ap); return;
  }
  const p = personAt(tx, ty);
  const b = p ? null : buildingAt(tx, ty);
  if (assignPick) {
    const ap = pById.get(assignPick); assignPick = 0;
    if (b && ap) { assign(ap, b); return; }
    const pn = !b && !p ? nodeAtPt(tx, ty) : null;
    if (pn && ap) { orderGather(ap, pn); return; }
  }
  if (p) { select({ p: p.id }); return; }
  if (b) { select({ b: b.id }); return; }
  const nd = nodeAtPt(tx, ty);
  if (nd && nd.k === 'oak') { orderGather(null, nd); return; }
  if (nd && nd.amt > 0) {
    const free = idlePeople().sort((a, c) => dist(a.x, a.y, nd.x, nd.y) - dist(c.x, c.y, nd.x, nd.y))[0];
    closeSheet();
    if (free) orderGather(free, nd);
    else toast('Nobody is free. Drag a villager here to move them.');
    return;
  }
  if (nd && nd.young && nd.amt <= 0) { toast(youngText(nd)); return; }
  if (nd && nd.amt <= 0) { toast(nd.k === 'tree' ? 'Just a stump. It will grow back.' : isWinter() ? 'Bare for the winter.' : 'Picked clean. It will regrow.'); return; }
  if (tAt(tx | 0, ty | 0) === 4) { toast(S.goal >= G_PUMP ? 'Marsh. A Steam Pump at its edge can drain it.' : 'Marsh: too wet to build on. Something might drain it one day.'); return; }
  if (sel || sheetMode) closeSheet();
}

function assign(p, b) {
  const bt = BT[b.type];
  if (!bt.slots) { toast(bt.name + ' has no jobs'); return; }
  if (p.job === b.id) return;
  if (bt.seasonal && isWinter()) { toast('The fields are fallow until spring'); return; }
  if (b.workers.length >= bt.slots) {
    const out = workersOf(b).find(q => !q.pinned);
    if (!out) { toast(bt.name + ' is full of people you placed'); return; }
    detach(out);
  }
  detach(p);
  p.job = b.id; p.pinned = true; b.workers.push(p.id);
  b.manual = true;
  if (b.want < b.workers.length) b.want = b.workers.length;
  toast(p.name + ' now works at the ' + bt.name);
  refreshSheet();
}
function letTownDecide(p) { detach(p); laborT = 0; toast(p.name + ' will go where the town needs them'); refreshSheet(); }

const VERB = { tree: 'chopping wood', bush: 'picking berries', stone: 'breaking stone', ore: 'digging ore', coal: 'digging coal', copper: 'digging copper', oak: 'sawing oak' };
function youngText(nd) {
  const s = Math.max(1, Math.round(nd.rg / SEASON_LEN * 4) / 4), when = nd.rg < 60 ? 'soon' : 'in about ' + (s === 1 ? 'a season' : s + ' seasons');
  return nd.k === 'oak' ? 'A young oak from the Seed House. The steam saw can fell it ' + when + ', and it grows back after.' : nd.k === 'tree' ? 'A young tree, ready to cut ' + when + '.' : 'A young berry bush, fruiting ' + when + '.';
}
function orderGather(p, nd) {
  if (nd && nd.young && nd.amt <= 0) { toast(youngText(nd)); return; }
  if (nd && nd.k === 'oak') { toast(nd.amt > 0 ? 'An ancient oak: too big for any axe. A Steam Sawmill can fell it.' : 'The stump of a great oak.'); return; }
  if (!nd || nd.amt <= 0) { toast(nd && nd.k === 'tree' ? 'Just a stump. It will grow back.' : 'Picked clean. It will regrow.'); return; }
  detach(p);
  p.order = { kind: 'harvest', k: nd.k, node: nd.id, x: nd.x, y: nd.y };
  toast(p.name + ' is ' + VERB[nd.k] + ' by hand');
  refreshSheet();
}

// ============================== UI ==============================
const $ = id => document.getElementById(id);
const resEl = $('res');
// Top bar: one steady row (people, mood, food, wood, stone + the two resources the current goal is about),
// tap it to drop down every other resource below. The row never reorders on a tap; it only changes with the goal.
const HUD_FIXED = ['food', 'wood', 'stone'];
const GOAL_RES = [['grain', 'flax'], ['grain', 'flax'], ['grain', 'flax'], ['grain', 'flax'], ['grain', 'flax'], ['grain', 'flax'], ['grain', 'flax'],
  ['bread', 'cloth'], ['ore', 'coal'], ['ore', 'coal'], ['iron', 'coal'], ['coal', 'iron'], ['coal', 'iron'], ['copper', 'iron'], ['iron', 'copper'],
  ['timber', 'coal'], ['gears', 'copper'], ['gears', 'iron'], ['timber', 'gears'], ['timber', 'gears'], ['timber', 'gears'], ['gravel', 'coal'],
  ['gravel', 'coal'], ['gravel', 'timber'], ['bread', 'cloth'], ['bread', 'cloth'], ['cloth', 'iron'], ['grain', 'coal'],
  ['iron', 'cloth'], ['copper', 'timber'], ['paper', 'timber'], ['coal', 'iron'], ['gears', 'timber'], ['bread', 'cloth']];
const chipEl = {};
for (const r of RES) {
  const el = document.createElement('div'); el.className = 'chip'; el.id = 'ch-' + r;
  el.innerHTML = `<span class="n">0</span><span class="l"><i class="sw" style="background:${RES_COL[r]}"></i>${RES_NAME[r]}</span>`;
  chipEl[r] = el;
}
resEl.innerHTML = `<div id="resTop"><div class="chip pop" id="ch-pop"><span class="n">0</span><span class="l">People</span></div><div class="chip" id="ch-mood"><span class="n">0</span><span class="l">Mood</span></div><div class="chip crowns" id="ch-crowns"><span class="n">0</span><span class="l"><i class="sw" style="background:${RES_COL.crowns}"></i>Crowns</span></div></div><div id="resMore"></div>`;
const resMore = $('resMore');
let hudKey = '';
function layoutHud() {
  const g = GOAL_RES[Math.min(S.goal, GOAL_RES.length - 1)] || [];
  const key = g.join() + '|' + (S.hudOpen ? 1 : 0);
  if (key === hudKey) return; hudKey = key;
  const top = $('resTop');
  while (top.children.length > 3) top.lastChild.remove();
  for (const r of [...HUD_FIXED, ...g]) top.appendChild(chipEl[r]);
  const more = document.createElement('div'); more.className = 'chip more'; more.innerHTML = `<span class="n">${S.hudOpen ? '▴' : '▾'}</span><span class="l">${S.hudOpen ? 'Less' : 'All'}</span>`;
  top.appendChild(more);
  resMore.innerHTML = '';
  for (const r of RES) if (!HUD_FIXED.includes(r) && !g.includes(r)) resMore.appendChild(chipEl[r]);
  resMore.classList.toggle('hidden', !S.hudOpen);
}
resEl.addEventListener('click', () => { S.hudOpen = !S.hudOpen; layoutHud(); placeToasts(); });
let goalOpenT = 0;
$('goal').addEventListener('click', () => { goalOpenT = 0; $('goal').classList.toggle('open'); placeToasts(); });
function placeToasts() { $('toasts').style.top = Math.round($('hud').getBoundingClientRect().bottom + 8) + 'px'; }
function updateHud() {
  layoutHud();
  for (const r of RES) {
    const el = chipEl[r], n = total(r);
    el.querySelector('.n').textContent = n;
    el.classList.toggle('dim', n === 0);
    el.classList.toggle('warn', (r === 'food' && S.hungry) || (r === 'wood' && n < 5 && homes().length > 0 && isWinter()));
  }
  $('ch-pop').querySelector('.n').textContent = livePeople().length + '/' + popCap();
  const m = avgMood();
  const mEl = $('ch-mood'); mEl.querySelector('.n').textContent = Math.round(m * 100) + '%'; mEl.classList.toggle('warn', m < 0.45);
  const cEl = $('ch-crowns'); cEl.querySelector('.n').textContent = Math.floor(S.crowns || 0); cEl.classList.toggle('hidden', !(S.crowns || S.earned || S.goal >= 10));
  $('goalNum').textContent = S.goal < GOALS.length - 1 ? `${S.goal + 1}/${GOALS.length - 1}` : '✓';
  $('goalText').textContent = GOALS[S.goal].text;
  const si = seasonIdx(), frac = (S.t % SEASON_LEN) / SEASON_LEN;
  const se = $('season');
  se.textContent = SEASONS[si] + ' · Y' + yearN();
  se.className = 's' + si;
  se.style.setProperty('--f', (frac * 100).toFixed(1) + '%');
  const idle = idlePeople().length;
  $('idleN').textContent = idle ? '· ' + idle : '';
  if (goalOpenT && performance.now() > goalOpenT) { goalOpenT = 0; $('goal').classList.remove('open'); }
  placeToasts();
  if (placing) updatePlaceBar();
  if (roading) updateRoadBar();
}
function flashGoal() { const g = $('goal'); g.classList.remove('flash'); void g.offsetWidth; g.classList.add('flash', 'open'); goalOpenT = performance.now() + 9000; }
function toast(msg, big) {
  const el = document.createElement('div'); el.className = 'toast' + (big ? ' big' : ''); el.textContent = msg;
  const box = $('toasts'); box.appendChild(el);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => el.remove(), big ? 4300 : 3300);
}
function costHtml(cost) {
  return '<span class="cost">' + Object.keys(cost).map(r => `<span class="${total(r) < cost[r] ? 'short' : ''}">${cost[r]} ${RES_NAME[r].toLowerCase()}</span>`).join('') + '</span>';
}

let sheetMode = null;    // 'sel' | 'build' | 'town' | 'menu'
let lastHtml = '';
function openSheet(html) { if (html !== lastHtml) { $('sheetBody').innerHTML = html; lastHtml = html; } $('sheet').classList.toggle('tall', sheetMode === 'chart'); $('sheet').classList.remove('hidden'); }
function select(s) { sel = s; assignPick = 0; sheetMode = 'sel'; renderSel(); keepInView(); }
// Ease the map so what you tapped sits in the open strip between the top bar and the panel, not under either.
let camGoal = null;
function keepInView() {
  let wx, wy;
  if (sel && sel.b != null) { const b = byId.get(sel.b); if (!b) return; wx = bcx(b) * T; wy = bcy(b) * T - T * 0.6; }
  else if (sel && sel.p != null) { const p = pById.get(sel.p); if (!p) return; wx = p.x * T; wy = p.y * T; }
  else return;
  const top = $('hud').getBoundingClientRect().bottom + 12, bot = $('sheet').getBoundingClientRect().top - 12;
  if (bot - top < 60) return;
  const sx = (wx - cam.x) * cam.z + sw / 2, sy = (wy - cam.y) * cam.z + sh / 2;
  let gx = cam.x, gy = cam.y;
  if (sy < top + 20 || sy > bot - 20) gy = wy - ((top + bot) / 2 - sh / 2) / cam.z;
  if (sx < 30 || sx > sw - 30) gx = wx;
  if (gx !== cam.x || gy !== cam.y) camGoal = { x: gx, y: gy };
}
function easeCam(dt) {
  if (!camGoal) return;
  const k = Math.min(1, dt * 9);
  cam.x += (camGoal.x - cam.x) * k; cam.y += (camGoal.y - cam.y) * k; clampCam();
  if (Math.abs(camGoal.x - cam.x) < 0.5 && Math.abs(camGoal.y - cam.y) < 0.5) camGoal = null;
}
function closeSheet() { sel = null; assignPick = 0; sheetMode = null; lastHtml = ''; $('sheet').classList.add('hidden'); }
function refreshSheet() { if (sheetMode === 'imp') renderImp(); else if (sheetMode === 'sel') renderSel(); else if (sheetMode === 'build') renderBuild(); else if (sheetMode === 'town') renderTown(); else if (sheetMode === 'chart') renderChart(); }

function jobText(p) {
  if (p.leaving) return 'Leaving on the next boat';
  if (p.scout) return 'Exploring';
  if (p.crew) return 'Builder';
  const b = p.job ? byId.get(p.job) : null;
  if (b && b.type === 'seedhouse' && b.built) return 'Plants ' + CROPS[cropOf(b)].name.toLowerCase() + ' for the Seed House';
  if (b && b.type === 'carter' && b.built) return 'Drives a ' + (b.lvl ? 'steam wagon' : 'horse cart') + ' for the Carter\'s Yard';
  if (b) return (b.built ? 'Works at the ' : 'Building the ') + BT[b.type].name;
  if (p.order) return VERB[p.order.k][0].toUpperCase() + VERB[p.order.k].slice(1) + ' by hand';
  return 'Free. Free villagers fill open jobs and help build.';
}
function homeName(b) { return b.type === 'campfire' ? 'Camps by the fire' : 'Lives in a ' + HOME[b.lvl].name; }
function wharfStore(b) { const rs = RES.filter(r => b.store[r]); return rs.length ? 'Warehouse: ' + rs.map(r => b.store[r] + ' ' + RES_NAME[r].toLowerCase()).join(', ') : 'Warehouse empty'; }
function harborStatus(b) {
  const bo = boatOf(b), K = b.lvl ? 'steam trawler' : 'fishing boat';
  const st = !quayTile(b) ? 'No open water at the quay' : bo.noSea ? 'No way out to the open sea from here' :
    bo.st === 'dock' ? (bo.full ? `The ${K} waits: the fish store is full` : b.workers.length ? `The ${K} is at the quay, taking on its crew` : `The ${K} is tied up: no crew`) :
    bo.st === 'out' ? `The ${K} is sailing out` + (bo.steam ? ' under steam' : b.lvl ? ' under sail: no coal for the engine' : '') : bo.st === 'fish' ? `The ${K} is at the shoals, nets out` : `The ${K} is sailing home with ${bo.catch} fish`;
  return `${st} · ${b.store.food || 0} of ${capOf(b, 'food')} fish in store` + (bo.trips ? ` · last catch ${bo.landed}` : '');
}
function statusOf(b) {
  const bt = BT[b.type];
  if (b.type === 'engine') return engineStatus(b);
  if (!b.built) return `Under construction · ${Math.floor(b.prog / bt.build * 100)}%`;
  if (b.type === 'wharf') return shipLine(b) + ' · ' + wharfStore(b);
  if (bt.kind === 'harbor') return harborStatus(b);
  if (bt.storage && bt.holds) return 'Holds up to ' + bt.storage + ' each of ' + bt.holds.map(r => RES_NAME[r].toLowerCase()).join(', ') + ': ' + (bt.holds.filter(r => b.store[r]).map(r => b.store[r] + ' ' + RES_NAME[r].toLowerCase()).join(', ') || 'empty');
  if (bt.storage) return 'Holds up to ' + bt.storage + ' of each: ' + (RES.filter(r => b.store[r]).map(r => b.store[r] + ' ' + RES_NAME[r].toLowerCase()).join(', ') || 'empty');
  if (paused(b)) return b.manual ? 'Storage is full of ' + RES_NAME[outRes(b)].toLowerCase() + '. Your workers stay and wait for room; build a Storehouse.' : 'Paused: storage is full of ' + RES_NAME[outRes(b)].toLowerCase() + '. Build a Storehouse, or it restarts when there is room.';
  if (bt.kind === 'produce') return (bt.seasonal && isWinter()) ? 'Fallow until spring' : 'Produces ' + RES_NAME[b.res].toLowerCase();
  if (bt.kind === 'gather') return 'Gathers ' + RES_NAME[NODE_RES[bt.node]].toLowerCase() + ' within the ring' + (bt.node === 'oak' ? ` · ${S.nodes.filter(nd => nd.k === 'oak' && nd.amt > 0 && dist(nd.x, nd.y, bcx(b), bcy(b)) <= bt.radius).length} oaks standing` : '');
  if (bt.kind === 'craft') { const rc = bt.recipe;
    return Object.keys(rc.in).map(r => rc.in[r] + ' ' + RES_NAME[r].toLowerCase()).join(' + ') + ` → ${rc.n} ${RES_NAME[rc.out].toLowerCase()} · Stocked: ` +
      (Object.keys(rc.in).map(r => (b.inv[r] || 0) + ' ' + RES_NAME[r].toLowerCase()).join(', ')) + ` · Ready: ${b.out}`; }
  if (bt.kind === 'boiler') return `Pressure ${Math.round(b.pressure)}% · Fuel: ${b.inv.coal || 0} coal, ${b.inv.wood || 0} wood` +
    (b.pressure >= 25 ? ` · Heating ${b.nHeat || 0} homes, driving ${b.nPump || 0} pumps` : '');
  if (bt.kind === 'carter') { const n = S.buildings.filter(o => o.served && dist(bcx(o), bcy(o), bcx(b), bcy(b)) <= bt.radius).length;
    return (b.workers.length ? `${b.workers.length} ${b.lvl ? 'steam wagons' : 'horse carts'} on the rounds (${b.lvl ? 24 : 12} a load)` : 'No carters: the workplaces haul their own goods') + ` · ${n} workplaces in the ring · ${S.carted || 0} goods carted so far`; }
  if (bt.kind === 'dredge') return (!b.powered ? 'No steam. ' : '') + `Gravel ${b.inv.gravel || 0} · ${S.reclaimed.length} tiles reclaimed in all` +
    (b.none ? (deepInReach(b) ? ' · The deep sea starts here: the seabed is too far down for any dredge. Build another on a shore that still has shallows.' : ' · Nothing left to fill in reach: build another dredge on the new shore.') : b.workers.length && (b.inv.gravel || 0) >= 2 ? ' · Packing new land' : '');
  if (bt.kind === 'seed') { const n = bareInReach(b);
    return `Planting: ${CROPS[cropOf(b)].name} · Seed grain ${b.inv.grain || 0} · ${n} bare tiles in reach · ${greenCount()} greened in all` +
      (!n ? ' · Nothing left to green in reach: build another Seed House by newer land.' : !b.workers.length ? ' · No planters' : ''); }
  if (bt.kind === 'exchange') return (b.workers.length ? 'A clerk is at the counter' : 'No clerk yet') + ` · ${Object.keys(S.limits || {}).length} goods with a limit · ${S.exSold || 0} sold here so far`;
  if (bt.kind === 'civic') { const n = homes().filter(h => dist(bcx(h), bcy(h), bcx(b), bcy(b)) <= bt.radius).length; return `Lifts the mood of ${n} homes in reach by ${Math.round(bt.civic * 100)}%` + (b.type === 'bank' ? ' · every crown earned is 10% more' : b.type === 'postoffice' ? ' · contracts come twice as often' : ''); }
  if (bt.kind === 'ride') { const n = homes().filter(h => dist(bcx(h), bcy(h), bcx(b), bcy(b)) <= bt.radius).length;
    return (b.active ? 'Running' : 'Stopped: ' + (b.workers.length ? 'no coal' : 'no operator')) + ` · ${n} homes in reach · ${b.inv.coal || 0} coal stocked${fairLine()}`; }
  if (bt.kind === 'guild') return b.workers.length ? 'The foreman is setting staffing from the stores. Workplaces you set by hand keep your numbers.' : 'Empty: no foreman, so no one is managing staffing.';
  if (bt.steam && !b.powered) return 'No steam: it must sit inside a working boiler\'s ring.';
  if (b.type === 'pump') return (b.powered ? 'Pumping. ' : 'No steam: it must sit inside a working boiler\'s ring. ') + `The marsh is ${Math.round(drainedFrac() * 100)}% drained.`;
  if (bt.kind === 'service') { const n = homes().filter(h => dist(bcx(h), bcy(h), bcx(b), bcy(b)) <= bt.radius).length;
    return (b.active ? 'Open' : 'Closed: ' + (b.workers.length ? 'no ' + RES_NAME[bt.use].toLowerCase() : 'nobody working')) + ` · ${n} homes in reach` + (bt.use ? ` · ${b.inv[bt.use] || 0} ${RES_NAME[bt.use].toLowerCase()} stocked` : ''); }
  return '';
}
// ---- the Sea Chart: the home island in the middle, the islands beyond the deep round it, and where every ship is
let chartSel = null, chartShip = 0, chartHome = null, chartInfoHtml = '';
function openChart(wid) {
  sel = null; sheetMode = 'chart'; lastHtml = ''; chartInfoHtml = ''; chartHome = null; planHtml = ''; isleHtml = '';
  if (wid) chartShip = wid;
  const b = byId.get(chartShip) || wharves()[0];
  const first = b && planOf(b).stops[0];
  if (chartSel == null || wid) chartSel = first ? first.i : b && b.chartTo != null ? b.chartTo : chartSel != null ? chartSel : nearestUncharted();
  openSheet(`<h2>Sea Chart</h2><div class="sub">Give each ship a voyage: up to three stops, then home. Tap an island to see its prices.</div>
    <canvas id="chartCv" data-act="chartTap"></canvas><div id="shipTabs"></div><div class="status shipline" id="shipLine"></div><div id="planBox"></div><div id="isleBox"></div>`);
  renderChart(true);
}
function nearestUncharted() { let best = 0; for (let i = 0; i < ISLES.length; i++) if (!isleSt(i).charted) { if (isleSt(best).charted || ISLES[i].tier < ISLES[best].tier) best = i; } return best; }
let planHtml = '', isleHtml = '';
const chartedIsles = () => ISLES.map((I, i) => i).filter(i => isleSt(i).charted);
const priceTag = (i, r, buy) => { const p = buy ? buyPrice(i, r) : sellPrice(i, r), hot = !buy && hungerOf(i) === r, nt = !buy && S.notice && S.notice.i === i && S.notice.r === r;
  return `<span class="pt ${nt ? 'nt' : hot ? 'hot' : ''}"><i class="sw" style="background:${RES_COL[r]}"></i>${RES_NAME[r]} <b>${fmtC(p)}</b>${nt ? ' ★×3' : hot ? ' ×2' : ''}</span>`; };
// what one stop will do right now, in a sentence
function stopHint(b, s, k, load) {
  if (!s.r) return 'Pick a good.';
  if (!canReach(b, s.i)) return `${ISLES[s.i].name} is too far for sail: refit a steam packet.`;
  if (s.act === 'sell') { const p = sellPrice(s.i, s.r), n = load[k] || 0;
    return `You have ${total(s.r)} · it keeps ${s.n || 0} at home · ${n ? `takes ${n} to sell, about ${Math.round(saleValue(s.i, s.r, n))} ¢` : 'nothing above that to sell yet'} (${fmtC(p)} ¢ each now)`; }
  const p = buyPrice(s.i, s.r), can = affordUnits(s.i, s.r, S.crowns || 0, s.n || 0);
  return `${fmtC(p)} ¢ each · ${s.n} would cost about ${Math.round(buyCost(s.i, s.r, s.n || 0))} ¢${can < (s.n || 0) ? ` · your crowns buy about ${can} now` : ''}`;
}
function renderPlan(b) {
  const box = $('planBox'); if (!box) return;
  if (!b) { box.innerHTML = ''; planHtml = ''; return; }
  const pl = planOf(b), ch = chartedIsles();
  const isleOpts = cur => ch.map(i => `<option value="${i}" ${i === cur ? 'selected' : ''}>${ISLES[i].name}${canReach(b, i) ? '' : ' (steam only)'}</option>`).join('');
  const goods = s => (s.act === 'sell' ? ISLES[s.i].wants : ISLES[s.i].sells);
  const rows = pl.stops.map((s, k) => `<div class="stop">
      <div class="sn">${k + 1}</div>
      <select data-ch="isle" data-k="${k}">${isleOpts(s.i)}</select>
      <select data-ch="act" data-k="${k}"><option value="sell" ${s.act === 'sell' ? 'selected' : ''}>Sell</option><option value="buy" ${s.act === 'buy' ? 'selected' : ''}>Buy</option></select>
      <select data-ch="res" data-k="${k}">${goods(s).map(r => `<option value="${r}" ${r === s.r ? 'selected' : ''}>${RES_NAME[r]}</option>`).join('')}</select>
      <button class="x" data-act="pdel" data-k="${k}" aria-label="Remove stop">✕</button>
      <div class="amt"><span>${s.act === 'sell' ? 'Keep at home' : 'Bring home'}</span><button data-act="pn-" data-k="${k}">−</button><b>${s.n || 0}</b><button data-act="pn+" data-k="${k}">+</button></div>
      <div class="hint" id="ph${k}"></div></div>`).join('');
  const html = `<div class="lbl mkh">Voyage plan for the ${shipName(b)}<span>${pl.stops.length ? (pl.once ? 'sails it once' : 'sails it again and again') : ''}</span></div>
    ${rows || `<div class="sub">${ch.length ? 'No stops yet. Add one: an island, sell or buy, and a good.' : 'Chart an island first: tap one on the map.'}</div>`}
    ${pl.stops.length ? '<div class="sub home">Then home, to unload.</div>' : ''}
    <div class="row"><button data-act="padd" ${ch.length && pl.stops.length < MAX_STOPS ? '' : 'disabled'}>Add a stop</button><button data-act="ponce" class="${pl.once ? '' : 'on'}" ${pl.stops.length ? '' : 'disabled'}>Repeat: ${pl.once ? 'off' : 'on'}</button><button data-act="pclear" ${pl.stops.length ? '' : 'disabled'}>Clear</button></div>`;
  if (html !== planHtml) { box.innerHTML = html; planHtml = html; }
}
function renderChart(force) {
  if (!$('planBox')) return;
  const ws = wharves();
  if (!ws.some(b => b.id === chartShip)) chartShip = ws[0] ? ws[0].id : 0;
  const ship = byId.get(chartShip);
  const tabs = ws.length ? `<div class="row tabs">${ws.map(b => `<button data-act="cship" data-id="${b.id}" class="${b.id === chartShip ? 'on' : ''}">${shipName(b)}${b.lvl ? ' · steam' : ''}</button>`).join('')}</div>`
    : `<div class="row tabs"><button disabled>No ships yet</button></div>`;
  if ($('shipTabs').innerHTML !== tabs) $('shipTabs').innerHTML = tabs;
  $('shipLine').textContent = ship ? shipLine(ship) : `Build a Trade Wharf on the open shore${unlocked('wharf') ? '' : ' (later)'}, and its ship will chart these waters.`;
  if (force) planHtml = '';
  renderPlan(ship);
  if (ship) { const load = planLoad(ship); planOf(ship).stops.forEach((s, k) => { const el = $('ph' + k); if (el) el.textContent = stopHint(ship, s, k, load); }); }
  // the tapped island: its prices, or a charting order
  const i = chartSel, I = ISLES[i], st = isleSt(i), nm = ship ? 'the ' + shipName(ship) : '';
  let det;
  if (!st.charted) {
    const lbl = !ship ? 'No ship to send' : ship.chartTo === i ? `${cap(nm)} is bound there to chart it` : !canReach(ship, i) ? 'Too far for sail: refit a steam packet' : `Send ${nm} to chart it · ${SHIP.chartFood} food`;
    det = `<div class="nhd"><b>Uncharted</b> · to the ${bearingOf(i)}, ${TIER_NAME[I.tier]}</div>
      <div class="row"><button data-act="chartgo" class="primary" ${ship && canReach(ship, i) && ship.chartTo !== i ? '' : 'disabled'}>${lbl}</button></div>`;
  } else {
    det = `<div class="nhd"><b>${I.name}</b> · ${TIER_NAME[I.tier]}${goodwill(i) ? ` · +${Math.round(goodwill(i) * 100)}% for your trust` : ''}</div>
      <div class="prices"><span class="pl">Pays</span>${I.wants.map(r => priceTag(i, r)).join('')}</div>
      <div class="prices"><span class="pl">Sells</span>${I.sells.map(r => priceTag(i, r, true)).join('')}</div>
      <div class="row"><button data-act="paddhere" ${ship && planOf(ship).stops.length < MAX_STOPS ? '' : 'disabled'}>Add ${I.name} as a stop</button><button data-act="cgo" ${ship ? '' : 'disabled'}>Go to the wharf</button></div>`;
  }
  if (det !== isleHtml) { $('isleBox').innerHTML = det; isleHtml = det; }
}
const cap = t => t ? t[0].toUpperCase() + t.slice(1) : t;
function chartGeom(cv) {
  const cw = cv.clientWidth, ch = cv.clientHeight, s = Math.min(cw * 0.3 / W0, ch * 0.4 / H0);
  const pos = i => { const a = isleAngle(i), t = ISLES[i].tier, rx = cw * [0, 0.29, 0.36, 0.42][t], ry = ch * [0, 0.31, 0.36, 0.39][t];
    return { x: cw / 2 + Math.cos(a) * rx, y: ch / 2 + Math.sin(a) * ry }; };
  return { cw, ch, s, pos };
}
function chartTap(e) {
  const cv = $('chartCv'); if (!cv) return;
  const g = chartGeom(cv); let best = -1, bd = 40;
  for (let i = 0; i < ISLES.length; i++) { const p = g.pos(i), d = Math.hypot(p.x - e.offsetX, p.y - e.offsetY); if (d < bd) { bd = d; best = i; } }
  if (best >= 0) { chartSel = best; renderChart(); }
}
function homeChartImgs() {
  const mk = col => { const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'), im = x.createImageData(W, H);
    for (let k = 0; k < W * H; k++) if (terrain[k] >= 1) { im.data[k * 4] = col[0]; im.data[k * 4 + 1] = col[1]; im.data[k * 4 + 2] = col[2]; im.data[k * 4 + 3] = 255; }
    x.putImageData(im, 0, 0); return c; };
  return { fill: mk([206, 178, 118]), ink: mk([92, 66, 40]) };
}
function isleShape(i, R) {
  const r = mulberry32(S.seed + 300 + i * 17), n = 16, rad = [];
  for (let k = 0; k < n; k++) rad.push(0.72 + r() * 0.45);
  return rad.map((v, k) => { const a = k / n * Math.PI * 2, m = (v + rad[(k + 1) % n] + rad[(k + n - 1) % n]) / 3; return [Math.cos(a) * R * m * 1.25, Math.sin(a) * R * m]; });
}
function drawChart() {
  const cv = $('chartCv'); if (!cv || sheetMode !== 'chart') return;
  const dpr = Math.min(3, devicePixelRatio || 1), g = chartGeom(cv), { cw, ch } = g;
  if (!cw || !ch) return;
  if (cv.width !== Math.round(cw * dpr) || cv.height !== Math.round(ch * dpr)) { cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr); }
  const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0);
  // parchment, a faint grid and a darker rim
  const bg = c.createRadialGradient(cw / 2, ch / 2, 20, cw / 2, ch / 2, Math.max(cw, ch) * 0.7);
  bg.addColorStop(0, '#efe2c0'); bg.addColorStop(1, '#cdb88c'); c.fillStyle = bg; c.fillRect(0, 0, cw, ch);
  c.strokeStyle = 'rgba(92,66,40,0.12)'; c.lineWidth = 1;
  for (let x = 0; x < cw; x += 28) { c.beginPath(); c.moveTo(x + 0.5, 0); c.lineTo(x + 0.5, ch); c.stroke(); }
  for (let y = 0; y < ch; y += 28) { c.beginPath(); c.moveTo(0, y + 0.5); c.lineTo(cw, y + 0.5); c.stroke(); }
  // the home island, drawn from the real map, inside the ring of the deep
  if (!chartHome) chartHome = homeChartImgs();
  const s = g.s, hx = cw / 2 - CX0 * s, hy = ch / 2 - CY0 * s;
  c.strokeStyle = 'rgba(60,90,110,0.35)'; c.setLineDash([3, 4]); c.beginPath(); c.ellipse(cw / 2, ch / 2, (W / 2 - 8) * s, (H / 2 - 8) * s, 0, 0, 7); c.stroke(); c.setLineDash([]);
  c.imageSmoothingEnabled = true;
  for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) c.drawImage(chartHome.ink, hx + dx, hy + dy, W * s, H * s);
  c.drawImage(chartHome.fill, hx, hy, W * s, H * s);
  c.font = '600 12px ' + getComputedStyle(document.body).getPropertyValue('--serif'); c.textAlign = 'center';
  c.fillStyle = '#4a3420'; c.fillText('Home', cw / 2, ch / 2 + 4);
  // routes and ships
  const homeEdge = i => { const p = g.pos(i), dx = p.x - cw / 2, dy = p.y - ch / 2, l = Math.hypot(dx, dy) || 1; return { x: cw / 2 + dx / l * W0 * s * 0.5, y: ch / 2 + dy / l * H0 * s * 0.5 }; };
  for (const b of wharves()) {
    const bo = b.boat, away = bo && bo.st !== 'dock' && bo.stops;
    const stops = away ? bo.stops.map(x => x.i) : b.chartTo != null ? [b.chartTo] : liveStops(b).map(x => x.i);
    if (!stops.length) continue;
    // home → each stop → home, as one dashed line
    const pts = [homeEdge(stops[0]), ...stops.map(i => g.pos(i)), homeEdge(stops[stops.length - 1])];
    c.strokeStyle = b.id === chartShip ? 'rgba(150,50,30,0.75)' : 'rgba(92,66,40,0.5)'; c.lineWidth = 1.4; c.setLineDash([5, 4]);
    c.beginPath(); pts.forEach((p, k) => k ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y)); c.stroke(); c.setLineDash([]);
    if (b.id === chartShip && !away) stops.forEach((i, k) => { const p = g.pos(i); c.fillStyle = '#a8432f'; c.beginPath(); c.arc(p.x + 15, p.y - 11, 6, 0, 7); c.fill();
      c.fillStyle = '#f4ead2'; c.font = '600 9px -apple-system, system-ui, sans-serif'; c.fillText(k + 1, p.x + 15, p.y - 8); });
    const vp = away && voyagePos(b);
    if (vp) {
      const A = pts[Math.min(vp.seg, pts.length - 2)], B = pts[Math.min(vp.seg + 1, pts.length - 1)], f = Math.max(0, Math.min(1, vp.f));
      const sx = A.x + (B.x - A.x) * f, sy = A.y + (B.y - A.y) * f, dir = Math.sign(B.x - A.x) || 1;
      c.save(); c.translate(sx, sy); c.scale(dir, 1);
      c.fillStyle = '#4a3420'; c.beginPath(); c.moveTo(-7, 0); c.lineTo(8, 0); c.lineTo(5, 3.5); c.lineTo(-5, 3.5); c.closePath(); c.fill();
      c.fillStyle = b.id === chartShip ? '#a8432f' : '#6e5232'; c.beginPath(); c.moveTo(0, -1); c.lineTo(0, -11); c.lineTo(7, -2); c.closePath(); c.fill();
      c.beginPath(); c.moveTo(-1, -1); c.lineTo(-1, -9); c.lineTo(-6, -2); c.closePath(); c.fill();
      c.restore();
    }
  }
  // the islands
  for (let i = 0; i < ISLES.length; i++) {
    const p = g.pos(i), st = isleSt(i), R = ISLES[i].tier === 3 ? 13 : 12, pts = isleShape(i, R);
    c.beginPath(); pts.forEach(([x, y], k) => k ? c.lineTo(p.x + x, p.y + y) : c.moveTo(p.x + x, p.y + y)); c.closePath();
    if (st.charted) { c.fillStyle = '#ceb276'; c.fill(); c.strokeStyle = '#5c4228'; c.lineWidth = 1.6; c.stroke(); }
    else { c.fillStyle = 'rgba(206,178,118,0.25)'; c.fill(); c.strokeStyle = 'rgba(92,66,40,0.6)'; c.lineWidth = 1.2; c.setLineDash([3, 3]); c.stroke(); c.setLineDash([]); }
    if (st.charted) ISLES[i].sells.forEach((r, k) => { c.fillStyle = RES_COL[r]; c.strokeStyle = '#4a3420'; c.lineWidth = 0.8; c.beginPath(); c.arc(p.x - 6 + k * 6, p.y, 2.6, 0, 7); c.fill(); c.stroke(); });
    else { c.fillStyle = 'rgba(74,52,32,0.7)'; c.font = '600 13px ' + getComputedStyle(document.body).getPropertyValue('--serif'); c.fillText('?', p.x, p.y + 4.5); }
    c.font = (st.charted ? '600 ' : 'italic ') + '11.5px ' + getComputedStyle(document.body).getPropertyValue('--serif');
    c.fillStyle = st.charted ? '#3e2a18' : 'rgba(62,42,24,0.6)';
    const ly = p.y + R + 13 > ch - 2 ? p.y - R - 5 : p.y + R + 12;
    c.fillText(st.charted ? ISLES[i].name : 'Uncharted', p.x, ly);
    if (i === chartSel) { c.strokeStyle = '#a8432f'; c.lineWidth = 2; c.beginPath(); c.ellipse(p.x, p.y, R * 1.25 + 7, R + 7, 0, 0, 7); c.stroke(); }
  }
  // compass
  const kx = 22, ky = 24; c.strokeStyle = '#5c4228'; c.fillStyle = '#5c4228'; c.lineWidth = 1;
  c.beginPath(); c.moveTo(kx, ky - 13); c.lineTo(kx + 4, ky); c.lineTo(kx, ky + 13); c.lineTo(kx - 4, ky); c.closePath(); c.stroke();
  c.beginPath(); c.moveTo(kx, ky - 13); c.lineTo(kx + 4, ky); c.lineTo(kx - 4, ky); c.closePath(); c.fill();
  c.beginPath(); c.moveTo(kx - 11, ky); c.lineTo(kx + 11, ky); c.stroke();
  c.font = '600 9px -apple-system, system-ui, sans-serif'; c.fillText('N', kx, ky - 15);
  c.strokeStyle = 'rgba(92,66,40,0.55)'; c.lineWidth = 2; c.strokeRect(1, 1, cw - 2, ch - 2);
}
function engineStatus(b) {
  if (b.built) return 'Complete. It tolls the hour, and its steam mains heat every home and drive every machine on the island.';
  const st = ENGINE_STAGES[b.stage];
  const mats = Object.keys(st.cost).map(r => `${Math.min(st.cost[r], b.inv[r] || 0)}/${st.cost[r]} ${RES_NAME[r].toLowerCase()}`).join(', ');
  return `Stage ${b.stage + 1} of ${ENGINE_STAGES.length}: ${st.name} · delivered ${mats}` + (stocked(b) ? ` · raising ${Math.floor(b.prog / st.work * 100)}%` : ' · the builders are hauling');
}
function renderSel() {
  if (!sel) return;
  if (sel.p) {
    const p = pById.get(sel.p); if (!p) return closeSheet();
    const h = p.home ? byId.get(p.home) : null;
    const free = !p.job && !p.order && !p.crew;
    const nb = notableOf(p), nt = nb ? NOTABLES.find(d => d.k === nb.k) : null;
    openSheet(`<h2>${p.name}${nt ? ' · ' + nt.title : ''}</h2>${nt ? `<div class="status">${nt.perk}, for as long as ${p.name} lives here.</div>` : ''}<div class="sub">${jobText(p)}${p.status ? ' · ' + p.status : ''}</div>
      <div class="status">${h ? homeName(h) : 'No home'} · ${p.carry.n ? 'Carrying ' + p.carry.n + ' ' + RES_NAME[p.carry.t].toLowerCase() : 'Hands empty'}</div>
      <div class="row"><button data-act="pick" class="primary" ${p.leaving ? 'disabled' : ''}>Give a job: tap a place</button><button data-act="release" ${free || p.leaving ? 'disabled' : ''}>Let the town decide</button></div>
      <div class="sub" style="margin-top:8px">The town staffs itself. Step in when you want someone somewhere: tap a tree, rock or building after "Give a job", or drag a villager onto it. Drag onto the fog to send them exploring.</div>`);
    return;
  }
  const b = byId.get(sel.b); if (!b) return closeSheet();
  const bt = BT[b.type];
  if (bt.home && b.built) return renderHome(b);
  let work = '';
  if (bt.slots) {
    const ws = workersOf(b), fallow = bt.seasonal && isWinter();
    work = `<div class="stepper"><span class="lbl">Workers <b>${ws.length}</b> · wanted ${b.want} of ${bt.slots}${fallow ? ' · resting for winter' : paused(b) ? (b.manual ? ' · storage full' : ' · paused') : ''}</span>
      <button data-act="want-" ${b.want <= 0 ? 'disabled' : ''}>−</button><button data-act="want+" ${b.want >= bt.slots ? 'disabled' : ''}>+</button></div>
      <div class="names">${ws.length ? ws.map(p => p.name).join(', ') : (b.built ? 'Nobody yet. Free villagers come on their own.' : 'Staffed once it is built.')}</div>`;
    if (S.goal >= G_GUILD) {
      const g = guildActive();
      work += `<div class="stepper fore"><span class="lbl">${!g ? 'No foreman yet: you set the numbers' : b.manual ? 'Set by you: the foreman keeps out' : 'Set by the foreman'}</span><button data-act="auto" class="wide" ${g && b.manual ? '' : 'disabled'}>Let the foreman decide</button></div>`;
    }
  }
  const canDemo = b.type !== 'campfire' && !(b.type === 'engine' && (b.built || b.stage > 0 && S.buildings.filter(o => o.type === 'engine').length < 2)) && !b.mv;   // a spare unfinished Engine can go
  const stages = b.type === 'engine' ? '<ul class="needs">' + ENGINE_STAGES.map((st, i) => `<li class="${i < b.stage ? 'ok' : 'no'}"><span>${i < b.stage ? '✓' : i === b.stage ? '▸' : '·'}</span> ${st.name}: ${Object.keys(st.cost).map(r => st.cost[r] + ' ' + RES_NAME[r].toLowerCase()).join(', ')}</li>`).join('') + '</ul>' : '';
  if (b.type === 'seedhouse' && b.built) {
    const c = cropOf(b);
    work += `<div class="lbl crophd">Plant on the bare ground: <b>${CROPS[c].name}</b> · ${CROPS[c].desc}</div><div class="row crops">` +
      CROP_KEYS.map(k => `<button data-act="crop" data-c="${k}" class="${k === c ? 'on' : ''}">${CROPS[k].name}</button>`).join('') + '</div>';
  }
  const pile = b.served ? ` · ${b.out || 0} ${RES_NAME[outRes(b)].toLowerCase()} piled for the carts` : '';
  if (b.type === 'exchange' && b.built) {
    S.limits = S.limits || {};
    const rows = RES.map(r => { const lim = S.limits[r] || 0, n = total(r);
      return `<div class="exrow ${lim ? 'on' : ''}"><span class="nm"><i class="sw" style="background:${RES_COL[r]}"></i>${RES_NAME[r]} <small>${n}</small></span>
        <span class="lim">${lim ? `keep ${lim}${n > lim ? ' · selling' : ''}` : 'not for sale'}</span><button data-act="lim-" data-r="${r}" ${lim ? '' : 'disabled'}>−</button><button data-act="lim+" data-r="${r}">+</button></div>`; }).join('');
    work += `<div class="sub">For each good, set how much to <b>keep</b>. Anything above that is sold here for ${Math.round(EX_RATE * 100)}% of its worth, and it never sells below it. Press + on a good to start selling it (it starts at what you have now, so nothing goes until you lower it).</div>
      <div class="status">${b.workers.length ? 'The clerk is at the counter' : 'No clerk yet: someone comes once it is built'} · ${S.exSold || 0} goods sold here for ${Math.floor(S.exCrowns || 0)} crowns so far</div>
      <div class="row"><button data-act="limfull">Sell only what won't fit</button><button data-act="limoff">Stop all selling</button></div><div class="exlist">${rows}</div>`;
  }
  if (b.type === 'sawmill' && b.built) {
    work += `<div class="lbl crophd">Felled oaks: <b>${b.clear ? 'cleared for good' : 'grow back'}</b> · ${b.clear ? 'stumps are dug out, so the ground is free to build on' : 'planted oaks regrow over two years: timber forever'}</div>
      <div class="row crops"><button data-act="oakmode" data-v="0" class="${b.clear ? '' : 'on'}">Let them grow back</button><button data-act="oakmode" data-v="1" class="${b.clear ? 'on' : ''}">Clear the land</button></div>`;
  }
  if (b.type === 'harbor' && b.built) {
    const can = S.goal >= G_COPPER && !b.lvl;
    work += `<div class="row"><button data-act="trawler" ${can && canAfford(TRAWLER_COST) ? '' : 'disabled'}>${b.lvl ? 'Steam trawler: burns 3 coal a trip' : 'Steam trawler: ' + (S.goal >= G_COPPER ? costHtml(TRAWLER_COST) : 'needs copper, later')}</button></div>`;
  }
  if (b.type === 'wharf' && b.built) {
    const can = S.goal >= G_GEARS && !b.lvl;
    work += `<div class="row"><button data-act="chart" data-id="${b.id}" class="primary">Open the Sea Chart</button></div>
      <div class="row"><button data-act="packet" ${can && canAfford(PACKET_COST) ? '' : 'disabled'}>${b.lvl ? 'Steam packet: reaches far islands, 4 coal a voyage' : 'Steam packet: ' + (S.goal >= G_GEARS ? costHtml(PACKET_COST) : 'needs gears, later')}</button></div>`;
  }
  if (b.type === 'carter' && b.built) {
    const can = S.goal >= G_GEARS && !b.lvl;
    work += `<div class="row"><button data-act="wagons" ${can && canAfford(WAGON_COST) ? '' : 'disabled'}>${b.lvl ? 'Steam wagons fitted' : 'Fit steam wagons: ' + (S.goal >= G_GEARS ? costHtml(WAGON_COST) : 'needs gears, later')}</button></div>`;
  }
  const charm = bt.decor && b.built ? ` · ${homes().filter(h => dist(bcx(h), bcy(h), bcx(b), bcy(b)) <= CHARM_R).length} homes nearby enjoy it` : '';
  openSheet(`<h2>${bt.name}</h2><div class="sub">${bt.desc}</div><div class="status">${moveLine(b)}${statusOf(b)}${pile}${charm}</div>${stages}${work}
    <div class="row">${moveBtn(b)}${b.mv ? '' : canDemo ? `<button data-act="demo">${b.built ? (bt.decor ? 'Remove (½ back)' : 'Tear down (½ back)') : b.type === 'engine' ? 'Cancel (all back)' : 'Cancel (all back)'}</button>` : `<button disabled>${b.type === 'campfire' ? 'The heart of the town' : 'The town\'s great work'}</button>`}</div>`);
}
// the Move button: always in the same place; while the builders carry it, that slot is "Change spot" and "Cancel the move" takes the second slot
function moveBtn(b) {
  if (b.mv) return '<button data-act="move">Change spot</button><button data-act="unmove">Cancel the move</button>';
  return `<button data-act="move" ${canMove(b) ? '' : 'disabled'}>Move</button>`;
}
const moveLine = b => b.mv ? `Moving: the builders are carrying it to the new spot · ${Math.floor(b.mv.prog / moveWork(b) * 100)}% · ` : '';
function renderHome(b) {
  const L = HOME[b.lvl], n = residentCounts().get(b.id) || 0;
  const needs = L.needs.map(k => { const ok = needMet(b, k);
    return `<li class="${ok ? 'ok' : 'no'}"><span>${ok ? '✓' : '✗'}</span> ${NEED_NAME[k]}${k === 'warmth' && b.heated ? ' · steam heat' : ''}${k === 'warmth' && isWinter() && !b.heated ? ' · 6× in winter' : ''}</li>`; }).join('');
  let next = '';
  if (b.upg) next = 'Builders are enlarging it into a ' + HOME[b.lvl + 1].name + '.';
  else if (b.lvl < TOP) { const N = HOME[b.lvl + 1];
    const wantList = L.upNeeds.map(k => NEED_NAME[k].toLowerCase()).join(', ');
    next = `Grows into a ${N.name} (room for ${N.pop}) when it has ${wantList}, and the town has ${costHtml(N.cost)}`; }
  else next = 'As grand as homes get, for now.';
  openSheet(`<h2>${L.name}</h2><div class="sub">${n} of ${L.pop} living here.</div>
    <div class="moodbar"><span style="width:${Math.round(b.mood * 100)}%;background:${moodCol(b.mood)}"></span></div>
    <div class="status">Mood ${Math.round(b.mood * 100)}%. Content homes work better and draw newcomers; miserable ones lose people.</div>
    <ul class="needs">${needs}</ul><div class="sub">${next}</div>
    <div class="sub">${b.charm > 0.001 ? `Pleasant spot: town pieces nearby lift its mood ${Math.round(b.charm * 100)}%.` : 'Benches, flower beds, fountains and other town pieces nearby would lift its mood a little.'}</div>
    ${b.joy > 0.001 ? `<div class="sub">Town life lifts it ${Math.round(b.joy * 100)}% more: ${[impLv('refit') && b.lvl ? 'refits' : '', b.civic ? 'civic buildings' : '', shopKinds(b) ? shopKinds(b) + ' kinds of shop nearby' : '', covered(b, 'fun') ? 'the fair' : ''].filter(Boolean).join(', ')}.</div>` : ''}
    ${b.lvl >= 2 ? `<div class="status">${b.shop ? `${b.shop.by ? b.shop.by + "'s family" : 'A family'} runs a ${SHOPS[b.shop.k].name} here · ${b.shop.stocked ? 'shelves stocked' : 'shelves bare: needs ' + Object.keys(SHOPS[b.shop.k].use).map(r => RES_NAME[r].toLowerCase()).join(' and ')} · ${b.shop.sold || 0} sales` : b.noShop ? 'No shop here: you asked the family to keep it a home.' : S.goal > G_IMP ? 'Families may open a shop here, on a street, when the town prospers.' : 'Later, families may open shops in homes like this.'}</div>
    <div class="row"><button data-act="shoptoggle" ${S.goal > G_IMP ? '' : 'disabled'}>${b.shop ? 'Close the shop' : b.noShop ? 'Allow a shop here' : 'Keep it a home'}</button></div>` : ''}
    ${b.mv ? `<div class="status">${moveLine(b).replace(/ · $/, '')}</div>` : ''}
    <div class="row">${moveBtn(b)}${b.mv ? '' : '<button data-act="demo">Tear down (½ back)</button>'}</div>`);
}
const fairLine = () => S.fame ? ` · The fair draws ${Math.round(S.fame * 3)} crowns a minute in visitors` : '';
// Town Improvements: one list, each row a step for the whole town
function renderImp() {
  const rows = IMPS.map(m => { const lv = impLv(m.k), next = m.lv[lv];
    const done = m.desc.slice(0, lv).map(d => `<li class="ok"><span>✓</span> ${d}</li>`).join('');
    return `<div class="imp"><div class="nm"><b>${m.name}</b>${m.lv.length > 1 ? ` <small>${lv} of ${m.lv.length}</small>` : ''}</div>${done ? `<ul class="needs">${done}</ul>` : ''}
      ${next ? `<button class="bitem" data-act="buyimp" data-k="${m.k}" ${canAfford(next) ? '' : 'disabled'}><span class="nm">${lv ? 'Next: ' : ''}${m.desc[lv]}</span>${costHtml(next)}</button>` : '<div class="sub">Done.</div>'}</div>`; }).join('');
  openSheet(`<h2>Improvements</h2><div class="sub">Civic works paid for in crowns. Each one changes the whole town at once. You have <b>${Math.floor(S.crowns || 0)}</b> crowns.</div>
    <div class="sub">The Post Office, Fire Brigade and Bank are buildings: find them under Build.</div><div class="imps">${rows}</div>`);
}
let buildTab = 'work';
function renderBuild() {
  const tu = S.goal >= G_ROADS;
  if (!tu) buildTab = 'work';
  const fu = unlocked('carousel');
  if (!fu && buildTab === 'fair') buildTab = 'work';
  const tabs = `<div class="row tabs"><button data-act="tab" data-tab="work" class="${buildTab === 'work' ? 'on' : ''}">Workplaces</button><button data-act="tab" data-tab="town" class="${buildTab === 'town' ? 'on' : ''}" ${tu ? '' : 'disabled'}>Town${tu ? '' : ' · later'}</button><button data-act="tab" data-tab="fair" class="${buildTab === 'fair' ? 'on' : ''}" ${fu ? '' : 'disabled'}>Fair${fu ? '' : ' · later'}</button></div>`;
  if (buildTab === 'fair') {
    const items = FAIR_ORDER.map(t => { const bt = BT[t];
      return `<button class="bitem" data-act="build" data-t="${t}" ${canAfford(bt.cost) ? '' : 'disabled'}><span class="nm">${bt.name}</span>${costHtml(bt.cost)}<span class="ds">${bt.desc}</span></button>`; }).join('');
    openSheet(`<h2>Build</h2>${tabs}<div class="sub">The Steam Fair. Each ride needs an operator and burns coal. Homes in reach have the fair, and visitors from the islands pay to come: the more kinds of ride, the more they come.${fairLine()}</div><div class="blist">${items}</div>`);
    return;
  }
  if (buildTab === 'town') {
    const items = TOWN_ORDER.map(t => {
      const bt = BT[t], un = unlocked(t), afford = canAfford(bt.cost);
      return `<button class="bitem ${un ? '' : 'locked'}" data-act="build" data-t="${t}" ${un && afford ? '' : 'disabled'}>
        <span class="nm">${bt.name}</span>${costHtml(bt.cost)}<span class="ds">${bt.desc}</span></button>`;
    }).join('');
    const pave = `<button class="bitem" data-act="roads" data-lvl="3"><span class="nm">Square paving</span><span class="cost"><span>1 stone a tile</span></span>
      <span class="ds">Flagstones laid edge to edge: tap two corners and the builders pave the whole square. Town pieces can stand on it.</span></button>`;
    openSheet(`<h2>Build</h2>${tabs}<div class="sub">Pieces for laying out the town: no workers, just looks, and homes close by are a little happier for them. Benches, flower beds, avenue trees and lamps take no tile: set them on a road edge, or tap the front of a building and they stand in front of it. Place as many as you like, one tap each, then Done.</div><div class="blist">${pave}${items}</div>`);
    return;
  }
  const items = BUILD_ORDER.map(t => {
    const bt = BT[t], un = unlocked(t), afford = canAfford(bt.cost), one = t === 'engine' && hasEngine();   // only one Great Engine
    return `<button class="bitem ${un && !one ? '' : 'locked'}" data-act="build" data-t="${t}" ${un && afford && !one ? '' : 'disabled'}>
      <span class="nm">${bt.name}${one ? ' · already placed' : ''}</span>${costHtml(bt.cost)}<span class="ds">${bt.desc}</span></button>`;
  }).join('');
  const ru = S.goal >= G_ROADS;
  const roads = `<button class="bitem ${ru ? '' : 'locked'}" data-act="roads" ${ru ? '' : 'disabled'}><span class="nm">Roads</span><span class="cost"><span>tracks free · cobbles 1 stone a tile</span></span>
    <span class="ds">Lay out your streets. People and carts take the roads and move faster on them: dirt tracks ${ROAD_SPEED[1]}×, cobbles ${ROAD_SPEED[2]}×. The builders lay them.</span></button>`;
  openSheet(`<h2>Build</h2>${tabs}<div class="sub">Choose a building, then tap the map to set it down.</div><div class="blist">${roads}${items}</div>`);
}
function renderTown() {
  const live = livePeople(), hs = homes(), hc = residentCounts();
  const lv = [0, 0, 0, 0, 0]; for (const b of hs) lv[b.lvl]++;
  const short = {};
  for (const b of hs) if (hc.get(b.id)) for (const k of HOME[b.lvl].needs) if (!needMet(b, k)) short[k] = (short[k] || 0) + 1;
  const shortTxt = Object.keys(short).map(k => `${NEED_NAME[k].toLowerCase()} (${short[k]} home${short[k] > 1 ? 's' : ''})`).join(', ');
  const n = f => live.filter(f).length;
  const rows = BUILD_ORDER.filter(t => BT[t].slots && S.buildings.some(b => b.type === t && b.built)).map(t => {
    const bs = S.buildings.filter(b => b.type === t && b.built);
    const w = bs.reduce((s, b) => s + b.workers.length, 0), want = bs.reduce((s, b) => s + wantOf(b), 0);
    return `<button class="pitem" data-act="gotype" data-t="${t}"><span>${BT[t].name}${bs.length > 1 ? ' ×' + bs.length : ''}</span><span class="j ${w < want ? 'short' : ''}">${w} of ${want}</span></button>`;
  }).join('');
  const g = guildActive();
  const nots = S.notables.filter(nb => pById.has(nb.pid)).map(nb => { const d = NOTABLES.find(x => x.k === nb.k); return `<li><b>${pById.get(nb.pid).name}</b> <span>${d.title}</span><br>${d.perk}</li>`; });
  openSheet(`<h2>Town</h2><div class="sub">${live.length} people · ${lv[0]} tents, ${lv[1]} cottages, ${lv[2]} townhouses, ${lv[3]} halls${lv[4] ? `, ${lv[4]} manors` : ''} · mood ${Math.round(avgMood() * 100)}%</div>
    <div class="status">${shortTxt ? 'Short of: ' + shortTxt : 'Every home has what it needs.'}</div>
    <div class="row"><button data-act="chart" ${unlocked('wharf') ? '' : 'disabled'}>Sea Chart${unlocked('wharf') ? '' : ' · later'}</button><button data-act="hall" ${S.buildings.some(o => o.type === 'exchange' && o.built) ? '' : 'disabled'}>Trade Hall${S.buildings.some(o => o.type === 'exchange' && o.built) ? '' : ' · build one'}</button><button data-act="imp" ${S.goal >= G_IMP ? '' : 'disabled'}>Improvements${S.goal >= G_IMP ? '' : ' · later'}</button></div>
    ${S.goal >= G_IMP ? `<div class="status">${Math.floor(S.crowns || 0)} crowns · ${Math.floor(S.earned || 0)} earned in all${fairLine()}</div>` : ''}
    <div class="stepper"><span class="lbl">Builders' crew <b>${S.crew}</b> · ${n(p => p.crew)} at work${g && !S.crewManual ? ' · foreman' : ''}</span>
      <button data-act="crew-" ${S.crew <= 0 ? 'disabled' : ''}>−</button><button data-act="crew+" ${S.crew >= 12 ? 'disabled' : ''}>+</button></div>
    ${S.goal >= G_GUILD ? `<div class="stepper fore"><span class="lbl">${g ? (S.crewManual ? 'Crew set by hand' : 'The foreman sizes the crew') : 'No foreman yet'}</span><button data-act="crewauto" class="wide" ${g && S.crewManual ? '' : 'disabled'}>Let the foreman decide</button></div>` : ''}
    <div class="nhd">Notables</div>${nots.length ? `<ul class="nlist">${nots.join('')}</ul>` : '<div class="names">None yet. As homes grow into Townhouses, residents make names for themselves.</div>'}
    <div class="names">Free ${n(isIdle)} · by hand ${n(p => p.order && !p.job)} · exploring ${n(p => p.scout)}</div>
    <div class="plist">${rows || '<div class="sub">No workplaces yet.</div>'}</div>`);
}
// the voyage plan's pickers: island, sell or buy, and which good
$('sheetBody').addEventListener('change', e => {
  const t = e.target.closest('[data-ch]'); if (!t) return;
  const b = byId.get(chartShip), st = b && planOf(b).stops[+t.dataset.k]; if (!st) return;
  if (t.dataset.ch === 'isle') { st.i = +t.value; const list = st.act === 'sell' ? ISLES[st.i].wants : ISLES[st.i].sells; if (!list.includes(st.r)) Object.assign(st, newStop(st.i, st.act)); chartSel = st.i; }
  if (t.dataset.ch === 'act') Object.assign(st, newStop(st.i, t.value));
  if (t.dataset.ch === 'res') { st.r = t.value; st.n = newStop(st.i, st.act, st.r).n; }
  laborT = 0; renderChart(true);
});
// a fresh stop: the good the town has most to spare of (or most needs), and a safe number to keep or bring
function newStop(i, act, r) {
  const list = act === 'sell' ? ISLES[i].wants : ISLES[i].sells;
  r = r || (act === 'sell' ? [...list].sort((a, c) => total(c) * VAL[c] - total(a) * VAL[a])[0] : list[0]);
  const n = act === 'sell' ? Math.max(keepOf(r), Math.floor(total(r) / 2 / 50) * 50) : 100;
  return { i, act, r, n };
}
$('sheetBody').addEventListener('click', e => {
  const t = e.target.closest('[data-act]'); if (!t || t.disabled) return;
  const act = t.dataset.act;
  if (act === 'pick') { assignPick = sel.p; sheetMode = null; lastHtml = ''; $('sheet').classList.add('hidden'); toast('Tap a building, tree, bush or rock, or the fog'); }
  if (act === 'release') letTownDecide(pById.get(sel.p));
  if (act === 'want-' || act === 'want+') { const b = byId.get(sel.b); b.manual = true; b.want = Math.max(0, Math.min(BT[b.type].slots, b.want + (act === 'want+' ? 1 : -1))); staff(); renderSel(); }
  if (act === 'auto') { const b = byId.get(sel.b); b.manual = false; for (const q of workersOf(b)) q.pinned = false; foreman(); staff(); renderSel(); }
  if (act === 'crewauto') { S.crewManual = false; foreman(); staff(); renderTown(); }
  if (act === 'crew-' || act === 'crew+') { S.crewManual = true; S.crew = Math.max(0, Math.min(12, S.crew + (act === 'crew+' ? 1 : -1))); staff(); renderTown(); }
  if (act === 'demo') {
    const b = byId.get(sel.b);
    if (t.dataset.sure || !b.built) { refund(BT[b.type].cost, b.built ? 0.5 : 1);
      if (b.type === 'engine' && !b.built) { if (b.inv) refund(b.inv, 1); for (let i = 0; i < (b.stage || 0); i++) refund(ENGINE_STAGES[i].cost, 1); }   // hauled loads and finished stages go back to the stores
      removeBuilding(b); closeSheet(); toast('Removed'); }
    else { t.dataset.sure = 1; t.textContent = 'Tap again to tear it down'; }
  }
  if (act === 'build') startPlacing(t.dataset.t);
  if (act === 'move') { const b = byId.get(sel.b); if (b && canMove(b)) startPlacing(b.type, b); }
  if (act === 'unmove') { const b = byId.get(sel.b); if (b) { cancelMove(b); toast('It stays where it is'); renderSel(); } }
  if (act === 'tab') { buildTab = t.dataset.tab; lastHtml = ''; renderBuild(); }
  if (act === 'roads') { startRoads(); if (t.dataset.lvl) { roading.lvl = +t.dataset.lvl; updateRoadBar(); } }
  if (act === 'crop') { const b = byId.get(sel.b); b.crop = t.dataset.c; renderSel(); }
  if (act === 'lim-' || act === 'lim+') { S.limits = S.limits || {}; const r = t.dataset.r, step = 50, cur = S.limits[r] || 0;
    S.limits[r] = act === 'lim+' ? (cur ? cur + step : Math.max(step, Math.ceil(total(r) / step) * step)) : Math.max(0, cur - step); if (!S.limits[r]) delete S.limits[r]; renderSel(); }
  if (act === 'limfull') { S.limits = {}; for (const r of RES) { const room = storages().reduce((n, o) => n + capOf(o, r), 0); if (room) S.limits[r] = Math.max(KEEP[r] || 80, Math.round(room * 0.9 / 50) * 50); }
    toast('Each good now keeps nine-tenths of your storage; only the overflow sells'); renderSel(); }
  if (act === 'limoff') { S.limits = {}; toast('The Trade Hall sells nothing now'); renderSel(); }
  if (act === 'hall') { const h = S.buildings.find(o => o.type === 'exchange' && o.built); if (h) { cam.x = bcx(h) * T; cam.y = bcy(h) * T; clampCam(); select({ b: h.id }); } }
  if (act === 'shoptoggle') { const b = byId.get(sel.b); if (b) { if (b.shop) { toast(`The ${SHOPS[b.shop.k].name} closed`); b.shop = null; b.noShop = true; } else b.noShop = !b.noShop; sprites.clear(); renderSel(); } }
  if (act === 'imp') { sel = null; sheetMode = 'imp'; lastHtml = ''; renderImp(); }
  if (act === 'buyimp') { const m = IMPS.find(x => x.k === t.dataset.k), lv = impLv(m.k), next = m.lv[lv];
    if (next && canAfford(next)) { spend(next); S.imp[m.k] = lv + 1; applyImps(); if (m.k === 'gilt') buildGround(); if (m.k === 'refit') sprites.clear(); toast(`${m.name}: ${m.desc[lv]}`, true); renderImp(); } }
  if (act === 'oakmode') { const b = byId.get(sel.b); b.clear = t.dataset.v === '1';
    if (b.clear) {   // stumps and saplings already in the ring go now; standing oaks go as they are felled
      const gone = S.nodes.filter(nd => nd.k === 'oak' && nd.amt <= 0 && dist(nd.x, nd.y, bcx(b), bcy(b)) <= BT.sawmill.radius);
      for (const nd of gone) removeNode(nd);
      toast(gone.length ? `${gone.length} stumps dug out. Standing oaks in the ring go for good as they are felled` : 'Oaks felled in this ring will not grow back');
    } else toast('Planted oaks felled here will grow back');
    renderSel(); }
  if (act === 'trawler') { const b = byId.get(sel.b); if (canAfford(TRAWLER_COST)) { spend(TRAWLER_COST); b.lvl = 1; toast('The boat is refitted as a steam trawler: faster out, bigger nets', true); renderSel(); } }
  if (act === 'chart') openChart(t.dataset.id ? +t.dataset.id : 0);
  if (act === 'chartTap') chartTap(e);
  if (act === 'cship') { chartShip = +t.dataset.id; renderChart(true); }
  if (act === 'chartgo') { const b = byId.get(chartShip); if (b && canReach(b, chartSel)) { b.chartTo = chartSel; laborT = 0; toast(`The ${shipName(b)} will sail to chart it`); renderChart(true); } }
  if (act === 'padd' || act === 'paddhere') { const b = byId.get(chartShip); if (b) { const pl = planOf(b); if (pl.stops.length < MAX_STOPS) {
    const ch = chartedIsles(), i = act === 'paddhere' || isleSt(chartSel).charted ? chartSel : ch[0];
    pl.stops.push(newStop(i, 'sell')); laborT = 0; renderChart(true); } } }
  if (act === 'pdel') { const b = byId.get(chartShip); if (b) { planOf(b).stops.splice(+t.dataset.k, 1); renderChart(true); } }
  if (act === 'pn-' || act === 'pn+') { const b = byId.get(chartShip); if (b) { const st = planOf(b).stops[+t.dataset.k]; if (st) {
    const step = st.act === 'sell' ? 50 : 25, up = act === 'pn+';
    st.n = Math.max(0, (st.n || 0) + (up ? step : -step)); if (st.act === 'buy') st.n = Math.min(st.n, sellHold(b)); renderChart(true); } } }
  if (act === 'ponce') { const b = byId.get(chartShip); if (b) { planOf(b).once = !planOf(b).once; renderChart(true); } }
  if (act === 'pclear') { const b = byId.get(chartShip); if (b) { planOf(b).stops = []; toast(`The ${shipName(b)} will tie up when it is home`); renderChart(true); } }
  if (act === 'cgo') { const b = byId.get(chartShip); if (b) { cam.x = bcx(b) * T; cam.y = bcy(b) * T; clampCam(); select({ b: b.id }); } }
  if (act === 'packet') { const b = byId.get(sel.b); if (canAfford(PACKET_COST)) { spend(PACKET_COST); b.lvl = 1; toast(`The ${shipName(b)} is refitted as a steam packet: twice the hold, faster, and it reaches the far islands`, true); renderSel(); } }
  if (act === 'wagons') { const b = byId.get(sel.b); if (canAfford(WAGON_COST)) { spend(WAGON_COST); b.lvl = 1; toast('The yard is fitted with steam wagons: twice the load, and faster', true); renderSel(); } }
  if (act === 'gotype') {
    const bs = S.buildings.filter(b => b.type === t.dataset.t && b.built);
    gotoI = (gotoI + 1) % bs.length; const b = bs[gotoI];
    cam.x = bcx(b) * T; cam.y = bcy(b) * T; clampCam(); select({ b: b.id });
  }
  if (act === 'export') exportIsland();
  if (act === 'import') { if (t.dataset.sure) importIsland(); else { t.dataset.sure = 1; t.textContent = 'Tap again: replaces this island'; } }
  if (act === 'restart') {
    if (t.dataset.sure) { noSave = true; localStorage.removeItem(SAVE_KEY); localStorage.removeItem(OLD_KEY); location.reload(); }
    else { t.dataset.sure = 1; t.textContent = 'Tap again to wipe this island'; }
  }
});
let gotoI = -1;
$('sheetClose').addEventListener('click', closeSheet);
$('btnBuild').addEventListener('click', () => { if (placing) cancelPlace(); if (roading) endRoads(); sel = null; sheetMode = 'build'; lastHtml = ''; renderBuild(); });
$('btnPeople').addEventListener('click', () => { sel = null; sheetMode = 'town'; lastHtml = ''; gotoI = -1; renderTown(); });
$('btnMe').addEventListener('click', () => { const c = S.buildings.find(b => b.type === 'campfire'); cam.x = bcx(c) * T; cam.y = bcy(c) * T; clampCam(); });
$('btnSpeed').addEventListener('click', () => { S.speed = S.speed === 1 ? 2 : S.speed === 2 ? 4 : 1; $('btnSpeed').textContent = S.speed + '×'; });
$('btnMenu').addEventListener('click', () => {
  sel = null; sheetMode = 'menu'; lastHtml = '';
  openSheet(`<h2>Hearthworks</h2><div class="sub">v0.8: a town that grows by keeping its people fed, warm and content, past the Great Engine and out to sea, selling to the islands for crowns, with shops on its streets and a Steam Fair. Saves automatically.</div>
    <div class="row"><button data-act="export">Save island to a file</button><button data-act="import">Load island from a file</button></div>
    <div class="sub" style="margin-top:8px">Moving to another device: save the file here, send it across, then load it there.</div>
    <div class="row"><button data-act="restart">Start a new island</button></div>`);
});
$('placeOk').addEventListener('click', confirmPlace);
$('roadOk').addEventListener('click', layRoad);
$('roadDone').addEventListener('click', endRoads);
$('roadNew').addEventListener('click', () => { if (!roading) return; roading.a = roading.b = null; updateRoadBar(); });
for (const el of document.querySelectorAll('#roadbar [data-r]')) el.addEventListener('click', () => { roading.lvl = +el.dataset.r; updateRoadBar(); });
$('placeCancel').addEventListener('click', cancelPlace);

// ============================== SAVE ==============================
let noSave = false;   // set once the stored island has been wiped or swapped: the page must not write the old one back as it closes
function islandJson() {
    const out = { ...S, seen: Array.from(seen).join(''), road: Array.from(road).join(''),
      people: S.people.map(p => ({ ...p, q: [], timer: 0, status: '', working: false, scout: null })),
      roadPlan: S.roadPlan.map(r => ({ k: r.k, lvl: r.lvl })) };
    return JSON.stringify(out);
}
function save() {
  if (noSave) return;
  try { localStorage.setItem(SAVE_KEY, islandJson()); } catch (e) { /* storage full or private mode */ }
}
// ---- carry an island between devices: a file out, a file in
async function exportIsland() {
  const name = `Hearthworks Island Y${yearN()}.json`, file = new File([islandJson()], name, { type: 'application/json' });
  const phone = matchMedia('(pointer: coarse)').matches;
  if (phone && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch (e) { if (e.name !== 'AbortError') toast('Could not share the island file'); }
    return;
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('Island saved to a file in your Downloads');
}
function importIsland() {
  const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json';
  inp.addEventListener('change', async () => { if (inp.files[0]) loadIslandText(await inp.files[0].text()); });
  inp.click();
}
function loadIslandText(txt) {
  let d = null; try { d = JSON.parse(txt); } catch (e) { /* not an island */ }
  if (!d || !(d.v >= 4 && d.v <= 6) || !Array.isArray(d.buildings) || !Array.isArray(d.people) || !Array.isArray(d.nodes) || typeof d.seen !== 'string') { toast('That file is not a Hearthworks island'); return false; }
  const old = islandJson(), BK = SAVE_KEY + '.before';   // the island being replaced is kept, if the browser has room for both
  try { localStorage.setItem(BK, old); } catch (e) { localStorage.removeItem(BK); }
  try { localStorage.setItem(SAVE_KEY, txt); }
  catch (e) { localStorage.removeItem(BK);
    try { localStorage.setItem(SAVE_KEY, txt); } catch (e2) { toast('This browser has no room to store that island. Yours is untouched.'); return false; } }
  noSave = true; location.reload(); return true;
}
function rebuildIndexes() {
  occ = new Int32Array(W * H).fill(-1); nodeAt = new Map(); byId = new Map(); pById = new Map();
  for (const nd of S.nodes) { nd.claim = 0; nodeAt.set(key(nd.tx, nd.ty), nd); }
  kerbs = new Map();
  for (const b of S.buildings) {
    byId.set(b.id, b); b.cartBy = 0;
    for (const o of b.mv ? [b, b.mv] : [b]) {
      const sd = o === b ? b.kerb : o.side;
      if (sd !== undefined) { kerbs.set(key(o.x, o.y) * 5 + sd, b.id); continue; }
      for (let j = 0; j < b.h; j++) for (let i = 0; i < b.w; i++) occ[key(o.x + i, o.y + j)] = b.id;
    }
  }
  for (const p of S.people) pById.set(p.id, p);
}
// a v0.3 save: move everything into the bigger sea and shift the goals past the two new ones
function migrateV3(d) {
  const mk = k => (((k / W0) | 0) + OY) * W + (k % W0) + OX;
  for (const nd of d.nodes) { nd.x += OX; nd.y += OY; nd.tx += OX; nd.ty += OY; }
  for (const b of d.buildings) { b.x += OX; b.y += OY; }
  for (const p of d.people) { p.x += OX; p.y += OY; p.q = []; p.scout = null; if (p.order) { p.order.x += OX; p.order.y += OY; } }
  d.dock.x += OX; d.dock.y += OY;
  if (d.oakSite) { d.oakSite.x += OX; d.oakSite.y += OY; }
  d.drained = d.drained.map(mk);
  const old = typeof d.seen === 'string' ? d.seen : '', ns = new Array(W * H).fill('0');
  for (let i = 0; i < old.length; i++) if (old.charCodeAt(i) === 49) ns[mk(i)] = '1';
  d.seen = ns.join('');
  d.goal = remapGoal(d.goal);
  d.v = 4; d.clip = true;   // load() then lifts it to v5
  return d;
}
// a v0.4–0.5 save (128×112 map): set the whole island down in the middle of the bigger v0.6 sea
const OW = 128, ODX = (W - OW) / 2, ODY = (H - 112) / 2;
function migrateV5(d) {
  const mk = k => (((k / OW) | 0) + ODY) * W + (k % OW) + ODX;
  const mv = o => { if (o) { o.x += ODX; o.y += ODY; } };
  for (const nd of d.nodes) { nd.x += ODX; nd.y += ODY; nd.tx += ODX; nd.ty += ODY; }
  for (const b of d.buildings) { b.x += ODX; b.y += ODY; b.aim = null; mv(b.mv); }
  for (const p of d.people) { p.x += ODX; p.y += ODY; p.q = []; p.scout = null; mv(p.order); }
  mv(d.dock); mv(d.oakSite);
  for (const f of ['drained', 'reclaimed', 'greened', 'grassed']) if (d[f]) d[f] = d[f].map(mk);
  if (d.roadPlan) for (const r of d.roadPlan) { r.k = mk(r.k); r.claim = 0; }
  for (const f of ['seen', 'road']) {
    const old = typeof d[f] === 'string' ? d[f] : '', ns = new Array(W * H).fill('0');
    for (let i = 0; i < old.length; i++) if (old[i] !== '0') ns[mk(i)] = old[i];
    d[f] = ns.join('');
  }
  return d;
}
function load() {
  try {
    let raw = localStorage.getItem(SAVE_KEY), d = raw && JSON.parse(raw), v3 = false;
    if (!d) { raw = localStorage.getItem(OLD_KEY); d = raw && JSON.parse(raw); if (!d || d.v !== 3) return false; migrateV3(d); v3 = true; }
    if (d.v === 4) { if (d.goal >= 23) d.goal++; d.v = 5; }   // v0.5 inserted the greening goal at 23
    if (d.v === 5) { if (!v3) migrateV5(d); d.v = 6; }       // v0.6 doubled the sea (a v0.3 save was already set in the new frame)
    if (d.v !== 6) return false;
    S = d;
    genTerrain(S.seed, S.clip);
    for (const k of S.drained) terrain[k] = 5;
    S.reclaimed = S.reclaimed || [];
    for (const k of S.reclaimed) terrain[k] = 6;
    S.greened = S.greened || [];
    for (const k of S.greened) terrain[k] = 7;
    S.grassed = S.grassed || [];
    for (const k of S.grassed) terrain[k] = 2;
    plantClaim = new Map();
    seen = new Uint8Array(W * H);
    const str = typeof S.seen === 'string' ? S.seen : '';
    for (let i = 0; i < W * H; i++) seen[i] = str.charCodeAt(i) === 49 ? 1 : 0;
    delete S.seen;
    const rs = typeof S.road === 'string' ? S.road : '';
    roadN = 0;
    for (let i = 0; i < W * H; i++) { const v = rs.charCodeAt(i) - 48; if (v >= 1 && v <= 3) { road[i] = v; roadN++; } }
    delete S.road;
    S.notables = S.notables || []; S.crewManual = !!S.crewManual; S.engineDone = !!S.engineDone;
    S.roadPlan = S.roadPlan || []; S.carted = S.carted || 0; S.isles = S.isles || []; S.traded = S.traded || 0;
    // v0.8: crowns, improvements, new goods in every store, and the five goals inserted before the last
    if (!S.v8) { S.v8 = 1; if (S.goal >= 28) S.goal = 28; }
    S.crowns = S.crowns || 0; S.earned = S.earned || 0; S.imp = S.imp || {}; S.limits = S.limits || {};
    S.contract = null;
    for (const b of S.buildings) if (b.type === 'wharf') {   // v0.8b: routes became voyage plans
      if (b.route) { const r = b.route, I = ISLES[r.i], st = [];
        if (r.o != null && I.offers) { const of = I.offers[r.o], g = Object.keys(of.give)[0], gt = Object.keys(of.get)[0];
          if (I.wants.includes(g)) st.push({ i: r.i, act: 'sell', r: g, n: KEEP[g] || 80 }); if (I.sells.includes(gt)) st.push({ i: r.i, act: 'buy', r: gt, n: 100 }); }
        else { if (r.sell) st.push({ i: r.i, act: 'sell', r: r.sell, n: KEEP[r.sell] || 80 }); if (r.buy) st.push({ i: r.i, act: 'buy', r: r.buy, n: 100 }); }
        b.plan = { stops: st, once: false }; delete b.route; }
      const bo = b.boat;
      if (bo && bo.st !== 'dock' && !bo.stops) {   // a ship out on an old-style voyage: home at once with its load
        if (bo.cargo && bo.cargo.r) refund({ [bo.cargo.r]: bo.cargo.n }, 1);
        if (bo.hold && bo.hold.r) refund({ [bo.hold.r]: bo.hold.n }, 1);
        if (bo.coin) S.crowns += bo.coin; if (bo.purse) S.crowns += bo.purse;
        if (bo.task && bo.task.kind === 'chart') b.chartTo = bo.task.i;
        Object.assign(bo, { st: 'dock', cargo: [], hold: [], coin: 0, purse: 0, task: null, stops: null });
        for (const p of S.people) if (p.aboard === b.id) p.aboard = 0;
      }
    }
    for (const b of S.buildings) { delete b.nearSvc; if (BT[b.type] && BT[b.type].storage) for (const r of RES) if (b.store[r] == null) b.store[r] = 0; }
    rebuildIndexes();
    applyImps();
    if (!S.nodes.some(n => n.k === 'oak')) plantOldForest();
    return true;
  } catch (e) { return false; }
}

// ============================== BOOT ==============================
// anything that goes wrong shows as a small note on screen (once per message), so a phone screenshot says what broke
const errSeen = new Set();
function reportError(e) {
  const msg = (e && (e.message || e.reason && e.reason.message || e.reason) || String(e)) + '';
  const where = e && e.stack ? (String(e.stack).match(/game\.js[^:]*:(\d+)/) || [])[1] : e && e.lineno;
  const key = msg + where; if (errSeen.has(key) || errSeen.size > 4) return; errSeen.add(key);
  try { console.error(e); } catch (_) {}
  let box = document.getElementById('errNote');
  if (!box) {
    box = document.createElement('div'); box.id = 'errNote';
    box.style.cssText = 'position:fixed;left:8px;right:8px;bottom:calc(env(safe-area-inset-bottom) + 76px);z-index:99;background:rgba(60,18,14,.92);color:#f4e4c8;font:12px/1.35 -apple-system,sans-serif;padding:8px 10px;border-radius:10px;border:1px solid #a0522d;';
    box.onclick = () => box.remove(); document.body.appendChild(box);
  }
  box.textContent = 'Something went wrong (tap to hide): ' + msg + (where ? ' · line ' + where : '');
}
window.addEventListener('error', e => reportError(e.error || e));
window.addEventListener('unhandledrejection', e => reportError(e));
function boot() {
  resize();
  if (!load()) { occ = new Int32Array(W * H).fill(-1); nodeAt = new Map(); byId = new Map(); pById = new Map(); roadN = 0; newGame(); }
  applyImps();
  buildGround();
  const camp = S.buildings.find(b => b.type === 'campfire');
  cam.z = Math.max(zMin(), Math.min(2.6, sw / (13 * T)));
  cam.x = bcx(camp) * T; cam.y = bcy(camp) * T + 20; clampCam();
  $('btnSpeed').textContent = S.speed + '×';
  updateHud();
  let last = performance.now(), hudT = 0, saveT = 0;
  const loop = now => {
    requestAnimationFrame(loop);
    try { step(now); } catch (e) { reportError(e); if (useSprites) { dropSprites(); useSprites = false; spriteOffT = frameT; } }
  };
  const step = now => {
    // a home-screen launch can report a 0-size window at boot and never send a resize: keep the canvas matched to the window
    if (window.innerWidth && (window.innerWidth !== sw || window.innerHeight !== sh)) { resize(); clampCam(); }
    const real = Math.min(0.05, (now - last) / 1000); last = now;
    frameT += real;
    try { for (let i = 0; i < S.speed; i++) update(real); } catch (e) { reportError(e); }   // a sim error must not blank the map
    easeCam(real);
    hudT -= real; if (hudT <= 0) { hudT = 0.25; updateHud(); refreshSheet(); }
    saveT -= real; if (saveT <= 0) { saveT = 10; save(); }
    draw();
    if (sheetMode === 'chart') drawChart();
  };
  requestAnimationFrame(loop);
}
window.addEventListener('resize', () => { resize(); clampCam(); });
window.addEventListener('pageshow', () => { resize(); clampCam(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
window.addEventListener('pagehide', save);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

// debug handle for testing
window.__hw = { get S() { return S; }, update, islandJson, loadIslandText, setSprites(v) { useSprites = v; sprites.clear(); spritePx = 0; }, spriteInfo: () => ({ n: sprites.size, px: spritePx, steadyN, ...spriteStat }), get sprites() { return sprites; }, BT, HOME, total, addBuilding, finishBuilding, placeCheck, assign, byId: () => byId, cam,
  seaPath, quayTile, boatOf, keepOf, capOf, pById: () => pById, foreman,
  ISLES, isleSt, planOf, planLoad, shipTask, wharfTick, shipLine, openChart, renderChart, drawChart, wharves, isleAngle, mooring,
  orderGather, place(type, x, y) { const c = placeCheck(type, x, y); spend(BT[type].cost); return addBuilding(type, x, y, false, c.side); }, kerbSide, get kerbs() { return kerbs; }, buildingAt, idlePeople, resetQ, staff, scoutTo,
  homes, avgMood, needMet, residentCounts, reveal, drainTile, seenAt, tAt, isWinter, seasonIdx, livePeople, drainedFrac, missingNeeds,
  marshCenter, W, H, draw, ringR, guildActive, stocked, ENGINE_STAGES, get particles() { return particles; },
  roadCount, setRoad, findRoute, planRoad, fitWagons(b) { if (!canAfford(WAGON_COST)) return false; spend(WAGON_COST); b.lvl = 1; return true; }, reclaimTile, dredgeTarget, homesOnMade, startMove, cancelMove, moveWork, deepInReach, select, get deep() { return deep; }, greenTile, seedTarget, bareInReach, CROPS, roadOk, CX0, CY0, get road() { return road; },
  regen() { kerbs = new Map(); occ = new Int32Array(W * H).fill(-1); nodeAt = new Map(); byId = new Map(); pById = new Map(); particles = []; roadN = 0; routeCache.clear(); newGame(); buildGround(); fogDirty = true; return S; } };
try { boot(); } catch (e) { reportError(e); }
})();
