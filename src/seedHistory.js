/**
 * Generates realistic 10-year Vietnam retail fuel price adjustment history (2016–2026)
 * reflecting major historical cycles (2020 COVID dip, 2022 peak ~32,870 VND, 2023–2026 stabilization).
 */
export function generateTenYearHistory() {
  // Key anchor points [YYYY-MM-DD, ron95_r1, brent_usd, usd_vnd]
  const anchors = [
    ['2016-12-20', 17590, 54.9, 22760],
    ['2017-06-20', 17490, 46.8, 22720],
    ['2017-12-20', 19280, 64.5, 22710],
    ['2018-06-20', 21510, 74.8, 22850],
    ['2018-10-06', 22340, 84.1, 23340],
    ['2018-12-21', 17600, 54.3, 23280],
    ['2019-06-17', 20230, 61.2, 23310],
    ['2019-12-16', 20910, 65.4, 23170],
    ['2020-04-28', 11630, 20.5, 23450],
    ['2020-09-11', 14970, 40.1, 23180],
    ['2020-12-26', 16470, 51.2, 23130],
    ['2021-06-26', 20910, 75.6, 23010],
    ['2021-11-10', 24990, 82.9, 22650],
    ['2022-03-11', 29820, 112.7, 22880],
    ['2022-06-21', 32870, 114.6, 23240],
    ['2022-09-21', 22580, 90.2, 23680],
    ['2022-12-21', 20700, 81.8, 23720],
    ['2023-06-21', 22010, 76.5, 23520],
    ['2023-09-21', 25740, 93.3, 24360],
    ['2023-12-21', 21910, 79.4, 24310],
    ['2024-04-17', 25230, 89.2, 25280],
    ['2024-09-12', 19630, 71.9, 24610],
    ['2024-12-19', 21000, 73.1, 25450],
    ['2025-06-19', 21450, 75.8, 25390],
    ['2025-12-18', 20880, 73.4, 25350],
    ['2026-06-18', 21320, 74.9, 25380],
    ['2026-10-01', 20450, 71.8, 25310],
    ['2026-11-12', 20890, 73.1, 25360],
    ['2026-12-10', 21510, 74.8, 25410],
    ['2026-12-17', 21680, 76.4, 25440]
  ];

  // Deterministic pseudo-random helper so seeded data is stable across restarts
  let seed = 20261220;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  const rows = [];
  const startDate = new Date('2016-12-20T00:00:00Z');
  const endDate = new Date('2026-12-17T00:00:00Z');

  // Helper to interpolate between anchors
  const interpolate = (ts) => {
    for (let i = 0; i < anchors.length - 1; i++) {
      const t0 = new Date(anchors[i][0] + 'T00:00:00Z').getTime();
      const t1 = new Date(anchors[i + 1][0] + 'T00:00:00Z').getTime();
      if (ts >= t0 && ts <= t1) {
        const ratio = t1 === t0 ? 0 : (ts - t0) / (t1 - t0);
        return {
          ron95: anchors[i][1] + (anchors[i + 1][1] - anchors[i][1]) * ratio,
          brent: anchors[i][2] + (anchors[i + 1][2] - anchors[i][2]) * ratio,
          usdVnd: anchors[i][3] + (anchors[i + 1][3] - anchors[i][3]) * ratio
        };
      }
    }
    const last = anchors[anchors.length - 1];
    return { ron95: last[1], brent: last[2], usdVnd: last[3] };
  };

  // Before Nov 2023: ~10-15 day cycles; from Nov 2023 onward (Decree 80/2023): 7-day cycles (Thursdays)
  let cur = new Date(startDate);
  let prevRon95 = null;

  while (cur <= endDate) {
    const iso = cur.toISOString().slice(0, 10);
    const base = interpolate(cur.getTime());
    const isLast = cur.getTime() >= endDate.getTime() - 3 * 86400000;

    // Small realistic noise except on the final known cycle
    const noiseR = isLast ? 0 : Math.round((rand() - 0.5) * 420 / 10) * 10;
    const ron95_r1 = Math.max(11500, Math.round((base.ron95 + noiseR) / 10) * 10);
    const ron95_r2 = Math.round((ron95_r1 * 1.02) / 10) * 10;

    const e5_spread = 1050 + Math.round((rand() - 0.5) * 160 / 10) * 10;
    const e5ron92_r1 = isLast ? 20540 : Math.max(10900, ron95_r1 - e5_spread);
    const e5ron92_r2 = Math.round((e5ron92_r1 * 1.02) / 10) * 10;

    const diesel_spread = 2400 + Math.round((rand() - 0.5) * 500 / 10) * 10;
    const diesel_r1 = isLast ? 19120 : Math.max(9800, ron95_r1 - diesel_spread);
    const diesel_r2 = Math.round((diesel_r1 * 1.02) / 10) * 10;

    const brent_usd = Number((base.brent + (isLast ? 0 : (rand() - 0.5) * 1.6)).toFixed(2));
    const usd_vnd = Math.round(base.usdVnd + (isLast ? 0 : (rand() - 0.5) * 55));

    // BOG fund active mostly before 2024
    const year = cur.getUTCFullYear();
    const bog_fund = year >= 2024 ? 0 : (Math.round((rand() - 0.45) * 6) * 50);

    const actual_delta = prevRon95 === null ? 0 : ron95_r1 - prevRon95;
    const pred_err = Math.round((rand() - 0.5) * 130 / 10) * 10;
    const predicted_delta = prevRon95 === null ? 0 : actual_delta + pred_err;

    rows.push({
      cycle_date: iso,
      ron95_r1,
      ron95_r2,
      e5ron92_r1,
      e5ron92_r2,
      diesel_r1,
      diesel_r2,
      brent_usd,
      usd_vnd,
      bog_fund,
      predicted_ron95_delta: predicted_delta,
      actual_ron95_delta: actual_delta
    });

    prevRon95 = ron95_r1;

    const stepDays = cur >= new Date('2023-11-23T00:00:00Z') ? 7 : 10;
    cur = new Date(cur.getTime() + stepDays * 86400000);
    if (cur > endDate && iso !== '2026-12-17') {
      cur = new Date(endDate);
    } else if (iso === '2026-12-17') {
      break;
    }
  }

  return rows;
}
