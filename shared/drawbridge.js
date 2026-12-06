// Drawbridge deck geometry, shared by the server (server/drawbridge.js), the
// slide effects and the placement preview. The mechanism faces `dir` (0 north,
// 1 east, 2 south, 3 west). With `side` 1 (right) or -1 (left) the deck runs
// beside it: the first section right next to the mechanism on that side, the
// rest straight out in the facing direction, so crossing never means walking
// over the machine. `side` 0 is the old layout (straight out of its front),
// kept for drawbridges saved before sides existed. A wider bridge has more
// lanes side by side: lane 0 is the one described above, each further lane
// one block further out on `side` (to the right for the old layout).
export const BRIDGE_DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];

// The deck cell `i` sections out (1 = the first section) in `lane` (0 =
// nearest the mechanism); i = 0 is the mechanism itself (where a section
// slides out from).
export function drawbridgeCell(node, dir, side, i, lane = 0) {
  if (i === 0) return { x: node.x, y: node.y, z: node.z };
  const [dx, dz] = BRIDGE_DIRS[dir];
  // Right of facing (dx, dz) is (-dz, dx).
  const rx = -dz * (side || 1), rz = dx * (side || 1);
  if (!side) return { x: node.x + dx * i + rx * lane, y: node.y, z: node.z + dz * i + rz * lane };
  return { x: node.x + rx * (1 + lane) + dx * (i - 1), y: node.y, z: node.z + rz * (1 + lane) + dz * (i - 1) };
}
