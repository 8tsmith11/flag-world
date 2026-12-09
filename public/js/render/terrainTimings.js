export function percentiles(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p) => sorted.length ? Math.round(sorted[Math.ceil(p * sorted.length) - 1] * 10) / 10 : null;
  return { samples: sorted.length, p50: at(0.5), p95: at(0.95) };
}

// Keep a bounded recent history. Collection is enabled by the creative HUD or
// the benchmark. Sorting happens only when one of them asks for a report.
export class TerrainTimings {
  stages = new Map();
  columns = new Map();

  record(stage, ms) {
    let series = this.stages.get(stage);
    if (!series) this.stages.set(stage, series = { values: [], next: 0 });
    series.values[series.next] = ms;
    series.next = (series.next + 1) % 1024;
  }

  report() {
    return Object.fromEntries([...this.stages].map(([stage, { values }]) => [stage, percentiles(values)]));
  }
}
