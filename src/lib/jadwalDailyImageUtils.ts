import {
  HARI_NAMES,
  type CutiPengalihanRow,
  type SchoolProfile,
} from '../types/kbm.ts';
import { formatTanggalTanpaHariIndo } from './exportUtils.ts';
import type {
  EffectiveScheduleMatrix,
  JadwalPrintMeta,
} from './jadwalMatrixUtils.ts';

export interface RenderDailyScheduleImageParams {
  matrix: EffectiveScheduleMatrix;
  hari: number; // 0=Ahad..6=Sabtu
  meta: JadwalPrintMeta;
  schoolProfile?: SchoolProfile;
  /** Elemen gambar logo sekolah yang sudah dimuat (opsional, hindari taint CORS) */
  logoImage?: HTMLImageElement | null;
  /** Jika diisi (mis. untuk pratinjau/kirim manual tanggal tertentu), tampilkan tanggal & nama pengganti cuti */
  targetDate?: string;
  cutiList?: CutiPengalihanRow[];
  showP2atqTeachers?: boolean;
}

export function loadLogoImage(url?: string): Promise<HTMLImageElement | null> {
  const cleanUrl = (url || '').trim();
  if (!cleanUrl) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    if (!cleanUrl.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = cleanUrl;
  });
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 2
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const test = `${current} ${words[i]}`;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      lines.push(current);
      current = words[i];
      if (lines.length === maxLines - 1) {
        // Sisa kata digabung di baris terakhir lalu dipotong rapi hanya jika masih melebihi lebar
        const rest = [current, ...words.slice(i + 1)].join(' ');
        current = rest;
        break;
      }
    }
  }
  if (current) lines.push(current);

  // Potong baris terakhir jika masih lebih lebar dari maxWidth
  const lastIdx = lines.length - 1;
  if (lastIdx >= 0 && ctx.measureText(lines[lastIdx]).width > maxWidth) {
    let trimmed = lines[lastIdx];
    while (trimmed.length > 3 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
      trimmed = trimmed.slice(0, -1).trimEnd();
    }
    lines[lastIdx] = `${trimmed}…`;
  }
  return lines.slice(0, maxLines);
}

function roundRect(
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

/**
 * Merender gambar jadwal harian beresolusi tinggi (JPEG) yang menggabungkan:
 * - Struktur Gambar 1: banner judul besar "JADWAL HARI XXXX" + blok 2 kelas per baris + kolom Jam | Pukul
 * - Gaya sel Gambar 2: Mapel tebal di atas, nama guru lengkap di bawah, berwarna per guru!
 */
export function extractScheduledSlotsForDay(
  matrix: EffectiveScheduleMatrix,
  hari: number
): Array<{ guru_id: number; kelas_id: number }> {
  const slots: Array<{ guru_id: number; kelas_id: number }> = [];
  const prefix = `${hari}|`;
  for (const [key, row] of matrix.effectiveRowsByKey.entries()) {
    if (key.startsWith(prefix) && row.guru_id && row.kelas_id) {
      slots.push({ guru_id: row.guru_id, kelas_id: row.kelas_id });
    }
  }
  return slots;
}

/**
 * Menyaring daftar pengalihan cuti agar hanya menampilkan aturan yang
 * benar-benar terpakai oleh jadwal guru pada hari tersebut (dengan prioritas
 * override per kelas di atas aturan default).
 */
export function filterActiveCutiForDay(params: {
  cutiList: CutiPengalihanRow[];
  targetDate: string;
  scheduledSlots: Array<{ guru_id: number; kelas_id: number }>;
}): CutiPengalihanRow[] {
  const { cutiList, targetDate, scheduledSlots } = params;
  if (!targetDate || cutiList.length === 0 || scheduledSlots.length === 0) return [];

  const active = cutiList.filter(
    (c) => c.tanggal_mulai <= targetDate && c.tanggal_selesai >= targetDate
  );
  if (active.length === 0) return [];

  const defaultByGuru = new Map<number, CutiPengalihanRow>();
  const overrideByGuruKelas = new Map<string, CutiPengalihanRow>();
  for (const c of active) {
    if (c.kelas_id && c.kelas_id > 0) {
      overrideByGuruKelas.set(`${c.guru_cuti_id}|${c.kelas_id}`, c);
    } else {
      defaultByGuru.set(c.guru_cuti_id, c);
    }
  }

  const matchedRules = new Set<CutiPengalihanRow>();
  for (const slot of scheduledSlots) {
    const matched =
      overrideByGuruKelas.get(`${slot.guru_id}|${slot.kelas_id}`) ??
      defaultByGuru.get(slot.guru_id);
    if (matched) matchedRules.add(matched);
  }

  return active.filter((c) => matchedRules.has(c));
}

export function renderDailyScheduleImageDataUrl(
  params: RenderDailyScheduleImageParams
): string {
  const {
    matrix,
    hari,
    meta,
    schoolProfile,
    logoImage = null,
    targetDate,
    cutiList = [],
    showP2atqTeachers = false,
  } = params;

  const fontStack = '"Inter", "Segoe UI", "Helvetica Neue", Arial, sans-serif';
  const classes = matrix.regulerClasses;
  const maxJam = matrix.maxJam;

  // Map guru cuti aktif pada targetDate yang benar-benar memiliki jadwal hari ini
  const activeCutiDefault = new Map<
    number,
    { penggantiNama: string; cutiNama: string; kelasNama?: string }
  >();
  const activeCutiByClass = new Map<
    string,
    { penggantiNama: string; cutiNama: string; kelasNama?: string }
  >();
  const activeCutiEntries: Array<{
    penggantiNama: string;
    cutiNama: string;
    kelasNama?: string;
  }> = [];
  if (targetDate) {
    const matchedCuti = filterActiveCutiForDay({
      cutiList,
      targetDate,
      scheduledSlots: extractScheduledSlotsForDay(matrix, hari),
    });
    for (const c of matchedCuti) {
      const entry = {
        penggantiNama: c.pengganti_guru_nama || 'Pengganti',
        cutiNama: c.guru_cuti_nama || 'Guru',
        kelasNama: c.kelas_id && c.kelas_nama ? c.kelas_nama : undefined,
      };
      if (c.kelas_id && c.kelas_id > 0) {
        activeCutiByClass.set(`${c.guru_cuti_id}|${c.kelas_id}`, entry);
      } else {
        activeCutiDefault.set(c.guru_cuti_id, entry);
      }
      activeCutiEntries.push(entry);
    }
  }
  const resolveActiveCuti = (guruId: number | null | undefined, kelasId: number) => {
    if (!guruId) return undefined;
    return activeCutiByClass.get(`${guruId}|${kelasId}`) ?? activeCutiDefault.get(guruId);
  };

  // Kelompokkan kelas reguler menjadi pasangan 2 kelas per blok (seperti Gambar 1)
  const pairs: Array<[typeof classes[number], (typeof classes[number]) | null]> = [];
  for (let i = 0; i < classes.length; i += 2) {
    pairs.push([classes[i], classes[i + 1] ?? null]);
  }
  if (pairs.length === 0) return '';

  const logicalW = 1080;
  const padX = 28;
  const padTop = 26;
  const padBottom = 26;
  const contentW = logicalW - padX * 2; // 1024

  const bannerH = targetDate ? 86 : 68;
  const bannerGap = 20;

  const jamColW = 54;
  const pukulColW = 126;
  const classColW = (contentW - jamColW - pukulColW) / 2; // 422 px per kelas!

  const blockHeadH = 38;
  const rowH = 50;
  const blockGap = 18;
  const blockH = blockHeadH + maxJam * rowH;

  const piketSummary = matrix.piketByDay.find((p) => p.hari === hari);
  const piketFooterH = 50;
  const cutiFooterCount = activeCutiEntries.length;
  const cutiFooterH = cutiFooterCount > 0 ? 28 + cutiFooterCount * 19 : 0;

  const logicalH =
    padTop +
    bannerH +
    bannerGap +
    pairs.length * blockH +
    Math.max(0, pairs.length - 1) * blockGap +
    18 +
    piketFooterH +
    (cutiFooterH > 0 ? 10 + cutiFooterH : 0) +
    padBottom;

  const dpr = 2;
  const canvas = document.createElement('canvas');
  canvas.width = logicalW * dpr;
  canvas.height = logicalH * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.scale(dpr, dpr);
  ctx.textBaseline = 'middle';

  // Latar belakang putih bersih
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, logicalW, logicalH);

  // ========================
  // BANNER JUDUL BESAR (seperti Gambar 1)
  // ========================
  let y = padTop;
  const grad = ctx.createLinearGradient(padX, y, padX + contentW, y + bannerH);
  grad.addColorStop(0, '#0f766e');
  grad.addColorStop(1, '#14b8a6');
  roundRect(ctx, padX, y, contentW, bannerH, 12);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = '#0d5e58';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  if (logoImage && logoImage.naturalWidth > 0 && logoImage.naturalHeight > 0) {
    const boxSize = targetDate ? 58 : 48;
    const lx = padX + 16;
    const ly = y + (bannerH - boxSize) / 2;
    roundRect(ctx, lx, ly, boxSize, boxSize, 10);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = 'rgba(15, 118, 110, 0.25)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const innerPad = 5;
    const maxDim = boxSize - innerPad * 2;
    const aspect = logoImage.naturalWidth / logoImage.naturalHeight;
    let dw = maxDim;
    let dh = maxDim;
    if (aspect > 1) {
      dh = maxDim / aspect;
    } else if (aspect < 1) {
      dw = maxDim * aspect;
    }
    ctx.drawImage(logoImage, lx + (boxSize - dw) / 2, ly + (boxSize - dh) / 2, dw, dh);
  }

  ctx.textAlign = 'center';
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `800 30px ${fontStack}`;
  const titleText = `JADWAL HARI ${HARI_NAMES[hari].toUpperCase()}`;
  ctx.fillText(titleText, logicalW / 2, targetDate ? y + 32 : y + bannerH / 2 + 1);

  if (targetDate) {
    const subParts = [
      formatTanggalTanpaHariIndo(targetDate),
      schoolProfile?.nama_sekolah?.trim() || '',
    ].filter(Boolean);
    ctx.font = `600 14.5px ${fontStack}`;
    ctx.fillStyle = '#ccfbf1';
    ctx.fillText(subParts.join('  ·  '), logicalW / 2, y + 62);
  }

  y += bannerH + bannerGap;

  // Lookup jam pelajaran per hari (khusus Ahad pakai kolom ahad)
  const jamTimeByNum = new Map<number, string>();
  for (const jr of meta.jamList) {
    const n = Number(jr.jam);
    if (Number.isFinite(n)) {
      jamTimeByNum.set(n, hari === 0 ? jr.ahad : jr.seninSabtu);
    }
  }

  // ========================
  // BLOK 2 KELAS PER BARIS
  // ========================
  pairs.forEach(([kelasLeft, kelasRight], pIdx) => {
    const bx = padX;
    const by = y;

    // Header row
    ctx.fillStyle = '#99f6e4';
    ctx.fillRect(bx, by, contentW, blockHeadH);

    // Header text
    ctx.font = `800 14px ${fontStack}`;
    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'center';
    ctx.fillText('Jam', bx + jamColW / 2, by + blockHeadH / 2 + 0.5);
    ctx.fillText('Pukul', bx + jamColW + pukulColW / 2, by + blockHeadH / 2 + 0.5);

    ctx.font = `800 15.5px ${fontStack}`;
    ctx.fillText(
      kelasLeft.nama,
      bx + jamColW + pukulColW + classColW / 2,
      by + blockHeadH / 2 + 0.5
    );
    if (kelasRight) {
      ctx.fillText(
        kelasRight.nama,
        bx + jamColW + pukulColW + classColW + classColW / 2,
        by + blockHeadH / 2 + 0.5
      );
    }

    // Body rows
    for (let jam = 1; jam <= maxJam; jam++) {
      const ry = by + blockHeadH + (jam - 1) * rowH;

      // Jam cell
      ctx.fillStyle = jam % 2 === 0 ? '#f8fafc' : '#FFFFFF';
      ctx.fillRect(bx, ry, jamColW, rowH);
      ctx.font = `800 15px ${fontStack}`;
      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'center';
      ctx.fillText(String(jam), bx + jamColW / 2, ry + rowH / 2 + 0.5);

      // Pukul cell
      ctx.fillStyle = jam % 2 === 0 ? '#f8fafc' : '#FFFFFF';
      ctx.fillRect(bx + jamColW, ry, pukulColW, rowH);
      ctx.font = `600 12.5px ${fontStack}`;
      ctx.fillStyle = '#334155';
      ctx.fillText(
        jamTimeByNum.get(jam) || '—',
        bx + jamColW + pukulColW / 2,
        ry + rowH / 2 + 0.5
      );

      // Helper gambar sel kelas (gaya Gambar 2!)
      const drawClassCell = (
        kelasObj: typeof classes[number] | null,
        cx: number
      ) => {
        if (!kelasObj) {
          ctx.fillStyle = '#f8fafc';
          ctx.fillRect(cx, ry, classColW, rowH);
          return;
        }
        const cell = matrix.cells.get(`${hari}|${jam}|${kelasObj.id}`);
        if (!cell || cell.kind === 'empty') {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(cx, ry, classColW, rowH);
          ctx.font = `500 12px ${fontStack}`;
          ctx.fillStyle = '#cbd5e1';
          ctx.textAlign = 'center';
          ctx.fillText('—', cx + classColW / 2, ry + rowH / 2);
          return;
        }

        if (cell.kind === 'p2atq') {
          ctx.fillStyle = '#ecfdf5';
          ctx.fillRect(cx, ry, classColW, rowH);
          const pNames =
            showP2atqTeachers && cell.p2atqTeachers && cell.p2atqTeachers.length > 0
              ? cell.p2atqTeachers.map((t) => t.nama).join(' | ')
              : '';
          ctx.textAlign = 'center';
          if (pNames) {
            ctx.font = `800 13.5px ${fontStack}`;
            ctx.fillStyle = '#0f766e';
            ctx.fillText('P2ATQ', cx + classColW / 2, ry + 15);
            ctx.font = `500 11px ${fontStack}`;
            ctx.fillStyle = '#115e59';
            const lines = wrapTextLines(ctx, pNames, classColW - 18, 2);
            if (lines.length === 1) {
              ctx.fillText(lines[0], cx + classColW / 2, ry + 34);
            } else {
              ctx.fillText(lines[0], cx + classColW / 2, ry + 29);
              ctx.fillText(lines[1], cx + classColW / 2, ry + 41);
            }
          } else {
            ctx.font = `800 15px ${fontStack}`;
            ctx.fillStyle = '#0f766e';
            ctx.fillText('P2ATQ', cx + classColW / 2, ry + rowH / 2 + 0.5);
          }
          return;
        }

        // Jadwal reguler — warna guru seperti Gambar 2!
        const cutiInfo = resolveActiveCuti(cell.guru_id, kelasObj.id);
        ctx.fillStyle = cell.hasConflict ? '#fecaca' : cell.bgHex;
        ctx.fillRect(cx, ry, classColW, rowH);

        ctx.textAlign = 'center';
        ctx.font = `800 14.5px ${fontStack}`;
        ctx.fillStyle = cell.hasConflict ? '#991b1b' : cell.textHex;
        ctx.fillText(cell.mapel || '-', cx + classColW / 2, ry + 17);

        const guruLine = cutiInfo
          ? `${cutiInfo.penggantiNama} (ganti ${cell.guru_nama || ''})`
          : cell.guru_nama || '';
        ctx.font = `600 12px ${fontStack}`;
        ctx.fillStyle = cell.hasConflict ? '#7f1d1d' : cell.textHex;
        const gLines = wrapTextLines(ctx, guruLine, classColW - 16, 1);
        ctx.fillText(gLines[0] || '', cx + classColW / 2, ry + 36);
      };

      drawClassCell(kelasLeft, bx + jamColW + pukulColW);
      drawClassCell(kelasRight, bx + jamColW + pukulColW + classColW);
    }

    // Garis border blok rapi
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(bx, by, contentW, blockH);

    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1;
    // Header divider
    ctx.beginPath();
    ctx.moveTo(bx, by + blockHeadH);
    ctx.lineTo(bx + contentW, by + blockHeadH);
    // Vertical dividers
    ctx.moveTo(bx + jamColW, by);
    ctx.lineTo(bx + jamColW, by + blockH);
    ctx.moveTo(bx + jamColW + pukulColW, by);
    ctx.lineTo(bx + jamColW + pukulColW, by + blockH);
    ctx.moveTo(bx + jamColW + pukulColW + classColW, by);
    ctx.lineTo(bx + jamColW + pukulColW + classColW, by + blockH);
    ctx.stroke();

    // Horizontal row dividers
    ctx.strokeStyle = 'rgba(51, 65, 85, 0.35)';
    ctx.lineWidth = 0.8;
    for (let jam = 1; jam < maxJam; jam++) {
      const ry = by + blockHeadH + jam * rowH;
      ctx.beginPath();
      ctx.moveTo(bx, ry);
      ctx.lineTo(bx + contentW, ry);
      ctx.stroke();
    }

    y += blockH + (pIdx < pairs.length - 1 ? blockGap : 18);
  });

  // ========================
  // FOOTER: GURU PIKET HARI INI
  // ========================
  roundRect(ctx, padX, y, contentW, piketFooterH, 8);
  ctx.fillStyle = '#f1f5f9';
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.font = `800 13px ${fontStack}`;
  ctx.fillStyle = '#0f766e';
  ctx.fillText('GURU PIKET:', padX + 16, y + piketFooterH / 2 + 0.5);

  ctx.font = `600 13px ${fontStack}`;
  ctx.fillStyle = '#1e293b';
  const piketText = piketSummary?.displayText || '—';
  const pLines = wrapTextLines(ctx, piketText, contentW - 140, 2);
  if (pLines.length <= 1) {
    ctx.fillText(pLines[0] || '—', padX + 122, y + piketFooterH / 2 + 0.5);
  } else {
    ctx.fillText(pLines[0], padX + 122, y + 17);
    ctx.fillText(pLines[1], padX + 122, y + 34);
  }

  y += piketFooterH;

  // Footer tambahan bila ada guru cuti pada tanggal spesifik
  if (cutiFooterCount > 0) {
    y += 10;
    roundRect(ctx, padX, y, contentW, cutiFooterH, 8);
    ctx.fillStyle = '#eef2ff';
    ctx.fill();
    ctx.strokeStyle = '#c7d2fe';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.font = `800 12px ${fontStack}`;
    ctx.fillStyle = '#3730a3';
    ctx.fillText('PENGGANTI GURU CUTI:', padX + 16, y + 17);

    let cy = y + 35;
    ctx.font = `600 12px ${fontStack}`;
    ctx.fillStyle = '#312e81';
    for (const info of activeCutiEntries) {
      const scope = info.kelasNama ? ` (Khusus ${info.kelasNama})` : '';
      ctx.fillText(
        `• ${info.cutiNama}${scope}  →  digantikan oleh ${info.penggantiNama}`,
        padX + 20,
        cy
      );
      cy += 19;
    }
  }

  return canvas.toDataURL('image/jpeg', 0.92);
}

export const DEFAULT_REMINDER_CAPTION_TEMPLATE = [
  '*{judul}*',
  '{hari}, {tanggal}',
  '{piket_section}',
  '{cuti_section}',
].join('\n');

export const REMINDER_CAPTION_PLACEHOLDERS = [
  { key: '{judul}', desc: 'Judul (mis. REMINDER JADWAL BESOK)' },
  { key: '{hari}', desc: 'Nama hari (Sabtu–Kamis)' },
  { key: '{tanggal}', desc: 'Tanggal lengkap' },
  { key: '{sekolah}', desc: 'Nama sekolah' },
  { key: '{jam_info}', desc: 'Blok jam khusus saat Jam Musiman aktif' },
  { key: '{piket}', desc: 'Daftar guru piket' },
  { key: '{piket_section}', desc: 'Blok *Guru Piket:* otomatis' },
  { key: '{cuti}', desc: 'Daftar guru cuti & pengganti' },
  { key: '{cuti_section}', desc: 'Blok *Pengganti Guru Cuti:* otomatis' },
] as const;

export function buildDailyReminderCaption(params: {
  hari: number;
  targetDate?: string;
  piketItems?: Array<{ guru_nama: string; ranges: string }>;
  piketText?: string;
  cutiList?: CutiPengalihanRow[];
  labelWaktu?: 'Hari Ini' | 'Besok';
  schoolName?: string;
  template?: string;
  jamInfoText?: string;
}): string {
  const {
    hari,
    targetDate,
    piketItems,
    piketText,
    cutiList = [],
    labelWaktu,
    schoolName = '',
    template = '',
    jamInfoText = '',
  } = params;

  const judul = labelWaktu
    ? `REMINDER JADWAL ${labelWaktu.toUpperCase()}`
    : `JADWAL HARI ${HARI_NAMES[hari].toUpperCase()}`;
  const tanggalLabel = targetDate ? formatTanggalTanpaHariIndo(targetDate) : '';

  const piketLines: string[] = [];
  if (piketItems && piketItems.length > 0) {
    for (const p of piketItems) {
      piketLines.push(p.ranges ? `• ${p.guru_nama} (Jam ${p.ranges})` : `• ${p.guru_nama}`);
    }
  } else if (piketText && piketText !== '—') {
    const parts = piketText
      .split(/\s*\|\s*|\s*;\s*|\n+/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const part of parts) {
      piketLines.push(`• ${part}`);
    }
  }

  const cutiLines: string[] = [];
  if (targetDate) {
    const activeCuti = cutiList.filter(
      (c) => c.tanggal_mulai <= targetDate && c.tanggal_selesai >= targetDate
    );
    for (const c of activeCuti) {
      const scope = c.kelas_id && c.kelas_nama ? ` (Khusus ${c.kelas_nama})` : '';
      cutiLines.push(`• Cuti: ${c.guru_cuti_nama || 'Guru'}${scope}`);
      cutiLines.push(`  Pengganti: ${c.pengganti_guru_nama || '-'}`);
    }
  }

  const activeTemplate = template.trim() ? template : DEFAULT_REMINDER_CAPTION_TEMPLATE;
  const tanggalReplacement = tanggalLabel || `Hari ${HARI_NAMES[hari]}`;
  const piketSection =
    piketLines.length > 0 ? `\n*Guru Piket:*\n${piketLines.join('\n')}` : '';
  const cutiSection =
    cutiLines.length > 0 ? `\n*Pengganti Guru Cuti:*\n${cutiLines.join('\n')}` : '';
  const hasJamPlaceholder = activeTemplate.includes('{jam_info}');

  let rendered = activeTemplate
    .replaceAll('{judul}', judul)
    .replaceAll('{label_waktu}', labelWaktu || 'Harian')
    .replaceAll('{hari}', HARI_NAMES[hari])
    .replaceAll('{tanggal}', tanggalReplacement)
    .replaceAll('{sekolah}', schoolName.trim())
    .replaceAll('{jam_info}', jamInfoText)
    .replaceAll('{piket}', piketLines.length > 0 ? piketLines.join('\n') : '-')
    .replaceAll('{piket_section}', piketSection)
    .replaceAll('{cuti}', cutiLines.length > 0 ? cutiLines.join('\n') : '-')
    .replaceAll('{cuti_section}', cutiSection);

  // Rapikan jika ada "{hari}, Hari {hari}" saat mode mingguan tanpa tanggal spesifik
  if (!tanggalLabel) {
    rendered = rendered.replaceAll(
      `${HARI_NAMES[hari]}, Hari ${HARI_NAMES[hari]}`,
      `Hari ${HARI_NAMES[hari]}`
    );
  }

  rendered = rendered
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (jamInfoText && !hasJamPlaceholder) {
    rendered = `${rendered}\n\n${jamInfoText}`;
  }

  return rendered;
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(',');
  const mimeMatch = /data:(.*?);base64/.exec(parts[0] || '');
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const binary = atob(parts[1] || '');
  const arr = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    arr[i] = binary.charCodeAt(i);
  }
  return new Blob([arr], { type: mime });
}
