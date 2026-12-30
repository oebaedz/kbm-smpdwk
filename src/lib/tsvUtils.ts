import type { Guru, Kelas } from '../types/kbm.ts';
import { validateLoginIdentifier } from './authUtils.ts';

export function parseTsvMatrix(raw: string): string[][] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.split('\t').map((cell) => cell.trim()))
    .filter((cells) => cells.some((c) => c.length > 0));
}

export function normalizeDateString(input: string): string {
  const s = input.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    const day = dmy[1].padStart(2, '0');
    const month = dmy[2].padStart(2, '0');
    const year = dmy[3];
    return `${year}-${month}-${day}`;
  }
  return s;
}

export function parseHariValue(input: string): number | null {
  const s = input.trim().toLowerCase();
  if (/^[0-6]$/.test(s)) return Number(s);
  if (s === 'ahad' || s === 'minggu' || s === 'sunday') return 0;
  if (s === 'senin' || s === 'monday') return 1;
  if (s === 'selasa' || s === 'tuesday') return 2;
  if (s === 'rabu' || s === 'wednesday') return 3;
  if (s === 'kamis' || s === 'thursday') return 4;
  if (s === 'jumat' || s === "jum'at" || s === 'friday') return 5;
  if (s === 'sabtu' || s === 'saturday') return 6;
  return null;
}

export function parseJadwalHariValue(input: string): number | null {
  const s = input.trim().toLowerCase();
  if (['-1', 'semua', 'semua hari', 'setiap hari', 'tiap hari', 'all', '*'].includes(s)) {
    return -1;
  }
  return parseHariValue(input);
}

export interface ParsedJadwalItem {
  kelas_id: number;
  kelas_nama: string;
  hari: number;
  jam: number;
  mapel: string;
  guru_id: number;
  guru_nama: string;
  berlaku_mulai: string;
}

function normalizeFlexibleText(input: string): string {
  return input.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

export function buildGuruLookupMap(guruList: Guru[]): {
  exact: Map<string, Guru>;
  flex: Map<string, Guru>;
} {
  const exact = new Map<string, Guru>();
  const flex = new Map<string, Guru>();
  for (const g of guruList) {
    exact.set(g.kode.trim().toLowerCase(), g);
    exact.set(g.nama.trim().toLowerCase(), g);
    const kNorm = normalizeFlexibleText(g.kode);
    const nNorm = normalizeFlexibleText(g.nama);
    if (kNorm && !flex.has(kNorm)) flex.set(kNorm, g);
    if (nNorm && !flex.has(nNorm)) flex.set(nNorm, g);
  }
  return { exact, flex };
}

export function findGuruByCodeOrName(
  maps: { exact: Map<string, Guru>; flex: Map<string, Guru> },
  rawInput: string
): Guru | undefined {
  const cleaned = rawInput.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!cleaned) return undefined;
  const direct = maps.exact.get(cleaned);
  if (direct) return direct;
  const norm = normalizeFlexibleText(cleaned);
  return norm ? maps.flex.get(norm) : undefined;
}

export function parseJadwalTsv(
  rawText: string,
  defaultBerlakuMulai: string,
  kelasList: Kelas[],
  guruList: Guru[]
): {
  validRows: ParsedJadwalItem[];
  errors: string[];
  totalLines: number;
} {
  const matrix = parseTsvMatrix(rawText);
  if (matrix.length === 0) {
    return { validRows: [], errors: [], totalLines: 0 };
  }

  const kelasMap = new Map<string, Kelas>();
  for (const k of kelasList) {
    kelasMap.set(k.nama.trim().toLowerCase(), k);
  }

  const guruMaps = buildGuruLookupMap(guruList);

  // Detect header row
  const firstRowLower = matrix[0].map((c) => c.toLowerCase());
  const hasHeader = firstRowLower.some((c) =>
    ['kelas', 'hari', 'jam', 'mapel', 'guru', 'berlaku_mulai', 'berlaku mulai'].includes(c)
  );

  let colIdx = {
    kelas: 0,
    hari: 1,
    jam: 2,
    mapel: 3,
    guru: 4,
    berlaku_mulai: 5,
  };

  let startRow = 0;
  if (hasHeader) {
    startRow = 1;
    const findIdx = (names: string[], fallback: number) => {
      const idx = firstRowLower.findIndex((c) => names.includes(c));
      return idx >= 0 ? idx : fallback;
    };
    colIdx = {
      kelas: findIdx(['kelas', 'class', 'ruang'], 0),
      hari: findIdx(['hari', 'day'], 1),
      jam: findIdx(['jam', 'jam ke', 'period'], 2),
      mapel: findIdx(['mapel', 'mata pelajaran', 'pelajaran', 'subject'], 3),
      guru: findIdx(['guru', 'kode guru', 'nama guru', 'teacher'], 4),
      berlaku_mulai: findIdx(['berlaku_mulai', 'berlaku mulai', 'mulai', 'tanggal'], 5),
    };
  }

  const deduped = new Map<string, ParsedJadwalItem>();
  const errors: string[] = [];

  for (let i = startRow; i < matrix.length; i++) {
    const row = matrix[i];
    const lineNum = i + 1;

    const kelasRaw = row[colIdx.kelas] || '';
    const hariRaw = (row[colIdx.hari] || '').trim();
    const jamRaw = (row[colIdx.jam] || '').trim();
    const mapelRaw = row[colIdx.mapel] || '';
    const guruRaw = row[colIdx.guru] || '';
    const berlakuRaw = row[colIdx.berlaku_mulai] || defaultBerlakuMulai;

    const kelas = kelasMap.get(kelasRaw.toLowerCase());
    if (!kelas) {
      errors.push(`Baris ${lineNum}: kelas "${kelasRaw}" tidak ditemukan di master.`);
      continue;
    }

    let hari: number | null;
    if (!hariRaw && kelas.jenis === 'P2ATQ') {
      hari = -1;
    } else {
      hari = parseJadwalHariValue(hariRaw);
    }

    const jamList: number[] = [];
    const rangeMatch = jamRaw.match(/^(\d{1,2})\s*[-–]\s*(\d{1,2})$/);
    if (rangeMatch) {
      const startJam = Number(rangeMatch[1]);
      const endJam = Number(rangeMatch[2]);
      if (startJam >= 1 && endJam <= 12 && endJam >= startJam) {
        for (let j = startJam; j <= endJam; j += 1) {
          jamList.push(j);
        }
      }
    } else {
      const singleJam = Number(jamRaw);
      if (!Number.isNaN(singleJam) && singleJam >= 1 && singleJam <= 12) {
        jamList.push(singleJam);
      }
    }

    const guru = findGuruByCodeOrName(guruMaps, guruRaw);
    const berlakuMulai = normalizeDateString(berlakuRaw || defaultBerlakuMulai);

    if (hari === null) {
      errors.push(
        `Baris ${lineNum}: hari "${hariRaw}" tidak valid (isi "Semua", -1, 0–6, atau Senin–Ahad).`
      );
      continue;
    }
    if (jamList.length === 0) {
      errors.push(`Baris ${lineNum}: jam "${jamRaw}" harus angka 1–12 atau rentang mis. 1-2 / 3-4.`);
      continue;
    }
    if (!guru) {
      errors.push(`Baris ${lineNum}: guru "${guruRaw}" tidak cocok dengan kode/nama guru.`);
      continue;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(berlakuMulai)) {
      errors.push(`Baris ${lineNum}: tanggal berlaku mulai "${berlakuMulai}" harus YYYY-MM-DD.`);
      continue;
    }

    for (const jam of jamList) {
      const key = `${kelas.id}|${hari}|${jam}|${berlakuMulai}`;
      deduped.set(key, {
        kelas_id: kelas.id,
        kelas_nama: kelas.nama,
        hari,
        jam,
        mapel: mapelRaw || '-',
        guru_id: guru.id,
        guru_nama: guru.nama,
        berlaku_mulai: berlakuMulai,
      });
    }
  }

  return {
    validRows: Array.from(deduped.values()),
    errors,
    totalLines: matrix.length - startRow,
  };
}

export interface ParsedAbsensiTsvRow {
  tanggal: string;
  kelas: string;
  jam: number;
  mapel?: string;
  guru: string;
  status: string;
  pengganti?: string;
  tugas?: string;
  keterangan?: string;
}

export function parseAbsensiTsv(rawText: string): {
  rows: ParsedAbsensiTsvRow[];
  totalLines: number;
} {
  const matrix = parseTsvMatrix(rawText);
  if (matrix.length === 0) {
    return { rows: [], totalLines: 0 };
  }

  const firstRowLower = matrix[0].map((c) => c.toLowerCase());
  const hasHeader = firstRowLower.some((c) =>
    [
      'tanggal',
      'tgl',
      'date',
      'kelas',
      'mapel',
      'mata pelajaran',
      'pelajaran',
      'status',
      'guru',
    ].includes(c)
  );

  let colIdx = {
    tanggal: 0,
    kelas: 1,
    jam: 2,
    mapel: -1,
    guru: 3,
    status: 4,
    pengganti: 5,
    tugas: 6,
    keterangan: 7,
  };

  let startRow = 0;
  if (hasHeader) {
    startRow = 1;
    const findIdx = (names: string[], fallback: number) => {
      const idx = firstRowLower.findIndex((c) => names.includes(c));
      return idx >= 0 ? idx : fallback;
    };
    const mapelIdx = findIdx(['mapel', 'mata pelajaran', 'pelajaran', 'subject'], -1);
    const hasMapelDefaultOffset = mapelIdx >= 0 && mapelIdx <= 3 ? 1 : 0;
    colIdx = {
      tanggal: findIdx(['tanggal', 'date', 'tgl'], 0),
      kelas: findIdx(['kelas', 'class', 'ruang'], 1),
      jam: findIdx(['jam', 'jam ke', 'period'], 2),
      mapel: mapelIdx,
      guru: findIdx(['guru', 'kode guru', 'nama guru', 'teacher'], 3 + hasMapelDefaultOffset),
      status: findIdx(['status', 'kehadiran'], 4 + hasMapelDefaultOffset),
      pengganti: findIdx(['pengganti', 'guru pengganti', 'substitute'], 5 + hasMapelDefaultOffset),
      tugas: findIdx(['tugas', 'task'], 6 + hasMapelDefaultOffset),
      keterangan: findIdx(['keterangan', 'alasan', 'catatan', 'notes'], 7 + hasMapelDefaultOffset),
    };
  } else {
    const statusWords = new Set(['hadir', 'izin', 'sakit', 'alpha', 'cuti']);
    const sample = matrix.slice(0, 10);
    const hasStatusAt4 = sample.some((r) => statusWords.has((r[4] || '').trim().toLowerCase()));
    const hasStatusAt5 = sample.some((r) => statusWords.has((r[5] || '').trim().toLowerCase()));
    if (hasStatusAt5 || (!hasStatusAt4 && sample.some((r) => r.length >= 9))) {
      colIdx = {
        tanggal: 0,
        kelas: 1,
        jam: 2,
        mapel: 3,
        guru: 4,
        status: 5,
        pengganti: 6,
        tugas: 7,
        keterangan: 8,
      };
    }
  }

  const rows: ParsedAbsensiTsvRow[] = [];
  for (let i = startRow; i < matrix.length; i++) {
    const r = matrix[i];
    rows.push({
      tanggal: normalizeDateString(r[colIdx.tanggal] || ''),
      kelas: (r[colIdx.kelas] || '').trim(),
      jam: Number((r[colIdx.jam] || '0').trim()),
      mapel: colIdx.mapel >= 0 ? (r[colIdx.mapel] || '').trim() : '',
      guru: (r[colIdx.guru] || '').trim(),
      status: (r[colIdx.status] || '').trim(),
      pengganti: (r[colIdx.pengganti] || '').trim(),
      tugas: (r[colIdx.tugas] || '').trim(),
      keterangan: (r[colIdx.keterangan] || '').trim(),
    });
  }

  return { rows, totalLines: rows.length };
}

export interface ParsedGuruTsvItem {
  kode: string;
  nama: string;
  nomor_hp: string;
}

export function parseGuruTsv(rawText: string): {
  validRows: ParsedGuruTsvItem[];
  errors: string[];
  totalLines: number;
} {
  const matrix = parseTsvMatrix(rawText);
  if (matrix.length === 0) {
    return { validRows: [], errors: [], totalLines: 0 };
  }

  const firstRowLower = matrix[0].map((c) => c.toLowerCase());
  const hasHeader = firstRowLower.some((c) =>
    ['kode', 'nama', 'nama guru', 'nomor_hp', 'nomor hp', 'hp', 'no hp', 'telepon', 'wa'].includes(c)
  );

  let colIdx = { kode: 0, nama: 1, nomor_hp: 2 };
  let startRow = 0;
  if (hasHeader) {
    startRow = 1;
    const findIdx = (names: string[], fallback: number) => {
      const idx = firstRowLower.findIndex((c) => names.includes(c));
      return idx >= 0 ? idx : fallback;
    };
    colIdx = {
      kode: findIdx(['kode', 'kode guru', 'code'], 0),
      nama: findIdx(['nama', 'nama guru', 'nama lengkap', 'teacher'], 1),
      nomor_hp: findIdx(['nomor_hp', 'nomor hp', 'hp', 'no hp', 'no_hp', 'telepon', 'wa', 'whatsapp'], 2),
    };
  }

  const deduped = new Map<string, ParsedGuruTsvItem>();
  const errors: string[] = [];

  for (let i = startRow; i < matrix.length; i++) {
    const row = matrix[i];
    const lineNum = i + 1;
    const kode = (row[colIdx.kode] || '').trim().toUpperCase();
    const nama = (row[colIdx.nama] || '').trim();
    const nomor_hp = (row[colIdx.nomor_hp] || '').trim();

    if (!kode) {
      errors.push(`Baris ${lineNum}: kode guru kosong.`);
      continue;
    }
    if (!nama) {
      errors.push(`Baris ${lineNum}: nama guru kosong.`);
      continue;
    }

    deduped.set(kode, { kode, nama, nomor_hp });
  }

  return {
    validRows: Array.from(deduped.values()),
    errors,
    totalLines: matrix.length - startRow,
  };
}

export interface ParsedKelasTsvItem {
  nama: string;
  jenis: 'reguler' | 'P2ATQ' | 'piket';
  jam_awal: number | null;
  jam_akhir: number | null;
}

export function parseKelasTsv(
  rawText: string,
  defaultJenis: 'reguler' | 'P2ATQ' | 'piket'
): {
  validRows: ParsedKelasTsvItem[];
  errors: string[];
  totalLines: number;
} {
  const matrix = parseTsvMatrix(rawText);
  if (matrix.length === 0) {
    return { validRows: [], errors: [], totalLines: 0 };
  }

  const firstRowLower = matrix[0].map((c) => c.toLowerCase());
  const hasHeader = firstRowLower.some((c) =>
    ['nama', 'kelas', 'nama kelas', 'jenis', 'tipe', 'kategori', 'jam_awal', 'jam awal'].includes(c)
  );

  let colIdx = { nama: 0, jenis: 1, jam_awal: 2, jam_akhir: 3 };
  let startRow = 0;
  if (hasHeader) {
    startRow = 1;
    const findIdx = (names: string[], fallback: number) => {
      const idx = firstRowLower.findIndex((c) => names.includes(c));
      return idx >= 0 ? idx : fallback;
    };
    colIdx = {
      nama: findIdx(['nama', 'nama kelas', 'kelas', 'class', 'ruang'], 0),
      jenis: findIdx(['jenis', 'tipe', 'kategori', 'type'], 1),
      jam_awal: findIdx(['jam_awal', 'jam awal', 'dari jam', 'jam'], 2),
      jam_akhir: findIdx(['jam_akhir', 'jam akhir', 'sampai jam'], 3),
    };
  }

  const normalizeJenis = (raw: string): 'reguler' | 'P2ATQ' | 'piket' | null => {
    const s = raw.trim().toLowerCase();
    if (!s) return defaultJenis;
    if (s === 'reguler' || s === 'reg' || s === 'regular') return 'reguler';
    if (s === 'p2atq') return 'P2ATQ';
    if (s === 'piket') return 'piket';
    return null;
  };

  const deduped = new Map<string, ParsedKelasTsvItem>();
  const errors: string[] = [];

  for (let i = startRow; i < matrix.length; i++) {
    const row = matrix[i];
    const lineNum = i + 1;
    const nama = (row[colIdx.nama] || '').trim();
    const jenisRaw = row[colIdx.jenis] || '';
    const jenis = normalizeJenis(jenisRaw);
    const jamAwalRaw = (row[colIdx.jam_awal] || '').trim();
    const jamAkhirRaw = (row[colIdx.jam_akhir] || '').trim();

    if (!nama) {
      errors.push(`Baris ${lineNum}: nama kelas kosong.`);
      continue;
    }
    if (!jenis) {
      errors.push(`Baris ${lineNum}: jenis "${jenisRaw}" tidak valid (isi reguler, P2ATQ, atau piket).`);
      continue;
    }

    let jamAwal: number | null = null;
    let jamAkhir: number | null = null;
    if (jenis === 'P2ATQ' && (jamAwalRaw || jamAkhirRaw)) {
      const rangeMatch = jamAwalRaw.match(/^(\d{1,2})\s*[-–]\s*(\d{1,2})$/);
      if (rangeMatch && !jamAkhirRaw) {
        jamAwal = Number(rangeMatch[1]);
        jamAkhir = Number(rangeMatch[2]);
      } else {
        jamAwal = jamAwalRaw ? Number(jamAwalRaw) : null;
        jamAkhir = jamAkhirRaw ? Number(jamAkhirRaw) : jamAwal;
      }
      if (
        jamAwal === null ||
        jamAkhir === null ||
        Number.isNaN(jamAwal) ||
        Number.isNaN(jamAkhir) ||
        jamAwal < 1 ||
        jamAkhir > 12 ||
        jamAkhir < jamAwal
      ) {
        errors.push(`Baris ${lineNum}: rentang jam "${jamAwalRaw}–${jamAkhirRaw}" harus antara 1–12.`);
        continue;
      }
    }

    deduped.set(nama.toLowerCase(), {
      nama,
      jenis,
      jam_awal: jamAwal,
      jam_akhir: jamAkhir,
    });
  }

  return {
    validRows: Array.from(deduped.values()),
    errors,
    totalLines: matrix.length - startRow,
  };
}

export interface ParsedPiketTsvItem {
  guru_id: number;
  guru_nama: string;
  hari: number;
  jam_awal: number;
  jam_akhir: number;
  berlaku_mulai: string;
}

export function parsePiketTsv(
  rawText: string,
  defaultBerlakuMulai: string,
  guruList: Guru[]
): {
  validRows: ParsedPiketTsvItem[];
  errors: string[];
  totalLines: number;
} {
  const matrix = parseTsvMatrix(rawText);
  if (matrix.length === 0) {
    return { validRows: [], errors: [], totalLines: 0 };
  }

  const guruMaps = buildGuruLookupMap(guruList);

  const firstRowLower = matrix[0].map((c) => c.toLowerCase());
  const hasHeader = firstRowLower.some((c) =>
    ['guru', 'kode guru', 'nama guru', 'hari', 'jam_awal', 'jam awal', 'jam_akhir', 'jam akhir', 'jam', 'sesi', 'berlaku_mulai'].includes(c)
  );

  let colIdx = { guru: 0, hari: 1, jam_awal: 2, jam_akhir: 3, berlaku_mulai: 4 };
  let startRow = 0;
  if (hasHeader) {
    startRow = 1;
    const findIdx = (names: string[], fallback: number) => {
      const idx = firstRowLower.findIndex((c) => names.includes(c));
      return idx >= 0 ? idx : fallback;
    };
    colIdx = {
      guru: findIdx(['guru', 'kode guru', 'nama guru', 'guru piket', 'teacher'], 0),
      hari: findIdx(['hari', 'day'], 1),
      jam_awal: findIdx(['jam_awal', 'jam awal', 'mulai jam', 'dari jam', 'jam', 'sesi'], 2),
      jam_akhir: findIdx(['jam_akhir', 'jam akhir', 'selesai jam', 'sampai jam'], 3),
      berlaku_mulai: findIdx(['berlaku_mulai', 'berlaku mulai', 'mulai', 'tanggal'], 4),
    };
  }

  const deduped = new Map<string, ParsedPiketTsvItem>();
  const errors: string[] = [];

  for (let i = startRow; i < matrix.length; i++) {
    const row = matrix[i];
    const lineNum = i + 1;
    const guruRaw = row[colIdx.guru] || '';
    const hariRaw = row[colIdx.hari] || '';
    const jamAwalRaw = (row[colIdx.jam_awal] || '').trim();
    const jamAkhirRaw = (row[colIdx.jam_akhir] || '').trim();
    const berlakuRaw = row[colIdx.berlaku_mulai] || defaultBerlakuMulai;

    const guru = findGuruByCodeOrName(guruMaps, guruRaw);
    const hari = parseHariValue(hariRaw);

    if (!guru) {
      errors.push(`Baris ${lineNum}: guru "${guruRaw}" tidak ditemukan di master.`);
      continue;
    }
    if (hari === null) {
      errors.push(`Baris ${lineNum}: hari "${hariRaw}" tidak valid (isi 0–6 atau Senin–Ahad).`);
      continue;
    }

    // Dukung multi-sesi dalam 1 sel, mis. "1-2, 5-8" atau "1-4; 7-8"
    const ranges: Array<{ jamAwal: number; jamAkhir: number }> = [];
    if (!jamAkhirRaw && /[,;/]/.test(jamAwalRaw)) {
      const tokens = jamAwalRaw
        .split(/[,;/]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      let badToken = '';
      for (const token of tokens) {
        const rm = token.match(/^(\d{1,2})\s*[-–]\s*(\d{1,2})$/);
        if (rm) {
          const a = Number(rm[1]);
          const b = Number(rm[2]);
          if (a >= 1 && b <= 12 && b >= a) {
            ranges.push({ jamAwal: a, jamAkhir: b });
          } else {
            badToken = token;
          }
        } else {
          const single = Number(token);
          if (!Number.isNaN(single) && single >= 1 && single <= 12) {
            ranges.push({ jamAwal: single, jamAkhir: single });
          } else {
            badToken = token;
          }
        }
      }
      if (badToken || ranges.length === 0) {
        errors.push(`Baris ${lineNum}: sesi jam "${jamAwalRaw}" tidak valid (contoh: 1-2, 5-8).`);
        continue;
      }
    } else {
      let jamAwal = Number(jamAwalRaw);
      let jamAkhir = Number(jamAkhirRaw);
      const rangeMatch = jamAwalRaw.match(/^(\d{1,2})\s*[-–]\s*(\d{1,2})$/);
      if (rangeMatch && !jamAkhirRaw) {
        jamAwal = Number(rangeMatch[1]);
        jamAkhir = Number(rangeMatch[2]);
      } else if (!jamAkhirRaw && !Number.isNaN(jamAwal) && jamAwal >= 1) {
        jamAkhir = jamAwal;
      }

      if (
        Number.isNaN(jamAwal) ||
        Number.isNaN(jamAkhir) ||
        jamAwal < 1 ||
        jamAkhir > 12 ||
        jamAkhir < jamAwal
      ) {
        errors.push(`Baris ${lineNum}: rentang jam ${jamAwalRaw}–${jamAkhirRaw} harus antara 1–12.`);
        continue;
      }
      ranges.push({ jamAwal, jamAkhir });
    }

    const berlakuMulai = normalizeDateString(berlakuRaw || defaultBerlakuMulai);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(berlakuMulai)) {
      errors.push(`Baris ${lineNum}: berlaku mulai "${berlakuMulai}" harus YYYY-MM-DD.`);
      continue;
    }

    for (const r of ranges) {
      const key = `${guru.id}|${hari}|${r.jamAwal}|${r.jamAkhir}|${berlakuMulai}`;
      deduped.set(key, {
        guru_id: guru.id,
        guru_nama: `${guru.kode} · ${guru.nama}`,
        hari,
        jam_awal: r.jamAwal,
        jam_akhir: r.jamAkhir,
        berlaku_mulai: berlakuMulai,
      });
    }
  }

  return {
    validRows: Array.from(deduped.values()),
    errors,
    totalLines: matrix.length - startRow,
  };
}

export interface ParsedLiburTsvItem {
  tanggal: string;
  tipe: 'libur' | 'buka_khusus';
  keterangan: string;
}

export function parseLiburTsv(
  rawText: string,
  defaultTipe: 'libur' | 'buka_khusus'
): {
  validRows: ParsedLiburTsvItem[];
  errors: string[];
  totalLines: number;
} {
  const matrix = parseTsvMatrix(rawText);
  if (matrix.length === 0) {
    return { validRows: [], errors: [], totalLines: 0 };
  }

  const firstRowLower = matrix[0].map((c) => c.toLowerCase());
  const hasHeader = firstRowLower.some((c) =>
    ['tanggal', 'tgl', 'date', 'tipe', 'jenis', 'keterangan', 'alasan'].includes(c)
  );

  let colIdx = { tanggal: 0, tipe: 1, keterangan: 2 };
  let startRow = 0;
  if (hasHeader) {
    startRow = 1;
    const findIdx = (names: string[], fallback: number) => {
      const idx = firstRowLower.findIndex((c) => names.includes(c));
      return idx >= 0 ? idx : fallback;
    };
    const tipeIdx = firstRowLower.findIndex((c) => ['tipe', 'jenis', 'type'].includes(c));
    colIdx = {
      tanggal: findIdx(['tanggal', 'tgl', 'date'], 0),
      tipe: tipeIdx,
      keterangan: findIdx(['keterangan', 'alasan', 'catatan', 'notes'], tipeIdx >= 0 ? 2 : 1),
    };
  }

  const normalizeTipe = (raw: string): 'libur' | 'buka_khusus' | null => {
    const s = raw.trim().toLowerCase().replace(/\s+/g, '_');
    if (!s) return defaultTipe;
    if (s === 'libur' || s === 'holiday') return 'libur';
    if (s === 'buka_khusus' || s === 'buka' || s === 'masuk' || s === 'jumat_masuk') {
      return 'buka_khusus';
    }
    return null;
  };

  const deduped = new Map<string, ParsedLiburTsvItem>();
  const errors: string[] = [];

  for (let i = startRow; i < matrix.length; i++) {
    const row = matrix[i];
    const lineNum = i + 1;
    const tanggal = normalizeDateString(row[colIdx.tanggal] || '');

    let tipeRaw = '';
    let keterangan = '';

    if (hasHeader) {
      tipeRaw = colIdx.tipe >= 0 ? row[colIdx.tipe] || '' : '';
      keterangan = (row[colIdx.keterangan] || '').trim();
    } else if (row.length === 2) {
      const maybeTipe = normalizeTipe(row[1] || '');
      if (maybeTipe && row[1].trim().toLowerCase().replace(/\s+/g, '_') !== '') {
        // 2 columns like: 2026-03-10 \t Libur Nasional -> treat col 1 as keterangan unless exact keyword
        const exactKeyword = ['libur', 'buka_khusus', 'buka khusus', 'buka'].includes(
          row[1].trim().toLowerCase()
        );
        if (exactKeyword) {
          tipeRaw = row[1];
          keterangan = row[1].trim();
        } else {
          keterangan = row[1].trim();
        }
      } else {
        keterangan = (row[1] || '').trim();
      }
    } else {
      tipeRaw = row[1] || '';
      keterangan = (row[2] || '').trim();
    }

    const tipe = normalizeTipe(tipeRaw);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) {
      errors.push(`Baris ${lineNum}: tanggal "${tanggal}" harus YYYY-MM-DD atau DD/MM/YYYY.`);
      continue;
    }
    if (!tipe) {
      errors.push(`Baris ${lineNum}: tipe "${tipeRaw}" tidak valid (isi libur atau buka_khusus).`);
      continue;
    }
    if (!keterangan) {
      errors.push(`Baris ${lineNum}: keterangan kosong.`);
      continue;
    }

    deduped.set(tanggal, { tanggal, tipe, keterangan });
  }

  return {
    validRows: Array.from(deduped.values()),
    errors,
    totalLines: matrix.length - startRow,
  };
}

export interface ParsedWahaGroupTsvItem {
  name: string;
  chatId: string;
}

export function parseWahaGroupTsv(rawText: string): {
  validRows: ParsedWahaGroupTsvItem[];
  errors: string[];
  totalLines: number;
} {
  const matrix = parseTsvMatrix(rawText);
  if (matrix.length === 0) {
    return { validRows: [], errors: [], totalLines: 0 };
  }

  const firstRowLower = matrix[0].map((c) => c.toLowerCase());
  const hasHeader = firstRowLower.some((c) =>
    ['nama', 'nama grup', 'grup', 'name', 'chat_id', 'chatid', 'id'].includes(c)
  );

  let colIdx = { name: 0, chatId: 1 };
  let startRow = 0;
  if (hasHeader) {
    startRow = 1;
    const findIdx = (names: string[], fallback: number) => {
      const idx = firstRowLower.findIndex((c) => names.includes(c));
      return idx >= 0 ? idx : fallback;
    };
    colIdx = {
      name: findIdx(['nama', 'nama grup', 'grup', 'name', 'group'], 0),
      chatId: findIdx(['chat_id', 'chatid', 'chat id', 'id'], 1),
    };
  }

  const deduped = new Map<string, ParsedWahaGroupTsvItem>();
  const errors: string[] = [];

  for (let i = startRow; i < matrix.length; i++) {
    const row = matrix[i];
    const lineNum = i + 1;
    const name = (row[colIdx.name] || '').trim();
    const chatId = (row[colIdx.chatId] || '').trim();

    if (!name) {
      errors.push(`Baris ${lineNum}: nama grup kosong.`);
      continue;
    }
    if (!chatId) {
      errors.push(`Baris ${lineNum}: Chat ID WAHA kosong.`);
      continue;
    }

    deduped.set(chatId, { name, chatId });
  }

  return {
    validRows: Array.from(deduped.values()),
    errors,
    totalLines: matrix.length - startRow,
  };
}

export interface ParsedAkunTsvItem {
  email: string;
  nama: string;
  peran: 'admin' | 'petugas';
  guru_id: number | null;
  guru_label: string;
  password: string;
}

export function parseAkunTsv(
  rawText: string,
  guruList: Guru[]
): {
  validRows: ParsedAkunTsvItem[];
  errors: string[];
  totalLines: number;
} {
  const matrix = parseTsvMatrix(rawText);
  if (matrix.length === 0) {
    return { validRows: [], errors: [], totalLines: 0 };
  }

  const guruMap = new Map<string, Guru>();
  for (const g of guruList) {
    guruMap.set(g.kode.trim().toLowerCase(), g);
    guruMap.set(g.nama.trim().toLowerCase(), g);
  }

  const firstRowLower = matrix[0].map((c) => c.toLowerCase());
  const hasHeader = firstRowLower.some((c) =>
    ['username', 'user', 'email', 'nama', 'peran', 'role', 'guru', 'password', 'sandi', 'kata sandi'].includes(c)
  );

  let colIdx = { email: 0, nama: 1, peran: 2, guru: 3, password: 4 };
  let startRow = 0;
  if (hasHeader) {
    startRow = 1;
    const findIdx = (names: string[], fallback: number) => {
      const idx = firstRowLower.findIndex((c) => names.includes(c));
      return idx >= 0 ? idx : fallback;
    };
    colIdx = {
      email: findIdx(['username', 'user', 'akun', 'email', 'e-mail'], 0),
      nama: findIdx(['nama', 'nama lengkap', 'name'], 1),
      peran: findIdx(['peran', 'role'], 2),
      guru: findIdx(['guru', 'kode guru', 'nama guru', 'guru tertaut'], 3),
      password: findIdx(['password', 'sandi', 'kata sandi', 'kata_sandi'], 4),
    };
  }

  const deduped = new Map<string, ParsedAkunTsvItem>();
  const errors: string[] = [];

  for (let i = startRow; i < matrix.length; i++) {
    const row = matrix[i];
    const lineNum = i + 1;
    const email = (row[colIdx.email] || '').trim().toLowerCase();
    const nama = (row[colIdx.nama] || '').trim();
    const peranRaw = (row[colIdx.peran] || 'petugas').trim().toLowerCase();
    const guruRaw = (row[colIdx.guru] || '').trim();
    const password = (row[colIdx.password] || '').trim();

    const idErr = validateLoginIdentifier(email);
    if (idErr) {
      errors.push(`Baris ${lineNum}: ${idErr}`);
      continue;
    }
    if (!nama) {
      errors.push(`Baris ${lineNum}: nama akun kosong.`);
      continue;
    }
    if (peranRaw !== 'admin' && peranRaw !== 'petugas') {
      errors.push(`Baris ${lineNum}: peran "${peranRaw}" harus admin atau petugas.`);
      continue;
    }
    if (password.length < 6) {
      errors.push(`Baris ${lineNum}: kata sandi minimal 6 karakter.`);
      continue;
    }

    let guruId: number | null = null;
    let guruLabel = '—';
    if (peranRaw === 'petugas' && guruRaw) {
      const g = guruMap.get(guruRaw.toLowerCase());
      if (!g) {
        errors.push(`Baris ${lineNum}: guru "${guruRaw}" tidak ditemukan di master.`);
        continue;
      }
      guruId = g.id;
      guruLabel = `${g.kode} · ${g.nama}`;
    }

    deduped.set(email, {
      email,
      nama,
      peran: peranRaw,
      guru_id: peranRaw === 'petugas' ? guruId : null,
      guru_label: guruLabel,
      password,
    });
  }

  return {
    validRows: Array.from(deduped.values()),
    errors,
    totalLines: matrix.length - startRow,
  };
}

export interface ParsedSlotP2atqTsvItem {
  kelas_id: number;
  kelas_nama: string;
  hari: number;
  jam_awal: number;
  jam_akhir: number;
  keterangan: string;
  berlaku_mulai: string;
}

export function parseSlotP2atqTsv(
  rawText: string,
  defaultBerlakuMulai: string,
  kelasList: Kelas[]
): {
  validRows: ParsedSlotP2atqTsvItem[];
  errors: string[];
  totalLines: number;
} {
  const matrix = parseTsvMatrix(rawText);
  if (matrix.length === 0) {
    return { validRows: [], errors: [], totalLines: 0 };
  }

  const kelasMap = new Map<string, Kelas>();
  for (const k of kelasList) {
    if (k.jenis === 'reguler') {
      kelasMap.set(k.nama.trim().toLowerCase(), k);
    }
  }

  const firstRowLower = matrix[0].map((c) => c.toLowerCase());
  const hasHeader = firstRowLower.some((c) =>
    ['kelas', 'hari', 'jam_awal', 'jam awal', 'jam_akhir', 'jam akhir', 'keterangan', 'berlaku_mulai'].includes(c)
  );

  let colIdx = {
    kelas: 0,
    hari: 1,
    jam_awal: 2,
    jam_akhir: 3,
    keterangan: 4,
    berlaku_mulai: 5,
  };
  let startRow = 0;
  if (hasHeader) {
    startRow = 1;
    const findIdx = (names: string[], fallback: number) => {
      const idx = firstRowLower.findIndex((c) => names.includes(c));
      return idx >= 0 ? idx : fallback;
    };
    colIdx = {
      kelas: findIdx(['kelas', 'class', 'rombel'], 0),
      hari: findIdx(['hari', 'day'], 1),
      jam_awal: findIdx(['jam_awal', 'jam awal', 'dari jam', 'jam'], 2),
      jam_akhir: findIdx(['jam_akhir', 'jam akhir', 'sampai jam'], 3),
      keterangan: findIdx(['keterangan', 'catatan', 'notes'], 4),
      berlaku_mulai: findIdx(['berlaku_mulai', 'berlaku mulai', 'mulai', 'tanggal'], 5),
    };
  }

  const deduped = new Map<string, ParsedSlotP2atqTsvItem>();
  const errors: string[] = [];

  for (let i = startRow; i < matrix.length; i++) {
    const row = matrix[i];
    const lineNum = i + 1;
    const kelasRaw = row[colIdx.kelas] || '';
    const hariRaw = (row[colIdx.hari] || '').trim().toLowerCase();
    const jamAwalRaw = (row[colIdx.jam_awal] || '').trim();
    const jamAkhirRaw = (row[colIdx.jam_akhir] || '').trim();
    const ketRaw = (row[colIdx.keterangan] || '').trim();
    const berlakuRaw = row[colIdx.berlaku_mulai] || defaultBerlakuMulai;

    const kelas = kelasMap.get(kelasRaw.trim().toLowerCase());

    let hari: number | null = -1;
    if (hariRaw && !['semua', 'semua hari', 'all', '-1', '*'].includes(hariRaw)) {
      hari = parseHariValue(hariRaw);
    }

    let jamAwal = Number(jamAwalRaw);
    let jamAkhir = Number(jamAkhirRaw);
    const rangeMatch = jamAwalRaw.match(/^(\d{1,2})\s*[-–]\s*(\d{1,2})$/);
    if (rangeMatch && !jamAkhirRaw) {
      jamAwal = Number(rangeMatch[1]);
      jamAkhir = Number(rangeMatch[2]);
    } else if (!jamAkhirRaw && !Number.isNaN(jamAwal) && jamAwal >= 1) {
      jamAkhir = jamAwal;
    }

    const berlakuMulai = normalizeDateString(berlakuRaw || defaultBerlakuMulai);

    if (!kelas) {
      errors.push(`Baris ${lineNum}: kelas reguler "${kelasRaw}" tidak ditemukan.`);
      continue;
    }
    if (hari === null) {
      errors.push(`Baris ${lineNum}: hari "${hariRaw}" tidak valid (isi "Semua", -1, 0–6, atau Senin–Ahad).`);
      continue;
    }
    if (
      Number.isNaN(jamAwal) ||
      Number.isNaN(jamAkhir) ||
      jamAwal < 1 ||
      jamAkhir > 12 ||
      jamAkhir < jamAwal
    ) {
      errors.push(`Baris ${lineNum}: rentang jam ${jamAwalRaw}–${jamAkhirRaw} harus 1–12.`);
      continue;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(berlakuMulai)) {
      errors.push(`Baris ${lineNum}: berlaku mulai "${berlakuMulai}" harus YYYY-MM-DD.`);
      continue;
    }

    const key = `${kelas.id}|${hari}|${jamAwal}|${berlakuMulai}`;
    deduped.set(key, {
      kelas_id: kelas.id,
      kelas_nama: kelas.nama,
      hari,
      jam_awal: jamAwal,
      jam_akhir: jamAkhir,
      keterangan: ketRaw || 'Jam diisi P2ATQ',
      berlaku_mulai: berlakuMulai,
    });
  }

  return {
    validRows: Array.from(deduped.values()),
    errors,
    totalLines: matrix.length - startRow,
  };
}
