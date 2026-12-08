// World dimensions and content density shared by generation entry points.
// Tiny islands use tinyRadius [minimum, usual maximum, rare maximum] and
// tinyDistribution [center ring, team rings, far scatter, stacked]. A tiny
// island holds at most one loose chest or dragon roost. Dragons and Crawlers
// tune from the per-island/per-structure counts below.
//
// centralRadius is the central island's horizontal radius; heightRadius is
// the radius its vertical profile (terrain heights, terraces and underside
// depth) is tuned from, so a wider island doesn't get proportionally deeper
// and taller (which would multiply its voxel count). Central content counts
// (structures, rivers, dragons, eels, tiny islands) scale with its area.

// The same for every size.
const ROOSTS = { chance: 0.12, minRadius: 8 };
const CRAWLERS = { perStructure: [3, 5], cavernCap: 2, cavernChance: 0.4 };
// Tiny islands this big grow 1-2 trees (never on a roost).
const TINY_TREES = { minRadius: 7, count: [1, 2] };

export const WORLD_SIZES = {
  small: {
    label: 'Small', centralRadius: 220, heightRadius: 150, teamRadius: 45, gap: 35,
    tinyCount: [36, 48], tinyRadius: [4, 10, 14], teamHeightOffset: 15, centralDragons: 8, eels: 16,
    roosts: { ...ROOSTS, max: 1 }, crawlers: CRAWLERS, tinyTrees: TINY_TREES, tinyStackOffset: 15,
    centralSurfaceY: 86, teamAngleJitterDegrees: 15, keepInnerRadius: 0.7,
    islandSpacing: 12, verticalClearance: 20, tinyKeepClearance: 25,
    aboveClearance: 30, belowClearance: 20, outerReach: 28,
    centerRingWidth: 35, teamRingWidth: 20, tinySurfaceOffset: [-20, 60],
    tinyDistribution: [0.45, 0.25, 0.15, 0.15], placementAttempts: 80,
    caveArea: 6000, pondArea: 1500, centralPondArea: 9000, worldMargin: 24,
    rivers: 4,
    quarry: { perTeam: 2, caveAdjacent: 1, tinyChance: 0.15 },
    structures: { tinyChance: 0.7,
      caveTeam: 1, caveCentral: 12, houseTeam: [1, 1], houseCentral: 8,
      towerTeamChance: 0.5, towerCentral: 8, undersideTeamChance: 0.5,
      undersideCentral: 8, dungeonTeam: 1, dungeonCentral: 8 },
  },
  medium: {
    label: 'Medium', centralRadius: 310, heightRadius: 200, teamRadius: 65, gap: 55,
    tinyCount: [54, 72], tinyRadius: [5, 12, 17], teamHeightOffset: 22, centralDragons: 12, eels: 24,
    roosts: { ...ROOSTS, max: 2 }, crawlers: CRAWLERS, tinyTrees: TINY_TREES, tinyStackOffset: 15,
    centralSurfaceY: 86, teamAngleJitterDegrees: 15, keepInnerRadius: 0.7,
    islandSpacing: 20, verticalClearance: 20, tinyKeepClearance: 25,
    aboveClearance: 30, belowClearance: 20, outerReach: 20,
    centerRingWidth: 50, teamRingWidth: 25, tinySurfaceOffset: [-20, 60],
    tinyDistribution: [0.45, 0.25, 0.15, 0.15], placementAttempts: 80,
    caveArea: 6000, pondArea: 1500, centralPondArea: 9000, worldMargin: 24,
    rivers: 6,
    quarry: { perTeam: 3, caveAdjacent: 1, tinyChance: 0.15 },
    structures: { tinyChance: 0.7,
      caveTeam: 2, caveCentral: 24, houseTeam: [1, 2], houseCentral: 12,
      towerTeamChance: 0.5, towerCentral: 12, undersideTeamChance: 0.5,
      undersideCentral: 12, dungeonTeam: 1, dungeonCentral: 12 },
  },
  large: {
    label: 'Large', centralRadius: 420, heightRadius: 240, teamRadius: 90, gap: 80,
    tinyCount: [88, 114], tinyRadius: [5, 15, 20], teamHeightOffset: 30, centralDragons: 20, eels: 40,
    roosts: { ...ROOSTS, max: 4 }, crawlers: CRAWLERS, tinyTrees: TINY_TREES, tinyStackOffset: 15,
    centralSurfaceY: 86, teamAngleJitterDegrees: 15, keepInnerRadius: 0.7,
    islandSpacing: 20, verticalClearance: 20, tinyKeepClearance: 25,
    aboveClearance: 30, belowClearance: 20, outerReach: 20,
    centerRingWidth: 70, teamRingWidth: 30, tinySurfaceOffset: [-20, 60],
    tinyDistribution: [0.45, 0.25, 0.15, 0.15], placementAttempts: 80,
    caveArea: 6000, pondArea: 1500, centralPondArea: 9000, worldMargin: 24,
    rivers: 8,
    quarry: { perTeam: 4, caveAdjacent: 2, tinyChance: 0.15 },
    structures: { tinyChance: 0.7,
      caveTeam: 3, caveCentral: 44, houseTeam: [2, 2], houseCentral: 22,
      towerTeamChance: 0.5, towerCentral: 22, undersideTeamChance: 0.5,
      undersideCentral: 22, dungeonTeam: 2, dungeonCentral: 22 },
  },
};
export const DEFAULT_WORLD_SIZE = 'medium';
