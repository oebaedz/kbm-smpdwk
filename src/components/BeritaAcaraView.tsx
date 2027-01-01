import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  CalendarOff,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Copy,
  ImageDown,
  Loader2,
  MessageSquareShare,
  Send,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  formatPersenIndo,
  formatTanggalIndo,
  renderElementToImage,
  triggerDownloadDataUrl,
} from '../lib/exportUtils.ts';
import {
  renderBeritaAcaraSummaryChartsDataUrl,
  type BeritaAcaraClassStat,
} from '../lib/rekapChartUtils.ts';
import { formatJamRanges } from '../lib/rekapUtils.ts';
import { useKbmCache } from '../lib/KbmCacheContext.tsx';
import {
  fetchBeritaAcara,
  fetchWahaSettings,
  sendBeritaAcaraViaEdgeFunction,
} from '../lib/kbmSupabaseService.ts';
import type {
  AuthUser,
  BeritaAcaraResponse,
  BeritaAcaraSlotRow,
  SchoolProfile,
  WahaSettings,
} from '../types/kbm.ts';
import { useToast } from './ToastProvider.tsx';

interface BeritaAcaraViewProps {
  initialDate: string;
  user: AuthUser | null;
  schoolProfile: SchoolProfile;
}

type MergedBeritaSlot = BeritaAcaraSlotRow & {
  jamStart: number;
  jamEnd: number;
  jamCount: number;
};

function shiftDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

/**
 * Mempersingkat nama guru agar badge pengganti cuti selalu ringkas (1 baris).
 * Contoh: "Ust. Ahmad Mustafa Lutfi, S.E.Sy" -> "Ust. Ahmad M."
 */
function shortenGuruName(fullName: string): string {
  const noTitle = (fullName || '').split(',')[0].trim();
  const parts = noTitle.split(/\s+/).filter(Boolean);
  if (parts.length <= 2) return noTitle;
  const isHonorific = /^(ust\.?|ustz\.?|ustd\.?|ny\.?|kh\.?|hj\.?|h\.?|bpk\.?|ibu)$/i.test(
    parts[0]
  );
  if (isHonorific && parts.length >= 3) {
    return `${parts[0]} ${parts[1]} ${parts[2][0]}.`;
  }
  return `${parts[0]} ${parts[1][0]}.`;
}

function isDinasSlot(row: BeritaAcaraSlotRow): boolean {
  return (
    row.ada_guru &&
    row.status === 'Hadir' &&
    Boolean(
      row.pengganti_guru_nama ||
        row.tugas ||
        (row.keterangan && row.keterangan.trim() !== '')
    )
  );
}

function mergeConsecutiveSlots(rows: BeritaAcaraSlotRow[]): MergedBeritaSlot[] {
  const sorted = [...rows].sort((a, b) => a.jam - b.jam);
  const result: MergedBeritaSlot[] = [];
  for (const row of sorted) {
    const prev = result[result.length - 1];
    const canMerge =
      prev &&
      prev.kelas_id === row.kelas_id &&
      prev.jamEnd + 1 === row.jam &&
      prev.ada_guru === row.ada_guru &&
      Boolean(prev.is_p2atq_slot) === Boolean(row.is_p2atq_slot) &&
      prev.guru_id === row.guru_id &&
      prev.guru_nama === row.guru_nama &&
      (prev.cuti_dari_guru_nama || '') === (row.cuti_dari_guru_nama || '') &&
      prev.mapel === row.mapel &&
      prev.status === row.status &&
      (prev.pengganti_guru_nama || '') === (row.pengganti_guru_nama || '') &&
      (prev.tugas || '') === (row.tugas || '') &&
      (prev.keterangan || '') === (row.keterangan || '');
    if (canMerge) {
      prev.jamEnd = row.jam;
      prev.jamCount += 1;
    } else {
      result.push({
        ...row,
        jamStart: row.jam,
        jamEnd: row.jam,
        jamCount: 1,
      });
    }
  }
  return result;
}

function getGradeTheme(kelasNama: string): {
  headerBg: string;
  border: string;
  badgeBg: string;
  jamPill: string;
} {
  const upper = kelasNama.trim().toUpperCase();
  if (upper.startsWith('IX') || upper.startsWith('9')) {
    return {
      headerBg: 'bg-gradient-to-r from-indigo-700 to-violet-600 text-white',
      border: 'border-indigo-200/90',
      badgeBg: 'bg-white/20 text-white',
      jamPill: 'bg-indigo-50 text-indigo-800 border-indigo-200/80',
    };
  }
  if (upper.startsWith('VIII') || upper.startsWith('8')) {
    return {
      headerBg: 'bg-gradient-to-r from-sky-700 to-blue-600 text-white',
      border: 'border-sky-200/90',
      badgeBg: 'bg-white/20 text-white',
      jamPill: 'bg-sky-50 text-sky-800 border-sky-200/80',
    };
  }
  if (upper.startsWith('VII') || upper.startsWith('7')) {
    return {
      headerBg: 'bg-gradient-to-r from-teal-700 to-emerald-600 text-white',
      border: 'border-teal-200/90',
      badgeBg: 'bg-white/20 text-white',
      jamPill: 'bg-teal-50 text-teal-800 border-teal-200/80',
    };
  }
  return {
    headerBg: 'bg-gradient-to-r from-slate-700 to-teal-700 text-white',
    border: 'border-slate-200',
    badgeBg: 'bg-white/20 text-white',
    jamPill: 'bg-slate-100 text-slate-700 border-slate-200',
  };
}

const STATUS_BADGE: Record<string, string> = {
  Hadir: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Izin: 'bg-sky-50 text-sky-800 border-sky-200',
  Sakit: 'bg-amber-50 text-amber-800 border-amber-200',
  Alpha: 'bg-rose-50 text-rose-800 border-rose-200',
  Cuti: 'bg-indigo-50 text-indigo-800 border-indigo-200',
};

type SlotFilter = 'all' | 'absent_or_empty' | 'reguler' | 'P2ATQ';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const BeritaAcaraView: React.FC<BeritaAcaraViewProps> = ({
  initialDate,
  user,
  schoolProfile,
}) => {
  const { toastSuccess, toastError } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    remembered,
    setRememberedBeritaTanggal,
    getBeritaCache,
    setBeritaCache,
    getWahaSettingsCache,
    setWahaSettingsCache,
    isEntryFresh,
  } = useKbmCache();

  const urlTanggal = searchParams.get('tanggal');
  const tanggal =
    urlTanggal && DATE_RE.test(urlTanggal)
      ? urlTanggal
      : remembered.beritaTanggal || initialDate;

  const initialCachedBerita = getBeritaCache(tanggal);
  const [data, setData] = useState<BeritaAcaraResponse | null>(
    () => initialCachedBerita?.data ?? null
  );
  const [loading, setLoading] = useState(() => !initialCachedBerita);
  const [error, setError] = useState<string | null>(null);
  const [slotFilter, setSlotFilter] = useState<SlotFilter>('all');
  const [copied, setCopied] = useState(false);
  const [exporting, setExporting] = useState<'png' | 'jpeg' | null>(null);
  const [logoError, setLogoError] = useState(false);

  // WAHA modal state
  const [wahaOpen, setWahaOpen] = useState(false);
  const [wahaSettings, setWahaSettings] = useState<WahaSettings | null>(
    () => getWahaSettingsCache()?.data ?? null
  );
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [waCaption, setWaCaption] = useState('');
  const [sendingWa, setSendingWa] = useState(false);

  const cardRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<HTMLDivElement>(null);
  const sendingWaRef = useRef(false);

  useEffect(() => {
    setLogoError(false);
  }, [schoolProfile.logo_url]);

  useEffect(() => {
    setRememberedBeritaTanggal(tanggal);
    if (urlTanggal !== tanggal) {
      setSearchParams({ tanggal }, { replace: true });
    }
  }, [tanggal, urlTanggal, setRememberedBeritaTanggal, setSearchParams]);

  const setTanggal = (nextOrUpdater: string | ((prev: string) => string)) => {
    const nextDate =
      typeof nextOrUpdater === 'function' ? nextOrUpdater(tanggal) : nextOrUpdater;
    if (!nextDate || !DATE_RE.test(nextDate)) return;
    setRememberedBeritaTanggal(nextDate);
    setSearchParams({ tanggal: nextDate }, { replace: true });
  };

  const loadBeritaAcara = useCallback(
    async (targetDate: string) => {
      const cached = getBeritaCache(targetDate);
      if (cached) {
        setData(cached.data);
        setLoading(false);
        setError(null);
        if (isEntryFresh(cached)) {
          return;
        }
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const res = await fetchBeritaAcara(targetDate);
        setBeritaCache(targetDate, res);
        setData(res);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal memuat Berita Acara.';
        if (!cached) setError(msg);
        toastError(msg);
      } finally {
        setLoading(false);
      }
    },
    [getBeritaCache, isEntryFresh, setBeritaCache, toastError]
  );

  useEffect(() => {
    loadBeritaAcara(tanggal);
  }, [tanggal, loadBeritaAcara]);

  const isUnfilled = Boolean(
    data && !data.is_holiday && data.semua_jam.length > 0 && data.total_terisi === 0
  );
  const isExportDisabled =
    !data || data.is_holiday || data.semua_jam.length === 0 || data.total_terisi === 0;

  const filteredSlots = useMemo(() => {
    if (!data) return [];
    return data.semua_jam.filter((row) => {
      if (slotFilter === 'reguler') return row.kelas_jenis === 'reguler';
      if (slotFilter === 'P2ATQ') return row.kelas_jenis === 'P2ATQ';
      if (slotFilter === 'absent_or_empty') {
        return (
          (!row.ada_guru && !row.is_p2atq_slot) ||
          (row.ada_guru && row.status !== '' && row.status !== 'Hadir')
        );
      }
      return true;
    });
  }, [data, slotFilter]);

  // Kelompokkan kelas reguler tanpa baris placeholder P2ATQ, dan gabungkan jam berurutan yang identik
  const regulerClassGroups = useMemo(() => {
    const rawMap = new Map<string, BeritaAcaraSlotRow[]>();
    const p2atqMap = new Map<string, number[]>();

    for (const row of filteredSlots) {
      if (row.kelas_jenis !== 'reguler') continue;
      if (row.is_p2atq_slot && !row.ada_guru) {
        const list = p2atqMap.get(row.kelas_nama) || [];
        list.push(row.jam);
        p2atqMap.set(row.kelas_nama, list);
        continue;
      }
      const list = rawMap.get(row.kelas_nama) || [];
      list.push(row);
      rawMap.set(row.kelas_nama, list);
    }

    const allClassNames = Array.from(new Set([...rawMap.keys(), ...p2atqMap.keys()])).sort(
      (a, b) => a.localeCompare(b, 'id', { numeric: true })
    );

    return allClassNames
      .filter((name) => (rawMap.get(name)?.length || 0) > 0)
      .map((kelasNama) => {
        const rawRows = rawMap.get(kelasNama) || [];
        const mergedRows = mergeConsecutiveSlots(rawRows);
        const terisi = rawRows.filter((r) => r.ada_guru && r.status !== '').length;
        const hadir = rawRows.filter((r) => r.ada_guru && r.status === 'Hadir').length;
        const p2atqJams = p2atqMap.get(kelasNama) || [];
        return {
          kelasNama,
          rawRows,
          mergedRows,
          terisi,
          hadir,
          p2atqRange: p2atqJams.length > 0 ? formatJamRanges(p2atqJams) : '',
        };
      });
  }, [filteredSlots]);

  const p2atqSlots = useMemo(() => {
    return filteredSlots
      .filter((row) => row.kelas_jenis === 'P2ATQ')
      .sort((a, b) => {
        const cmp = a.kelas_nama.localeCompare(b.kelas_nama, 'id', { numeric: true });
        return cmp !== 0 ? cmp : a.jam - b.jam;
      });
  }, [filteredSlots]);

  const mergedP2atqSlots = useMemo(() => {
    const map = new Map<number, BeritaAcaraSlotRow[]>();
    for (const row of p2atqSlots) {
      const list = map.get(row.kelas_id) || [];
      list.push(row);
      map.set(row.kelas_id, list);
    }
    const merged: MergedBeritaSlot[] = [];
    for (const rows of map.values()) {
      merged.push(...mergeConsecutiveSlots(rows));
    }
    return merged.sort((a, b) => {
      const cmp = a.kelas_nama.localeCompare(b.kelas_nama, 'id', { numeric: true });
      return cmp !== 0 ? cmp : a.jamStart - b.jamStart;
    });
  }, [p2atqSlots]);

  // Statistik per kelas reguler (berdasarkan data penuh hari itu untuk chart)
  const dailyClassStats = useMemo<BeritaAcaraClassStat[]>(() => {
    if (!data) return [];
    const map = new Map<string, { hadir: number; terisi: number }>();
    for (const row of data.semua_jam) {
      if (row.kelas_jenis !== 'reguler') continue;
      if (row.is_p2atq_slot && !row.ada_guru) continue;
      const cur = map.get(row.kelas_nama) || { hadir: 0, terisi: 0 };
      if (row.ada_guru && row.status !== '') {
        cur.terisi += 1;
        if (row.status === 'Hadir') cur.hadir += 1;
      }
      map.set(row.kelas_nama, cur);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b, 'id', { numeric: true }))
      .map(([kelasNama, st]) => ({ kelasNama, ...st }));
  }, [data]);

  const operationalSummary = useMemo(() => {
    if (!data) return { digantikan: 0, denganTugas: 0, jamKosong: 0, alihCuti: 0, dinas: 0 };
    let digantikan = 0;
    let denganTugas = 0;
    let alihCuti = 0;
    let dinas = 0;
    for (const row of data.semua_jam) {
      if (row.ada_guru && row.status !== '') {
        if (row.cuti_dari_guru_nama) alihCuti += 1;
        if (isDinasSlot(row)) {
          dinas += 1;
        } else if (row.status !== 'Hadir') {
          if (row.pengganti_guru_nama) digantikan += 1;
          if (row.tugas === 'Ya') denganTugas += 1;
        }
      }
    }
    return {
      digantikan,
      denganTugas,
      jamKosong: data.total_jam_kosong,
      alihCuti,
      dinas,
    };
  }, [data]);

  const chartDataUrl = useMemo(() => {
    if (!data || data.is_holiday || data.total_terisi === 0) return '';
    return renderBeritaAcaraSummaryChartsDataUrl({
      statusCounts: data.status_counts,
      totalTerisi: data.total_terisi,
      totalHadir: data.total_hadir,
      totalJamKosong: data.total_jam_kosong,
      alihCuti: operationalSummary.alihCuti,
      classStats: dailyClassStats,
    });
  }, [data, dailyClassStats, operationalSummary.alihCuti]);

  const buildSummaryText = (): string => {
    if (!data || isExportDisabled) return '';
    const schoolPrefix = schoolProfile.nama_sekolah.trim()
      ? `*${schoolProfile.nama_sekolah.trim()}*\n`
      : '';
    const rincianParts = [
      `Hadir ${data.status_counts.Hadir}`,
      `Izin ${data.status_counts.Izin}`,
      `Sakit ${data.status_counts.Sakit}`,
      `Alpha ${data.status_counts.Alpha}`,
    ];
    if (data.status_counts.Cuti > 0) {
      rincianParts.push(`Cuti ${data.status_counts.Cuti}`);
    }
    const alihCutiNote =
      operationalSummary.alihCuti > 0
        ? `\nAlih Cuti: ${operationalSummary.alihCuti} jam (sudah digantikan guru pengganti)`
        : '';
    const dinasNote =
      operationalSummary.dinas > 0
        ? `\nDinas/Titip Tugas: ${operationalSummary.dinas} jam (tetap terhitung hadir)`
        : '';
    const lines = [
      `${schoolPrefix}*BERITA ACARA KEHADIRAN GURU KBM*`,
      `${formatTanggalIndo(data.tanggal)}`,
      `Kehadiran: *${data.total_terisi > 0 ? formatPersenIndo(data.persentase) : 'Belum diisi'}* (${data.total_hadir}/${data.total_terisi} jam terisi · ${data.total_jam_kosong} jam tanpa guru)`,
      `Rincian: ${rincianParts.join(' · ')}${alihCutiNote}${dinasNote}`,
    ];
    const notPresentOrNoTeacher = data.semua_jam.filter(
      (r) =>
        (!r.ada_guru && !r.is_p2atq_slot) ||
        (r.ada_guru && r.status !== '' && r.status !== 'Hadir')
    );
    if (notPresentOrNoTeacher.length === 0) {
      lines.push(`\nSeluruh jam pelajaran terisi guru dan hadir sesuai jadwal.`);
    } else {
      lines.push(`\n*Catatan Ketidakhadiran & Jam Tanpa Guru:*`);
      notPresentOrNoTeacher.forEach((item, idx) => {
        if (!item.ada_guru) {
          lines.push(`${idx + 1}. Jam ${item.jam} (${item.kelas_nama}) — Tidak ada jadwal guru`);
        } else {
          const cutiTag = item.cuti_dari_guru_nama
            ? ` (Ganti cuti: ${shortenGuruName(item.cuti_dari_guru_nama)})`
            : '';
          const subLabel =
            item.pengganti_guru_nama ||
            (item.tugas === 'Tidak' ? 'Tanpa pengganti' : '-');
          lines.push(
            `${idx + 1}. Jam ${item.jam} (${item.kelas_nama}) · ${item.mapel} · ${item.guru_nama}${cutiTag} [${item.status}]${item.keterangan ? ` · Ket: ${item.keterangan}` : ''} · Tugas: ${item.tugas || '-'} · Pengganti: ${subLabel}`
          );
        }
      });
    }
    const dinasRows = data.semua_jam.filter(isDinasSlot);
    if (dinasRows.length > 0) {
      lines.push(`\n*Catatan Dinas / Titip Tugas (Terhitung Hadir):*`);
      dinasRows.forEach((item, idx) => {
        const details: string[] = [];
        if (item.keterangan?.trim()) details.push(`Ket: ${item.keterangan.trim()}`);
        if (item.tugas) details.push(`Tugas: ${item.tugas}`);
        if (item.pengganti_guru_nama) details.push(`Pengganti: ${item.pengganti_guru_nama}`);
        lines.push(
          `${idx + 1}. Jam ${item.jam} (${item.kelas_nama}) · ${item.mapel} · ${item.guru_nama}${details.length > 0 ? ` · ${details.join(' · ')}` : ''}`
        );
      });
    }
    return lines.join('\n');
  };

  const handleCopyText = async () => {
    if (isExportDisabled) return;
    const txt = buildSummaryText();
    if (!txt) return;
    try {
      await navigator.clipboard.writeText(txt);
      setCopied(true);
      toastSuccess('Ringkasan teks Berita Acara disalin ke clipboard.');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toastError('Gagal menyalin teks ke clipboard.');
    }
  };

  const handleDownloadImage = async (format: 'png' | 'jpeg') => {
    if (isExportDisabled) return;
    const target = exportRef.current || cardRef.current;
    if (!target || !data) return;
    setExporting(format);
    try {
      const dataUrl = await renderElementToImage(target, format);
      triggerDownloadDataUrl(
        dataUrl,
        `berita-acara-kbm-${data.tanggal}.${format === 'jpeg' ? 'jpg' : 'png'}`
      );
      toastSuccess(`Gambar Berita Acara (${format.toUpperCase()}) berhasil diunduh.`);
    } catch (err) {
      toastError(err, 'Gagal mengekspor gambar Berita Acara.');
    } finally {
      setExporting(null);
    }
  };

  const openWaModal = async () => {
    if (isExportDisabled) return;
    const schoolPrefix = schoolProfile.nama_sekolah.trim()
      ? `${schoolProfile.nama_sekolah.trim()}\n`
      : '';
    setWaCaption(
      data
        ? `${schoolPrefix}Berita Acara KBM — ${formatTanggalIndo(data.tanggal)}\nKehadiran: ${
            data.total_terisi > 0 ? formatPersenIndo(data.persentase) : 'Belum diisi'
          } (${data.total_hadir}/${data.total_terisi} jam)`
        : ''
    );
    setWahaOpen(true);
    const cachedWaha = getWahaSettingsCache();
    if (cachedWaha) {
      setWahaSettings(cachedWaha.data);
      if (!selectedGroupId && cachedWaha.data.groups.length > 0) {
        setSelectedGroupId(cachedWaha.data.groups[0].id);
      }
      if (isEntryFresh(cachedWaha)) return;
    }
    try {
      const settings = await fetchWahaSettings();
      setWahaSettingsCache(settings);
      setWahaSettings(settings);
      if (settings.groups.length > 0) {
        setSelectedGroupId((prev) => prev || settings.groups[0].id);
      }
    } catch (err) {
      toastError(err, 'Gagal memuat daftar grup WAHA.');
    }
  };

  const handleSendWhatsApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sendingWaRef.current || isExportDisabled) return;
    const target = exportRef.current || cardRef.current;
    if (!target || !data || !selectedGroupId || !wahaSettings) return;
    const targetGroup = wahaSettings.groups.find((g) => g.id === selectedGroupId);
    if (!targetGroup) return;

    sendingWaRef.current = true;
    setSendingWa(true);
    try {
      // Beri kesempatan browser menampilkan spinner & tombol nonaktif sebelum render gambar berat
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => setTimeout(resolve, 0));
      });
      const dataUrl = await renderElementToImage(target, 'png');
      await sendBeritaAcaraViaEdgeFunction({
        session: wahaSettings.session_name,
        chatId: targetGroup.chatId,
        groupId: targetGroup.id,
        groupName: targetGroup.name,
        imageBase64: dataUrl,
        caption: waCaption,
        tanggal: data.tanggal,
      });
      setWahaOpen(false);
      toastSuccess(`Berita Acara berhasil dikirim ke grup "${targetGroup.name}".`);
    } catch (err) {
      toastError(err, 'Gagal mengirim ke WhatsApp.');
    } finally {
      sendingWaRef.current = false;
      setSendingWa(false);
    }
  };

  const uniquePiketTeachers = data
    ? Array.from(
        data.piket_petugas.reduce((acc, item) => {
          const prev = acc.get(item.guru_id);
          if (!prev) {
            acc.set(item.guru_id, {
              nama: item.guru_nama,
              jams: [item.jam],
              status: item.status || 'Belum diisi',
            });
          } else {
            prev.jams.push(item.jam);
          }
          return acc;
        }, new Map<number, { nama: string; jams: number[]; status: string }>())
      ).map(([, v]) => ({
        nama: v.nama,
        range: `Jam ${formatJamRanges(v.jams)}`,
        status: v.status,
      }))
    : [];

  const renderKeteranganReason = (row: BeritaAcaraSlotRow): string => {
    if (row.is_p2atq_slot && !row.ada_guru) {
      return row.keterangan && row.keterangan.trim().length > 0
        ? row.keterangan.trim()
        : 'Jam diisi P2ATQ';
    }
    if (!row.ada_guru) {
      return 'Tidak ada jadwal guru pada jam ini';
    }
    if (row.status === '') {
      return 'Belum diabsen';
    }
    if (row.status === 'Hadir') {
      return row.keterangan && row.keterangan.trim().length > 0
        ? row.keterangan.trim()
        : '—';
    }
    if (row.keterangan && row.keterangan.trim().length > 0) {
      return row.keterangan.trim();
    }
    return `Alasan: ${row.status}`;
  };

  const renderPenggantiCell = (row: BeritaAcaraSlotRow) => {
    if (row.pengganti_guru_nama) return row.pengganti_guru_nama;
    if (
      row.ada_guru &&
      row.status !== '' &&
      row.status !== 'Hadir' &&
      row.tugas === 'Tidak'
    ) {
      return <span className="italic text-slate-400">Tanpa pengganti</span>;
    }
    return '—';
  };

  const renderSlotStatusBadge = (row: BeritaAcaraSlotRow) => {
    if (row.is_p2atq_slot && !row.ada_guru) {
      return (
        <span className="inline-block rounded-md border border-teal-200 bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-800 whitespace-nowrap">
          Diisi P2ATQ
        </span>
      );
    }
    if (!row.ada_guru) {
      return (
        <span className="inline-block rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 whitespace-nowrap">
          Jam Kosong
        </span>
      );
    }
    if (row.status === '') {
      return (
        <span className="inline-block rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-500 whitespace-nowrap">
          Belum diisi
        </span>
      );
    }
    const dinas = isDinasSlot(row);
    return (
      <div className="inline-flex flex-col items-end sm:items-start gap-0.5">
        <span
          className={`inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
            STATUS_BADGE[row.status] || 'bg-slate-100 text-slate-700'
          }`}
        >
          {row.status}
        </span>
        {dinas && (
          <span className="inline-block rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-800 leading-none whitespace-nowrap">
            Dinas / Titip
          </span>
        )}
      </div>
    );
  };

  const renderCutiBadge = (cutiDariGuruNama?: string | null) => {
    if (!cutiDariGuruNama) return null;
    return (
      <span
        title={`Menggantikan ${cutiDariGuruNama} (Cuti)`}
        className="mt-0.5 inline-flex items-center rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 leading-none whitespace-nowrap max-w-full truncate"
      >
        Ganti cuti: {shortenGuruName(cutiDariGuruNama)}
      </span>
    );
  };

  const hasSchoolIdentity = Boolean(
    schoolProfile.nama_sekolah.trim() ||
      schoolProfile.yayasan.trim() ||
      schoolProfile.logo_url.trim() ||
      schoolProfile.npsn.trim() ||
      schoolProfile.alamat.trim() ||
      schoolProfile.telepon.trim() ||
      schoolProfile.email.trim() ||
      schoolProfile.website.trim()
  );

  const schoolMetaLine = [
    schoolProfile.npsn.trim() ? `NPSN ${schoolProfile.npsn.trim()}` : '',
    schoolProfile.alamat.trim(),
    schoolProfile.telepon.trim() ? `Telp. ${schoolProfile.telepon.trim()}` : '',
    schoolProfile.email.trim(),
    schoolProfile.website.trim(),
  ]
    .filter(Boolean)
    .join(' · ');

  const renderBeritaAcaraHeader = (isExport: boolean) => {
    if (!data) return null;
    return (
      <div
        className={`relative overflow-hidden border-b border-teal-800/80 bg-gradient-to-br from-teal-950 via-teal-900 to-emerald-800 text-white ${
          isExport ? 'px-8 py-6 rounded-t-2xl' : 'px-4 py-4 sm:px-7 sm:py-5'
        }`}
      >
        {/* Aksen geometris halus tanpa backdrop-blur agar aman diekspor */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-16 -right-12 h-52 w-52 rounded-full bg-emerald-400/15"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-20 right-36 h-44 w-44 rounded-full bg-cyan-300/10"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-gradient-to-r from-emerald-400 via-cyan-300 to-indigo-400"
        />

        <div className="relative z-10">
          {hasSchoolIdentity && (
            <div
              className={
                isExport
                  ? 'mb-4 flex flex-row items-center justify-between gap-4 border-b border-white/15 pb-4'
                  : 'mb-3.5 sm:mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-white/15 pb-3.5 sm:pb-4'
              }
            >
              <div className="flex items-center gap-3 min-w-0">
                {schoolProfile.logo_url && !logoError && (
                  <div
                    className={`flex shrink-0 items-center justify-center rounded-xl border border-white/30 bg-white shadow-sm ${
                      isExport ? 'h-14 w-14 p-1.5' : 'h-10 w-10 sm:h-14 sm:w-14 p-1 sm:p-1.5'
                    }`}
                  >
                    <img
                      src={schoolProfile.logo_url}
                      alt={schoolProfile.nama_sekolah || 'Logo Sekolah'}
                      referrerPolicy="no-referrer"
                      onError={() => setLogoError(true)}
                      className="h-full w-full object-contain"
                    />
                  </div>
                )}
                <div className="min-w-0">
                  {schoolProfile.yayasan.trim() && (
                    <p
                      className={`font-medium tracking-wide text-emerald-200 ${
                        isExport ? 'text-[11px]' : 'text-[10px] sm:text-[11px]'
                      }`}
                    >
                      {schoolProfile.yayasan.trim()}
                    </p>
                  )}
                  <p
                    className={`font-bold text-white leading-snug ${
                      isExport ? 'text-xl' : 'text-sm sm:text-xl'
                    }`}
                  >
                    {schoolProfile.nama_sekolah.trim() || 'Laporan KBM'}
                  </p>
                  {schoolMetaLine && (
                    <p
                      className={`mt-0.5 text-teal-100/90 leading-snug ${
                        isExport ? 'text-xs' : 'text-[10px] sm:text-xs'
                      }`}
                    >
                      {schoolMetaLine}
                    </p>
                  )}
                </div>
              </div>
              {schoolProfile.tahun_ajaran.trim() && (
                <div
                  className={`inline-flex items-center rounded-lg border border-emerald-300/35 bg-emerald-500/20 font-semibold text-emerald-100 whitespace-nowrap shrink-0 ${
                    isExport
                      ? 'px-3 py-1.5 text-xs self-center'
                      : 'px-2.5 py-1 text-[11px] self-start sm:px-3 sm:py-1.5 sm:text-xs sm:self-center'
                  }`}
                >
                  {schoolProfile.tahun_ajaran.trim()}
                </div>
              )}
            </div>
          )}

          <div
            className={
              isExport
                ? 'flex items-center justify-between gap-4'
                : 'flex flex-col items-start gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4'
            }
          >
            <div className="min-w-0 max-w-full">
              <p
                className={`font-semibold uppercase tracking-wider text-emerald-200 ${
                  isExport ? 'text-xs' : 'text-[10px] sm:text-xs'
                }`}
              >
                Berita Acara Kehadiran Harian
                {!hasSchoolIdentity && schoolProfile.tahun_ajaran.trim()
                  ? ` · ${schoolProfile.tahun_ajaran.trim()}`
                  : ''}
              </p>
              <h2
                className={`mt-1 font-extrabold text-white leading-snug whitespace-nowrap ${
                  isExport ? 'text-2xl' : 'text-[15px] sm:text-2xl'
                }`}
              >
                {formatTanggalIndo(data.tanggal)}
              </h2>
            </div>

            {!data.is_holiday && !isUnfilled && (
              <div
                className={`shrink-0 rounded-2xl border border-white/20 bg-white/10 ${
                  isExport
                    ? 'px-5 py-2.5 text-right'
                    : 'w-full sm:w-auto px-3.5 py-2 sm:px-5 sm:py-2.5 flex items-center justify-between gap-3 sm:block text-left sm:text-right'
                }`}
              >
                <div
                  className={`font-extrabold tracking-tight tabular-nums text-white font-mono leading-none ${
                    isExport ? 'text-4xl' : 'text-xl sm:text-4xl'
                  }`}
                >
                  {data.total_terisi > 0 ? formatPersenIndo(data.persentase) : '—'}
                </div>
                <div
                  className={`text-emerald-100 tabular-nums whitespace-nowrap ${
                    isExport ? 'mt-1 text-xs' : 'sm:mt-1 text-[11px] sm:text-xs'
                  }`}
                >
                  {data.total_hadir}/{data.total_terisi} jam hadir (tanpa piket)
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  const renderPiketAndOpsRow = (isExport: boolean) => {
    const activeOpsItems = [
      {
        key: 'kosong',
        label: 'Tanpa Guru',
        value: operationalSummary.jamKosong,
        cls: 'border-slate-200 bg-white text-slate-700',
        valCls: 'text-slate-900',
      },
      {
        key: 'diganti',
        label: 'Digantikan',
        value: operationalSummary.digantikan,
        cls: 'border-indigo-200 bg-white text-indigo-800',
        valCls: 'text-indigo-900',
      },
      {
        key: 'tugas',
        label: 'Ada Tugas',
        value: operationalSummary.denganTugas,
        cls: 'border-teal-200 bg-white text-teal-800',
        valCls: 'text-teal-900',
      },
      {
        key: 'dinas',
        label: 'Dinas / Titip',
        value: operationalSummary.dinas,
        cls: 'border-sky-200 bg-white text-sky-800',
        valCls: 'text-sky-900',
      },
    ].filter((it) => it.value > 0);

    const hasPiket = uniquePiketTeachers.length > 0;
    const allNormal = activeOpsItems.length === 0;

    return (
      <div
        className={
          hasPiket
            ? isExport
              ? 'grid grid-cols-12 gap-3.5 items-stretch'
              : 'grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch'
            : ''
        }
      >
        {hasPiket && (
          <div
            className={`${
              isExport ? 'col-span-7' : 'lg:col-span-7'
            } rounded-xl border border-teal-200/80 bg-gradient-to-r from-teal-50/90 via-cyan-50/50 to-white px-4 py-3`}
          >
            <div className="flex items-center gap-2 mb-2">
              <Users className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              <h3 className={`${isExport ? 'text-xs' : 'text-[11px] sm:text-xs'} font-semibold text-teal-900`}>
                Petugas Guru Piket{' '}
                <span className="font-normal text-teal-700/80">
                  (tidak masuk persentase)
                </span>
              </h3>
            </div>
            <div className="flex flex-wrap gap-2 text-xs">
              {uniquePiketTeachers.map((p, idx) => (
                <div
                  key={idx}
                  className={`inline-flex ${
                    isExport ? '' : 'flex-wrap'
                  } items-center gap-1.5 rounded-lg border border-teal-200/80 bg-white px-2.5 py-1 text-slate-800 ${
                    isExport ? '' : 'shadow-2xs'
                  }`}
                >
                  <span className="font-semibold">{p.nama}</span>
                  <span className="text-slate-300">·</span>
                  <span className="text-[11px] text-slate-500 tabular-nums">{p.range}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      p.status === 'Hadir'
                        ? 'bg-emerald-50 text-emerald-700'
                        : p.status === 'Belum diisi'
                        ? 'bg-slate-100 text-slate-500'
                        : 'bg-amber-50 text-amber-800'
                    }`}
                  >
                    {p.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div
          className={`${
            hasPiket ? (isExport ? 'col-span-5' : 'lg:col-span-5') : ''
          } rounded-xl border px-4 py-3 flex flex-col justify-between ${
            allNormal
              ? 'border-emerald-200/80 bg-gradient-to-r from-emerald-50/80 to-white'
              : 'border-slate-200 bg-slate-50/80'
          }`}
        >
          <div className="flex items-center gap-2 mb-2">
            {allNormal ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            ) : (
              <ClipboardCheck className="w-3.5 h-3.5 text-slate-600 shrink-0" />
            )}
            <h3
              className={`${isExport ? 'text-xs' : 'text-[11px] sm:text-xs'} font-semibold ${
                allNormal ? 'text-emerald-900' : 'text-slate-800'
              }`}
            >
              Penanganan Jam
            </h3>
          </div>

          {allNormal ? (
            <p className="text-xs text-emerald-800/90 leading-snug">
              Semua jam berjalan normal tanpa pengganti atau dinas.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2 text-xs">
              {activeOpsItems.map((it) => (
                <div
                  key={it.key}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 ${it.cls}`}
                >
                  <span>{it.label}:</span>
                  <strong className={`font-mono tabular-nums ${it.valCls}`}>
                    {it.value} jam
                  </strong>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  };

  const renderBeritaAcaraFooter = (isExport: boolean) => {
    if (!data) return null;
    return (
      <div
        className={`border-t border-slate-200 bg-gradient-to-r from-slate-50 via-white to-teal-50/50 text-slate-600 ${
          isExport
            ? 'px-8 py-3 rounded-b-2xl flex items-center justify-between gap-4 text-xs'
            : 'px-4 py-2.5 sm:px-7 sm:py-3 flex flex-wrap items-center justify-between gap-2 text-[11px] sm:text-xs'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
          <span className="truncate">
            <strong className="text-slate-800">
              {schoolProfile.nama_sekolah.trim() || 'Laporan KBM'}
            </strong>
            {schoolProfile.npsn.trim() ? ` · NPSN ${schoolProfile.npsn.trim()}` : ''}
            {schoolProfile.tahun_ajaran.trim() ? ` · ${schoolProfile.tahun_ajaran.trim()}` : ''}
          </span>
        </div>
        <span className="text-slate-500 whitespace-nowrap shrink-0">
          Dokumen resmi laporan harian · Sistem Laporan KBM
        </span>
      </div>
    );
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col gap-2.5 sm:gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg sm:text-2xl font-bold tracking-tight text-slate-900">
            Berita Acara Harian
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Rekap jam pelajaran harian dan alasan ketidakhadiran.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <div className="flex items-center gap-1.5 flex-1 sm:flex-initial min-w-0">
            <button
              type="button"
              onClick={() => setTanggal((d) => shiftDate(d, -1))}
              className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              aria-label="Hari sebelumnya"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="relative flex-1 min-w-0 sm:flex-initial">
              <Calendar className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                type="date"
                aria-label="Pilih tanggal Berita Acara"
                value={tanggal}
                onChange={(e) => e.target.value && setTanggal(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white pl-9 pr-2.5 py-2 text-xs sm:text-sm font-medium text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none min-h-[40px] sm:min-h-[44px]"
              />
            </div>
            <button
              type="button"
              onClick={() => setTanggal((d) => shiftDate(d, 1))}
              className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              aria-label="Hari berikutnya"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          {tanggal !== initialDate && (
            <button
              type="button"
              onClick={() => setTanggal(initialDate)}
              className="inline-flex items-center rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100 min-h-[40px] sm:min-h-[44px] whitespace-nowrap"
            >
              Hari Ini
            </button>
          )}
        </div>
      </div>

      {/* Action & Filter Bar */}
      {data && !data.is_holiday && (
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5 sm:gap-3">
          {!isUnfilled ? (
            <div className="relative min-w-0">
              <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl overflow-x-auto pr-6 sm:pr-1">
                {(
                  [
                    { id: 'all', label: `Semua (${data.semua_jam.length})` },
                    {
                      id: 'absent_or_empty',
                      label: `Absen/Kosong (${data.tidak_hadir.length + data.total_jam_kosong})`,
                    },
                    { id: 'reguler', label: 'Reguler' },
                    { id: 'P2ATQ', label: 'P2ATQ' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSlotFilter(tab.id)}
                    className={`px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 min-h-[36px] ${
                      slotFilter === tab.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <div className="pointer-events-none sm:hidden absolute inset-y-0 right-0 w-6 rounded-r-xl bg-gradient-to-l from-slate-200/90 to-transparent" />
            </div>
          ) : (
            <div className="text-xs text-slate-500">
              Ekspor dan kirim WhatsApp aktif setelah absensi diisi.
            </div>
          )}

          <div className="flex items-center gap-2 self-end sm:self-auto">
            <button
              type="button"
              disabled={isExportDisabled || !!exporting}
              onClick={() => handleDownloadImage('jpeg')}
              title={isExportDisabled ? 'Isi absensi terlebih dahulu untuk mengekspor' : 'Unduh JPEG'}
              aria-label="Unduh JPEG"
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 sm:px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed min-h-[40px] sm:min-h-[44px] min-w-[42px] whitespace-nowrap"
            >
              <ImageDown className="w-4 h-4 text-slate-700 shrink-0" />
              <span className="hidden sm:inline">
                {exporting === 'jpeg' ? 'Menyiapkan JPEG...' : 'Unduh JPEG'}
              </span>
            </button>
            <button
              type="button"
              disabled={isExportDisabled}
              onClick={handleCopyText}
              title={isExportDisabled ? 'Isi absensi terlebih dahulu untuk menyalin' : 'Salin Teks'}
              aria-label="Salin Teks"
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 sm:px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed min-h-[40px] sm:min-h-[44px] min-w-[42px] whitespace-nowrap"
            >
              {copied ? (
                <Check className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <Copy className="w-4 h-4 text-slate-600 shrink-0" />
              )}
              <span className="hidden sm:inline">{copied ? 'Tersalin' : 'Salin Teks'}</span>
            </button>

            {user && (
              <button
                type="button"
                disabled={isExportDisabled}
                onClick={openWaModal}
                title={isExportDisabled ? 'Isi absensi terlebih dahulu untuk mengirim WA' : 'Kirim ke WhatsApp'}
                aria-label="Kirim ke WhatsApp"
                className="inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-xl bg-teal-700 px-3 sm:px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 disabled:cursor-not-allowed min-h-[40px] sm:min-h-[44px] whitespace-nowrap"
              >
                <MessageSquareShare className="w-4 h-4 shrink-0" />
                <span className="sm:hidden">Kirim WA</span>
                <span className="hidden sm:inline">Kirim ke WhatsApp</span>
              </button>
            )}
          </div>
        </div>
      )}

      {loading && (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Memuat Berita Acara tanggal {tanggal}...
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          {error}
        </div>
      )}

      {!loading && !error && !data && (
        <div className="rounded-2xl border border-slate-200 bg-white px-6 py-12 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
            <CalendarOff className="w-6 h-6" />
          </div>
          <p className="text-sm font-semibold text-slate-800">
            Data Berita Acara belum tersedia
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Coba pilih tanggal lain atau muat ulang halaman.
          </p>
        </div>
      )}

      {!loading && data && (
        <>
          <div ref={cardRef} className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs">
            {renderBeritaAcaraHeader(false)}

            {data.is_holiday ? (
              <div className="px-6 py-12 text-center">
                <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-500">
                  <CalendarOff className="w-6 h-6" />
                </div>
                <p className="text-base font-semibold text-slate-800">
                  Hari Libur — {data.holiday_reason}
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  Tidak ada jadwal KBM dan tidak ada pencatatan kehadiran pada tanggal ini.
                </p>
              </div>
            ) : data.semua_jam.length === 0 ? (
              <div className="px-6 py-12 text-center">
                <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
                  <ClipboardList className="w-6 h-6" />
                </div>
                <p className="text-base font-semibold text-slate-800">
                  Belum ada jadwal KBM pada tanggal ini
                </p>
                <p className="mt-1 text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
                  Belum ada kelas atau jadwal pelajaran yang aktif pada {formatTanggalIndo(data.tanggal)}.
                </p>
                {user && (
                  <Link
                    to="/master?tab=jadwal"
                    className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-4 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100 min-h-[40px]"
                  >
                    Kelola Jadwal
                  </Link>
                )}
              </div>
            ) : isUnfilled ? (
              <div className="px-6 py-14 text-center bg-gradient-to-b from-slate-50/70 to-white">
                <div className="mx-auto mb-3.5 flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-200 bg-amber-50 text-amber-600">
                  <ClipboardList className="w-7 h-7" />
                </div>
                <p className="text-base font-semibold text-slate-800">
                  Belum ada absensi KBM yang diisi
                </p>
                <p className="mt-1.5 text-xs sm:text-sm text-slate-500 max-w-md mx-auto">
                  Berita Acara untuk {formatTanggalIndo(data.tanggal)} akan otomatis tampil setelah kehadiran guru dicatat.
                </p>
                {user && (
                  <Link
                    to={`/input-harian?tanggal=${data.tanggal}`}
                    className="mt-5 inline-flex items-center justify-center rounded-xl bg-teal-700 hover:bg-teal-800 text-white px-4 py-2.5 text-xs sm:text-sm font-semibold min-h-[40px]"
                  >
                    Isi Input Harian
                  </Link>
                )}
              </div>
            ) : (
              <div className="p-4 sm:p-7 space-y-5 sm:space-y-6">
                {/* Daily 3-Card Visual Chart Strip */}
                {chartDataUrl && (
                  <div className="overflow-x-auto">
                    <img
                      src={chartDataUrl}
                      alt="Ringkasan Visual Berita Acara Harian"
                      className="w-full min-w-[680px] sm:min-w-0 h-auto block rounded-xl"
                    />
                  </div>
                )}

                {/* Guru Piket & Penanganan Jam (Opsi C) */}
                {renderPiketAndOpsRow(false)}

                {filteredSlots.length === 0 ? (
                  slotFilter === 'absent_or_empty' ? (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-8 text-center">
                      <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                        <CheckCircle2 className="w-5 h-5" />
                      </div>
                      <p className="text-sm font-semibold text-emerald-900">
                        Tidak ada jam kosong atau ketidakhadiran
                      </p>
                      <p className="mt-1 text-xs text-emerald-800">
                        Seluruh jam pelajaran pada tanggal ini terisi guru dan tidak ada yang berhalangan.
                      </p>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-8 text-center">
                      <p className="text-sm font-semibold text-slate-700">
                        Tidak ada data untuk filter ini
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        Tidak ditemukan baris jam pelajaran pada kategori{' '}
                        <strong>{slotFilter === 'P2ATQ' ? 'P2ATQ' : 'Reguler'}</strong>.
                      </p>
                      <button
                        type="button"
                        onClick={() => setSlotFilter('all')}
                        className="mt-3 inline-flex items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        Tampilkan Semua
                      </button>
                    </div>
                  )
                ) : (
                  <div className="space-y-5 sm:space-y-6">
                    {/* Masing-masing Kelas Reguler (tanpa baris P2ATQ, jam berurutan digabung) */}
                    {regulerClassGroups.length > 0 && (
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                            Kelas Reguler ({regulerClassGroups.length} kelas)
                          </h3>
                          <span className="text-[11px] text-slate-500">
                            Jam berurutan dengan guru & status sama digabung otomatis
                          </span>
                        </div>
                        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 sm:gap-4 items-start">
                          {regulerClassGroups.map((group) => {
                            const theme = getGradeTheme(group.kelasNama);
                            const classPct =
                              group.terisi > 0 ? Math.round((group.hadir / group.terisi) * 100) : null;
                            return (
                              <div
                                key={group.kelasNama}
                                className={`rounded-xl border ${theme.border} overflow-hidden bg-white shadow-2xs`}
                              >
                                <div className={`${theme.headerBg} px-3.5 py-2 flex items-center justify-between gap-2`}>
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span className="font-mono text-xs font-bold tracking-wide">
                                      Kelas {group.kelasNama}
                                    </span>
                                    {group.p2atqRange && (
                                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap ${theme.badgeBg}`}>
                                        P2ATQ: Jam {group.p2atqRange}
                                      </span>
                                    )}
                                  </div>
                                  <span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold font-mono tabular-nums whitespace-nowrap ${theme.badgeBg}`}>
                                    {classPct !== null ? `${group.hadir}/${group.terisi} · ${classPct}%` : `${group.rawRows.length} jam`}
                                  </span>
                                </div>

                                {/* Mobile Compact Card List */}
                                <div className="sm:hidden divide-y divide-slate-100">
                                  {group.mergedRows.map((row) => {
                                    const isEmptySlot = !row.ada_guru;
                                    const isAbsent =
                                      row.ada_guru && row.status !== '' && row.status !== 'Hadir';
                                    const reasonText = renderKeteranganReason(row);
                                    const showExtraLine =
                                      reasonText !== '—' ||
                                      Boolean(row.tugas || row.pengganti_guru_nama) ||
                                      (isAbsent && row.tugas === 'Tidak');
                                    const jamLabel =
                                      row.jamStart === row.jamEnd
                                        ? String(row.jamStart)
                                        : `${row.jamStart}–${row.jamEnd}`;

                                    return (
                                      <div
                                        key={`${row.kelas_id}-${row.jamStart}-${row.jamEnd}`}
                                        className={`px-3 py-2.5 text-xs ${
                                          isEmptySlot
                                            ? 'bg-slate-50/80 text-slate-500'
                                            : isAbsent
                                            ? 'bg-amber-50/50'
                                            : ''
                                        }`}
                                      >
                                        <div className="flex items-start justify-between gap-2">
                                          <div className="flex items-start gap-2 min-w-0">
                                            <span className={`mt-0.5 inline-flex h-5 min-w-7 px-1 shrink-0 items-center justify-center rounded-md border font-mono text-[10px] font-bold tabular-nums ${theme.jamPill}`}>
                                              {jamLabel}
                                            </span>
                                            <div className="min-w-0">
                                              {isEmptySlot ? (
                                                <>
                                                  <div className="text-[11px] text-slate-400 leading-snug">—</div>
                                                  <div className="italic text-slate-400 leading-snug">
                                                    Tidak ada guru
                                                  </div>
                                                </>
                                              ) : (
                                                <>
                                                  <div className="text-[11px] text-slate-500 leading-snug">
                                                    {row.mapel}
                                                  </div>
                                                  <div className="font-medium text-slate-900 leading-snug break-words">
                                                    {row.guru_nama}
                                                  </div>
                                                  {renderCutiBadge(row.cuti_dari_guru_nama)}
                                                </>
                                              )}
                                            </div>
                                          </div>
                                          <div className="shrink-0">{renderSlotStatusBadge(row)}</div>
                                        </div>

                                        {showExtraLine && (
                                          <div className="mt-1.5 pl-9 space-y-0.5 text-[11px] leading-snug">
                                            {reasonText !== '—' && (
                                              <div className={isAbsent ? 'font-medium text-slate-900' : 'text-slate-500'}>
                                                {reasonText}
                                              </div>
                                            )}
                                            {(row.tugas || row.pengganti_guru_nama || (isAbsent && row.tugas === 'Tidak')) && (
                                              <div className="text-slate-700">
                                                {row.tugas ? `Tugas: ${row.tugas}` : ''}
                                                {row.tugas && (row.pengganti_guru_nama || (isAbsent && row.tugas === 'Tidak')) ? ' · ' : ''}
                                                {row.pengganti_guru_nama ? (
                                                  <>
                                                    Pengganti:{' '}
                                                    <span className="font-medium">
                                                      {row.pengganti_guru_nama}
                                                    </span>
                                                  </>
                                                ) : isAbsent && row.tugas === 'Tidak' ? (
                                                  <span className="italic text-slate-400">
                                                    Tanpa pengganti
                                                  </span>
                                                ) : null}
                                              </div>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>

                                {/* Desktop/Tablet Table */}
                                <div className="hidden sm:block overflow-x-auto">
                                  <table className="w-full text-left border-collapse text-[11px] sm:text-xs">
                                    <thead>
                                      <tr className="border-b border-slate-200 bg-slate-50/70 font-semibold text-slate-600">
                                        <th className="py-1.5 px-2 w-12">Jam</th>
                                        <th className="py-1.5 px-2">Mapel</th>
                                        <th className="py-1.5 px-2">Guru</th>
                                        <th className="py-1.5 px-2">Status</th>
                                        <th className="py-1.5 px-2">Keterangan</th>
                                        <th className="py-1.5 px-2">Tugas</th>
                                        <th className="py-1.5 px-2">Pengganti</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {group.mergedRows.map((row) => {
                                        const isEmptySlot = !row.ada_guru;
                                        const isAbsent =
                                          row.ada_guru && row.status !== '' && row.status !== 'Hadir';
                                        const jamLabel =
                                          row.jamStart === row.jamEnd
                                            ? String(row.jamStart)
                                            : `${row.jamStart}–${row.jamEnd}`;
                                        return (
                                          <tr
                                            key={`${row.kelas_id}-${row.jamStart}-${row.jamEnd}`}
                                            className={
                                              isEmptySlot
                                                ? 'bg-slate-50/80 text-slate-500'
                                                : isAbsent
                                                ? 'bg-amber-50/50'
                                                : 'hover:bg-slate-50/60'
                                            }
                                          >
                                            <td className="py-1.5 px-2 font-mono tabular-nums text-slate-700 font-semibold whitespace-nowrap align-top">
                                              {jamLabel}
                                            </td>
                                            <td className="py-1.5 px-2 text-slate-700 align-top">
                                              {isEmptySlot ? '—' : row.mapel}
                                            </td>
                                            <td className="py-1.5 px-2 font-medium text-slate-900 align-top">
                                              {isEmptySlot ? (
                                                <span className="italic font-normal text-slate-400">
                                                  Tidak ada guru
                                                </span>
                                              ) : (
                                                <div className="min-w-0">
                                                  <div>{row.guru_nama}</div>
                                                  {renderCutiBadge(row.cuti_dari_guru_nama)}
                                                </div>
                                              )}
                                            </td>
                                            <td className="py-1.5 px-2 align-top">{renderSlotStatusBadge(row)}</td>
                                            <td
                                              className={`py-1.5 px-2 align-top ${
                                                isAbsent ? 'font-medium text-slate-900' : 'text-slate-500'
                                              }`}
                                            >
                                              {renderKeteranganReason(row)}
                                            </td>
                                            <td className="py-1.5 px-2 text-slate-700 whitespace-nowrap align-top">
                                              {row.tugas || '—'}
                                            </td>
                                            <td className="py-1.5 px-2 text-slate-800 align-top">
                                              {renderPenggantiCell(row)}
                                            </td>
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Semua Kelas P2ATQ digabung ke dalam 1 tabel tersendiri */}
                    {p2atqSlots.length > 0 && (
                      <div className="rounded-xl border border-emerald-200 overflow-hidden bg-white shadow-2xs">
                        <div className="bg-gradient-to-r from-emerald-700 to-teal-600 text-white px-4 py-2 flex items-center justify-between gap-2">
                          <h3 className="text-xs sm:text-sm font-bold tracking-wide">
                            Kelas P2ATQ
                          </h3>
                          <span className="rounded-md bg-white/20 px-2 py-0.5 text-[11px] font-semibold font-mono tabular-nums">
                            {p2atqSlots.length} jam
                          </span>
                        </div>

                        {/* Mobile Compact Card List untuk P2ATQ */}
                        <div className="sm:hidden divide-y divide-slate-100">
                          {mergedP2atqSlots.map((row) => {
                            const isEmptySlot = !row.ada_guru;
                            const isAbsent =
                              row.ada_guru && row.status !== '' && row.status !== 'Hadir';
                            const reasonText = renderKeteranganReason(row);
                            const showExtraLine =
                              isAbsent ||
                              isEmptySlot ||
                              reasonText !== '—' ||
                              Boolean(row.pengganti_guru_nama || row.tugas);
                            const jamLabel =
                              row.jamStart === row.jamEnd
                                ? `Jam ${row.jamStart}`
                                : `Jam ${row.jamStart}–${row.jamEnd}`;

                            return (
                              <div
                                key={`${row.kelas_id}-${row.jamStart}-${row.jamEnd}`}
                                className={`px-3 py-2.5 text-xs ${
                                  isEmptySlot
                                    ? 'bg-slate-50/80 text-slate-500'
                                    : isAbsent
                                    ? 'bg-amber-50/50'
                                    : ''
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                                      <span className="font-mono font-semibold text-slate-900">
                                        {row.kelas_nama}
                                      </span>
                                      <span>·</span>
                                      <span className="font-mono tabular-nums">{jamLabel}</span>
                                      {!isEmptySlot && row.mapel && (
                                        <>
                                          <span>·</span>
                                          <span className="truncate">{row.mapel}</span>
                                        </>
                                      )}
                                    </div>
                                    <div className="mt-0.5 font-medium text-slate-900 leading-snug">
                                      {isEmptySlot ? (
                                        <span className="italic font-normal text-slate-400">Tidak ada guru</span>
                                      ) : (
                                        <>
                                          <div>{row.guru_nama}</div>
                                          {renderCutiBadge(row.cuti_dari_guru_nama)}
                                        </>
                                      )}
                                    </div>
                                  </div>
                                  <div className="shrink-0">{renderSlotStatusBadge(row)}</div>
                                </div>

                                {showExtraLine && (
                                  <div className="mt-1.5 space-y-0.5 text-[11px] leading-snug">
                                    {reasonText !== '—' && (
                                      <div className={isAbsent ? 'font-medium text-slate-900' : 'text-slate-500'}>
                                        {reasonText}
                                      </div>
                                    )}
                                    {(row.tugas || row.pengganti_guru_nama || (isAbsent && row.tugas === 'Tidak')) && (
                                      <div className="text-slate-700">
                                        {row.tugas ? `Tugas: ${row.tugas}` : ''}
                                        {row.tugas && (row.pengganti_guru_nama || (isAbsent && row.tugas === 'Tidak')) ? ' · ' : ''}
                                        {row.pengganti_guru_nama ? (
                                          <>
                                            Pengganti:{' '}
                                            <span className="font-medium">
                                              {row.pengganti_guru_nama}
                                            </span>
                                          </>
                                        ) : isAbsent && row.tugas === 'Tidak' ? (
                                          <span className="italic text-slate-400">
                                            Tanpa pengganti
                                          </span>
                                        ) : null}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {/* Desktop/Tablet Table */}
                        <div className="hidden sm:block overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="border-b border-slate-200 bg-emerald-50/40 font-semibold text-slate-600">
                                <th className="py-2 px-2.5">Kelas</th>
                                <th className="py-2 px-2.5">Jam</th>
                                <th className="py-2 px-2.5">Mapel</th>
                                <th className="py-2 px-2.5">Guru</th>
                                <th className="py-2 px-2.5">Status</th>
                                <th className="py-2 px-2.5">Keterangan</th>
                                <th className="py-2 px-2.5">Tugas</th>
                                <th className="py-2 px-2.5">Pengganti</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {mergedP2atqSlots.map((row) => {
                                const isEmptySlot = !row.ada_guru;
                                const isAbsent =
                                  row.ada_guru && row.status !== '' && row.status !== 'Hadir';
                                const jamLabel =
                                  row.jamStart === row.jamEnd
                                    ? String(row.jamStart)
                                    : `${row.jamStart}–${row.jamEnd}`;
                                return (
                                  <tr
                                    key={`${row.kelas_id}-${row.jamStart}-${row.jamEnd}`}
                                    className={
                                      isEmptySlot
                                        ? 'bg-slate-50/80 text-slate-500'
                                        : isAbsent
                                        ? 'bg-amber-50/50'
                                        : 'hover:bg-slate-50/60'
                                    }
                                  >
                                    <td className="py-1.5 px-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap align-top">
                                      {row.kelas_nama}
                                    </td>
                                    <td className="py-1.5 px-2.5 font-mono tabular-nums text-slate-700 whitespace-nowrap align-top">
                                      {jamLabel}
                                    </td>
                                    <td className="py-1.5 px-2.5 text-slate-700 align-top">
                                      {isEmptySlot ? '—' : row.mapel}
                                    </td>
                                    <td className="py-1.5 px-2.5 font-medium text-slate-900 align-top">
                                      {isEmptySlot ? (
                                        <span className="italic text-slate-400">Tidak ada guru</span>
                                      ) : (
                                        <div className="min-w-0">
                                          <div>{row.guru_nama}</div>
                                          {renderCutiBadge(row.cuti_dari_guru_nama)}
                                        </div>
                                      )}
                                    </td>
                                    <td className="py-1.5 px-2.5 align-top">{renderSlotStatusBadge(row)}</td>
                                    <td
                                      className={`py-1.5 px-2.5 align-top ${
                                        isAbsent ? 'font-medium text-slate-900' : 'text-slate-500'
                                      }`}
                                    >
                                      {renderKeteranganReason(row)}
                                    </td>
                                    <td className="py-1.5 px-2.5 text-slate-700 align-top">
                                      {row.tugas || '—'}
                                    </td>
                                    <td className="py-1.5 px-2.5 text-slate-800 align-top">
                                      {renderPenggantiCell(row)}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {renderBeritaAcaraFooter(false)}
          </div>

          {/* Dedicated Off-screen Export Canvas (Lebar Tetap 1240px, Bebas Breakpoint Viewport) */}
          <div
            aria-hidden="true"
            style={{ position: 'fixed', left: '-12000px', top: 0, pointerEvents: 'none', zIndex: -1 }}
          >
            <div
              ref={exportRef}
              style={{ width: '1240px' }}
              className="bg-white border border-slate-200 rounded-2xl text-slate-900 overflow-hidden"
            >
              {renderBeritaAcaraHeader(true)}

              {data.is_holiday ? (
                <div className="p-10 text-center">
                  <p className="text-base font-semibold text-slate-800">
                    Hari Libur — {data.holiday_reason}
                  </p>
                  <p className="mt-1 text-sm text-slate-500">
                    Tidak ada jadwal KBM dan tidak ada pencatatan kehadiran pada tanggal ini.
                  </p>
                </div>
              ) : data.semua_jam.length === 0 ? (
                <div className="p-10 text-center">
                  <p className="text-base font-semibold text-slate-800">
                    Belum ada jadwal KBM pada tanggal ini
                  </p>
                  <p className="mt-1 text-sm text-slate-500">
                    Belum ada kelas atau jadwal pelajaran yang aktif pada {formatTanggalIndo(data.tanggal)}.
                  </p>
                </div>
              ) : isUnfilled ? (
                <div className="p-12 text-center bg-slate-50">
                  <p className="text-base font-semibold text-slate-800">
                    Belum ada absensi KBM yang diisi
                  </p>
                  <p className="mt-1 text-sm text-slate-500">
                    Berita Acara untuk {formatTanggalIndo(data.tanggal)} akan tersedia setelah kehadiran guru dicatat.
                  </p>
                </div>
              ) : (
                <div className="p-7 space-y-5">
                  {chartDataUrl && (
                    <img
                      src={chartDataUrl}
                      alt="Ringkasan Visual Berita Acara Harian"
                      className="w-full h-auto block rounded-xl"
                    />
                  )}

                  {renderPiketAndOpsRow(true)}

                  {regulerClassGroups.length > 0 && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-bold text-slate-900">
                          Kelas Reguler ({regulerClassGroups.length} kelas)
                        </h3>
                        <span className="text-[11px] text-slate-500">
                          Jam berurutan dengan guru & status sama digabung
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-4 items-start">
                        {regulerClassGroups.map((group) => {
                          const theme = getGradeTheme(group.kelasNama);
                          const classPct =
                            group.terisi > 0 ? Math.round((group.hadir / group.terisi) * 100) : null;
                          return (
                            <div
                              key={group.kelasNama}
                              className={`rounded-xl border ${theme.border} overflow-hidden bg-white`}
                            >
                              <div className={`${theme.headerBg} px-3.5 py-2 flex items-center justify-between gap-2`}>
                                <div className="flex items-center gap-2">
                                  <span className="font-mono text-xs font-bold tracking-wide">
                                    Kelas {group.kelasNama}
                                  </span>
                                  {group.p2atqRange && (
                                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap ${theme.badgeBg}`}>
                                      P2ATQ: Jam {group.p2atqRange}
                                    </span>
                                  )}
                                </div>
                                <span className={`rounded-md px-2 py-0.5 text-[11px] font-semibold font-mono tabular-nums whitespace-nowrap ${theme.badgeBg}`}>
                                  {classPct !== null ? `${group.hadir}/${group.terisi} · ${classPct}%` : `${group.rawRows.length} jam`}
                                </span>
                              </div>
                              <table className="w-full text-left border-collapse text-[11px]">
                                <thead>
                                  <tr className="border-b border-slate-200 bg-slate-50/70 font-semibold text-slate-600">
                                    <th className="py-1.5 px-1.5 w-11">Jam</th>
                                    <th className="py-1.5 px-1.5">Mapel</th>
                                    <th className="py-1.5 px-1.5">Guru</th>
                                    <th className="py-1.5 px-1.5">Status</th>
                                    <th className="py-1.5 px-1.5">Keterangan</th>
                                    <th className="py-1.5 px-1.5">Tugas</th>
                                    <th className="py-1.5 px-1.5">Pengganti</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                  {group.mergedRows.map((row) => {
                                    const isEmptySlot = !row.ada_guru;
                                    const isAbsent =
                                      row.ada_guru && row.status !== '' && row.status !== 'Hadir';
                                    const jamLabel =
                                      row.jamStart === row.jamEnd
                                        ? String(row.jamStart)
                                        : `${row.jamStart}–${row.jamEnd}`;
                                    return (
                                      <tr
                                        key={`${row.kelas_id}-${row.jamStart}-${row.jamEnd}`}
                                        className={
                                          isEmptySlot
                                            ? 'bg-slate-50/80 text-slate-500'
                                            : isAbsent
                                            ? 'bg-amber-50/50'
                                            : ''
                                        }
                                      >
                                        <td className="py-1.5 px-1.5 font-mono tabular-nums text-slate-700 font-semibold align-top whitespace-nowrap">
                                          {jamLabel}
                                        </td>
                                        <td className="py-1.5 px-1.5 text-slate-700 align-top">
                                          {isEmptySlot ? '—' : row.mapel}
                                        </td>
                                        <td className="py-1.5 px-1.5 font-medium text-slate-900 align-top">
                                          {isEmptySlot ? (
                                            <span className="italic font-normal text-slate-400">
                                              Tidak ada guru
                                            </span>
                                          ) : (
                                            <div>
                                              <div>{row.guru_nama}</div>
                                              {renderCutiBadge(row.cuti_dari_guru_nama)}
                                            </div>
                                          )}
                                        </td>
                                        <td className="py-1.5 px-1.5 align-top">{renderSlotStatusBadge(row)}</td>
                                        <td
                                          className={`py-1.5 px-1.5 align-top ${
                                            isAbsent ? 'font-medium text-slate-900' : 'text-slate-500'
                                          }`}
                                        >
                                          {renderKeteranganReason(row)}
                                        </td>
                                        <td className="py-1.5 px-1.5 text-slate-700 align-top whitespace-nowrap">
                                          {row.tugas || '—'}
                                        </td>
                                        <td className="py-1.5 px-1.5 text-slate-800 align-top">
                                          {renderPenggantiCell(row)}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {p2atqSlots.length > 0 && (
                    <div className="rounded-xl border border-emerald-200 overflow-hidden bg-white">
                      <div className="bg-gradient-to-r from-emerald-700 to-teal-600 text-white px-4 py-2 flex items-center justify-between gap-2">
                        <h3 className="text-sm font-bold tracking-wide">Kelas P2ATQ</h3>
                        <span className="rounded-md bg-white/20 px-2 py-0.5 text-[11px] font-semibold font-mono tabular-nums">
                          {p2atqSlots.length} jam
                        </span>
                      </div>
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 bg-emerald-50/40 font-semibold text-slate-600">
                            <th className="py-2 px-2.5">Kelas</th>
                            <th className="py-2 px-2.5">Jam</th>
                            <th className="py-2 px-2.5">Mapel</th>
                            <th className="py-2 px-2.5">Guru</th>
                            <th className="py-2 px-2.5">Status</th>
                            <th className="py-2 px-2.5">Keterangan</th>
                            <th className="py-2 px-2.5">Tugas</th>
                            <th className="py-2 px-2.5">Pengganti</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {mergedP2atqSlots.map((row) => {
                            const isEmptySlot = !row.ada_guru;
                            const isAbsent =
                              row.ada_guru && row.status !== '' && row.status !== 'Hadir';
                            const jamLabel =
                              row.jamStart === row.jamEnd
                                ? String(row.jamStart)
                                : `${row.jamStart}–${row.jamEnd}`;
                            return (
                              <tr
                                key={`${row.kelas_id}-${row.jamStart}-${row.jamEnd}`}
                                className={
                                  isEmptySlot
                                    ? 'bg-slate-50/80 text-slate-500'
                                    : isAbsent
                                    ? 'bg-amber-50/50'
                                    : ''
                                }
                              >
                                <td className="py-1.5 px-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap align-top">
                                  {row.kelas_nama}
                                </td>
                                <td className="py-1.5 px-2.5 font-mono tabular-nums text-slate-700 whitespace-nowrap align-top">
                                  {jamLabel}
                                </td>
                                <td className="py-1.5 px-2.5 text-slate-700 align-top">
                                  {isEmptySlot ? '—' : row.mapel}
                                </td>
                                <td className="py-1.5 px-2.5 font-medium text-slate-900 align-top">
                                  {isEmptySlot ? (
                                    <span className="italic text-slate-400">Tidak ada guru</span>
                                  ) : (
                                    <div>
                                      <div>{row.guru_nama}</div>
                                      {renderCutiBadge(row.cuti_dari_guru_nama)}
                                    </div>
                                  )}
                                </td>
                                <td className="py-1.5 px-2.5 align-top">{renderSlotStatusBadge(row)}</td>
                                <td
                                  className={`py-1.5 px-2.5 align-top ${
                                    isAbsent ? 'font-medium text-slate-900' : 'text-slate-500'
                                  }`}
                                >
                                  {renderKeteranganReason(row)}
                                </td>
                                <td className="py-1.5 px-2.5 text-slate-700 align-top">
                                  {row.tugas || '—'}
                                </td>
                                <td className="py-1.5 px-2.5 text-slate-800 align-top">
                                  {renderPenggantiCell(row)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {renderBeritaAcaraFooter(true)}
            </div>
          </div>
        </>
      )}

      {/* Send to WhatsApp via Supabase Edge Function Modal */}
      {wahaOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4">
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm sm:text-base font-semibold text-slate-900">
                Kirim Berita Acara ke WhatsApp
              </h3>
              <button
                type="button"
                disabled={sendingWa}
                onClick={() => !sendingWaRef.current && setWahaOpen(false)}
                className="p-2 text-slate-400 hover:text-slate-700 disabled:opacity-40 rounded-lg min-h-[40px] min-w-[40px] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Gambar Berita Acara dirender langsung lalu dikirim lewat Supabase Edge Function{' '}
              <code>{wahaSettings?.edge_function_name || 'send-waha'}</code>.
            </p>

            <form onSubmit={handleSendWhatsApp} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Pilih Grup WhatsApp Tujuan
                </label>
                {wahaSettings && wahaSettings.groups.length > 0 ? (
                  <select
                    value={selectedGroupId}
                    onChange={(e) => setSelectedGroupId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 min-h-[44px]"
                  >
                    {wahaSettings.groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} ({g.chatId})
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                    Belum ada grup tujuan terdaftar. Admin dapat menambahkan grup di menu Kelola Master.
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Keterangan Pesan (Caption)
                </label>
                <textarea
                  rows={3}
                  value={waCaption}
                  onChange={(e) => setWaCaption(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={sendingWa}
                  onClick={() => !sendingWaRef.current && setWahaOpen(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 min-h-[44px]"
                >
                  Tutup
                </button>
                <button
                  type="submit"
                  disabled={sendingWa || !selectedGroupId}
                  className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60 disabled:cursor-not-allowed min-h-[44px]"
                >
                  {sendingWa ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                  {sendingWa ? 'Mengirim...' : 'Kirim Sekarang'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
