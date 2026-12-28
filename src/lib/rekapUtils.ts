import type {
  RekapGuruSummary,
  RekapHolidayDataResponse,
  RekapRawRow,
} from '../types/kbm.ts';

export const PERSEN_COLORS_STORAGE_KEY = 'kbm_persen_color_config_v1';
export const INCLUDE_PIKET_STORAGE_KEY = 'kbm_rekap_include_piket_v1';
export const AUTO_HADIR_LIBUR_STORAGE_KEY = 'kbm_rekap_auto_hadir_libur_v1';
export const KEPALA_WA_STORAGE_KEY = 'kbm_kepala_wa_number_v1';

export const REKAP_FOOTNOTE_AUTO_HADIR_LIBUR =
  'Selama hari libur sekolah, jam mengajar dan piket terjadwal guru dihitung hadir.';
export const REKAP_FOOTNOTE_MURNI_KBM =
  'Perhitungan berdasarkan pelaksanaan KBM efektif (tidak mencakup hari libur sekolah).';

export interface PersenColorConfig {
  perfect: string; // 100%
  good: string; // 90% - <100%
  warn: string; // <90% (80% - <90%)
  danger: string; // <80%
}

export const DEFAULT_PERSEN_COLORS: PersenColorConfig = {
  perfect: '#047857', // emerald-700
  good: '#0f766e', // teal-700
  warn: '#b45309', // amber-700
  danger: '#be123c', // rose-700
};

export const COLOR_PRESET_SWATCHES = [
  '#047857', // hijau tua
  '#16a34a', // hijau
  '#0f766e', // toska
  '#0369a1', // biru
  '#4f46e5', // indigo
  '#d97706', // amber
  '#ea580c', // oranye
  '#be123c', // merah rose
  '#dc2626', // merah
  '#475569', // abu slate
];

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function sanitizeHex(val: unknown, fallback: string): string {
  return typeof val === 'string' && HEX_COLOR_RE.test(val.trim())
    ? val.trim().toLowerCase()
    : fallback;
}

export function loadPersenColors(): PersenColorConfig {
  try {
    const raw = window.localStorage.getItem(PERSEN_COLORS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PERSEN_COLORS };
    const parsed = JSON.parse(raw) as Partial<PersenColorConfig>;
    return {
      perfect: sanitizeHex(parsed.perfect, DEFAULT_PERSEN_COLORS.perfect),
      good: sanitizeHex(parsed.good, DEFAULT_PERSEN_COLORS.good),
      warn: sanitizeHex(parsed.warn, DEFAULT_PERSEN_COLORS.warn),
      danger: sanitizeHex(parsed.danger, DEFAULT_PERSEN_COLORS.danger),
    };
  } catch {
    return { ...DEFAULT_PERSEN_COLORS };
  }
}

export function savePersenColors(config: PersenColorConfig): void {
  try {
    window.localStorage.setItem(PERSEN_COLORS_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Abaikan jika storage penuh/diblokir
  }
}

export function loadIncludePiket(): boolean {
  try {
    return window.localStorage.getItem(INCLUDE_PIKET_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveIncludePiket(val: boolean): void {
  try {
    window.localStorage.setItem(INCLUDE_PIKET_STORAGE_KEY, val ? '1' : '0');
  } catch {
    // Abaikan jika storage penuh/diblokir
  }
}

export function loadAutoHadirLibur(): boolean {
  try {
    const raw = window.localStorage.getItem(AUTO_HADIR_LIBUR_STORAGE_KEY);
    // Default ON: kebijakan rekap bulanan sekolah menghitung hari libur sebagai hadir
    if (raw === null) return true;
    return raw === '1';
  } catch {
    return true;
  }
}

export function saveAutoHadirLibur(val: boolean): void {
  try {
    window.localStorage.setItem(AUTO_HADIR_LIBUR_STORAGE_KEY, val ? '1' : '0');
  } catch {
    // Abaikan jika storage penuh/diblokir
  }
}

export function loadKepalaWaNumber(): string {
  try {
    return window.localStorage.getItem(KEPALA_WA_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveKepalaWaNumber(val: string): void {
  try {
    window.localStorage.setItem(KEPALA_WA_STORAGE_KEY, val.trim());
  } catch {
    // Abaikan jika storage penuh/diblokir
  }
}

export function normalizeWaPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return `62${digits.slice(1)}`;
  if (digits.startsWith('62')) return digits;
  if (digits.startsWith('8')) return `62${digits}`;
  return digits;
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = HEX_COLOR_RE.test(hex) ? hex.slice(1) : '0f766e';
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function mixWithWhite(hex: string, ratio: number): [number, number, number] {
  const [r, g, b] = hexToRgb(hex);
  const clamp = Math.max(0, Math.min(1, ratio));
  return [
    Math.round(r * clamp + 255 * (1 - clamp)),
    Math.round(g * clamp + 255 * (1 - clamp)),
    Math.round(b * clamp + 255 * (1 - clamp)),
  ];
}

export function rgbToHex(rgb: [number, number, number]): string {
  return `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export type PersenTier = 'none' | 'perfect' | 'good' | 'warn' | 'danger';

export function getPersenTier(pct: number, hasTotal: boolean): PersenTier {
  if (!hasTotal) return 'none';
  if (pct >= 99.95) return 'perfect';
  if (pct >= 90) return 'good';
  if (pct >= 80) return 'warn';
  return 'danger';
}

export function getPersenColorHex(
  pct: number,
  hasTotal: boolean,
  config: PersenColorConfig
): string {
  const tier = getPersenTier(pct, hasTotal);
  if (tier === 'none') return '#64748b';
  return config[tier];
}

export function getPersenBadgeColors(
  pct: number,
  hasTotal: boolean,
  config: PersenColorConfig
): {
  textHex: string;
  bgHex: string;
  borderHex: string;
  textRgb: [number, number, number];
  bgRgb: [number, number, number];
} {
  if (!hasTotal) {
    return {
      textHex: '#64748b',
      bgHex: '#f1f5f9',
      borderHex: '#e2e8f0',
      textRgb: [100, 116, 139],
      bgRgb: [241, 245, 249],
    };
  }
  const textHex = getPersenColorHex(pct, true, config);
  const textRgb = hexToRgb(textHex);
  const bgRgb = mixWithWhite(textHex, 0.11);
  const borderRgb = mixWithWhite(textHex, 0.3);
  return {
    textHex,
    bgHex: rgbToHex(bgRgb),
    borderHex: rgbToHex(borderRgb),
    textRgb,
    bgRgb,
  };
}

// ========================
// PERIOD HELPERS (UTC SAFE)
// ========================
const MONTH_NAMES_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

const MONTH_SHORT_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function shiftDateUtc(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

/**
 * Mengembalikan seluruh tanggal (YYYY-MM-DD) dalam rentang inklusif start..end (maks. 366 hari).
 */
export function enumerateDateRange(startDate: string, endDate: string): string[] {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(startDate) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(endDate) ||
    startDate > endDate
  ) {
    return [];
  }
  const dates: string[] = [];
  let cur = startDate;
  while (cur <= endDate && dates.length < 366) {
    dates.push(cur);
    cur = shiftDateUtc(cur, 1);
  }
  return dates;
}

/**
 * Menghitung minggu sekolah Sabtu s.d. Kamis (Jumat libur tetap).
 */
export function getWeekRangeSabtuKamis(anchorDate: string): {
  startDate: string;
  endDate: string;
} {
  const [y, m, d] = anchorDate.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Ahad..6=Sabtu
  const daysSinceSaturday = (dow + 1) % 7;
  const startDate = shiftDateUtc(anchorDate, -daysSinceSaturday);
  const endDate = shiftDateUtc(startDate, 5);
  return { startDate, endDate };
}

/**
 * Mengembalikan kunci bulan cut-off (YYYY-MM) yang mencakup tanggal tertentu.
 * Aturan cut-off: tanggal 26 bulan sebelumnya s.d. tanggal 25 bulan berjalan.
 */
export function getBulananCutoffKey(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (d >= 26) {
    if (m === 12) return `${y + 1}-01`;
    return `${y}-${pad2(m + 1)}`;
  }
  return `${y}-${pad2(m)}`;
}

export function getBulananRange(monthKey: string): {
  startDate: string;
  endDate: string;
  label: string;
} {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  const year = match ? Number(match[1]) : new Date().getUTCFullYear();
  const month = match ? Number(match[2]) : new Date().getUTCMonth() + 1;
  const safeMonth = Math.min(12, Math.max(1, month));
  const prevYear = safeMonth === 1 ? year - 1 : year;
  const prevMonth = safeMonth === 1 ? 12 : safeMonth - 1;
  const startDate = `${prevYear}-${pad2(prevMonth)}-26`;
  const endDate = `${year}-${pad2(safeMonth)}-25`;
  const label = `${MONTH_NAMES_ID[safeMonth - 1]} ${year}`;
  return { startDate, endDate, label };
}

export function shiftMonthKey(monthKey: string, deltaMonths: number): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) return monthKey;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const dt = new Date(Date.UTC(year, month - 1 + deltaMonths, 1));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}`;
}

export function formatShortDateIndo(dateStr: string): string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  const [y, m, d] = dateStr.split('-').map(Number);
  return `${d} ${MONTH_SHORT_ID[(m - 1) % 12]} ${y}`;
}

/**
 * Merapikan daftar jam menjadi rentang ringkas, mis. [1,2,5,6,7,8] -> "1–2, 5–8".
 */
export function formatJamRanges(jams: number[]): string {
  const uniq = Array.from(new Set(jams.filter((n) => Number.isFinite(n)))).sort((a, b) => a - b);
  if (uniq.length === 0) return '-';
  const parts: string[] = [];
  let start = uniq[0];
  let end = uniq[0];
  for (let i = 1; i < uniq.length; i++) {
    if (uniq[i] === end + 1) {
      end = uniq[i];
    } else {
      parts.push(start === end ? `${start}` : `${start}–${end}`);
      start = uniq[i];
      end = uniq[i];
    }
  }
  parts.push(start === end ? `${start}` : `${start}–${end}`);
  return parts.join(', ');
}

// ========================
// DISPLAY SUMMARY (JAM EFEKTIF = JUMLAH JAM YANG DIINPUT)
// ========================
export interface RekapDisplaySummary extends RekapGuruSummary {
  include_piket: boolean;
  piket_izin: number;
  piket_sakit: number;
  piket_alpha: number;
  piket_cuti: number;
  ganti_hadir: number;
  ganti_total: number;
  hadir_eff: number;
  izin_eff: number;
  sakit_eff: number;
  alpha_eff: number;
  cuti_eff: number;
  /** Jam Efektif = jumlah jam yang dihitung (jam kosong tidak dihitung). */
  jam_efektif: number;
  persentase_eff: number;
  /** Tambahan auto-hadir hari libur (0 bila mode murni KBM efektif). */
  mengajar_libur: number;
  piket_libur: number;
}

export interface BuildRekapDisplayOptions {
  autoHadirLibur?: boolean;
  holidayData?: RekapHolidayDataResponse | null;
}

export function buildRekapDisplaySummaries(
  summaries: RekapGuruSummary[],
  rawRows: RekapRawRow[],
  includePiket: boolean,
  options?: BuildRekapDisplayOptions
): RekapDisplaySummary[] {
  const autoHadirLibur = Boolean(options?.autoHadirLibur);
  const holidayData = options?.holidayData ?? null;
  const holidaySet = new Set(holidayData?.holiday_dates ?? []);
  const hasHolidayFilter = holidaySet.size > 0;

  // Hitung basis murni KBM efektif dari rawRows (abaikan baris yang jatuh pada tanggal bertipe 'libur')
  const nonHolidayRaw = hasHolidayFilter
    ? rawRows.filter((r) => !holidaySet.has(r.tanggal))
    : rawRows;

  const mengajarByKode = new Map<
    string,
    { hadir: number; izin: number; sakit: number; alpha: number; cuti: number; total: number }
  >();
  const piketByKode = new Map<
    string,
    { hadir: number; izin: number; sakit: number; alpha: number; cuti: number; total: number }
  >();
  const gantiByKode = new Map<string, { hadir: number; total: number }>();
  const cutiSubByKode = new Map<string, { guru_id: number; guru_nama: string; cuti: number }>();

  for (const r of nonHolidayRaw) {
    if (r.kelas_jenis === 'piket') {
      const cur = piketByKode.get(r.guru_kode) || {
        hadir: 0,
        izin: 0,
        sakit: 0,
        alpha: 0,
        cuti: 0,
        total: 0,
      };
      cur.total += 1;
      if (r.status === 'Hadir') cur.hadir += 1;
      else if (r.status === 'Izin') cur.izin += 1;
      else if (r.status === 'Sakit') cur.sakit += 1;
      else if (r.status === 'Alpha') cur.alpha += 1;
      else if (r.status === 'Cuti') cur.cuti += 1;
      piketByKode.set(r.guru_kode, cur);
      continue;
    }

    // Opsi 1: jam pengalihan cuti dicatat sebagai Ganti pada guru pengganti,
    // dan sebagai Cuti pada guru asli yang sedang cuti.
    if (r.cuti_dari_guru_id && r.cuti_dari_guru_kode) {
      const gCur = gantiByKode.get(r.guru_kode) || { hadir: 0, total: 0 };
      gCur.total += 1;
      if (r.status === 'Hadir') gCur.hadir += 1;
      gantiByKode.set(r.guru_kode, gCur);

      const cCur = cutiSubByKode.get(r.cuti_dari_guru_kode) || {
        guru_id: r.cuti_dari_guru_id,
        guru_nama: r.cuti_dari_guru_nama || r.cuti_dari_guru_kode,
        cuti: 0,
      };
      cCur.cuti += 1;
      cutiSubByKode.set(r.cuti_dari_guru_kode, cCur);
      continue;
    }

    const cur = mengajarByKode.get(r.guru_kode) || {
      hadir: 0,
      izin: 0,
      sakit: 0,
      alpha: 0,
      cuti: 0,
      total: 0,
    };
    cur.total += 1;
    if (r.status === 'Hadir') cur.hadir += 1;
    else if (r.status === 'Izin') cur.izin += 1;
    else if (r.status === 'Sakit') cur.sakit += 1;
    else if (r.status === 'Alpha') cur.alpha += 1;
    else if (r.status === 'Cuti') cur.cuti += 1;
    mengajarByKode.set(r.guru_kode, cur);
  }

  // Indeks bonus libur per guru_id & pastikan semua guru terkait tetap muncul
  const bonusById = new Map<number, { mengajar: number; piket: number }>();
  const baseList: RekapGuruSummary[] = [...summaries];
  const seenIds = new Set(baseList.map((s) => s.guru_id));
  const seenKodes = new Set(baseList.map((s) => s.guru_kode));

  for (const [kode, info] of cutiSubByKode.entries()) {
    if (!seenIds.has(info.guru_id) && !seenKodes.has(kode)) {
      seenIds.add(info.guru_id);
      seenKodes.add(kode);
      baseList.push({
        guru_id: info.guru_id,
        guru_kode: kode,
        guru_nama: info.guru_nama,
        aktif: true,
        hadir: 0,
        izin: 0,
        sakit: 0,
        alpha: 0,
        cuti: 0,
        total_mengajar: 0,
        persentase: 0,
        piket_hadir: 0,
        piket_total: 0,
        ganti_hadir: 0,
        ganti_total: 0,
      });
    }
  }

  if (autoHadirLibur && holidayData?.bonus_by_guru) {
    for (const b of holidayData.bonus_by_guru) {
      bonusById.set(b.guru_id, {
        mengajar: b.mengajar_libur,
        piket: b.piket_libur,
      });
      // Bila rentang seluruhnya hari libur dan guru belum ada di summaries, tetap masukkan
      if (!seenIds.has(b.guru_id)) {
        seenIds.add(b.guru_id);
        baseList.push({
          guru_id: b.guru_id,
          guru_kode: b.guru_kode,
          guru_nama: b.guru_nama,
          aktif: b.aktif,
          hadir: 0,
          izin: 0,
          sakit: 0,
          alpha: 0,
          cuti: 0,
          total_mengajar: 0,
          persentase: 0,
          piket_hadir: 0,
          piket_total: 0,
          ganti_hadir: 0,
          ganti_total: 0,
        });
      }
    }
  }

  return baseList.map((s) => {
    const mRaw = mengajarByKode.get(s.guru_kode);
    const pkRaw = piketByKode.get(s.guru_kode);
    const gRaw = gantiByKode.get(s.guru_kode);
    const cSub = cutiSubByKode.get(s.guru_kode);

    const cutiFromSub = cSub?.cuti ?? 0;

    const baseHadir = hasHolidayFilter ? (mRaw?.hadir ?? 0) : s.hadir;
    const baseIzin = hasHolidayFilter ? (mRaw?.izin ?? 0) : s.izin;
    const baseSakit = hasHolidayFilter ? (mRaw?.sakit ?? 0) : s.sakit;
    const baseAlpha = hasHolidayFilter ? (mRaw?.alpha ?? 0) : s.alpha;
    const baseCuti = hasHolidayFilter ? (mRaw?.cuti ?? 0) + cutiFromSub : s.cuti;
    const baseTotalMengajar = hasHolidayFilter
      ? (mRaw?.total ?? 0) + cutiFromSub
      : s.total_mengajar;

    const gantiHadir = hasHolidayFilter
      ? (gRaw?.hadir ?? 0)
      : (s.ganti_hadir ?? gRaw?.hadir ?? 0);
    const gantiTotal = hasHolidayFilter
      ? (gRaw?.total ?? 0)
      : (s.ganti_total ?? gRaw?.total ?? 0);

    const basePiketHadir = hasHolidayFilter ? (pkRaw?.hadir ?? 0) : (pkRaw ? pkRaw.hadir : s.piket_hadir);
    const basePiketTotal = hasHolidayFilter ? (pkRaw?.total ?? 0) : (pkRaw ? pkRaw.total : s.piket_total);
    const piketIzin = pkRaw?.izin ?? 0;
    const piketSakit = pkRaw?.sakit ?? 0;
    const piketAlpha = pkRaw?.alpha ?? 0;
    const piketCuti = pkRaw?.cuti ?? 0;

    const bonus = autoHadirLibur ? bonusById.get(s.guru_id) : undefined;
    const mengajarLibur = bonus?.mengajar ?? 0;
    const piketLibur = bonus?.piket ?? 0;

    const hadirMengajar = baseHadir + mengajarLibur;
    const totalMengajar = baseTotalMengajar + mengajarLibur;
    // Jam piket saat libur selalu dihitung hadir
    const piketHadir = basePiketHadir + piketLibur;
    const piketTotal = basePiketTotal + piketLibur;

    const hadirEff = includePiket ? hadirMengajar + piketHadir : hadirMengajar;
    const izinEff = includePiket ? baseIzin + piketIzin : baseIzin;
    const sakitEff = includePiket ? baseSakit + piketSakit : baseSakit;
    const alphaEff = includePiket ? baseAlpha + piketAlpha : baseAlpha;
    const cutiEff = includePiket ? baseCuti + piketCuti : baseCuti;
    const jamEfektif = includePiket ? totalMengajar + piketTotal : totalMengajar;
    const persentaseEff = jamEfektif > 0 ? (hadirEff / jamEfektif) * 100 : 0;

    return {
      ...s,
      hadir: hadirMengajar,
      izin: baseIzin,
      sakit: baseSakit,
      alpha: baseAlpha,
      cuti: baseCuti,
      total_mengajar: totalMengajar,
      persentase: totalMengajar > 0 ? (hadirMengajar / totalMengajar) * 100 : 0,
      piket_hadir: piketHadir,
      piket_total: piketTotal,
      ganti_hadir: gantiHadir,
      ganti_total: gantiTotal,
      include_piket: includePiket,
      piket_izin: piketIzin,
      piket_sakit: piketSakit,
      piket_alpha: piketAlpha,
      piket_cuti: piketCuti,
      hadir_eff: hadirEff,
      izin_eff: izinEff,
      sakit_eff: sakitEff,
      alpha_eff: alphaEff,
      cuti_eff: cutiEff,
      jam_efektif: jamEfektif,
      persentase_eff: persentaseEff,
      mengajar_libur: mengajarLibur,
      piket_libur: piketLibur,
    };
  });
}

// ========================
// KODE & TOKEN PENGESAHAN DOKUMEN
// ========================
export function generateApprovalCode(dateStr: string): string {
  const ym = /^\d{4}-\d{2}/.test(dateStr) ? dateStr.slice(0, 7).replace('-', '') : '000000';
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let suffix = '';
  for (let i = 0; i < bytes.length; i++) {
    suffix += alphabet[bytes[i] % alphabet.length];
  }
  return `KBM-${ym}-${suffix}`;
}

export function generateApprovalToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
