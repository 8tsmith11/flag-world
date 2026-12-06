// Delay matches server distance cadence. Flight is never a distance teleport.
export function resetSnapshots(previous,snapshot,type) {
  // Players and NPCs (Ancient Monkeys going to and from their duel arenas,
  // lightning teleports) jump rather than slide across big moves.
  return !!previous && (previous.dead!==!!snapshot.dead || (type==='player' || type==='npc')
    && Math.hypot(previous.x-snapshot.x,previous.y-snapshot.y,previous.z-snapshot.z)>8);
}
export function sampleSnapshots(snapshots,now) {
  const delay=Math.max(100,(snapshots.at(-1).u ?? 1)*50+50),time=now-delay;
  let i=snapshots.length-1;while(i>0 && snapshots[i-1].time>time)i--;
  const b=snapshots[i],a=snapshots[Math.max(0,i-1)];
  const t=b.time===a.time?1:Math.max(0,Math.min(1,(time-a.time)/(b.time-a.time)));
  // past: playback has run beyond the newest snapshot (an entity that stopped
  // sends no more), so it is standing still there.
  return {a,b,t,past:time>b.time+50};
}
