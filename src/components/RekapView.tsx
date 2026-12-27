import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  Search,
  X,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import {
  exportRekapExcel,
  exportRekapPDF,
  formatPersenIndo,
} from '../lib/exportUtils.ts';
import { useKbmCache } from '../lib/KbmCacheContext.tsx';
import { fetchPublicGuru, fetchRekapRange } from '../lib/kbmSupabaseService.ts';
import type {
  AttendanceStatus,
  Guru,
  RekapGuruSummary,
  RekapRawRow,
  SchoolProfile,
} from '../types/kbm.ts';
import { RekapCharts } from './RekapCharts.tsx';
import { useToast } from './ToastProvider.tsx';

interface RekapViewProps {
  todayDate: string;
  schoolProfile?: SchoolProfile;
}

type SortKey = 'kode-asc' | 'persen-asc' | 'persen-desc' | 'absen-desc' | 'nama-asc';

function shiftDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function hasAnyRekapActivity(s: RekapGuruSummary): boolean {
  return (
    s.hadir +
      s.izin +
      s.sakit +
      s.alpha +
      s.cuti +
      s.total_mengajar +
      s.piket_hadir +
      s.piket_total >
    0
  );
}

const STATUS_BADGE_CLASS: Record<AttendanceStatus, string> = {
  Hadir: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Izin: 'bg-sky-50 text-sky-800 border-sky-200',
  Sakit: 'bg-amber-50 text-amber-800 border-amber-200',
  Alpha: 'bg-rose-50 text-rose-800 border-rose-200',
  Cuti: 'bg-indigo-50 text-indigo-800 border-indigo-200',
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const RekapView: React.FC<RekapViewProps> = ({ todayDate, schoolProfile }) => {
  const { toastSuccess, toastError, toastInfo } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    remembered,
    setRememberedRekap,
    getRekapCache,
    setRekapCache,
    getPublicGuruCache,
    setPublicGuruCache,
    isEntryFresh,
  } = useKbmCache();

  const urlMode = searchParams.get('mode');
  const urlStart = searchParams.get('dari');
  const urlEnd = searchParams.get('sampai');
  const urlGuru = searchParams.get('guru');

  const mode: 'all' | 'single' =
    urlMode === 'single' || urlMode === 'all' ? urlMode : remembered.rekap.mode;
  const rawStartDate =
    urlStart && DATE_RE.test(urlStart) ? urlStart : remembered.rekap.startDate;
  const rawEndDate =
    urlEnd && DATE_RE.test(urlEnd) ? urlEnd : remembered.rekap.endDate;
  const startDate = rawStartDate <= rawEndDate ? rawStartDate : rawEndDate;
  const endDate = rawStartDate <= rawEndDate ? rawEndDate : rawStartDate;

  const parsedUrlGuru = urlGuru ? Number(urlGuru) : 0;
  const selectedGuruId =
    Number.isFinite(parsedUrlGuru) && parsedUrlGuru > 0
      ? parsedUrlGuru
      : remembered.rekap.selectedGuruId;

  const cacheKey = `${startDate}|${endDate}|${mode === 'single' ? selectedGuruId : 'all'}`;
  const initialCachedRekap = getRekapCache(cacheKey);
  const initialCachedGuru = getPublicGuruCache();

  const [teachers, setTeachers] = useState<Guru[]>(() => initialCachedGuru?.data ?? []);
  const [summaries, setSummaries] = useState<RekapGuruSummary[]>(
    () => initialCachedRekap?.data.summaries ?? []
  );
  const [rawRows, setRawRows] = useState<RekapRawRow[]>(
    () => initialCachedRekap?.data.rawRows ?? []
  );
  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [onlyAbsent, setOnlyAbsent] = useState(false);
  const [sortBy, setSortBy] = useState<SortKey>('kode-asc');
  const [loading, setLoading] = useState(() => !initialCachedRekap);
  const [error, setError] = useState<string | null>(null);
  const [activeGuruIdsByRange, setActiveGuruIdsByRange] = useState<{
    rangeKey: string;
    ids: number[];
  } | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const updateRekapParams = useCallback(
    (
      patch: Partial<{
        mode: 'all' | 'single';
        startDate: string;
        endDate: string;
        selectedGuruId: number;
      }>
    ) => {
      const next = {
        mode: patch.mode ?? mode,
        startDate: patch.startDate ?? startDate,
        endDate: patch.endDate ?? endDate,
        selectedGuruId: patch.selectedGuruId ?? selectedGuruId,
      };
      setRememberedRekap(next);
      const p = new URLSearchParams();
      p.set('mode', next.mode);
      p.set('dari', next.startDate);
      p.set('sampai', next.endDate);
      if (next.mode === 'single' && next.selectedGuruId > 0) {
        p.set('guru', String(next.selectedGuruId));
      }
      setSearchParams(p, { replace: true });
    },
    [mode, startDate, endDate, selectedGuruId, setRememberedRekap, setSearchParams]
  );

  const setMode = (nextMode: 'all' | 'single') => updateRekapParams({ mode: nextMode });
  const setSelectedGuruId = (nextGuruId: number) =>
    updateRekapParams({ selectedGuruId: nextGuruId });

  const handleStartDateChange = (nextStart: string) => {
    if (!nextStart) return;
    if (nextStart > endDate) {
      updateRekapParams({ startDate: nextStart, endDate: nextStart });
      toastInfo('Tanggal akhir disesuaikan mengikuti tanggal mulai.');
    } else {
      updateRekapParams({ startDate: nextStart });
    }
  };

  const handleEndDateChange = (nextEnd: string) => {
    if (!nextEnd) return;
    if (nextEnd < startDate) {
      updateRekapParams({ startDate: nextEnd, endDate: nextEnd });
      toastInfo('Tanggal mulai disesuaikan mengikuti tanggal akhir.');
    } else {
      updateRekapParams({ endDate: nextEnd });
    }
  };

  useEffect(() => {
    setRememberedRekap({ mode, startDate, endDate, selectedGuruId });
    const wantGuru = mode === 'single' && selectedGuruId > 0 ? String(selectedGuruId) : null;
    if (
      urlMode !== mode ||
      urlStart !== startDate ||
      urlEnd !== endDate ||
      (urlGuru || null) !== wantGuru
    ) {
      const p = new URLSearchParams();
      p.set('mode', mode);
      p.set('dari', startDate);
      p.set('sampai', endDate);
      if (wantGuru) p.set('guru', wantGuru);
      setSearchParams(p, { replace: true });
    }
  }, [
    mode,
    startDate,
    endDate,
    selectedGuruId,
    urlMode,
    urlStart,
    urlEnd,
    urlGuru,
    setRememberedRekap,
    setSearchParams,
  ]);

  useEffect(() => {
    const cachedGuru = getPublicGuruCache();
    if (cachedGuru) {
      setTeachers(cachedGuru.data);
      if (cachedGuru.data.length > 0 && selectedGuruId === 0) {
        updateRekapParams({ selectedGuruId: cachedGuru.data[0].id });
      }
      if (isEntryFresh(cachedGuru)) return;
    }

    fetchPublicGuru()
      .then((list) => {
        setPublicGuruCache(list);
        setTeachers(list);
        if (list.length > 0 && selectedGuruId === 0) {
          updateRekapParams({ selectedGuruId: list[0].id });
        }
      })
      .catch(() => {});
  }, [getPublicGuruCache, isEntryFresh, selectedGuruId, setPublicGuruCache, updateRekapParams]);

  const loadRekap = useCallback(async () => {
    if (mode === 'single' && !selectedGuruId) return;
    const key = `${startDate}|${endDate}|${mode === 'single' ? selectedGuruId : 'all'}`;
    const cached = getRekapCache(key);
    if (cached) {
      setSummaries(cached.data.summaries);
      setRawRows(cached.data.rawRows);
      setLoading(false);
      setError(null);
      if (isEntryFresh(cached)) return;
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const res = await fetchRekapRange(
        startDate,
        endDate,
        mode === 'single' ? selectedGuruId : undefined
      );
      const normalized = {
        summaries: res.summaries || [],
        rawRows: res.rawRows || [],
      };
      setRekapCache(key, normalized);
      setSummaries(normalized.summaries);
      setRawRows(normalized.rawRows);
      if (mode === 'all') {
        setActiveGuruIdsByRange({
          rangeKey: `${startDate}|${endDate}`,
          ids: normalized.summaries.filter(hasAnyRekapActivity).map((s) => s.guru_id),
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memuat rekap kehadiran.';
      if (!cached) setError(msg);
      toastError(msg);
    } finally {
      setLoading(false);
    }
  }, [
    mode,
    startDate,
    endDate,
    selectedGuruId,
    getRekapCache,
    isEntryFresh,
    setRekapCache,
    toastError,
  ]);

  useEffect(() => {
    loadRekap();
  }, [loadRekap]);

  // Hide teachers with 0 across all rekap metrics (no teaching & no piket hours)
  const activeSummaries = useMemo(
    () => summaries.filter(hasAnyRekapActivity),
    [summaries]
  );

  useEffect(() => {
    if (mode === 'all' && activeSummaries.length > 0) {
      setActiveGuruIdsByRange({
        rangeKey: `${startDate}|${endDate}`,
        ids: activeSummaries.map((s) => s.guru_id),
      });
    }
  }, [mode, startDate, endDate, activeSummaries]);

  const filteredSummaries = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = activeSummaries.filter((s) => {
      if (onlyAbsent && s.izin + s.sakit + s.alpha + s.cuti === 0) return false;
      if (!q) return true;
      return (
        s.guru_nama.toLowerCase().includes(q) || s.guru_kode.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'kode-asc') {
        return a.guru_kode.localeCompare(b.guru_kode, 'id', {
          numeric: true,
          sensitivity: 'base',
        });
      }
      if (sortBy === 'nama-asc') {
        return a.guru_nama.localeCompare(b.guru_nama, 'id', { sensitivity: 'base' });
      }
      if (sortBy === 'persen-asc') {
        const pa = a.total_mengajar > 0 ? a.persentase : 101;
        const pb = b.total_mengajar > 0 ? b.persentase : 101;
        if (pa !== pb) return pa - pb;
        return a.guru_kode.localeCompare(b.guru_kode, 'id', { numeric: true });
      }
      if (sortBy === 'persen-desc') {
        const pa = a.total_mengajar > 0 ? a.persentase : -1;
        const pb = b.total_mengajar > 0 ? b.persentase : -1;
        if (pb !== pa) return pb - pa;
        return a.guru_kode.localeCompare(b.guru_kode, 'id', { numeric: true });
      }
      // absen-desc
      const aa = a.izin + a.sakit + a.alpha + a.cuti;
      const ab = b.izin + b.sakit + b.alpha + b.cuti;
      if (ab !== aa) return ab - aa;
      return a.guru_kode.localeCompare(b.guru_kode, 'id', { numeric: true });
    });
  }, [activeSummaries, search, onlyAbsent, sortBy]);

  // Keep rawRows aligned with visible teachers when searching/filtering in 'all' mode
  const filteredRawRows = useMemo(() => {
    if (mode === 'single') return rawRows;
    const allowedCodes = new Set(filteredSummaries.map((s) => s.guru_kode));
    return rawRows.filter((r) => allowedCodes.has(r.guru_kode));
  }, [mode, rawRows, filteredSummaries]);

  const singleSummary = mode === 'single' ? summaries[0] || null : null;
  const singleHasActivity = singleSummary ? hasAnyRekapActivity(singleSummary) : false;

  const prefix =
    mode === 'single' && singleSummary
      ? `rekap-${singleSummary.guru_kode}`
      : 'rekap-semua-guru';

  const exportDisabled = loading || filteredSummaries.length === 0;

  const handleToggleSearch = () => {
    setSearchOpen((prev) => {
      const next = !prev;
      if (next) {
        setTimeout(() => searchInputRef.current?.focus(), 20);
      }
      return next;
    });
  };

  const sortedTeachersForDropdown = useMemo(() => {
    const rangeKey = `${startDate}|${endDate}`;
    const hasActiveList =
      activeGuruIdsByRange &&
      activeGuruIdsByRange.rangeKey === rangeKey &&
      activeGuruIdsByRange.ids.length > 0;
    const allowedSet = hasActiveList ? new Set(activeGuruIdsByRange.ids) : null;
    const base = allowedSet
      ? teachers.filter((t) => allowedSet.has(t.id) || t.id === selectedGuruId)
      : teachers;
    return [...base].sort((a, b) =>
      a.kode.localeCompare(b.kode, 'id', { numeric: true, sensitivity: 'base' })
    );
  }, [teachers, activeGuruIdsByRange, startDate, endDate, selectedGuruId]);

  const preset7Start = shiftDate(todayDate, -6);
  const preset30Start = shiftDate(todayDate, -29);
  const presetMonthStart = `${todayDate.slice(0, 7)}-01`;
  const activePreset =
    endDate === todayDate
      ? startDate === preset7Start
        ? '7d'
        : startDate === preset30Start
        ? '30d'
        : startDate === presetMonthStart
        ? 'month'
        : null
      : null;

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Header + Mode Switch */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg sm:text-2xl font-bold tracking-tight text-slate-900">
            Rekap Kehadiran Guru
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Rekapitulasi rentang tanggal dengan grafik analisis serta ekspor Excel dan PDF.
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl self-start">
          <button
            type="button"
            onClick={() => setMode('all')}
            className={`px-3 sm:px-4 py-1.5 sm:py-2 text-[11px] sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap min-h-[34px] sm:min-h-[38px] ${
              mode === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Semua Guru
          </button>
          <button
            type="button"
            onClick={() => setMode('single')}
            className={`px-3 sm:px-4 py-1.5 sm:py-2 text-[11px] sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap min-h-[34px] sm:min-h-[38px] ${
              mode === 'single' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Per Guru
          </button>
        </div>
      </div>

      {/* Filter Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3 sm:p-4 space-y-2.5 sm:space-y-3">
        {mode === 'all' ? (
          <>
            {/* Row 1: Dari + Sampai + Icon Search in 1 single row */}
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-1.5 sm:gap-2 items-end">
              <div className="min-w-0">
                <label className="block text-[11px] sm:text-xs font-medium text-slate-600 mb-1">
                  Dari
                </label>
                <input
                  type="date"
                  aria-label="Dari Tanggal"
                  value={startDate}
                  onChange={(e) => handleStartDateChange(e.target.value)}
                  className="w-full min-w-0 rounded-xl border border-slate-200 bg-white px-1.5 sm:px-3 py-1.5 sm:py-2 text-xs sm:text-sm tabular-nums min-h-[40px] sm:min-h-[42px]"
                />
              </div>
              <div className="min-w-0">
                <label className="block text-[11px] sm:text-xs font-medium text-slate-600 mb-1">
                  Sampai
                </label>
                <input
                  type="date"
                  aria-label="Sampai Tanggal"
                  value={endDate}
                  onChange={(e) => handleEndDateChange(e.target.value)}
                  className="w-full min-w-0 rounded-xl border border-slate-200 bg-white px-1.5 sm:px-3 py-1.5 sm:py-2 text-xs sm:text-sm tabular-nums min-h-[40px] sm:min-h-[42px]"
                />
              </div>
              <button
                type="button"
                onClick={handleToggleSearch}
                aria-label="Cari guru"
                title="Cari guru"
                className={`relative inline-flex items-center justify-center rounded-xl border transition-colors min-h-[38px] min-w-[38px] sm:min-h-[42px] sm:min-w-[42px] shrink-0 ${
                  searchOpen || search.trim().length > 0
                    ? 'border-teal-600 bg-teal-50 text-teal-700'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Search className="w-4 h-4" />
                {search.trim().length > 0 && (
                  <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-teal-600 border-2 border-white" />
                )}
              </button>
            </div>

            {/* Expandable Search Input */}
            {(searchOpen || search.trim().length > 0) && (
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-400" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Ketik kode atau nama guru..."
                  className="w-full rounded-xl border border-teal-500/70 bg-slate-50/40 pl-8 sm:pl-9 pr-9 py-1.5 sm:py-2 text-xs sm:text-sm min-h-[38px] sm:min-h-[42px] focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/20"
                />
                <button
                  type="button"
                  aria-label="Tutup pencarian"
                  onClick={() => {
                    setSearch('');
                    setSearchOpen(false);
                  }}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
                >
                  <X className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </button>
              </div>
            )}
          </>
        ) : (
          /* Single mode: Dari + Sampai side-by-side on mobile, plus Pilih Guru */
          <div className="grid grid-cols-2 sm:grid-cols-12 gap-2 sm:gap-3 items-end">
            <div className="sm:col-span-3 min-w-0">
              <label className="block text-[11px] sm:text-xs font-medium text-slate-600 mb-1">
                Dari
              </label>
              <input
                type="date"
                aria-label="Dari Tanggal"
                value={startDate}
                onChange={(e) => handleStartDateChange(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-slate-200 bg-white px-1.5 sm:px-3 py-1.5 sm:py-2 text-xs sm:text-sm tabular-nums min-h-[40px] sm:min-h-[42px]"
              />
            </div>
            <div className="sm:col-span-3 min-w-0">
              <label className="block text-[11px] sm:text-xs font-medium text-slate-600 mb-1">
                Sampai
              </label>
              <input
                type="date"
                aria-label="Sampai Tanggal"
                value={endDate}
                onChange={(e) => handleEndDateChange(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-slate-200 bg-white px-1.5 sm:px-3 py-1.5 sm:py-2 text-xs sm:text-sm tabular-nums min-h-[40px] sm:min-h-[42px]"
              />
            </div>
            <div className="col-span-2 sm:col-span-6">
              <label className="block text-[10px] sm:text-xs font-medium text-slate-600 mb-1">
                Pilih Guru
              </label>
              <select
                value={selectedGuruId}
                onChange={(e) => setSelectedGuruId(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-200 bg-white px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs sm:text-sm text-slate-900 min-h-[38px] sm:min-h-[42px]"
              >
                {sortedTeachersForDropdown.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.kode} — {t.nama}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {/* Row 2: Preset 7 Hari, 30 Hari, Bulan Ini + Download Excel & PDF in 1 single row */}
        <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 flex-nowrap overflow-x-auto">
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                updateRekapParams({
                  startDate: preset7Start,
                  endDate: todayDate,
                })
              }
              className={`rounded-xl border px-3 py-2 text-xs font-medium min-h-[40px] sm:min-h-[38px] whitespace-nowrap transition-colors ${
                activePreset === '7d'
                  ? 'border-teal-700 bg-teal-700 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              7 Hari
            </button>
            <button
              type="button"
              onClick={() =>
                updateRekapParams({
                  startDate: preset30Start,
                  endDate: todayDate,
                })
              }
              className={`rounded-xl border px-3 py-2 text-xs font-medium min-h-[40px] sm:min-h-[38px] whitespace-nowrap transition-colors ${
                activePreset === '30d'
                  ? 'border-teal-700 bg-teal-700 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              30 Hari
            </button>
            <button
              type="button"
              onClick={() =>
                updateRekapParams({
                  startDate: presetMonthStart,
                  endDate: todayDate,
                })
              }
              className={`rounded-xl border px-3 py-2 text-xs font-medium min-h-[40px] sm:min-h-[38px] whitespace-nowrap transition-colors ${
                activePreset === 'month'
                  ? 'border-teal-700 bg-teal-700 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              Bulan Ini
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={exportDisabled}
              onClick={() => {
                exportRekapExcel(filteredSummaries, filteredRawRows, startDate, endDate, prefix);
                toastSuccess('File Excel rekap berhasil diunduh.');
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 min-h-[40px] sm:min-h-[38px] whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
              Excel<span className="hidden sm:inline"> (.xlsx)</span>
            </button>
            <button
              type="button"
              disabled={exportDisabled}
              onClick={() => {
                const schoolPrefix = schoolProfile?.nama_sekolah?.trim()
                  ? `${schoolProfile.nama_sekolah.trim()} — `
                  : '';
                const res = exportRekapPDF(
                  filteredSummaries,
                  filteredRawRows,
                  startDate,
                  endDate,
                  mode === 'single' && singleSummary
                    ? `${schoolPrefix}Rekap Kehadiran — ${singleSummary.guru_nama}`
                    : `${schoolPrefix}Rekap Kehadiran Semua Guru`,
                  prefix
                );
                if (res.rawOmitted) {
                  toastSuccess(
                    'PDF ringkasan diunduh (rincian absensi >400 baris tidak dilampirkan; gunakan Excel untuk data lengkap).'
                  );
                } else {
                  toastSuccess('File PDF rekap berhasil diunduh.');
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 min-h-[40px] sm:min-h-[38px] whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5 text-rose-700 shrink-0" />
              PDF
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5 sm:p-4 text-xs sm:text-sm text-rose-800">
          {error}
        </div>
      )}

      {/* MODE: SINGLE TEACHER */}
      {mode === 'single' && singleSummary && !loading && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-5">
            <div className="flex items-start sm:items-center justify-between gap-2 border-b border-slate-100 pb-3 sm:pb-4">
              <div className="min-w-0">
                <button
                  type="button"
                  onClick={() => setMode('all')}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 hover:text-teal-900 mb-1"
                >
                  <ArrowLeft className="w-3 h-3" />
                  Semua Guru
                </button>
                <p className="text-[11px] sm:text-xs font-mono text-slate-500">
                  {singleSummary.guru_kode}
                </p>
                <h2 className="text-base sm:text-lg font-bold text-slate-900 truncate">
                  {singleSummary.guru_nama}
                </h2>
              </div>
              <div className="text-right shrink-0">
                <div className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-teal-700">
                  {singleSummary.total_mengajar > 0
                    ? formatPersenIndo(singleSummary.persentase)
                    : '—'}
                </div>
                <div className="text-[11px] sm:text-xs text-slate-500 tabular-nums">
                  Piket: {singleSummary.piket_hadir}/{singleSummary.piket_total} jam
                </div>
              </div>
            </div>

            {!singleHasActivity ? (
              <p className="pt-3.5 text-xs text-slate-500">
                Guru ini memiliki 0 jam mengajar dan 0 jam piket pada rentang tanggal yang dipilih.
              </p>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-3 sm:gap-4 pt-3.5 sm:pt-4">
                {[
                  { label: 'Hadir', value: singleSummary.hadir, cls: 'text-emerald-700' },
                  { label: 'Izin', value: singleSummary.izin, cls: 'text-sky-700' },
                  { label: 'Sakit', value: singleSummary.sakit, cls: 'text-amber-700' },
                  { label: 'Alpha', value: singleSummary.alpha, cls: 'text-rose-700' },
                  { label: 'Cuti', value: singleSummary.cuti, cls: 'text-indigo-700' },
                  { label: 'Total Jam', value: singleSummary.total_mengajar, cls: 'text-slate-900' },
                ].map((m) => (
                  <div key={m.label}>
                    <div className="text-[11px] sm:text-xs text-slate-500">{m.label}</div>
                    <div className={`mt-0.5 text-lg sm:text-xl font-bold font-mono tabular-nums ${m.cls}`}>
                      {m.value}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {singleHasActivity && (
            <RekapCharts summaries={[singleSummary]} rawRows={rawRows} mode="single" />
          )}

          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-3.5 sm:px-4 py-2.5 sm:py-3 text-xs sm:text-sm font-semibold text-slate-900">
              Rincian Absensi ({rawRows.length} baris)
            </div>
            {rawRows.length === 0 ? (
              <div className="p-6 sm:p-8 text-center text-xs sm:text-sm text-slate-500">
                Belum ada catatan absensi pada rentang tanggal ini.
              </div>
            ) : (
              <>
                {/* Mobile Card List (no horizontal scroll) */}
                <div className="sm:hidden divide-y divide-slate-100">
                  {rawRows.map((r) => (
                    <div key={r.id} className="p-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-slate-700 min-w-0">
                          <span className="text-slate-500">{r.tanggal}</span>
                          <span className="text-slate-300">·</span>
                          <span className="font-semibold text-slate-900">{r.kelas_nama}</span>
                          <span className="text-slate-300">·</span>
                          <span>Jam {r.jam}</span>
                        </div>
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold shrink-0 ${
                            STATUS_BADGE_CLASS[r.status]
                          }`}
                        >
                          {r.status}
                        </span>
                      </div>
                      {(r.keterangan || r.tugas || r.pengganti_guru_nama) && (
                        <div className="text-xs text-slate-600 space-y-0.5 pl-0.5">
                          {r.keterangan && (
                            <div className="text-slate-600">Keterangan: {r.keterangan}</div>
                          )}
                          {r.tugas && (
                            <div>
                              Tugas: <span className="font-medium text-slate-800">{r.tugas}</span>
                            </div>
                          )}
                          {r.pengganti_guru_nama && (
                            <div>
                              Pengganti: <strong className="text-slate-800">{r.pengganti_guru_nama}</strong>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {/* Desktop Table (urutan diselaraskan dengan Berita Acara) */}
                <div className="hidden sm:block overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                        <th className="py-2.5 px-3">Tanggal</th>
                        <th className="py-2.5 px-3">Kelas</th>
                        <th className="py-2.5 px-3">Jam</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3">Keterangan</th>
                        <th className="py-2.5 px-3">Tugas</th>
                        <th className="py-2.5 px-3">Pengganti</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rawRows.map((r) => (
                        <tr key={r.id} className="hover:bg-slate-50/70">
                          <td className="py-2 px-3 font-mono text-xs tabular-nums whitespace-nowrap">
                            {r.tanggal}
                          </td>
                          <td className="py-2 px-3 font-mono font-medium">{r.kelas_nama}</td>
                          <td className="py-2 px-3 font-mono tabular-nums">{r.jam}</td>
                          <td className="py-2 px-3 font-medium">{r.status}</td>
                          <td className="py-2 px-3 text-slate-600">{r.keterangan || '—'}</td>
                          <td className="py-2 px-3 text-slate-700">{r.tugas || '—'}</td>
                          <td className="py-2 px-3 text-slate-700">{r.pengganti_guru_nama || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* MODE: ALL TEACHERS */}
      {mode === 'all' && !loading && (
        <div className="space-y-4">
          {/* Charts & Insights */}
          {filteredSummaries.length > 0 && (
            <RekapCharts summaries={filteredSummaries} rawRows={filteredRawRows} mode="all" />
          )}

          {/* Filter & Sort Toolbar */}
          {activeSummaries.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setOnlyAbsent(false)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] sm:text-xs font-medium min-h-[32px] transition-colors ${
                    !onlyAbsent
                      ? 'bg-slate-900 text-white'
                      : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  Semua ({activeSummaries.length})
                </button>
                <button
                  type="button"
                  onClick={() => setOnlyAbsent(true)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] sm:text-xs font-medium min-h-[32px] transition-colors ${
                    onlyAbsent
                      ? 'bg-rose-700 text-white'
                      : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  Ada Absen (
                  {
                    activeSummaries.filter(
                      (s) => s.izin + s.sakit + s.alpha + s.cuti > 0
                    ).length
                  }
                  )
                </button>
              </div>

              <div className="inline-flex items-center gap-1.5">
                <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
                <select
                  aria-label="Urutkan rekap"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortKey)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] sm:text-xs font-medium text-slate-700 min-h-[32px]"
                >
                  <option value="kode-asc">Urut: Kode Guru</option>
                  <option value="nama-asc">Urut: Nama Guru</option>
                  <option value="persen-asc">Urut: % Terendah</option>
                  <option value="persen-desc">Urut: % Tertinggi</option>
                  <option value="absen-desc">Urut: Absen Terbanyak</option>
                </select>
              </div>
            </div>
          )}

          {/* Empty State vs List */}
          {filteredSummaries.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 text-center space-y-2.5">
              <p className="text-xs sm:text-sm text-slate-600">
                {activeSummaries.length === 0
                  ? 'Belum ada data absensi guru pada rentang tanggal ini (guru dengan nilai 0 di semua poin disembunyikan).'
                  : 'Tidak ada guru yang cocok dengan filter atau pencarian saat ini.'}
              </p>
              {(search.trim().length > 0 || onlyAbsent) && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setSearchOpen(false);
                    setOnlyAbsent(false);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  Reset Pencarian &amp; Filter
                </button>
              )}
            </div>
          ) : (
            <>
              {/* Mobile Card List (no horizontal scroll) */}
              <div className="sm:hidden space-y-2">
                {filteredSummaries.map((s) => {
                  const pctColor =
                    s.total_mengajar === 0
                      ? 'bg-slate-100 text-slate-600'
                      : s.persentase >= 90
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : s.persentase >= 75
                      ? 'bg-amber-50 text-amber-800 border border-amber-200'
                      : 'bg-rose-50 text-rose-800 border border-rose-200';
                  return (
                    <button
                      key={s.guru_id}
                      type="button"
                      onClick={() => {
                        setSelectedGuruId(s.guru_id);
                        setMode('single');
                      }}
                      className="w-full text-left rounded-2xl border border-slate-200 bg-white p-3 space-y-2.5 active:bg-slate-50 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
                              {s.guru_kode}
                            </span>
                            <span className="text-xs font-semibold text-slate-900 truncate">
                              {s.guru_nama}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <span
                            className={`rounded-lg px-2 py-0.5 text-[11px] font-mono font-bold tabular-nums ${pctColor}`}
                          >
                            {s.total_mengajar > 0 ? formatPersenIndo(s.persentase) : '—'}
                          </span>
                          <ChevronRight className="w-4 h-4 text-slate-400" />
                        </div>
                      </div>

                      <div className="grid grid-cols-6 gap-1 text-center rounded-xl bg-slate-50/90 border border-slate-100 py-2 px-1">
                        <div>
                          <div className="text-[10px] font-medium text-slate-500">H</div>
                          <div className="text-xs font-mono font-bold tabular-nums text-emerald-700">
                            {s.hadir}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] font-medium text-slate-500">I</div>
                          <div className="text-xs font-mono font-semibold tabular-nums text-sky-700">
                            {s.izin}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] font-medium text-slate-500">S</div>
                          <div className="text-xs font-mono font-semibold tabular-nums text-amber-700">
                            {s.sakit}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] font-medium text-slate-500">A</div>
                          <div className="text-xs font-mono font-semibold tabular-nums text-rose-700">
                            {s.alpha}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] font-medium text-slate-500">C</div>
                          <div className="text-xs font-mono font-semibold tabular-nums text-indigo-700">
                            {s.cuti}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] font-medium text-slate-500">Piket</div>
                          <div className="text-xs font-mono font-medium tabular-nums text-slate-700">
                            {s.piket_hadir}/{s.piket_total}
                          </div>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden sm:block rounded-2xl border border-slate-200 bg-white overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                        <th className="py-3 px-3">Kode</th>
                        <th className="py-3 px-3">Nama Guru</th>
                        <th className="py-3 px-3 text-right">Hadir</th>
                        <th className="py-3 px-3 text-right">Izin</th>
                        <th className="py-3 px-3 text-right">Sakit</th>
                        <th className="py-3 px-3 text-right">Alpha</th>
                        <th className="py-3 px-3 text-right">Cuti</th>
                        <th className="py-3 px-3 text-right">Mengajar</th>
                        <th className="py-3 px-3 text-right">Persen</th>
                        <th className="py-3 px-3 text-right">Piket</th>
                        <th className="py-3 px-2 w-7" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredSummaries.map((s) => (
                        <tr
                          key={s.guru_id}
                          onClick={() => {
                            setSelectedGuruId(s.guru_id);
                            setMode('single');
                          }}
                          className="cursor-pointer hover:bg-slate-50 group"
                        >
                          <td className="py-2.5 px-3 font-mono text-xs text-slate-500">
                            {s.guru_kode}
                          </td>
                          <td className="py-2.5 px-3 font-medium text-slate-900">
                            {s.guru_nama}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 font-medium">
                            {s.hadir}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-sky-700">
                            {s.izin}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700">
                            {s.sakit}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-rose-700">
                            {s.alpha}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-indigo-700">
                            {s.cuti}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-medium text-slate-900">
                            {s.total_mengajar}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-teal-700">
                            {s.total_mengajar > 0 ? formatPersenIndo(s.persentase) : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                            {s.piket_hadir}/{s.piket_total}
                          </td>
                          <td className="py-2.5 px-2 text-slate-300 group-hover:text-slate-600">
                            <ChevronRight className="w-4 h-4" />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {loading && (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 text-center text-xs sm:text-sm text-slate-500">
          Memuat data rekapitulasi...
        </div>
      )}
    </div>
  );
};
