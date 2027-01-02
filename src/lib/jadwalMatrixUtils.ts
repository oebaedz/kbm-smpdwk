import jsPDF from 'jspdf';
import autoTable, { type Styles } from 'jspdf-autotable';
import {
  HARI_NAMES,
  type Guru,
  type JadwalRow,
  type JamMusimanRow,
  type JamPelajaranRow,
  type Kelas,
  type PiketRow,
  type SchoolProfile,
  type SlotP2atqRow,
} from '../types/kbm.ts';
import { formatTanggalTanpaHariIndo } from './exportUtils.ts';
import { formatJamRanges, hexToRgb } from './rekapUtils.ts';

export const SCHOOL_DAYS = [6, 0, 1, 2, 3, 4] as const; // Sabtu, Ahad, Senin, Selasa, Rabu, Kamis

export const JADWAL_META_STORAGE_KEY = 'kbm_jadwal_matrix_meta_v1';

export type { JamPelajaranRow };

export interface JadwalPrintMeta {
  judul: string;
  catatan: string;
  jamList: JamPelajaranRow[];
}

export function getJamMusimanStoragePath(musimanId: number, hari: number): string {
  return `musiman/${musimanId}/hari-${hari}.jpg`;
}

export function resolveEffectiveJamList(
  targetDate: string | undefined,
  defaultJamList: JamPelajaranRow[],
  musimanList: JamMusimanRow[]
): { jamList: JamPelajaranRow[]; activeMusiman: JamMusimanRow | null } {
  const fallback =
    Array.isArray(defaultJamList) && defaultJamList.length > 0
      ? defaultJamList
      : DEFAULT_JAM_LIST;
  if (!targetDate || !Array.isArray(musimanList) || musimanList.length === 0) {
    return { jamList: fallback, activeMusiman: null };
  }
  const matches = musimanList
    .filter(
      (m) =>
        m.aktif &&
        m.tanggal_mulai <= targetDate &&
        m.tanggal_selesai >= targetDate &&
        Array.isArray(m.jam_list) &&
        m.jam_list.length > 0
    )
    .sort((a, b) => {
      // Prioritaskan rentang paling spesifik (tanggal_mulai paling baru, lalu durasi terpendek)
      if (a.tanggal_mulai !== b.tanggal_mulai) {
        return b.tanggal_mulai.localeCompare(a.tanggal_mulai);
      }
      return a.tanggal_selesai.localeCompare(b.tanggal_selesai);
    });
  if (matches.length === 0) {
    return { jamList: fallback, activeMusiman: null };
  }
  return { jamList: matches[0].jam_list, activeMusiman: matches[0] };
}

export const DEFAULT_JAM_LIST: JamPelajaranRow[] = [
  { jam: '1', seninSabtu: '09.45–10.10', ahad: '08.45–09.10' },
  { jam: '2', seninSabtu: '10.10–10.35', ahad: '09.10–09.35' },
  { jam: '3', seninSabtu: '10.35–11.00', ahad: '09.35–10.00' },
  { jam: '4', seninSabtu: '11.00–11.25', ahad: '10.00–10.25' },
  { jam: '5', seninSabtu: '12.20–12.45', ahad: '10.40–11.05' },
  { jam: '6', seninSabtu: '12.45–13.10', ahad: '11.05–11.30' },
  { jam: '7', seninSabtu: '13.10–13.35', ahad: '11.30–11.55' },
  { jam: '8', seninSabtu: '13.35–14.00', ahad: '11.55–12.20' },
];

export const DEFAULT_JADWAL_PRINT_META: JadwalPrintMeta = {
  judul: 'JADWAL PELAJARAN',
  catatan: '',
  jamList: DEFAULT_JAM_LIST,
};

export function loadJadwalPrintMeta(): JadwalPrintMeta {
  try {
    const raw = window.localStorage.getItem(JADWAL_META_STORAGE_KEY);
    if (!raw) return DEFAULT_JADWAL_PRINT_META;
    const parsed = JSON.parse(raw) as Partial<JadwalPrintMeta>;
    return {
      judul: typeof parsed.judul === 'string' && parsed.judul.trim() ? parsed.judul : 'JADWAL PELAJARAN',
      catatan: typeof parsed.catatan === 'string' ? parsed.catatan : '',
      jamList:
        Array.isArray(parsed.jamList) && parsed.jamList.length > 0
          ? parsed.jamList
          : DEFAULT_JAM_LIST,
    };
  } catch {
    return DEFAULT_JADWAL_PRINT_META;
  }
}

export function saveJadwalPrintMeta(meta: JadwalPrintMeta): void {
  try {
    window.localStorage.setItem(JADWAL_META_STORAGE_KEY, JSON.stringify(meta));
  } catch {
    // Abaikan jika storage penuh
  }
}

// Palet warna kontras-tinggi & ramah cetak untuk kode guru (KG)
export const GURU_COLOR_PALETTE: Array<{ bg: string; text: string }> = [
  { bg: '#bbf7d0', text: '#064e3b' }, // green-200
  { bg: '#bae6fd', text: '#0c4a6e' }, // sky-200
  { bg: '#fecaca', text: '#7f1d1d' }, // red-200
  { bg: '#fef08a', text: '#713f12' }, // yellow-200
  { bg: '#e9d5ff', text: '#4c1d95' }, // purple-200
  { bg: '#fed7aa', text: '#7c2d12' }, // orange-200
  { bg: '#99f6e4', text: '#134e4a' }, // teal-200
  { bg: '#fbcfe8', text: '#831843' }, // pink-200
  { bg: '#c7d2fe', text: '#312e81' }, // indigo-200
  { bg: '#d9f99d', text: '#365314' }, // lime-200
  { bg: '#a5f3fc', text: '#164e63' }, // cyan-200
  { bg: '#fde68a', text: '#78350f' }, // amber-200
  { bg: '#ddd6fe', text: '#3b0764' }, // violet-200
  { bg: '#f5d0fe', text: '#701a75' }, // fuchsia-200
  { bg: '#fecdd3', text: '#881337' }, // rose-200
  { bg: '#cbd5e1', text: '#0f172a' }, // slate-300
  { bg: '#86efac', text: '#052e16' }, // green-300
  { bg: '#7dd3fc', text: '#082f49' }, // sky-300
  { bg: '#fca5a5', text: '#450a0a' }, // red-300
  { bg: '#fde047', text: '#422006' }, // yellow-300
  { bg: '#d8b4fe', text: '#2e1065' }, // purple-300
  { bg: '#fdba74', text: '#431407' }, // orange-300
  { bg: '#5eead4', text: '#042f2e' }, // teal-300
  { bg: '#f9a8d4', text: '#500724' }, // pink-300
];

// Palet lembut untuk Kode Pelajaran (KP)
export const MAPEL_COLOR_PALETTE: Array<{ bg: string; text: string }> = [
  { bg: '#f1f5f9', text: '#0f172a' },
  { bg: '#ecfeff', text: '#155e75' },
  { bg: '#ecfdf5', text: '#065f46' },
  { bg: '#eff6ff', text: '#1e40af' },
  { bg: '#fffbeb', text: '#92400e' },
  { bg: '#fdf2f8', text: '#9d174d' },
  { bg: '#f5f3ff', text: '#5b21b6' },
  { bg: '#fff7ed', text: '#9a3412' },
  { bg: '#fef2f2', text: '#991b1b' },
  { bg: '#f7fee7', text: '#3f6212' },
  { bg: '#f0fdfa', text: '#115e59' },
  { bg: '#eef2ff', text: '#3730a3' },
];

export function indexToAlphaCode(idx: number): string {
  let n = idx;
  let out = '';
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

export function getGuruColor(codeIdx: number): { bg: string; text: string } {
  return GURU_COLOR_PALETTE[Math.abs(codeIdx) % GURU_COLOR_PALETTE.length];
}

export function getReadableTextOnHex(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  // Persepsi kecerahan sRGB (WCAG/YIQ cepat)
  const yiq = (r * 299 + g * 587 + b * 114) / 1000;
  return yiq >= 152 ? '#0f172a' : '#ffffff';
}

function stableHash(str: string): number {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h * 31 + str.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

/**
 * Mengembalikan warna global yang melekat pada guru:
 * - Jika `guru.warna` terisi hex valid (#RRGGBB), pakai warna pilihan tersebut.
 * - Jika belum diisi, pakai warna deterministik dari palet berdasarkan kode/ID guru.
 * - Jika `guru.warna_teks` terisi hitam (`#000000`) atau putih (`#ffffff`), pakai warna teks tersebut;
 *   jika kosong, hitung kontras teks otomatis.
 */
export function resolveGuruColors(
  guru: Pick<Guru, 'id' | 'kode' | 'warna' | 'warna_teks'> | null | undefined,
  fallbackIdx?: number
): { bg: string; text: string; isCustom: boolean } {
  const raw = (guru?.warna || '').trim();
  const rawText = (guru?.warna_teks || '').trim().toLowerCase();
  const overrideText =
    rawText === '#000000' || rawText === '#0f172a' || rawText === 'hitam' || rawText === 'black'
      ? '#000000'
      : rawText === '#ffffff' || rawText === '#fff' || rawText === 'putih' || rawText === 'white'
        ? '#ffffff'
        : '';

  if (/^#[0-9a-fA-F]{6}$/.test(raw)) {
    const bg = raw.toLowerCase();
    return { bg, text: overrideText || getReadableTextOnHex(bg), isCustom: true };
  }
  const seed =
    fallbackIdx !== undefined
      ? fallbackIdx
      : guru
        ? stableHash(guru.kode || String(guru.id))
        : 0;
  const c = getGuruColor(seed);
  return { bg: c.bg, text: overrideText || c.text, isCustom: Boolean(overrideText) };
}

export function getMapelColor(numIdx: number): { bg: string; text: string } {
  return MAPEL_COLOR_PALETTE[Math.abs(numIdx) % MAPEL_COLOR_PALETTE.length];
}

export interface MatrixCell {
  kelas_id: number;
  kelas_nama: string;
  hari: number;
  jam: number;
  kind: 'jadwal' | 'p2atq' | 'empty';
  jadwal_id?: number;
  mapel: string;
  guru_id?: number;
  guru_nama?: string;
  guru_kode?: string;
  /** Kode pendek matriks (A, B, C, ... atau gabungan P2ATQ) */
  kg: string;
  /** Kode angka mapel (1, 2, 3, ...) */
  kp: string;
  bgHex: string;
  textHex: string;
  kpBgHex: string;
  kpTextHex: string;
  p2atqTeachers?: Array<{ id: number; kode: string; nama: string }>;
  p2atqKeterangan?: string;
  berlaku_mulai?: string;
  hasConflict: boolean;
  conflictDetail?: string;
}

export interface GuruLegendEntry {
  kg: string;
  label: string;
  isGroup: boolean;
  guruIds: number[];
  bgHex: string;
  textHex: string;
}

export interface MapelLegendEntry {
  kp: string;
  mapel: string;
  bgHex: string;
  textHex: string;
}

export interface JadwalConflict {
  key: string; // `${hari}|${jam}|${guru_id}`
  hari: number;
  jam: number;
  guru_id: number;
  guru_nama: string;
  guru_kode: string;
  kelasNames: string[];
  hasP2atq: boolean;
}

export interface PiketDaySummary {
  hari: number;
  items: Array<{ guru_nama: string; ranges: string }>;
  displayText: string;
}

export interface EffectiveScheduleMatrix {
  regulerClasses: Kelas[];
  p2atqClasses: Kelas[];
  maxJam: number;
  asOfDate: string;
  /** key: `${hari}|${jam}|${kelas_id}` */
  cells: Map<string, MatrixCell>;
  guruLegend: GuruLegendEntry[];
  mapelLegend: MapelLegendEntry[];
  conflicts: JadwalConflict[];
  piketByDay: PiketDaySummary[];
  /** Effective jadwal rows indexed by `${hari}|${jam}|${kelas_id}` (termasuk P2ATQ) */
  effectiveRowsByKey: Map<string, JadwalRow>;
  totalFilledSlots: number;
  totalP2atqSlots: number;
}

export function buildEffectiveScheduleMatrix(params: {
  allJadwal: JadwalRow[];
  slotP2atq: SlotP2atqRow[];
  kelasList: Kelas[];
  guruList: Guru[];
  piketList: PiketRow[];
  asOfDate: string;
  maxJamOverride?: number;
  includeDays?: number[];
}): EffectiveScheduleMatrix {
  const {
    allJadwal,
    slotP2atq,
    kelasList,
    guruList,
    piketList,
    asOfDate,
    maxJamOverride,
    includeDays = [...SCHOOL_DAYS],
  } = params;

  const guruById = new Map(guruList.map((g) => [g.id, g]));
  const kelasById = new Map(kelasList.map((k) => [k.id, k]));

  const regulerClasses = kelasList
    .filter((k) => k.aktif && k.jenis === 'reguler')
    .sort((a, b) => a.nama.localeCompare(b.nama, 'id', { numeric: true }));

  const p2atqClasses = kelasList
    .filter((k) => k.aktif && k.jenis === 'P2ATQ')
    .sort((a, b) => a.nama.localeCompare(b.nama, 'id', { numeric: true }));

  // 1. Resolve effective jadwal for every (kelas_id, hari, jam)
  const effectiveRowsByKey = new Map<string, JadwalRow>();

  // Helper: pick best row for (kelas_id, hari, jam) <= asOfDate
  const rowsByKelas = new Map<number, JadwalRow[]>();
  for (const r of allJadwal) {
    if (r.berlaku_mulai > asOfDate) continue;
    const list = rowsByKelas.get(r.kelas_id) || [];
    list.push(r);
    rowsByKelas.set(r.kelas_id, list);
  }

  let detectedMaxJam = 6;
  const activeKelas = [...regulerClasses, ...p2atqClasses];
  for (const k of activeKelas) {
    const candidates = rowsByKelas.get(k.id) || [];
    for (const hari of includeDays) {
      // Find all jam values present for this kelas & (hari or -1)
      const jamSet = new Set<number>();
      for (const r of candidates) {
        if (r.hari === hari || r.hari === -1) jamSet.add(r.jam);
      }
      for (const jam of jamSet) {
        let best: JadwalRow | null = null;
        for (const r of candidates) {
          if (r.jam !== jam) continue;
          if (r.hari !== hari && r.hari !== -1) continue;
          if (!best) {
            best = r;
            continue;
          }
          // Prefer exact day over -1, then newest berlaku_mulai, then highest id
          const rSpec = r.hari === hari ? 1 : 0;
          const bSpec = best.hari === hari ? 1 : 0;
          if (rSpec !== bSpec) {
            if (rSpec > bSpec) best = r;
            continue;
          }
          if (r.berlaku_mulai !== best.berlaku_mulai) {
            if (r.berlaku_mulai > best.berlaku_mulai) best = r;
            continue;
          }
          if (r.id > best.id) best = r;
        }
        if (best) {
          effectiveRowsByKey.set(`${hari}|${jam}|${k.id}`, best);
          if (jam > detectedMaxJam) detectedMaxJam = jam;
        }
      }
    }
  }

  // 2. Resolve effective slot P2ATQ for reguler classes
  const p2atqSlotByKey = new Map<string, SlotP2atqRow>();
  for (const k of regulerClasses) {
    for (const hari of includeDays) {
      const matching = slotP2atq.filter(
        (sp) => sp.kelas_id === k.id && (sp.hari === hari || sp.hari === -1) && sp.berlaku_mulai <= asOfDate
      );
      if (matching.length === 0) continue;
      // Prefer specific hari if any exist
      const hasSpecific = matching.some((sp) => sp.hari === hari);
      const filtered = hasSpecific
        ? matching.filter((sp) => sp.hari === hari)
        : matching.filter((sp) => sp.hari === -1);
      // Pick latest berlaku_mulai group
      const latestDate = filtered.reduce(
        (mx, sp) => (sp.berlaku_mulai > mx ? sp.berlaku_mulai : mx),
        ''
      );
      const latestRows = filtered.filter((sp) => sp.berlaku_mulai === latestDate);
      for (const sp of latestRows) {
        for (let jam = sp.jam_awal; jam <= sp.jam_akhir; jam++) {
          p2atqSlotByKey.set(`${hari}|${jam}|${k.id}`, sp);
          if (jam > detectedMaxJam) detectedMaxJam = jam;
        }
      }
    }
  }

  const maxJam = maxJamOverride && maxJamOverride >= 4 ? maxJamOverride : Math.min(12, Math.max(8, detectedMaxJam));

  // 3. Collect P2ATQ group teachers active at each (hari, jam)
  const p2atqTeachersAt = new Map<string, Array<{ id: number; kode: string; nama: string }>>();
  for (const hari of includeDays) {
    for (let jam = 1; jam <= maxJam; jam++) {
      const seen = new Set<number>();
      const list: Array<{ id: number; kode: string; nama: string }> = [];
      for (const pk of p2atqClasses) {
        const row = effectiveRowsByKey.get(`${hari}|${jam}|${pk.id}`);
        if (!row) continue;
        if (seen.has(row.guru_id)) continue;
        seen.add(row.guru_id);
        const g = guruById.get(row.guru_id);
        list.push({
          id: row.guru_id,
          kode: g?.kode || row.guru_kode || '',
          nama: g?.nama || row.guru_nama || `Guru ${row.guru_id}`,
        });
      }
      list.sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
      p2atqTeachersAt.set(`${hari}|${jam}`, list);
    }
  }

  // 4. Detect teacher conflicts across ALL effective schedules (reguler + P2ATQ)
  const slotAssignments = new Map<string, Array<{ kelas_nama: string; isP2atq: boolean }>>();
  for (const [key, row] of effectiveRowsByKey.entries()) {
    const [hariStr, jamStr] = key.split('|');
    const hari = Number(hariStr);
    const jam = Number(jamStr);
    if (jam > maxJam) continue;
    const k = kelasById.get(row.kelas_id);
    if (!k || !k.aktif) continue;
    const cKey = `${hari}|${jam}|${row.guru_id}`;
    const list = slotAssignments.get(cKey) || [];
    list.push({ kelas_nama: k.nama, isP2atq: k.jenis === 'P2ATQ' });
    slotAssignments.set(cKey, list);
  }

  const conflicts: JadwalConflict[] = [];
  const conflictByKey = new Map<string, JadwalConflict>();
  for (const [cKey, list] of slotAssignments.entries()) {
    if (list.length <= 1) continue;
    const [hariStr, jamStr, guruIdStr] = cKey.split('|');
    const guruId = Number(guruIdStr);
    const g = guruById.get(guruId);
    const conflict: JadwalConflict = {
      key: cKey,
      hari: Number(hariStr),
      jam: Number(jamStr),
      guru_id: guruId,
      guru_nama: g?.nama || `Guru #${guruId}`,
      guru_kode: g?.kode || '',
      kelasNames: list.map((x) => x.kelas_nama),
      hasP2atq: list.some((x) => x.isP2atq),
    };
    conflicts.push(conflict);
    conflictByKey.set(cKey, conflict);
  }
  conflicts.sort((a, b) => {
    const da = includeDays.indexOf(a.hari);
    const db = includeDays.indexOf(b.hari);
    if (da !== db) return da - db;
    if (a.jam !== b.jam) return a.jam - b.jam;
    return a.guru_nama.localeCompare(b.guru_nama, 'id');
  });

  // 5. Assign compact KG (A, B, C...) for individual teachers & auto-grouped P2ATQ teacher combos
  const singleGuruKeys = new Set<number>();
  const p2atqGroupKeyToMembers = new Map<string, Array<{ id: number; kode: string; nama: string }>>();
  const mapelSet = new Set<string>();

  for (const hari of includeDays) {
    for (let jam = 1; jam <= maxJam; jam++) {
      for (const k of regulerClasses) {
        const cellKey = `${hari}|${jam}|${k.id}`;
        const row = effectiveRowsByKey.get(cellKey);
        const sp = p2atqSlotByKey.get(cellKey);
        if (row) {
          singleGuruKeys.add(row.guru_id);
          const m = row.mapel.trim() || '-';
          if (m !== '-') mapelSet.add(m);
        } else if (sp) {
          mapelSet.add('P2ATQ');
          const pTeachers = p2atqTeachersAt.get(`${hari}|${jam}`) || [];
          if (pTeachers.length === 1) {
            singleGuruKeys.add(pTeachers[0].id);
          } else if (pTeachers.length > 1) {
            const groupKey = pTeachers.map((t) => t.id).sort((a, b) => a - b).join(',');
            if (!p2atqGroupKeyToMembers.has(groupKey)) {
              p2atqGroupKeyToMembers.set(groupKey, pTeachers);
            }
          }
        }
      }
    }
  }

  const guruLegend: GuruLegendEntry[] = [];
  const kgByGuruId = new Map<number, GuruLegendEntry>();
  const kgByGroupKey = new Map<string, GuruLegendEntry>();

  const sortedGuruIds = Array.from(singleGuruKeys).sort((a, b) => {
    const ga = guruById.get(a);
    const gb = guruById.get(b);
    return (ga?.kode || '').localeCompare(gb?.kode || '', 'id', { numeric: true });
  });

  sortedGuruIds.forEach((gid) => {
    const g = guruById.get(gid);
    const idx = guruLegend.length;
    const color = resolveGuruColors(g, idx);
    const entry: GuruLegendEntry = {
      kg: indexToAlphaCode(idx),
      label: g?.nama || `Guru ${gid}`,
      isGroup: false,
      guruIds: [gid],
      bgHex: color.bg,
      textHex: color.text,
    };
    guruLegend.push(entry);
    kgByGuruId.set(gid, entry);
  });

  const sortedGroupEntries = Array.from(p2atqGroupKeyToMembers.entries()).sort((a, b) =>
    a[1]
      .map((t) => t.nama)
      .join(' | ')
      .localeCompare(b[1].map((t) => t.nama).join(' | '), 'id')
  );
  sortedGroupEntries.forEach(([groupKey, members]) => {
    const idx = guruLegend.length;
    const color = getGuruColor(idx);
    const entry: GuruLegendEntry = {
      kg: indexToAlphaCode(idx),
      label: members.map((m) => m.nama).join(' | '),
      isGroup: true,
      guruIds: members.map((m) => m.id),
      bgHex: color.bg,
      textHex: color.text,
    };
    guruLegend.push(entry);
    kgByGroupKey.set(groupKey, entry);
  });

  // 6. Assign compact KP (1, 2, 3...) for mapel
  const sortedMapels = Array.from(mapelSet).sort((a, b) => {
    if (a.toUpperCase() === 'P2ATQ') return 1;
    if (b.toUpperCase() === 'P2ATQ') return -1;
    return a.localeCompare(b, 'id');
  });
  const mapelLegend: MapelLegendEntry[] = [];
  const kpByMapel = new Map<string, MapelLegendEntry>();
  sortedMapels.forEach((m, idx) => {
    const color = getMapelColor(idx);
    const entry: MapelLegendEntry = {
      kp: String(idx + 1),
      mapel: m,
      bgHex: m.toUpperCase() === 'P2ATQ' ? '#ccfbf1' : color.bg,
      textHex: m.toUpperCase() === 'P2ATQ' ? '#115e59' : color.text,
    };
    mapelLegend.push(entry);
    kpByMapel.set(m, entry);
  });

  // 7. Build cell lookup map for reguler classes
  const cells = new Map<string, MatrixCell>();
  let totalFilledSlots = 0;
  let totalP2atqSlots = 0;

  for (const hari of includeDays) {
    for (let jam = 1; jam <= maxJam; jam++) {
      for (const k of regulerClasses) {
        const cellKey = `${hari}|${jam}|${k.id}`;
        const row = effectiveRowsByKey.get(cellKey);
        const sp = p2atqSlotByKey.get(cellKey);

        if (row) {
          const g = guruById.get(row.guru_id);
          const gEntry = kgByGuruId.get(row.guru_id);
          const mapelName = row.mapel.trim() || '-';
          const mEntry = kpByMapel.get(mapelName);
          const conflict = conflictByKey.get(`${hari}|${jam}|${row.guru_id}`);
          totalFilledSlots += 1;
          cells.set(cellKey, {
            kelas_id: k.id,
            kelas_nama: k.nama,
            hari,
            jam,
            kind: 'jadwal',
            jadwal_id: row.id,
            mapel: mapelName,
            guru_id: row.guru_id,
            guru_nama: g?.nama || row.guru_nama || '',
            guru_kode: g?.kode || row.guru_kode || '',
            kg: gEntry?.kg || '?',
            kp: mEntry?.kp || '—',
            bgHex: gEntry?.bgHex || '#e2e8f0',
            textHex: gEntry?.textHex || '#0f172a',
            kpBgHex: mEntry?.bgHex || '#f8fafc',
            kpTextHex: mEntry?.textHex || '#334155',
            berlaku_mulai: row.berlaku_mulai,
            hasConflict: Boolean(conflict),
            conflictDetail: conflict
              ? `Bentrok di ${conflict.kelasNames.join(', ')}`
              : undefined,
          });
        } else if (sp) {
          const pTeachers = p2atqTeachersAt.get(`${hari}|${jam}`) || [];
          let gEntry: GuruLegendEntry | undefined;
          if (pTeachers.length === 1) {
            gEntry = kgByGuruId.get(pTeachers[0].id);
          } else if (pTeachers.length > 1) {
            const gKey = pTeachers.map((t) => t.id).sort((a, b) => a - b).join(',');
            gEntry = kgByGroupKey.get(gKey);
          }
          const mEntry = kpByMapel.get('P2ATQ');
          totalP2atqSlots += 1;
          cells.set(cellKey, {
            kelas_id: k.id,
            kelas_nama: k.nama,
            hari,
            jam,
            kind: 'p2atq',
            mapel: 'P2ATQ',
            kg: gEntry?.kg || 'P2',
            kp: mEntry?.kp || 'P2',
            bgHex: gEntry?.bgHex || '#ccfbf1',
            textHex: gEntry?.textHex || '#115e59',
            kpBgHex: mEntry?.bgHex || '#ccfbf1',
            kpTextHex: mEntry?.textHex || '#115e59',
            p2atqTeachers: pTeachers,
            p2atqKeterangan: sp.keterangan,
            hasConflict: false,
          });
        } else {
          cells.set(cellKey, {
            kelas_id: k.id,
            kelas_nama: k.nama,
            hari,
            jam,
            kind: 'empty',
            mapel: '',
            kg: '',
            kp: '',
            bgHex: '#FFFFFF',
            textHex: '#94a3b8',
            kpBgHex: '#FFFFFF',
            kpTextHex: '#94a3b8',
            hasConflict: false,
          });
        }
      }
    }
  }

  // 8. Summarize effective piket per day
  const piketByDay: PiketDaySummary[] = includeDays.map((hari) => {
    const active = piketList.filter((pk) => pk.hari === hari && pk.berlaku_mulai <= asOfDate);
    // For each guru, keep rows from their latest berlaku_mulai
    const byGuru = new Map<number, PiketRow[]>();
    for (const pk of active) {
      const list = byGuru.get(pk.guru_id) || [];
      list.push(pk);
      byGuru.set(pk.guru_id, list);
    }
    const items: Array<{ guru_nama: string; ranges: string }> = [];
    for (const [gid, rows] of byGuru.entries()) {
      const latest = rows.reduce((mx, r) => (r.berlaku_mulai > mx ? r.berlaku_mulai : mx), '');
      const latestRows = rows.filter((r) => r.berlaku_mulai === latest);
      const jams: number[] = [];
      for (const r of latestRows) {
        for (let j = r.jam_awal; j <= r.jam_akhir; j++) jams.push(j);
      }
      const g = guruById.get(gid);
      if (g && !g.aktif) continue;
      items.push({
        guru_nama: g?.nama || rows[0].guru_nama || `Guru ${gid}`,
        ranges: formatJamRanges(jams),
      });
    }
    items.sort((a, b) => a.guru_nama.localeCompare(b.guru_nama, 'id'));
    return {
      hari,
      items,
      displayText:
        items.length > 0
          ? items.map((it) => `${it.guru_nama} (${it.ranges})`).join(' · ')
          : '—',
    };
  });

  return {
    regulerClasses,
    p2atqClasses,
    maxJam,
    asOfDate,
    cells,
    guruLegend,
    mapelLegend,
    conflicts,
    piketByDay,
    effectiveRowsByKey,
    totalFilledSlots,
    totalP2atqSlots,
  };
}

async function loadLogoAsDataUrlSafe(url: string): Promise<string | null> {
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('data:image/')) return trimmed;
  if (!/^https?:\/\//i.test(trimmed)) return null;
  return new Promise((resolve) => {
    const img = new Image();
    let doneFlag = false;
    const finish = (v: string | null) => {
      if (doneFlag) return;
      doneFlag = true;
      window.clearTimeout(timer);
      resolve(v);
    };
    const timer = window.setTimeout(() => finish(null), 3000);
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        const scale = Math.min(1, 220 / Math.max(img.naturalWidth || 100, img.naturalHeight || 100));
        c.width = Math.max(1, Math.round((img.naturalWidth || 100) * scale));
        c.height = Math.max(1, Math.round((img.naturalHeight || 100) * scale));
        const ctx = c.getContext('2d');
        if (!ctx) return finish(null);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        finish(c.toDataURL('image/png'));
      } catch {
        finish(null);
      }
    };
    img.onerror = () => finish(null);
    img.src = trimmed;
  });
}

/**
 * Ekspor PDF 1 halaman A4 Portrait bergaya Jadwal_SMP.pdf:
 * Kiri = Matriks Hari × Jam × Kelas (KG | KP) berwarna per guru
 * Kanan = Kode Guru (auto-gabung P2ATQ), Kode Pelajaran, Jadwal Piket, Jam Pelajaran
 */
export async function exportJadwalMatrixPdf(params: {
  matrix: EffectiveScheduleMatrix;
  schoolProfile?: SchoolProfile;
  meta: JadwalPrintMeta;
  printDate: string;
  includeDays?: number[];
}): Promise<void> {
  const {
    matrix,
    schoolProfile,
    meta,
    printDate,
    includeDays = [...SCHOOL_DAYS],
  } = params;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  const pageH = 297;
  const marginX = 7;
  const usableW = pageW - marginX * 2; // 196 mm

  // ========================
  // KOP SEKOLAH
  // ========================
  let y = 7;
  const logoDataUrl = schoolProfile?.logo_url
    ? await loadLogoAsDataUrlSafe(schoolProfile.logo_url)
    : null;
  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, 'PNG', marginX + 2, y, 15, 15, undefined, 'FAST');
    } catch {
      // skip logo
    }
  }

  const centerX = pageW / 2;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text((meta.judul.trim() || 'JADWAL PELAJARAN').toUpperCase(), centerX, y + 4, {
    align: 'center',
  });

  if (schoolProfile?.nama_sekolah?.trim()) {
    doc.setFontSize(11);
    doc.setTextColor(15, 118, 110);
    doc.text(schoolProfile.nama_sekolah.trim().toUpperCase(), centerX, y + 8.6, {
      align: 'center',
    });
  }

  const subParts = [
    schoolProfile?.tahun_ajaran?.trim() ? `Tahun Ajaran ${schoolProfile.tahun_ajaran.trim()}` : '',
    `Berlaku per ${formatTanggalTanpaHariIndo(matrix.asOfDate)}`,
  ].filter(Boolean);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(71, 85, 105);
  doc.text(subParts.join(' · '), centerX, y + 12.6, { align: 'center' });

  if (schoolProfile?.alamat?.trim()) {
    doc.setFontSize(6.2);
    doc.text(schoolProfile.alamat.trim(), centerX, y + 15.8, { align: 'center', maxWidth: usableW - 38 });
  }

  const kopBottom = y + 18.2;
  doc.setDrawColor(15, 118, 110);
  doc.setLineWidth(0.6);
  doc.line(marginX, kopBottom, pageW - marginX, kopBottom);
  y = kopBottom + 3.2;

  // Layout 2 kolom: Kiri (Matriks), Kanan (Legenda Kode Guru, Kode Mapel, Piket, Jam)
  const gap = 3.2;
  const leftW = 109;
  const rightX = marginX + leftW + gap;
  const rightW = usableW - leftW - gap; // 83.8 mm

  const classes = matrix.regulerClasses;
  const numCls = Math.max(1, classes.length);
  const hariW = 12;
  const jamW = 7;
  const clsPairW = (leftW - hariW - jamW) / numCls;
  const kgW = clsPairW * 0.5;
  const kpW = clsPairW * 0.5;

  // Header 2 baris: [HARI, JAM, ...nama kelas colSpan 2] & [...KG, KP]
  const headRow1: Array<string | { content: string; colSpan?: number; rowSpan?: number }> = [
    { content: 'HARI', rowSpan: 2 },
    { content: 'JAM', rowSpan: 2 },
    ...classes.map((c) => ({ content: c.nama, colSpan: 2 })),
  ];
  const headRow2: string[] = [];
  classes.forEach(() => {
    headRow2.push('KG', 'KP');
  });

  // Body rows
  const totalRows = includeDays.length * matrix.maxJam;
  const footerReserve = meta.catatan.trim() ? 38 : 30;
  const availMatrixH = pageH - y - footerReserve;
  const approxRowH = availMatrixH / (totalRows + 2);
  const matFontSize = approxRowH < 3.4 ? 5.1 : approxRowH < 4.1 ? 5.6 : 6.2;
  const matPadV = Math.max(0.35, Math.min(1.05, (approxRowH - 2.3) / 2));

  type CellDef =
    | string
    | {
        content: string;
        rowSpan?: number;
        styles?: Partial<Styles>;
      };

  const bodyRows: CellDef[][] = [];
  const cellMetaLookup = new Map<string, MatrixCell>();

  includeDays.forEach((hari) => {
    for (let jam = 1; jam <= matrix.maxJam; jam++) {
      const rIdx = bodyRows.length;
      const row: CellDef[] = [];
      if (jam === 1) {
        row.push({
          content: HARI_NAMES[hari].toUpperCase(),
          rowSpan: matrix.maxJam,
          styles: {
            fontStyle: 'bold',
            fillColor: [241, 245, 249],
            textColor: [15, 23, 42],
            fontSize: Math.max(4.8, matFontSize - 0.3),
            halign: 'center',
            valign: 'middle',
          },
        });
      }
      row.push({
        content: String(jam),
        styles: {
          fillColor: [248, 250, 252],
          textColor: [51, 65, 85],
          fontStyle: 'bold',
          halign: 'center',
        },
      });
      classes.forEach((k, cIdx) => {
        const cell = matrix.cells.get(`${hari}|${jam}|${k.id}`);
        if (cell) {
          cellMetaLookup.set(`${rIdx}|${cIdx}`, cell);
          const bg = hexToRgb(cell.bgHex);
          const fg = hexToRgb(cell.textHex);
          const kbg = hexToRgb(cell.kpBgHex);
          const kfg = hexToRgb(cell.kpTextHex);
          row.push({
            content: cell.kg,
            styles: {
              fillColor: cell.hasConflict ? [254, 202, 202] : bg,
              textColor: cell.hasConflict ? [153, 27, 27] : fg,
              fontStyle: 'bold',
              halign: 'center',
              lineColor: cell.hasConflict ? [220, 38, 38] : [203, 213, 225],
              lineWidth: cell.hasConflict ? 0.35 : 0.14,
            },
          });
          row.push({
            content: cell.kp,
            styles: {
              fillColor: cell.hasConflict ? [254, 226, 226] : kbg,
              textColor: cell.hasConflict ? [153, 27, 27] : kfg,
              halign: 'center',
              lineColor: cell.hasConflict ? [220, 38, 38] : [203, 213, 225],
              lineWidth: cell.hasConflict ? 0.35 : 0.14,
            },
          });
        } else {
          row.push('', '');
        }
      });
      bodyRows.push(row);
    }
  });

  const colStyles: { [key: string]: Partial<Styles> } = {
    0: { cellWidth: hariW, halign: 'center' },
    1: { cellWidth: jamW, halign: 'center' },
  };
  for (let i = 0; i < numCls; i++) {
    colStyles[2 + i * 2] = { cellWidth: kgW, halign: 'center' };
    colStyles[2 + i * 2 + 1] = { cellWidth: kpW, halign: 'center' };
  }

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: pageW - marginX - leftW },
    tableWidth: leftW,
    head: [headRow1, headRow2],
    body: bodyRows,
    styles: {
      fontSize: matFontSize,
      cellPadding: { top: matPadV, bottom: matPadV, left: 0.3, right: 0.3 },
      lineColor: [148, 163, 184],
      lineWidth: 0.14,
      valign: 'middle',
      halign: 'center',
      overflow: 'hidden',
    },
    headStyles: {
      fillColor: [15, 118, 110],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: Math.max(4.6, matFontSize - 0.4),
      cellPadding: { top: 0.85, bottom: 0.85, left: 0.25, right: 0.25 },
      lineColor: [13, 94, 88],
      lineWidth: 0.16,
    },
    columnStyles: colStyles,
    didDrawCell: (data) => {
      // Thick divider line between days
      if (data.section === 'body' && data.row.index > 0 && data.row.index % matrix.maxJam === 0) {
        doc.setDrawColor(15, 23, 42);
        doc.setLineWidth(0.35);
        doc.line(data.cell.x, data.cell.y, data.cell.x + data.cell.width, data.cell.y);
      }
    },
  });

  const leftFinalY =
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 180;

  // ========================
  // KOLOM KANAN: KODE GURU, KODE PELAJARAN, PIKET, JAM
  // ========================
  let ry = y;
  const gFont = matrix.guruLegend.length > 26 ? 4.8 : 5.4;

  autoTable(doc, {
    startY: ry,
    margin: { left: rightX, right: marginX },
    tableWidth: rightW,
    head: [[{ content: 'KODE GURU', colSpan: 2 }]],
    body: matrix.guruLegend.map((g) => [
      {
        content: g.kg,
        styles: {
          fillColor: hexToRgb(g.bgHex),
          textColor: hexToRgb(g.textHex),
          fontStyle: 'bold',
          halign: 'center',
        },
      },
      {
        content: g.label,
        styles: {
          fillColor: g.isGroup ? [240, 253, 250] : [255, 255, 255],
          textColor: [15, 23, 42],
          halign: 'left',
          fontSize: g.isGroup ? Math.max(4.2, gFont - 0.5) : gFont,
        },
      },
    ]),
    styles: {
      fontSize: gFont,
      cellPadding: { top: 0.65, bottom: 0.65, left: 0.9, right: 0.9 },
      lineColor: [203, 213, 225],
      lineWidth: 0.14,
      valign: 'middle',
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 6.0,
      halign: 'center',
      cellPadding: 0.85,
    },
    columnStyles: {
      0: { cellWidth: 8.5 },
      1: { cellWidth: rightW - 8.5 },
    },
  });
  ry = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? ry) + 2.8;

  // Kode Pelajaran
  const mFont = matrix.mapelLegend.length > 18 ? 4.8 : 5.4;
  autoTable(doc, {
    startY: ry,
    margin: { left: rightX, right: marginX },
    tableWidth: rightW,
    head: [[{ content: 'KODE PELAJARAN', colSpan: 2 }]],
    body: matrix.mapelLegend.map((m) => [
      {
        content: m.kp,
        styles: {
          fillColor: hexToRgb(m.bgHex),
          textColor: hexToRgb(m.textHex),
          fontStyle: 'bold',
          halign: 'center',
        },
      },
      {
        content: m.mapel,
        styles: { halign: 'left', textColor: [15, 23, 42] },
      },
    ]),
    styles: {
      fontSize: mFont,
      cellPadding: { top: 0.6, bottom: 0.6, left: 0.9, right: 0.9 },
      lineColor: [203, 213, 225],
      lineWidth: 0.14,
      valign: 'middle',
    },
    headStyles: {
      fillColor: [15, 118, 110],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 6.0,
      halign: 'center',
      cellPadding: 0.85,
    },
    columnStyles: {
      0: { cellWidth: 8.5 },
      1: { cellWidth: rightW - 8.5 },
    },
  });
  ry = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? ry) + 2.8;

  // Jadwal Guru Piket
  if (ry < pageH - 58) {
    autoTable(doc, {
      startY: ry,
      margin: { left: rightX, right: marginX },
      tableWidth: rightW,
      head: [[{ content: 'JADWAL GURU PIKET', colSpan: 2 }]],
      body: matrix.piketByDay.map((p) => [
        { content: HARI_NAMES[p.hari], styles: { fontStyle: 'bold', halign: 'center', fillColor: [248, 250, 252] } },
        { content: p.displayText, styles: { halign: 'left' } },
      ]),
      styles: {
        fontSize: 4.9,
        cellPadding: { top: 0.6, bottom: 0.6, left: 0.9, right: 0.9 },
        lineColor: [203, 213, 225],
        lineWidth: 0.14,
        valign: 'middle',
        overflow: 'linebreak',
      },
      headStyles: {
        fillColor: [71, 85, 105],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 5.8,
        halign: 'center',
        cellPadding: 0.8,
      },
      columnStyles: {
        0: { cellWidth: 14 },
        1: { cellWidth: rightW - 14 },
      },
    });
    ry = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? ry) + 2.8;
  }

  // Tabel Jam Pelajaran
  const shownJam = meta.jamList.slice(0, matrix.maxJam);
  if (shownJam.length > 0 && ry < pageH - 42) {
    autoTable(doc, {
      startY: ry,
      margin: { left: rightX, right: marginX },
      tableWidth: rightW,
      head: [['JAM', 'SENIN–SABTU', 'AHAD']],
      body: shownJam.map((jr) => [jr.jam, jr.seninSabtu, jr.ahad]),
      styles: {
        fontSize: 4.9,
        cellPadding: { top: 0.52, bottom: 0.52, left: 0.6, right: 0.6 },
        lineColor: [203, 213, 225],
        lineWidth: 0.14,
        halign: 'center',
        valign: 'middle',
      },
      headStyles: {
        fillColor: [15, 118, 110],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 5.3,
        cellPadding: 0.7,
      },
      columnStyles: {
        0: { cellWidth: 10, fontStyle: 'bold' },
        1: { cellWidth: (rightW - 10) / 2 },
        2: { cellWidth: (rightW - 10) / 2 },
      },
    });
    ry = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? ry) + 2;
  }

  // ========================
  // FOOTER: CATATAN & TTD KEPALA SEKOLAH
  // ========================
  const footY = Math.min(pageH - 25, Math.max(leftFinalY + 4.5, ry + 3));

  if (meta.catatan.trim()) {
    const lines = meta.catatan
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 6);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.2);
    doc.setTextColor(51, 65, 85);
    doc.text('Catatan:', marginX, footY);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.7);
    lines.forEach((line, i) => {
      doc.text(line, marginX, footY + 3.2 + i * 2.8, { maxWidth: 118 });
    });
  } else {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.7);
    doc.setTextColor(100, 116, 139);
    const conflictNote =
      matrix.conflicts.length > 0
        ? `Peringatan: terdeteksi ${matrix.conflicts.length} bentrok guru (ditandai merah pada tabel).`
        : 'Status verifikasi: 0 bentrok guru antar kelas pada jadwal ini.';
    doc.text(conflictNote, marginX, footY + 3);
    if (matrix.p2atqClasses.length > 0) {
      doc.text(
        'Catatan: Kode guru gabungan P2ATQ merangkum guru P2ATQ aktif pada hari & jam yang sama.',
        marginX,
        footY + 6.2
      );
    }
  }

  const sigCenterX = pageW - marginX - 30;
  const kotaTtd = schoolProfile?.kota?.trim() || '';
  const tanggalTtd = formatTanggalTanpaHariIndo(printDate);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.9);
  doc.setTextColor(30, 41, 59);
  doc.text(kotaTtd ? `${kotaTtd}, ${tanggalTtd}` : tanggalTtd, sigCenterX, footY + 1, {
    align: 'center',
  });
  doc.text('Kepala Sekolah,', sigCenterX, footY + 4.4, { align: 'center' });

  const kepsek = schoolProfile?.kepala_sekolah?.trim() || '';
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  if (kepsek) {
    doc.text(kepsek, sigCenterX, footY + 17.5, { align: 'center', maxWidth: 62 });
    const nw = Math.min(58, Math.max(32, doc.getTextWidth(kepsek)));
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.25);
    doc.line(sigCenterX - nw / 2, footY + 18.4, sigCenterX + nw / 2, footY + 18.4);
  } else {
    doc.setFont('helvetica', 'normal');
    doc.text('( .............................. )', sigCenterX, footY + 17.5, { align: 'center' });
  }

  while (doc.getNumberOfPages() > 1) {
    doc.deletePage(doc.getNumberOfPages());
  }
  doc.save(`jadwal-pelajaran_${matrix.asOfDate}.pdf`);
}

/**
 * Ekspor PDF siap cetak per kelas (1 halaman A4 Landscape per kelas)
 * TANPA kode guru (KG) & TANPA kode mapel (KP): langsung menampilkan
 * nama mata pelajaran tebal & nama lengkap guru, berwarna per guru.
 */
export async function exportJadwalPerKelasPdf(params: {
  matrix: EffectiveScheduleMatrix;
  schoolProfile?: SchoolProfile;
  meta: JadwalPrintMeta;
  printDate: string;
  includeDays?: number[];
}): Promise<void> {
  const {
    matrix,
    schoolProfile,
    meta,
    printDate,
    includeDays = [...SCHOOL_DAYS],
  } = params;

  const classes = matrix.regulerClasses;
  if (classes.length === 0) {
    throw new Error('Belum ada kelas reguler aktif untuk dicetak.');
  }

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageW = 297;
  const pageH = 210;
  const marginX = 10;
  const usableW = pageW - marginX * 2; // 277 mm

  const logoDataUrl = schoolProfile?.logo_url
    ? await loadLogoAsDataUrlSafe(schoolProfile.logo_url)
    : null;

  // Lookup jam pelajaran
  const jamMap = new Map<number, { seninSabtu: string; ahad: string }>();
  for (const jr of meta.jamList) {
    const num = Number(jr.jam);
    if (Number.isFinite(num)) {
      jamMap.set(num, {
        seninSabtu: jr.seninSabtu.trim(),
        ahad: jr.ahad.trim(),
      });
    }
  }

  let sameTimeAllDays = true;
  for (let j = 1; j <= matrix.maxJam; j++) {
    const row = jamMap.get(j);
    if (row && row.seninSabtu && row.ahad && row.seninSabtu !== row.ahad) {
      sameTimeAllDays = false;
      break;
    }
  }

  const jamColW = 10;
  const pukulSingleW = 23;
  const pukulDualW = 21;
  const fixedW = sameTimeAllDays ? jamColW + pukulSingleW : jamColW + pukulDualW * 2;
  const dayColW = (usableW - fixedW) / includeDays.length;

  const totalPages = classes.length;
  const kotaTtd = schoolProfile?.kota?.trim() || '';
  const tanggalTtd = formatTanggalTanpaHariIndo(printDate);
  const kepsek = schoolProfile?.kepala_sekolah?.trim() || '';

  classes.forEach((kelasObj, pageIdx) => {
    if (pageIdx > 0) {
      doc.addPage('a4', 'landscape');
    }

    // ========================
    // KOP SEKOLAH
    // ========================
    let y = 9;
    if (logoDataUrl) {
      try {
        doc.addImage(logoDataUrl, 'PNG', marginX + 1, y, 16, 16, undefined, 'FAST');
      } catch {
        // skip logo
      }
    }

    const centerX = pageW / 2;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text((meta.judul.trim() || 'JADWAL PELAJARAN').toUpperCase(), centerX, y + 4.5, {
      align: 'center',
    });

    if (schoolProfile?.nama_sekolah?.trim()) {
      doc.setFontSize(13);
      doc.setTextColor(15, 118, 110);
      doc.text(schoolProfile.nama_sekolah.trim().toUpperCase(), centerX, y + 10, {
        align: 'center',
      });
    }

    const subParts = [
      schoolProfile?.tahun_ajaran?.trim() ? `Tahun Ajaran ${schoolProfile.tahun_ajaran.trim()}` : '',
      `Berlaku per ${formatTanggalTanpaHariIndo(matrix.asOfDate)}`,
    ].filter(Boolean);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(subParts.join('  ·  '), centerX, y + 14.3, { align: 'center' });

    if (schoolProfile?.alamat?.trim()) {
      doc.setFontSize(6.8);
      doc.text(schoolProfile.alamat.trim(), centerX, y + 17.8, {
        align: 'center',
        maxWidth: usableW - 44,
      });
    }

    y += 20;
    doc.setDrawColor(15, 118, 110);
    doc.setLineWidth(0.7);
    doc.line(marginX, y, pageW - marginX, y);
    y += 3.5;

    // ========================
    // BANNER NAMA KELAS BESAR
    // ========================
    const bannerH = 11;
    doc.setFillColor(15, 118, 110);
    doc.roundedRect(marginX, y, usableW, bannerH, 2, 2, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13.5);
    doc.setTextColor(255, 255, 255);
    doc.text(`KELAS ${kelasObj.nama.toUpperCase()}`, centerX, y + 7.2, { align: 'center' });
    y += bannerH + 3.5;

    // Hitung tinggi baris dinamis agar pas memenuhi halaman (menyisakan ruang footer ~31mm)
    const tableHeadH = 9.5;
    const footerReserve = 32;
    const availTableH = pageH - y - footerReserve - tableHeadH;
    const rowH = Math.max(12.5, Math.min(18.5, availTableH / Math.max(1, matrix.maxJam)));

    // Header & Body Data
    const headRow = sameTimeAllDays
      ? ['Jam', 'Pukul', ...includeDays.map((d) => HARI_NAMES[d].toUpperCase())]
      : [
          'Jam',
          'Sen–Sab',
          'Ahad',
          ...includeDays.map((d) => HARI_NAMES[d].toUpperCase()),
        ];

    const bodyRows: string[][] = [];
    for (let jam = 1; jam <= matrix.maxJam; jam++) {
      const timeInfo = jamMap.get(jam);
      const timeCols = sameTimeAllDays
        ? [timeInfo?.seninSabtu || timeInfo?.ahad || '—']
        : [timeInfo?.seninSabtu || '—', timeInfo?.ahad || '—'];
      bodyRows.push([String(jam), ...timeCols, ...includeDays.map(() => '')]);
    }

    const dayColStartIdx = sameTimeAllDays ? 2 : 3;
    const colStyles: { [key: string]: Partial<Styles> } = {
      0: { cellWidth: jamColW, halign: 'center', fontStyle: 'bold', fontSize: 9.5 },
    };
    if (sameTimeAllDays) {
      colStyles[1] = { cellWidth: pukulSingleW, halign: 'center', fontSize: 7.5 };
    } else {
      colStyles[1] = { cellWidth: pukulDualW, halign: 'center', fontSize: 7.2 };
      colStyles[2] = { cellWidth: pukulDualW, halign: 'center', fontSize: 7.2 };
    }
    includeDays.forEach((_, i) => {
      colStyles[dayColStartIdx + i] = { cellWidth: dayColW, halign: 'center' };
    });

    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      head: [headRow],
      body: bodyRows,
      theme: 'grid',
      styles: {
        font: 'helvetica',
        valign: 'middle',
        halign: 'center',
        lineColor: [71, 85, 105],
        lineWidth: 0.25,
        textColor: [15, 23, 42],
        cellPadding: 1,
        minCellHeight: rowH,
      },
      headStyles: {
        fillColor: [153, 246, 228],
        textColor: [15, 23, 42],
        fontStyle: 'bold',
        fontSize: 8.2,
        minCellHeight: tableHeadH,
        lineColor: [51, 65, 85],
        lineWidth: 0.3,
      },
      columnStyles: colStyles,
      didParseCell: (data) => {
        if (data.section !== 'body') return;
        const jam = data.row.index + 1;
        if (data.column.index < dayColStartIdx) {
          data.cell.styles.fillColor = jam % 2 === 0 ? [248, 250, 252] : [255, 255, 255];
          if (data.column.index >= 1) {
            data.cell.styles.textColor = [51, 65, 85];
          }
          return;
        }
        const dayIdx = data.column.index - dayColStartIdx;
        const hari = includeDays[dayIdx];
        const cell = matrix.cells.get(`${hari}|${jam}|${kelasObj.id}`);
        if (!cell || cell.kind === 'empty') {
          data.cell.styles.fillColor = [255, 255, 255];
          return;
        }
        if (cell.kind === 'p2atq') {
          data.cell.styles.fillColor = [236, 253, 245];
          return;
        }
        if (cell.hasConflict) {
          data.cell.styles.fillColor = [254, 202, 202];
          return;
        }
        data.cell.styles.fillColor = hexToRgb(cell.bgHex);
      },
      didDrawCell: (data) => {
        if (data.section !== 'body' || data.column.index < dayColStartIdx) return;
        const jam = data.row.index + 1;
        const dayIdx = data.column.index - dayColStartIdx;
        const hari = includeDays[dayIdx];
        const cell = matrix.cells.get(`${hari}|${jam}|${kelasObj.id}`);
        const { x, y: cy, width, height } = data.cell;
        const cx = x + width / 2;

        if (!cell || cell.kind === 'empty') {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(8.5);
          doc.setTextColor(203, 213, 225);
          doc.text('—', cx, cy + height / 2 + 1, { align: 'center' });
          return;
        }

        if (cell.kind === 'p2atq') {
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(10);
          doc.setTextColor(15, 118, 110);
          doc.text('P2ATQ', cx, cy + height / 2 + 1.2, { align: 'center' });
          return;
        }

        const textRgb = cell.hasConflict ? ([127, 29, 29] as [number, number, number]) : hexToRgb(cell.textHex);
        const maxTextW = width - 3;

        // Nama Mapel tebal
        doc.setFont('helvetica', 'bold');
        const mapelFontSize = width >= 38 ? 8.6 : 7.8;
        doc.setFontSize(mapelFontSize);
        doc.setTextColor(textRgb[0], textRgb[1], textRgb[2]);
        const mapelLines = doc.splitTextToSize(cell.mapel || '-', maxTextW).slice(0, 1) as string[];

        // Nama Guru lengkap (tanpa kode guru)
        doc.setFont('helvetica', 'normal');
        const guruFontSize = width >= 38 ? 6.8 : 6.2;
        doc.setFontSize(guruFontSize);
        const guruRaw = (cell.guru_nama || '').trim();
        const guruLines = guruRaw
          ? (doc.splitTextToSize(guruRaw, maxTextW).slice(0, 2) as string[])
          : [];

        const mapelLineH = mapelFontSize * 0.42;
        const guruLineH = guruFontSize * 0.44;
        const gap = guruLines.length > 0 ? 1.5 : 0;
        const totalBlockH = mapelLineH + gap + guruLines.length * guruLineH;
        const startTextY = cy + (height - totalBlockH) / 2 + mapelLineH * 0.78;

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(mapelFontSize);
        doc.setTextColor(textRgb[0], textRgb[1], textRgb[2]);
        doc.text(mapelLines[0] || '-', cx, startTextY, { align: 'center' });

        if (guruLines.length > 0) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(guruFontSize);
          guruLines.forEach((line, li) => {
            doc.text(line, cx, startTextY + gap + mapelLineH * 0.45 + (li + 0.6) * guruLineH, {
              align: 'center',
            });
          });
        }
      },
    });

    const tableEndY =
      (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 120;
    const footY = Math.min(pageH - 25, tableEndY + 5);

    // Catatan kiri (opsional dari Info Cetak)
    if (meta.catatan.trim()) {
      const lines = meta.catatan
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 4);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(51, 65, 85);
      doc.text('Catatan:', marginX, footY);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.6);
      lines.forEach((line, i) => {
        doc.text(line, marginX, footY + 3.8 + i * 3.2, { maxWidth: 185 });
      });
    } else if (!sameTimeAllDays) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.6);
      doc.setTextColor(100, 116, 139);
      doc.text(
        'Keterangan: Kolom "Sen–Sab" berlaku Senin sampai Sabtu; kolom "Ahad" berlaku khusus hari Ahad.',
        marginX,
        footY + 3.5
      );
    }

    // TTD Kepala Sekolah kanan
    const sigCenterX = pageW - marginX - 34;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(30, 41, 59);
    doc.text(kotaTtd ? `${kotaTtd}, ${tanggalTtd}` : tanggalTtd, sigCenterX, footY, {
      align: 'center',
    });
    doc.text('Kepala Sekolah,', sigCenterX, footY + 4, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    if (kepsek) {
      doc.text(kepsek, sigCenterX, footY + 17.5, { align: 'center', maxWidth: 68 });
      const nw = Math.min(62, Math.max(34, doc.getTextWidth(kepsek)));
      doc.setDrawColor(15, 23, 42);
      doc.setLineWidth(0.25);
      doc.line(sigCenterX - nw / 2, footY + 18.5, sigCenterX + nw / 2, footY + 18.5);
    } else {
      doc.setFont('helvetica', 'normal');
      doc.text('( .............................. )', sigCenterX, footY + 17.5, { align: 'center' });
    }

    // Penomoran halaman lembut di tengah bawah
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.6);
    doc.setTextColor(148, 163, 184);
    doc.text(`Kelas ${kelasObj.nama}  ·  Halaman ${pageIdx + 1} dari ${totalPages}`, centerX, pageH - 4.5, {
      align: 'center',
    });
  });

  doc.save(`jadwal-per-kelas_${matrix.asOfDate}.pdf`);
}

