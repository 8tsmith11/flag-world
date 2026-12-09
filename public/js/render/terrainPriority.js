// The immediate area takes priority in every direction. Beyond it, stream
// and build toward the view and up to two chunk columns ahead of motion.
export class TerrainPriority {
  x = 0;
  z = 0;
  vx = 0;
  vz = 0;

  update(x, z, camera) {
    const now = performance.now(), dt = (now - (this.at ?? now)) / 1000;
    const dx = x - this.x, dz = z - this.z;
    if (dt > 0 && dt < 0.4 && Math.hypot(dx, dz) < 64) {
      const weight = 1 - Math.exp(-dt * 12);
      this.vx += (dx / dt - this.vx) * weight;
      this.vz += (dz / dt - this.vz) * weight;
    } else { this.vx = 0; this.vz = 0; }
    this.x = x; this.z = z; this.at = now;
    const speed = Math.hypot(this.vx, this.vz), lead = Math.min(0.65, 32 / Math.max(1, speed));
    this.px = x + this.vx * lead; this.pz = z + this.vz * lead;
    const yaw = camera?.rotation.y ?? 0;
    this.fx = -Math.sin(yaw); this.fz = -Math.cos(yaw);
    return `${Math.floor(x/16)},${Math.floor(z/16)},${Math.floor(this.px/16)},${Math.floor(this.pz/16)},${Math.round(yaw*3)}`;
  }

  score(x, z) {
    const dx = x - this.x, dz = z - this.z, distance = Math.hypot(dx, dz);
    if (distance <= 32) return distance * 0.55;
    const ahead = Math.hypot(x - this.px, z - this.pz) - distance;
    const facing = (dx*this.fx + dz*this.fz) / distance;
    return Math.max(18, distance + ahead * 0.85 - facing * 12);
  }
}
