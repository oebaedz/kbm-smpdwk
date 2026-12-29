import {
  DEFAULT_PERSEN_COLORS,
  getPersenTier,
  type PersenColorConfig,
  type RekapDisplaySummary,
} from './rekapUtils.ts';

export interface RekapSummaryTotals {
  efektif: number;
  hadir: number;
  izin: number;
  sakit: number;
  alpha: number;
  cuti: number;
}

export interface RenderRekapSummaryChartsParams {
  summaries: RekapDisplaySummary[];
  totals: RekapSummaryTotals;
  persenColors?: PersenColorConfig;
}

function fmtPctId(val: number): string {
  return `${val.toFixed(1).replace('.', ',')}%`;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function mixHexWithWhite(hex: string, ratio: number): string {
  const clean = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.slice(1) : '0f766e';
  const num = parseInt(clean, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  const c = Math.max(0, Math.min(1, ratio));
  const rr = Math.round(r * c + 255 * (1 - c));
  const gg = Math.round(g * c + 255 * (1 - c));
  const bb = Math.round(b * c + 255 * (1 - c));
  return `rgb(${rr}, ${gg}, ${bb})`;
}

/**
 * Menggambar ringkasan visual eksekutif 3 kartu modern:
 * 1) Donut Ring Persentase Kehadiran + legenda bersih
 * 2) Horizontal Rounded Bar Sebaran Performa Guru
 * 3) Grid KPI 2x3 bernuansa warna lembut
 * Rasio aspek: 1140 x 260 (~4.38:1, di A4 usable width 190 mm => tinggi ~43.3 mm).
 */
export function renderRekapSummaryChartsDataUrl(
  params: RenderRekapSummaryChartsParams
): string {
  const { summaries, totals, persenColors = DEFAULT_PERSEN_COLORS } = params;

  const logicalW = 1140;
  const logicalH = 260;
  const dpr = 2;

  const canvas = document.createElement('canvas');
  canvas.width = logicalW * dpr;
  canvas.height = logicalH * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.scale(dpr, dpr);
  ctx.textBaseline = 'middle';

  const fontStack = '"Inter", "Segoe UI", "Helvetica Neue", Arial, sans-serif';

  // Background putih bersih
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, logicalW, logicalH);

  const gap = 14;
  const padY = 4;
  const cardH = logicalH - padY * 2;
  const card1W = 392;
  const card2W = 368;
  const card3W = logicalW - card1W - card2W - gap * 2; // 352

  const x1 = 0;
  const x2 = x1 + card1W + gap;
  const x3 = x2 + card2W + gap;

  const drawCard = (
    cx: number,
    cw: number,
    title: string,
    subtitle: string,
    accentStart: string,
    accentEnd: string
  ) => {
    ctx.save();
    roundRectPath(ctx, cx + 1, padY + 1, cw - 2, cardH - 2, 14);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    // Accent strip di atas kartu (clipped ke radius kartu)
    ctx.clip();
    const grad = ctx.createLinearGradient(cx, padY, cx + cw, padY);
    grad.addColorStop(0, accentStart);
    grad.addColorStop(1, accentEnd);
    ctx.fillStyle = grad;
    ctx.fillRect(cx, padY, cw, 5);
    ctx.restore();

    ctx.textAlign = 'left';
    ctx.font = `700 13.5px ${fontStack}`;
    ctx.fillStyle = '#0f172a';
    ctx.fillText(title, cx + 18, padY + 26);

    ctx.font = `500 10.5px ${fontStack}`;
    ctx.fillStyle = '#64748b';
    ctx.fillText(subtitle, cx + 18, padY + 42);
  };

  drawCard(
    x1,
    card1W,
    'Komposisi Kehadiran',
    'Proporsi seluruh jam KBM efektif',
    '#0f766e',
    '#14b8a6'
  );
  drawCard(
    x2,
    card2W,
    'Distribusi Performa Guru',
    'Berdasarkan kategori persentase hadir',
    '#0284c7',
    '#38bdf8'
  );
  drawCard(
    x3,
    card3W,
    'Ringkasan Total Jam',
    'Akumulasi periode berjalan',
    '#334155',
    '#0f766e'
  );

  // =========================================================================
  // PANEL 1: MODERN DONUT RING CHART
  // =========================================================================
  const donutCx = x1 + 98;
  const donutCy = padY + 148;
  const donutOuterR = 66;
  const ringThickness = 20;
  const donutMidR = donutOuterR - ringThickness / 2;

  const pieItems = [
    { label: 'Hadir', value: totals.hadir, color: '#059669' },
    { label: 'Sakit', value: totals.sakit, color: '#2563eb' },
    { label: 'Izin', value: totals.izin, color: '#d97706' },
    { label: 'Alpha', value: totals.alpha, color: '#e11d48' },
    { label: 'Cuti', value: totals.cuti, color: '#4f46e5' },
  ];
  const activeSlices = pieItems.filter((it) => it.value > 0);
  const pieSum = activeSlices.reduce((s, it) => s + it.value, 0);
  const overallPct = totals.efektif > 0 ? (totals.hadir / totals.efektif) * 100 : 0;

  // Base track ring
  ctx.beginPath();
  ctx.arc(donutCx, donutCy, donutMidR, 0, Math.PI * 2);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = ringThickness;
  ctx.stroke();

  if (pieSum > 0) {
    let angle = -Math.PI / 2;
    for (const it of activeSlices) {
      const span = (it.value / pieSum) * Math.PI * 2;
      const gapRad = activeSlices.length > 1 ? 0.025 : 0;
      const drawStart = angle + gapRad / 2;
      const drawEnd = Math.max(drawStart + 0.008, angle + span - gapRad / 2);

      ctx.beginPath();
      ctx.arc(donutCx, donutCy, donutMidR, drawStart, drawEnd);
      ctx.strokeStyle = it.color;
      ctx.lineWidth = ringThickness;
      ctx.lineCap = 'butt';
      ctx.stroke();
      angle += span;
    }

    // Inner white disc for clean contrast
    ctx.beginPath();
    ctx.arc(donutCx, donutCy, donutOuterR - ringThickness - 2, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();

    ctx.textAlign = 'center';
    ctx.font = `800 22px ${fontStack}`;
    ctx.fillStyle = '#0f172a';
    ctx.fillText(fmtPctId(overallPct), donutCx, donutCy - 6);

    ctx.font = `600 9.5px ${fontStack}`;
    ctx.fillStyle = '#64748b';
    ctx.fillText('Tingkat Hadir', donutCx, donutCy + 14);
  } else {
    ctx.textAlign = 'center';
    ctx.font = `600 12px ${fontStack}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('Kosong', donutCx, donutCy);
  }

  // Vertical Legend beside Donut
  const legendX = x1 + 190;
  const legendW = card1W - 208;
  const legendStartY = padY + 84;
  const legendRowGap = 31;

  pieItems.forEach((it, idx) => {
    const ly = legendStartY + idx * legendRowGap;
    const pct = pieSum > 0 ? (it.value / pieSum) * 100 : 0;

    // Color dot
    ctx.beginPath();
    ctx.arc(legendX + 5, ly, 5, 0, Math.PI * 2);
    ctx.fillStyle = it.value > 0 ? it.color : '#cbd5e1';
    ctx.fill();

    // Label
    ctx.textAlign = 'left';
    ctx.font = `600 12px ${fontStack}`;
    ctx.fillStyle = it.value > 0 ? '#1e293b' : '#94a3b8';
    ctx.fillText(it.label, legendX + 16, ly);

    // Value & Percentage aligned right
    ctx.textAlign = 'right';
    ctx.font = `700 12px ${fontStack}`;
    ctx.fillStyle = it.value > 0 ? '#0f172a' : '#cbd5e1';
    ctx.fillText(it.value > 0 ? fmtPctId(pct) : '-', legendX + legendW, ly - 5.5);

    ctx.font = `500 9.5px ${fontStack}`;
    ctx.fillStyle = it.value > 0 ? '#64748b' : '#cbd5e1';
    ctx.fillText(it.value > 0 ? `${it.value} jam` : '0 jam', legendX + legendW, ly + 7.5);
  });

  // =========================================================================
  // PANEL 2: MODERN HORIZONTAL ROUNDED BAR CHART
  // =========================================================================
  let countDanger = 0; // < 80%
  let countWarn = 0;   // < 90%
  let countGood = 0;   // < 100%
  let countPerfect = 0; // 100%
  let totalActiveGuru = 0;

  for (const s of summaries) {
    if (s.jam_efektif <= 0) continue;
    totalActiveGuru += 1;
    const tier = getPersenTier(s.persentase_eff, true);
    if (tier === 'danger') countDanger += 1;
    else if (tier === 'warn') countWarn += 1;
    else if (tier === 'good') countGood += 1;
    else if (tier === 'perfect') countPerfect += 1;
  }

  const buckets = [
    { label: '100%', sub: 'Sempurna', count: countPerfect, color: persenColors.perfect },
    { label: '< 100%', sub: 'Baik', count: countGood, color: persenColors.good },
    { label: '< 90%', sub: 'Perlu Pantau', count: countWarn, color: persenColors.warn },
    { label: '< 80%', sub: 'Perhatian', count: countDanger, color: persenColors.danger },
  ];

  const barMaxVal = Math.max(1, totalActiveGuru, ...buckets.map((b) => b.count));
  const barTrackX = x2 + 90;
  const barTrackW = card2W - 186;
  const barTrackH = 18;
  const barStartY = padY + 86;
  const barRowStep = 40;

  buckets.forEach((b, idx) => {
    const by = barStartY + idx * barRowStep;
    const ratio = b.count / barMaxVal;
    const pctGuru = totalActiveGuru > 0 ? Math.round((b.count / totalActiveGuru) * 100) : 0;

    // Category label on left
    ctx.textAlign = 'left';
    ctx.font = `700 12px ${fontStack}`;
    ctx.fillStyle = '#0f172a';
    ctx.fillText(b.label, x2 + 18, by - 2.5);

    ctx.font = `500 9.5px ${fontStack}`;
    ctx.fillStyle = '#64748b';
    ctx.fillText(b.sub, x2 + 18, by + 10.5);

    // Track pill background
    const trackTop = by - barTrackH / 2 + 2;
    roundRectPath(ctx, barTrackX, trackTop, barTrackW, barTrackH, 9);
    ctx.fillStyle = '#e2e8f0';
    ctx.fill();

    // Filled rounded bar
    if (b.count > 0) {
      const fillW = Math.max(16, barTrackW * ratio);
      const bGrad = ctx.createLinearGradient(barTrackX, trackTop, barTrackX + fillW, trackTop);
      bGrad.addColorStop(0, mixHexWithWhite(b.color, 0.78));
      bGrad.addColorStop(1, b.color);
      roundRectPath(ctx, barTrackX, trackTop, fillW, barTrackH, 9);
      ctx.fillStyle = bGrad;
      ctx.fill();
    }

    // Right value label
    ctx.textAlign = 'right';
    ctx.font = `700 12px ${fontStack}`;
    ctx.fillStyle = b.count > 0 ? '#0f172a' : '#94a3b8';
    ctx.fillText(b.count > 0 ? `${b.count} guru` : '-', x2 + card2W - 18, by - 2.5);

    ctx.font = `500 9.5px ${fontStack}`;
    ctx.fillStyle = b.count > 0 ? '#64748b' : '#cbd5e1';
    ctx.fillText(b.count > 0 ? `${pctGuru}%` : '', x2 + card2W - 18, by + 10.5);
  });

  // =========================================================================
  // PANEL 3: MODERN 2x3 SOFT-TINTED KPI TILES
  // =========================================================================
  const kpiRows = [
    [
      { label: 'Jam Efektif', value: totals.efektif, color: '#0f172a', bg: '#ffffff', border: '#cbd5e1' },
      { label: 'Hadir', value: totals.hadir, color: '#047857', bg: '#ecfdf5', border: '#a7f3d0' },
      { label: 'Sakit', value: totals.sakit, color: '#1d4ed8', bg: '#eff6ff', border: '#bfdbfe' },
    ],
    [
      { label: 'Izin', value: totals.izin, color: '#b45309', bg: '#fffbeb', border: '#fde68a' },
      { label: 'Alpha', value: totals.alpha, color: '#be123c', bg: '#fff1f2', border: '#fecdd3' },
      { label: 'Cuti', value: totals.cuti, color: '#4338ca', bg: '#eef2ff', border: '#c7d2fe' },
    ],
  ];

  const kpiPadX = 16;
  const kpiGap = 10;
  const kpiTop = padY + 66;
  const kpiTileW = (card3W - kpiPadX * 2 - kpiGap * 2) / 3;
  const kpiTileH = (cardH - 84 - kpiGap) / 2;

  kpiRows.forEach((row, rIdx) => {
    row.forEach((tile, cIdx) => {
      const tx = x3 + kpiPadX + cIdx * (kpiTileW + kpiGap);
      const ty = kpiTop + rIdx * (kpiTileH + kpiGap);

      roundRectPath(ctx, tx, ty, kpiTileW, kpiTileH, 10);
      ctx.fillStyle = tile.bg;
      ctx.fill();
      ctx.strokeStyle = tile.border;
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Tiny colored dot accent + label
      ctx.textAlign = 'center';
      ctx.font = `700 10.5px ${fontStack}`;
      ctx.fillStyle = '#475569';
      ctx.fillText(tile.label.toUpperCase(), tx + kpiTileW / 2, ty + kpiTileH * 0.29);

      const displayVal = tile.value === 0 ? '-' : String(tile.value);
      const fSize = displayVal.length >= 5 ? 22 : displayVal.length === 4 ? 26 : 30;
      ctx.font = `800 ${fSize}px ${fontStack}`;
      ctx.fillStyle = tile.value === 0 ? '#94a3b8' : tile.color;
      ctx.fillText(displayVal, tx + kpiTileW / 2, ty + kpiTileH * 0.67);
    });
  });

  return canvas.toDataURL('image/png');
}

export interface BeritaAcaraClassStat {
  kelasNama: string;
  hadir: number;
  terisi: number;
}

export interface RenderBeritaAcaraChartsParams {
  statusCounts: {
    Hadir: number;
    Izin: number;
    Sakit: number;
    Alpha: number;
    Cuti: number;
  };
  totalTerisi: number;
  totalHadir: number;
  totalJamKosong: number;
  classStats: BeritaAcaraClassStat[];
  persenColors?: PersenColorConfig;
}

/**
 * Menggambar ringkasan visual harian Berita Acara dalam 3 kartu modern:
 * 1) Donut Ring Komposisi Kehadiran Hari Ini
 * 2) Horizontal Rounded Bar Kehadiran per Kelas (menggantikan performa guru yang kurang relevan untuk harian)
 * 3) Grid KPI 2x3 bernuansa lembut (Jam Terisi, Hadir, Sakit, Izin, Alpha, Cuti)
 * Rasio aspek: 1140 x 260 (2x DPR).
 */
export function renderBeritaAcaraSummaryChartsDataUrl(
  params: RenderBeritaAcaraChartsParams
): string {
  const {
    statusCounts,
    totalTerisi,
    totalHadir,
    totalJamKosong,
    classStats,
    persenColors = DEFAULT_PERSEN_COLORS,
  } = params;

  const logicalW = 1140;
  const logicalH = 260;
  const dpr = 2;

  const canvas = document.createElement('canvas');
  canvas.width = logicalW * dpr;
  canvas.height = logicalH * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.scale(dpr, dpr);
  ctx.textBaseline = 'middle';

  const fontStack = '"Inter", "Segoe UI", "Helvetica Neue", Arial, sans-serif';

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, logicalW, logicalH);

  const gap = 14;
  const padY = 4;
  const cardH = logicalH - padY * 2;
  const card1W = 384;
  const card2W = 388;
  const card3W = logicalW - card1W - card2W - gap * 2; // 340

  const x1 = 0;
  const x2 = x1 + card1W + gap;
  const x3 = x2 + card2W + gap;

  const drawCard = (
    cx: number,
    cw: number,
    title: string,
    subtitle: string,
    accentStart: string,
    accentEnd: string
  ) => {
    ctx.save();
    roundRectPath(ctx, cx + 1, padY + 1, cw - 2, cardH - 2, 14);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    ctx.clip();
    const grad = ctx.createLinearGradient(cx, padY, cx + cw, padY);
    grad.addColorStop(0, accentStart);
    grad.addColorStop(1, accentEnd);
    ctx.fillStyle = grad;
    ctx.fillRect(cx, padY, cw, 5);
    ctx.restore();

    ctx.textAlign = 'left';
    ctx.font = `700 13.5px ${fontStack}`;
    ctx.fillStyle = '#0f172a';
    ctx.fillText(title, cx + 18, padY + 26);

    ctx.font = `500 10.5px ${fontStack}`;
    ctx.fillStyle = '#64748b';
    ctx.fillText(subtitle, cx + 18, padY + 42);
  };

  drawCard(
    x1,
    card1W,
    'Komposisi Kehadiran',
    'Proporsi jam terisi hari ini',
    '#0f766e',
    '#10b981'
  );
  drawCard(
    x2,
    card2W,
    'Kehadiran per Kelas',
    'Perbandingan capaian tiap kelas reguler',
    '#0284c7',
    '#6366f1'
  );
  drawCard(
    x3,
    card3W,
    'Ringkasan Jam Harian',
    totalJamKosong > 0 ? `${totalJamKosong} jam tanpa jadwal guru` : 'Seluruh slot terjadwal guru',
    '#334155',
    '#0f766e'
  );

  // =========================================================================
  // PANEL 1: DONUT RING KOMPOSISI KEHADIRAN HARI INI
  // =========================================================================
  const donutCx = x1 + 96;
  const donutCy = padY + 148;
  const donutOuterR = 65;
  const ringThickness = 20;
  const donutMidR = donutOuterR - ringThickness / 2;

  const pieItems = [
    { label: 'Hadir', value: statusCounts.Hadir, color: '#059669' },
    { label: 'Sakit', value: statusCounts.Sakit, color: '#d97706' },
    { label: 'Izin', value: statusCounts.Izin, color: '#0284c7' },
    { label: 'Alpha', value: statusCounts.Alpha, color: '#e11d48' },
    { label: 'Cuti', value: statusCounts.Cuti, color: '#4f46e5' },
  ];
  const activeSlices = pieItems.filter((it) => it.value > 0);
  const pieSum = activeSlices.reduce((s, it) => s + it.value, 0);
  const overallPct = totalTerisi > 0 ? (totalHadir / totalTerisi) * 100 : 0;

  ctx.beginPath();
  ctx.arc(donutCx, donutCy, donutMidR, 0, Math.PI * 2);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = ringThickness;
  ctx.stroke();

  if (pieSum > 0) {
    let angle = -Math.PI / 2;
    for (const it of activeSlices) {
      const span = (it.value / pieSum) * Math.PI * 2;
      const gapRad = activeSlices.length > 1 ? 0.025 : 0;
      const drawStart = angle + gapRad / 2;
      const drawEnd = Math.max(drawStart + 0.008, angle + span - gapRad / 2);

      ctx.beginPath();
      ctx.arc(donutCx, donutCy, donutMidR, drawStart, drawEnd);
      ctx.strokeStyle = it.color;
      ctx.lineWidth = ringThickness;
      ctx.lineCap = 'butt';
      ctx.stroke();
      angle += span;
    }

    ctx.beginPath();
    ctx.arc(donutCx, donutCy, donutOuterR - ringThickness - 2, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();

    ctx.textAlign = 'center';
    ctx.font = `800 21px ${fontStack}`;
    ctx.fillStyle = '#0f172a';
    ctx.fillText(fmtPctId(overallPct), donutCx, donutCy - 6);

    ctx.font = `600 9.5px ${fontStack}`;
    ctx.fillStyle = '#64748b';
    ctx.fillText('Tingkat Hadir', donutCx, donutCy + 14);
  } else {
    ctx.textAlign = 'center';
    ctx.font = `600 12px ${fontStack}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('Kosong', donutCx, donutCy);
  }

  const legendX = x1 + 186;
  const legendW = card1W - 204;
  const legendStartY = padY + 84;
  const legendRowGap = 31;

  pieItems.forEach((it, idx) => {
    const ly = legendStartY + idx * legendRowGap;
    const pct = pieSum > 0 ? (it.value / pieSum) * 100 : 0;

    ctx.beginPath();
    ctx.arc(legendX + 5, ly, 5, 0, Math.PI * 2);
    ctx.fillStyle = it.value > 0 ? it.color : '#cbd5e1';
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.font = `600 12px ${fontStack}`;
    ctx.fillStyle = it.value > 0 ? '#1e293b' : '#94a3b8';
    ctx.fillText(it.label, legendX + 16, ly);

    ctx.textAlign = 'right';
    ctx.font = `700 12px ${fontStack}`;
    ctx.fillStyle = it.value > 0 ? '#0f172a' : '#cbd5e1';
    ctx.fillText(it.value > 0 ? fmtPctId(pct) : '-', legendX + legendW, ly - 5.5);

    ctx.font = `500 9.5px ${fontStack}`;
    ctx.fillStyle = it.value > 0 ? '#64748b' : '#cbd5e1';
    ctx.fillText(it.value > 0 ? `${it.value} jam` : '0 jam', legendX + legendW, ly + 7.5);
  });

  // =========================================================================
  // PANEL 2: HORIZONTAL ROUNDED BAR KEHADIRAN PER KELAS
  // =========================================================================
  const visibleClasses = classStats.slice(0, 8);
  if (visibleClasses.length === 0) {
    ctx.textAlign = 'center';
    ctx.font = `600 12px ${fontStack}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('Belum ada data kehadiran per kelas', x2 + card2W / 2, padY + cardH / 2 + 12);
  } else {
    const rowCount = visibleClasses.length;
    const availH = cardH - 72;
    const rowStep = Math.min(34, availH / rowCount);
    const barTrackH = Math.min(14, Math.max(10, rowStep * 0.48));
    const startY = padY + 62 + (availH - rowStep * rowCount) / 2 + rowStep / 2;

    const labelW = 68;
    const rightInfoW = 86;
    const trackX = x2 + 18 + labelW;
    const trackW = card2W - 36 - labelW - rightInfoW;

    visibleClasses.forEach((cls, idx) => {
      const cy = startY + idx * rowStep;
      const pct = cls.terisi > 0 ? (cls.hadir / cls.terisi) * 100 : 0;
      const tier = getPersenTier(pct, cls.terisi > 0);
      const barColor =
        tier === 'perfect'
          ? persenColors.perfect
          : tier === 'good'
          ? persenColors.good
          : tier === 'warn'
          ? persenColors.warn
          : tier === 'danger'
          ? persenColors.danger
          : '#94a3b8';

      // Nama kelas
      ctx.textAlign = 'left';
      ctx.font = `700 11.5px ${fontStack}`;
      ctx.fillStyle = '#1e293b';
      const labelText = cls.kelasNama.length > 9 ? `${cls.kelasNama.slice(0, 8)}…` : cls.kelasNama;
      ctx.fillText(labelText, x2 + 18, cy);

      // Track pill
      const trackTop = cy - barTrackH / 2;
      roundRectPath(ctx, trackX, trackTop, trackW, barTrackH, barTrackH / 2);
      ctx.fillStyle = '#e2e8f0';
      ctx.fill();

      // Filled bar
      if (cls.terisi > 0 && cls.hadir > 0) {
        const fillW = Math.max(barTrackH, (trackW * Math.min(100, pct)) / 100);
        const bGrad = ctx.createLinearGradient(trackX, trackTop, trackX + fillW, trackTop);
        bGrad.addColorStop(0, mixHexWithWhite(barColor, 0.78));
        bGrad.addColorStop(1, barColor);
        roundRectPath(ctx, trackX, trackTop, fillW, barTrackH, barTrackH / 2);
        ctx.fillStyle = bGrad;
        ctx.fill();
      }

      // Persentase & rasio jam
      ctx.textAlign = 'right';
      ctx.font = `700 11px ${fontStack}`;
      ctx.fillStyle = cls.terisi > 0 ? '#0f172a' : '#94a3b8';
      ctx.fillText(
        cls.terisi > 0 ? `${Math.round(pct)}%` : '-',
        x2 + card2W - 18,
        cy
      );

      ctx.font = `500 9.5px ${fontStack}`;
      ctx.fillStyle = '#64748b';
      ctx.fillText(
        cls.terisi > 0 ? `${cls.hadir}/${cls.terisi}` : '0/0',
        x2 + card2W - 56,
        cy
      );
    });
  }

  // =========================================================================
  // PANEL 3: MODERN 2x3 KPI TILES HARIAN
  // =========================================================================
  const kpiRows = [
    [
      { label: 'Terisi', value: totalTerisi, color: '#0f172a', bg: '#ffffff', border: '#cbd5e1' },
      { label: 'Hadir', value: statusCounts.Hadir, color: '#047857', bg: '#ecfdf5', border: '#a7f3d0' },
      { label: 'Sakit', value: statusCounts.Sakit, color: '#b45309', bg: '#fffbeb', border: '#fde68a' },
    ],
    [
      { label: 'Izin', value: statusCounts.Izin, color: '#0369a1', bg: '#f0f9ff', border: '#bae6fd' },
      { label: 'Alpha', value: statusCounts.Alpha, color: '#be123c', bg: '#fff1f2', border: '#fecdd3' },
      { label: 'Cuti', value: statusCounts.Cuti, color: '#4338ca', bg: '#eef2ff', border: '#c7d2fe' },
    ],
  ];

  const kpiPadX = 16;
  const kpiGap = 10;
  const kpiTop = padY + 66;
  const kpiTileW = (card3W - kpiPadX * 2 - kpiGap * 2) / 3;
  const kpiTileH = (cardH - 84 - kpiGap) / 2;

  kpiRows.forEach((row, rIdx) => {
    row.forEach((tile, cIdx) => {
      const tx = x3 + kpiPadX + cIdx * (kpiTileW + kpiGap);
      const ty = kpiTop + rIdx * (kpiTileH + kpiGap);

      roundRectPath(ctx, tx, ty, kpiTileW, kpiTileH, 10);
      ctx.fillStyle = tile.bg;
      ctx.fill();
      ctx.strokeStyle = tile.border;
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.font = `700 10.5px ${fontStack}`;
      ctx.fillStyle = '#475569';
      ctx.fillText(tile.label.toUpperCase(), tx + kpiTileW / 2, ty + kpiTileH * 0.29);

      const displayVal = tile.value === 0 ? '-' : String(tile.value);
      const fSize = displayVal.length >= 4 ? 24 : 30;
      ctx.font = `800 ${fSize}px ${fontStack}`;
      ctx.fillStyle = tile.value === 0 ? '#94a3b8' : tile.color;
      ctx.fillText(displayVal, tx + kpiTileW / 2, ty + kpiTileH * 0.67);
    });
  });

  return canvas.toDataURL('image/png');
}

