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
 * Menggambar ringkasan visual 3 panel (Persentase Kehadiran Guru | Grafik Kehadiran Guru | Overall)
 * pada canvas beresolusi tinggi agar hasilnya tajam & identik di PDF (jsPDF) maupun JPG (html-to-image).
 * Rasio aspek: 1140 x 240 (~4.75:1, di A4 usable width 190 mm => tinggi 40 mm).
 */
export function renderRekapSummaryChartsDataUrl(
  params: RenderRekapSummaryChartsParams
): string {
  const { summaries, totals, persenColors = DEFAULT_PERSEN_COLORS } = params;

  const logicalW = 1140;
  const logicalH = 240;
  const dpr = 2;

  const canvas = document.createElement('canvas');
  canvas.width = logicalW * dpr;
  canvas.height = logicalH * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.scale(dpr, dpr);
  ctx.textBaseline = 'middle';

  const fontStack = '"Inter", "Helvetica Neue", Arial, sans-serif';

  // Background putih bersih
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, logicalW, logicalH);

  const headerH = 32;
  const col1W = 390; // Pie chart
  const col2W = 350; // Bar chart
  const col3W = logicalW - col1W - col2W; // Overall (400)
  const x1 = 0;
  const x2 = col1W;
  const x3 = col1W + col2W;

  // Header strip hijau/teal lembut seperti lampiran
  ctx.fillStyle = '#99d5c9';
  ctx.fillRect(0, 0, logicalW, headerH);

  // Header titles
  ctx.font = `700 15px ${fontStack}`;
  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'center';
  ctx.fillText('Persentase Kehadiran Guru', x1 + col1W / 2, headerH / 2 + 0.5);
  ctx.fillText('Grafik Kehadiran Guru', x2 + col2W / 2, headerH / 2 + 0.5);
  ctx.fillText('Overall', x3 + col3W / 2, headerH / 2 + 0.5);

  // Outer border & vertical dividers
  ctx.strokeStyle = '#0f766e';
  ctx.lineWidth = 1.6;
  ctx.strokeRect(0.8, 0.8, logicalW - 1.6, logicalH - 1.6);

  ctx.beginPath();
  ctx.moveTo(0, headerH);
  ctx.lineTo(logicalW, headerH);
  ctx.moveTo(x2, 0);
  ctx.lineTo(x2, logicalH);
  ctx.moveTo(x3, 0);
  ctx.lineTo(x3, logicalH);
  ctx.stroke();

  // =========================================================================
  // PANEL 1: PIE CHART (Persentase Kehadiran Guru)
  // =========================================================================
  const pieCx = x1 + col1W / 2;
  const pieCy = headerH + (logicalH - headerH) / 2 + 2;
  const pieR = 66;

  const pieItems = [
    { label: 'Hadir', value: totals.hadir, color: '#10b981', shade: '#047857' },
    { label: 'Sakit', value: totals.sakit, color: '#3b82f6', shade: '#1d4ed8' },
    { label: 'Izin', value: totals.izin, color: '#eab308', shade: '#a16207' },
    { label: 'Alpha', value: totals.alpha, color: '#ef4444', shade: '#b91c1c' },
    { label: 'Cuti', value: totals.cuti, color: '#6366f1', shade: '#4338ca' },
  ].filter((it) => it.value > 0);

  const pieSum = pieItems.reduce((s, it) => s + it.value, 0);

  if (pieSum === 0) {
    ctx.beginPath();
    ctx.arc(pieCx, pieCy, pieR, 0, Math.PI * 2);
    ctx.fillStyle = '#e2e8f0';
    ctx.fill();
    ctx.font = `500 13px ${fontStack}`;
    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'center';
    ctx.fillText('Belum ada data', pieCx, pieCy);
  } else {
    // Subtle soft shadow under pie (flat, refined depth matching attachment)
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(pieCx, pieCy + 8, pieR + 1, pieR * 0.94, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.08)';
    ctx.fill();
    ctx.restore();

    // Start from top (-90 deg) clockwise
    let angle = -Math.PI / 2;
    const slices: Array<{
      label: string;
      value: number;
      pct: number;
      color: string;
      startAngle: number;
      endAngle: number;
      midAngle: number;
    }> = [];

    for (const it of pieItems) {
      const span = (it.value / pieSum) * Math.PI * 2;
      const startAngle = angle;
      const endAngle = angle + span;
      const midAngle = startAngle + span / 2;
      slices.push({
        label: it.label,
        value: it.value,
        pct: (it.value / pieSum) * 100,
        color: it.color,
        startAngle,
        endAngle,
        midAngle,
      });

      ctx.beginPath();
      ctx.moveTo(pieCx, pieCy);
      ctx.arc(pieCx, pieCy, pieR, startAngle, endAngle);
      ctx.closePath();
      ctx.fillStyle = it.color;
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = pieItems.length > 1 ? 1.5 : 0;
      ctx.stroke();

      angle = endAngle;
    }

    // Separate callout labels into right & left sides and prevent vertical overlap
    interface CalloutLabel {
      slice: (typeof slices)[number];
      side: 'left' | 'right';
      edgeX: number;
      edgeY: number;
      labelY: number;
    }

    const leftLabels: CalloutLabel[] = [];
    const rightLabels: CalloutLabel[] = [];

    for (const s of slices) {
      const cos = Math.cos(s.midAngle);
      const sin = Math.sin(s.midAngle);
      const edgeX = pieCx + cos * (pieR - 2);
      const edgeY = pieCy + sin * (pieR - 2);
      const rawY = pieCy + sin * (pieR + 18);
      const side: 'left' | 'right' = cos >= 0 ? 'right' : 'left';
      const entry: CalloutLabel = { slice: s, side, edgeX, edgeY, labelY: rawY };
      if (side === 'right') rightLabels.push(entry);
      else leftLabels.push(entry);
    }

    const minY = headerH + 22;
    const maxY = logicalH - 22;
    const minGap = 34;

    const layoutSide = (list: CalloutLabel[]) => {
      list.sort((a, b) => a.labelY - b.labelY);
      for (let i = 0; i < list.length; i++) {
        list[i].labelY = Math.max(minY, Math.min(maxY, list[i].labelY));
      }
      for (let i = 1; i < list.length; i++) {
        if (list[i].labelY - list[i - 1].labelY < minGap) {
          list[i].labelY = list[i - 1].labelY + minGap;
        }
      }
      if (list.length > 0 && list[list.length - 1].labelY > maxY) {
        const overflow = list[list.length - 1].labelY - maxY;
        for (let i = list.length - 1; i >= 0; i--) {
          list[i].labelY -= overflow;
          if (i < list.length - 1 && list[i + 1].labelY - list[i].labelY < minGap) {
            list[i].labelY = list[i + 1].labelY - minGap;
          }
        }
      }
    };

    layoutSide(leftLabels);
    layoutSide(rightLabels);

    const drawCallout = (item: CalloutLabel) => {
      const isRight = item.side === 'right';
      const elbowX = isRight ? pieCx + pieR + 18 : pieCx - pieR - 18;
      const anchorX = isRight ? x1 + col1W - 18 : x1 + 18;

      ctx.strokeStyle = '#64748b';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(item.edgeX, item.edgeY);
      ctx.lineTo(elbowX, item.labelY);
      ctx.lineTo(isRight ? anchorX - 66 : anchorX + 66, item.labelY);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(item.edgeX, item.edgeY, 2.2, 0, Math.PI * 2);
      ctx.fillStyle = item.slice.color;
      ctx.fill();

      ctx.textAlign = isRight ? 'right' : 'left';
      ctx.font = `700 12.5px ${fontStack}`;
      ctx.fillStyle = '#0f172a';
      ctx.fillText(item.slice.label, anchorX, item.labelY - 7);

      ctx.font = `500 12px ${fontStack}`;
      ctx.fillStyle = '#475569';
      ctx.fillText(fmtPctId(item.slice.pct), anchorX, item.labelY + 9);
    };

    leftLabels.forEach(drawCallout);
    rightLabels.forEach(drawCallout);
  }

  // =========================================================================
  // PANEL 2: VERTICAL BAR CHART (Grafik Kehadiran Guru)
  // =========================================================================
  let countDanger = 0; // < 80%
  let countWarn = 0;   // < 90% (80 - <90)
  let countGood = 0;   // < 100% (90 - <100)
  let countPerfect = 0; // 100%

  for (const s of summaries) {
    if (s.jam_efektif <= 0) continue;
    const tier = getPersenTier(s.persentase_eff, true);
    if (tier === 'danger') countDanger += 1;
    else if (tier === 'warn') countWarn += 1;
    else if (tier === 'good') countGood += 1;
    else if (tier === 'perfect') countPerfect += 1;
  }

  const buckets = [
    { label: '< 80%', count: countDanger, color: persenColors.danger },
    { label: '< 90%', count: countWarn, color: persenColors.warn },
    { label: '< 100%', count: countGood, color: persenColors.good },
    { label: '100%', count: countPerfect, color: persenColors.perfect },
  ];

  const chartLeft = x2 + 44;
  const chartRight = x2 + col2W - 22;
  const chartTop = headerH + 26;
  const chartBottom = logicalH - 36;
  const chartW = chartRight - chartLeft;
  const chartH = chartBottom - chartTop;

  const rawMax = Math.max(4, ...buckets.map((b) => b.count));
  const stepSize =
    rawMax <= 5 ? 1 : rawMax <= 10 ? 2 : rawMax <= 25 ? 5 : rawMax <= 50 ? 10 : Math.ceil(rawMax / 5 / 5) * 5;
  const yMax = Math.ceil(rawMax / stepSize) * stepSize;
  const numSteps = Math.max(1, Math.round(yMax / stepSize));

  // Gridlines & Y labels
  ctx.font = `500 11.5px ${fontStack}`;
  ctx.textAlign = 'right';
  for (let i = 0; i <= numSteps; i++) {
    const val = i * stepSize;
    const gy = chartBottom - (val / yMax) * chartH;
    ctx.strokeStyle = i === 0 ? '#94a3b8' : '#e2e8f0';
    ctx.lineWidth = i === 0 ? 1.2 : 1;
    ctx.beginPath();
    ctx.moveTo(chartLeft, gy);
    ctx.lineTo(chartRight, gy);
    ctx.stroke();

    ctx.fillStyle = '#475569';
    ctx.fillText(String(val), chartLeft - 8, gy);
  }

  // Vertical bars
  const slotW = chartW / buckets.length;
  const barW = Math.min(48, slotW * 0.64);
  buckets.forEach((b, idx) => {
    const bx = chartLeft + idx * slotW + (slotW - barW) / 2;
    const bh = yMax > 0 ? (b.count / yMax) * chartH : 0;
    const by = chartBottom - bh;

    if (b.count > 0) {
      // Soft tinted fill + strong top accent border matching clean PDF aesthetic
      roundRectPath(ctx, bx, by, barW, Math.max(3, bh), 4);
      ctx.fillStyle = mixHexWithWhite(b.color, 0.25);
      ctx.fill();
      ctx.strokeStyle = b.color;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Solid top cap line
      ctx.fillStyle = b.color;
      ctx.fillRect(bx + 1, by, barW - 2, Math.min(4, Math.max(2, bh)));

      // Count label above bar
      ctx.font = `700 12.5px ${fontStack}`;
      ctx.fillStyle = b.color;
      ctx.textAlign = 'center';
      ctx.fillText(String(b.count), bx + barW / 2, by - 10);
    } else {
      ctx.font = `500 11px ${fontStack}`;
      ctx.fillStyle = '#94a3b8';
      ctx.textAlign = 'center';
      ctx.fillText('0', bx + barW / 2, chartBottom - 10);
    }

    // X category label
    ctx.font = `600 11.5px ${fontStack}`;
    ctx.fillStyle = '#334155';
    ctx.textAlign = 'center';
    ctx.fillText(b.label, bx + barW / 2, chartBottom + 16);
  });

  // =========================================================================
  // PANEL 3: OVERALL (2x3 KPI GRID)
  // =========================================================================
  const kpiRows = [
    [
      { label: 'Jam Efektif', value: totals.efektif, color: '#0f172a' },
      { label: 'Hadir', value: totals.hadir, color: '#10b981' },
      { label: 'Sakit', value: totals.sakit, color: '#2563eb' },
    ],
    [
      { label: 'Izin', value: totals.izin, color: '#ca8a04' },
      { label: 'Alpha', value: totals.alpha, color: '#dc2626' },
      { label: 'Cuti', value: totals.cuti, color: '#4f46e5' },
    ],
  ];

  const padTop = headerH + 6;
  const gridH = logicalH - padTop - 6;
  const rowH = gridH / 2;
  const kpiColW = col3W / 3;

  // Inner horizontal line dividing row 1 & row 2
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x3 + 12, padTop + rowH);
  ctx.lineTo(x3 + col3W - 12, padTop + rowH);
  ctx.stroke();

  // Subtle vertical dividers between KPI cells
  ctx.strokeStyle = '#f1f5f9';
  ctx.beginPath();
  ctx.moveTo(x3 + kpiColW, padTop + 10);
  ctx.lineTo(x3 + kpiColW, logicalH - 16);
  ctx.moveTo(x3 + kpiColW * 2, padTop + 10);
  ctx.lineTo(x3 + kpiColW * 2, logicalH - 16);
  ctx.stroke();

  kpiRows.forEach((row, rIdx) => {
    const ryTop = padTop + rIdx * rowH;
    row.forEach((cell, cIdx) => {
      const cx = x3 + cIdx * kpiColW + kpiColW / 2;
      ctx.textAlign = 'center';

      ctx.font = `600 13px ${fontStack}`;
      ctx.fillStyle = '#334155';
      ctx.fillText(cell.label, cx, ryTop + rowH * 0.27);

      const numStr = String(cell.value);
      const fontSize = numStr.length >= 5 ? 30 : numStr.length === 4 ? 34 : 38;
      ctx.font = `800 ${fontSize}px ${fontStack}`;
      ctx.fillStyle = cell.color;
      ctx.fillText(numStr, cx, ryTop + rowH * 0.66);
    });
  });

  return canvas.toDataURL('image/png');
}
