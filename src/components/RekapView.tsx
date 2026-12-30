import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  ArrowUpDown,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  ImageDown,
  Palette,
  QrCode,
  Search,
  X,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import {
  exportRekapExcel,
  exportRekapPDF,
  formatPersenIndo,
  formatTanggalTanpaHariIndo,
  renderElementToImage,
  triggerDownloadDataUrl,
} from '../lib/exportUtils.ts';
import { renderRekapSummaryChartsDataUrl } from '../lib/rekapChartUtils.ts';
import { useKbmCache } from '../lib/KbmCacheContext.tsx';
import {
  fetchPublicGuru,
  fetchRekapHolidayData,
  fetchRekapRange,
} from '../lib/kbmSupabaseService.ts';
import {
  buildRekapDisplaySummaries,
  formatShortDateIndo,
  getBulananCutoffKey,
  getBulananRange,
  getPersenBadgeColors,
  getWeekRangeSabtuKamis,
  loadAutoHadirLibur,
  loadIncludePiket,
  loadPersenColors,
  REKAP_FOOTNOTE_AUTO_HADIR_LIBUR,
  REKAP_FOOTNOTE_MURNI_KBM,
  saveAutoHadirLibur,
  saveIncludePiket,
  savePersenColors,
  shiftDateUtc,
  shiftMonthKey,
  type PersenColorConfig,
  type RekapDisplaySummary,
} from '../lib/rekapUtils.ts';
import type {
  AttendanceStatus,
  AuthUser,
  Guru,
  RekapGuruSummary,
  RekapHolidayDataResponse,
  RekapPeriodMode,
  RekapRawRow,
  SchoolProfile,
} from '../types/kbm.ts';
import {
  AjukanPengesahanModal,
  type ActiveQrApproval,
} from './AjukanPengesahanModal.tsx';
import { ArsipPengesahanPanel } from './ArsipPengesahanPanel.tsx';
import { KalenderAbsensiPanel } from './KalenderAbsensiPanel.tsx';
import { PersenColorSettingsModal } from './PersenColorSettingsModal.tsx';
import { RekapCharts } from './RekapCharts.tsx';
import { useToast } from './ToastProvider.tsx';

interface RekapViewProps {
  todayDate: string;
  schoolProfile?: SchoolProfile;
  user?: AuthUser | null;
}

type SortKey = 'kode-asc' | 'persen-asc' | 'persen-desc' | 'absen-desc' | 'nama-asc';

function hasAnyRekapActivity(s: RekapGuruSummary): boolean {
  return (
    s.hadir +
      s.izin +
      s.sakit +
      s.alpha +
      s.cuti +
      s.total_mengajar +
      s.piket_hadir +
      s.piket_total +
      (s.ganti_total ?? 0) >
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
const MONTH_RE = /^\d{4}-\d{2}$/;

export const RekapView: React.FC<RekapViewProps> = ({
  todayDate,
  schoolProfile,
  user,
}) => {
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
  const urlPeriod = searchParams.get('periode');
  const urlMonth = searchParams.get('bulan');
  const urlStart = searchParams.get('dari');
  const urlEnd = searchParams.get('sampai');
  const urlGuru = searchParams.get('guru');

  const mode: 'all' | 'single' =
    urlMode === 'single' || urlMode === 'all' ? urlMode : remembered.rekap.mode;

  const periodMode: RekapPeriodMode =
    urlPeriod === 'custom' || urlPeriod === 'mingguan' || urlPeriod === 'bulanan'
      ? urlPeriod
      : remembered.rekap.periodMode;

  const monthKey: string =
    urlMonth && MONTH_RE.test(urlMonth)
      ? urlMonth
      : remembered.rekap.monthKey || getBulananCutoffKey(todayDate);

  const rawStartDate =
    urlStart && DATE_RE.test(urlStart) ? urlStart : remembered.rekap.startDate;
  const rawEndDate =
    urlEnd && DATE_RE.test(urlEnd) ? urlEnd : remembered.rekap.endDate;
  const customStart = rawStartDate <= rawEndDate ? rawStartDate : rawEndDate;
  const customEnd = rawStartDate <= rawEndDate ? rawEndDate : rawStartDate;

  // Hitung tanggal mulai & akhir sesuai mode periode aktif
  const activePeriodRange = useMemo(() => {
    if (periodMode === 'bulanan') {
      const r = getBulananRange(monthKey);
      return {
        startDate: r.startDate,
        endDate: r.endDate,
        label: `Bulanan · ${r.label}`,
      };
    }
    if (periodMode === 'mingguan') {
      return {
        startDate: customStart,
        endDate: customEnd,
        label: 'Mingguan (Sabtu–Kamis)',
      };
    }
    return {
      startDate: customStart,
      endDate: customEnd,
      label: 'Kustom',
    };
  }, [periodMode, monthKey, customStart, customEnd]);

  const startDate = activePeriodRange.startDate;
  const endDate = activePeriodRange.endDate;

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
  const [includePiket, setIncludePiket] = useState<boolean>(() => loadIncludePiket());
  const [autoHadirLibur, setAutoHadirLibur] = useState<boolean>(() => loadAutoHadirLibur());
  const [holidayData, setHolidayData] = useState<RekapHolidayDataResponse | null>(null);
  const [persenColors, setPersenColors] = useState<PersenColorConfig>(() =>
    loadPersenColors()
  );
  const [colorModalOpen, setColorModalOpen] = useState(false);
  const [pengesahanOpen, setPengesahanOpen] = useState(false);
  const [showArsip, setShowArsip] = useState(false);
  const [showKalender, setShowKalender] = useState(false);
  const [activeApproval, setActiveApproval] = useState<ActiveQrApproval | null>(null);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportingJpg, setExportingJpg] = useState(false);
  const [logoError, setLogoError] = useState(false);
  const jpgExportRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setLogoError(false);
  }, [schoolProfile?.logo_url]);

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
        periodMode: RekapPeriodMode;
        monthKey: string;
        startDate: string;
        endDate: string;
        selectedGuruId: number;
      }>
    ) => {
      const next = {
        mode: patch.mode ?? mode,
        periodMode: patch.periodMode ?? periodMode,
        monthKey: patch.monthKey ?? monthKey,
        startDate: patch.startDate ?? startDate,
        endDate: patch.endDate ?? endDate,
        selectedGuruId: patch.selectedGuruId ?? selectedGuruId,
      };
      setRememberedRekap(next);
      const p = new URLSearchParams();
      p.set('mode', next.mode);
      p.set('periode', next.periodMode);
      if (next.periodMode === 'bulanan') {
        p.set('bulan', next.monthKey);
      }
      p.set('dari', next.startDate);
      p.set('sampai', next.endDate);
      if (next.mode === 'single' && next.selectedGuruId > 0) {
        p.set('guru', String(next.selectedGuruId));
      }
      setSearchParams(p, { replace: true });
    },
    [mode, periodMode, monthKey, startDate, endDate, selectedGuruId, setRememberedRekap, setSearchParams]
  );

  const setMode = (nextMode: 'all' | 'single') => updateRekapParams({ mode: nextMode });
  const setSelectedGuruId = (nextGuruId: number) =>
    updateRekapParams({ selectedGuruId: nextGuruId });

  const handleToggleIncludePiket = () => {
    setIncludePiket((prev) => {
      const next = !prev;
      saveIncludePiket(next);
      return next;
    });
  };

  const handleToggleAutoHadirLibur = () => {
    setAutoHadirLibur((prev) => {
      const next = !prev;
      saveAutoHadirLibur(next);
      if (next && holidayData && holidayData.rpcAvailable === false) {
        toastInfo(
          'Jalankan migrasi SQL 006_kbm_rekap_auto_hadir_libur.sql agar jam mengajar & piket hari libur dihitung otomatis.'
        );
      }
      return next;
    });
  };

  const handleSavePersenColors = (next: PersenColorConfig) => {
    setPersenColors(next);
    savePersenColors(next);
    toastSuccess('Pengaturan warna persentase disimpan.');
  };

  const handleSwitchPeriodMode = (nextPeriod: RekapPeriodMode) => {
    if (nextPeriod === periodMode) return;
    if (nextPeriod === 'mingguan') {
      const range = getWeekRangeSabtuKamis(todayDate);
      updateRekapParams({
        periodMode: 'mingguan',
        startDate: range.startDate,
        endDate: range.endDate,
      });
    } else if (nextPeriod === 'bulanan') {
      const key = monthKey || getBulananCutoffKey(todayDate);
      const range = getBulananRange(key);
      updateRekapParams({
        periodMode: 'bulanan',
        monthKey: key,
        startDate: range.startDate,
        endDate: range.endDate,
      });
    } else {
      updateRekapParams({ periodMode: 'custom' });
    }
  };

  const handleShiftWeek = (deltaWeeks: number) => {
    const nextStart = shiftDateUtc(startDate, deltaWeeks * 7);
    const range = getWeekRangeSabtuKamis(nextStart);
    updateRekapParams({
      periodMode: 'mingguan',
      startDate: range.startDate,
      endDate: range.endDate,
    });
  };

  const handleWeekAnchorChange = (anchorDate: string) => {
    if (!anchorDate || !DATE_RE.test(anchorDate)) return;
    const range = getWeekRangeSabtuKamis(anchorDate);
    updateRekapParams({
      periodMode: 'mingguan',
      startDate: range.startDate,
      endDate: range.endDate,
    });
  };

  const handleMonthKeyChange = (nextMonthKey: string) => {
    if (!nextMonthKey || !MONTH_RE.test(nextMonthKey)) return;
    const range = getBulananRange(nextMonthKey);
    updateRekapParams({
      periodMode: 'bulanan',
      monthKey: nextMonthKey,
      startDate: range.startDate,
      endDate: range.endDate,
    });
  };

  const handleStartDateChange = (nextStart: string) => {
    if (!nextStart) return;
    if (nextStart > endDate) {
      updateRekapParams({ periodMode: 'custom', startDate: nextStart, endDate: nextStart });
      toastInfo('Tanggal akhir disesuaikan mengikuti tanggal mulai.');
    } else {
      updateRekapParams({ periodMode: 'custom', startDate: nextStart });
    }
  };

  const handleEndDateChange = (nextEnd: string) => {
    if (!nextEnd) return;
    if (nextEnd < startDate) {
      updateRekapParams({ periodMode: 'custom', startDate: nextEnd, endDate: nextEnd });
      toastInfo('Tanggal mulai disesuaikan mengikuti tanggal akhir.');
    } else {
      updateRekapParams({ periodMode: 'custom', endDate: nextEnd });
    }
  };

  useEffect(() => {
    setRememberedRekap({
      mode,
      periodMode,
      monthKey,
      startDate,
      endDate,
      selectedGuruId,
    });
    const wantGuru = mode === 'single' && selectedGuruId > 0 ? String(selectedGuruId) : null;
    const wantMonth = periodMode === 'bulanan' ? monthKey : null;
    if (
      urlMode !== mode ||
      urlPeriod !== periodMode ||
      (urlMonth || null) !== wantMonth ||
      urlStart !== startDate ||
      urlEnd !== endDate ||
      (urlGuru || null) !== wantGuru
    ) {
      const p = new URLSearchParams();
      p.set('mode', mode);
      p.set('periode', periodMode);
      if (wantMonth) p.set('bulan', wantMonth);
      p.set('dari', startDate);
      p.set('sampai', endDate);
      if (wantGuru) p.set('guru', wantGuru);
      setSearchParams(p, { replace: true });
    }
  }, [
    mode,
    periodMode,
    monthKey,
    startDate,
    endDate,
    selectedGuruId,
    urlMode,
    urlPeriod,
    urlMonth,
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
      const [res, hData] = await Promise.all([
        fetchRekapRange(
          startDate,
          endDate,
          mode === 'single' ? selectedGuruId : undefined
        ),
        fetchRekapHolidayData(
          startDate,
          endDate,
          mode === 'single' ? selectedGuruId : undefined
        ).catch(() => null),
      ]);
      const normalized = {
        summaries: res.summaries || [],
        rawRows: res.rawRows || [],
      };
      setRekapCache(key, normalized);
      setSummaries(normalized.summaries);
      setRawRows(normalized.rawRows);
      setHolidayData(hData);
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

  // Pastikan data libur selalu dimuat meski summaries sudah dari cache
  useEffect(() => {
    let active = true;
    fetchRekapHolidayData(
      startDate,
      endDate,
      mode === 'single' ? selectedGuruId : undefined
    )
      .then((hData) => {
        if (active) setHolidayData(hData);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [startDate, endDate, mode, selectedGuruId]);

  const holidayDateSet = useMemo(
    () => new Set(holidayData?.holiday_dates ?? []),
    [holidayData]
  );

  // Bangun display summaries yang konsisten dengan toggle includePiket & autoHadirLibur
  const displaySummaries = useMemo(
    () =>
      buildRekapDisplaySummaries(summaries, rawRows, includePiket, {
        autoHadirLibur,
        holidayData,
      }),
    [summaries, rawRows, includePiket, autoHadirLibur, holidayData]
  );

  // Sembunyikan guru yang nilainya 0 di seluruh poin absensi tercatat
  const activeSummaries = useMemo(
    () => displaySummaries.filter(hasAnyRekapActivity),
    [displaySummaries]
  );

  useEffect(() => {
    if (mode === 'all' && activeSummaries.length > 0) {
      setActiveGuruIdsByRange({
        rangeKey: `${startDate}|${endDate}`,
        ids: activeSummaries.map((s) => s.guru_id),
      });
    }
  }, [mode, startDate, endDate, activeSummaries]);

  const filteredSummaries = useMemo<RekapDisplaySummary[]>(() => {
    const q = search.trim().toLowerCase();
    const list = activeSummaries.filter((s) => {
      if (onlyAbsent && s.izin_eff + s.sakit_eff + s.alpha_eff + s.cuti_eff === 0) {
        return false;
      }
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
        const pa = a.jam_efektif > 0 ? a.persentase_eff : 101;
        const pb = b.jam_efektif > 0 ? b.persentase_eff : 101;
        if (pa !== pb) return pa - pb;
        return a.guru_kode.localeCompare(b.guru_kode, 'id', { numeric: true });
      }
      if (sortBy === 'persen-desc') {
        const pa = a.jam_efektif > 0 ? a.persentase_eff : -1;
        const pb = b.jam_efektif > 0 ? b.persentase_eff : -1;
        if (pb !== pa) return pb - pa;
        return a.guru_kode.localeCompare(b.guru_kode, 'id', { numeric: true });
      }
      // absen-desc
      const aa = a.izin_eff + a.sakit_eff + a.alpha_eff + a.cuti_eff;
      const ab = b.izin_eff + b.sakit_eff + b.alpha_eff + b.cuti_eff;
      if (ab !== aa) return ab - aa;
      return a.guru_kode.localeCompare(b.guru_kode, 'id', { numeric: true });
    });
  }, [activeSummaries, search, onlyAbsent, sortBy]);

  const filteredRawRows = useMemo(() => {
    const base =
      holidayDateSet.size > 0
        ? rawRows.filter((r) => !holidayDateSet.has(r.tanggal))
        : rawRows;
    if (mode === 'single') return base;
    const allowedCodes = new Set(filteredSummaries.map((s) => s.guru_kode));
    return base.filter((r) => allowedCodes.has(r.guru_kode));
  }, [mode, rawRows, holidayDateSet, filteredSummaries]);

  const singleSummary = mode === 'single' ? displaySummaries[0] || null : null;
  const singleHasActivity = singleSummary ? hasAnyRekapActivity(singleSummary) : false;

  const prefix =
    mode === 'single' && singleSummary
      ? `rekap-${singleSummary.guru_kode}`
      : 'rekap-semua-guru';

  const exportSummaries = useMemo(() => {
    if (mode === 'all' && !includePiket) {
      return filteredSummaries.filter((s) => s.jam_efektif > 0 || s.ganti_total > 0);
    }
    return filteredSummaries;
  }, [mode, includePiket, filteredSummaries]);

  const showGantiCol = useMemo(
    () => exportSummaries.some((s) => s.ganti_total > 0),
    [exportSummaries]
  );

  const exportDisabled = loading || exportSummaries.length === 0;

  const handleToggleSearch = () => {
    setSearchOpen((prev) => {
      const next = !prev;
      if (next) {
        setTimeout(() => searchInputRef.current?.focus(), 20);
      }
      return next;
    });
  };

  const handleDownloadPdf = async () => {
    if (exportDisabled || exportingPdf) return;
    setExportingPdf(true);
    try {
      const res = await exportRekapPDF({
        summaries: exportSummaries,
        rawRows: filteredRawRows,
        startDate,
        endDate,
        title:
          mode === 'single' && singleSummary
            ? `Rekapitulasi Kehadiran — ${singleSummary.guru_nama}`
            : 'Rekapitulasi Kehadiran Guru',
        filenamePrefix: prefix,
        mode,
        periodMode,
        periodLabel: activePeriodRange.label,
        includePiket,
        autoHadirLibur,
        schoolProfile,
        persenColors,
        printDate: todayDate,
        qrSignature:
          activeApproval?.status === 'disahkan'
            ? {
                code: activeApproval.code,
                qrDataUrl: activeApproval.qrDataUrl,
                approvedAt: activeApproval.approvedAt,
              }
            : null,
      });
      if (mode === 'all' && res.rawOmitted) {
        toastSuccess(
          'PDF 1 halaman portrait diunduh (gunakan Excel untuk rincian data mentah lengkap).'
        );
      } else {
        toastSuccess('PDF 1 halaman portrait berhasil diunduh.');
      }
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Gagal membuat file PDF rekap.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleDownloadJpg = async () => {
    if (exportDisabled || exportingJpg || !jpgExportRef.current) return;
    setExportingJpg(true);
    try {
      const dataUrl = await renderElementToImage(jpgExportRef.current, 'jpeg');
      triggerDownloadDataUrl(dataUrl, `${prefix}_${startDate}_sd_${endDate}.jpg`);
      toastSuccess('Gambar JPG rekap berhasil diunduh.');
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Gagal membuat gambar JPG rekap.');
    } finally {
      setExportingJpg(false);
    }
  };

  const exportTotals = useMemo(() => {
    const acc = exportSummaries.reduce(
      (sum, s) => {
        sum.efektif += s.jam_efektif;
        sum.hadir += s.hadir_eff;
        sum.izin += s.izin_eff;
        sum.sakit += s.sakit_eff;
        sum.alpha += s.alpha_eff;
        sum.cuti += s.cuti_eff;
        sum.piketHadir += s.piket_hadir;
        sum.piketTotal += s.piket_total;
        sum.gantiHadir += s.ganti_hadir;
        sum.gantiTotal += s.ganti_total;
        return sum;
      },
      {
        efektif: 0,
        hadir: 0,
        izin: 0,
        sakit: 0,
        alpha: 0,
        cuti: 0,
        piketHadir: 0,
        piketTotal: 0,
        gantiHadir: 0,
        gantiTotal: 0,
      }
    );
    const pct = acc.efektif > 0 ? (acc.hadir / acc.efektif) * 100 : 0;
    return { ...acc, pct };
  }, [exportSummaries]);

  const [summaryChartDataUrl, setSummaryChartDataUrl] = useState<string>('');
  useEffect(() => {
    if (mode !== 'all' || exportSummaries.length === 0) {
      setSummaryChartDataUrl('');
      return;
    }
    try {
      const url = renderRekapSummaryChartsDataUrl({
        summaries: exportSummaries,
        totals: exportTotals,
        persenColors,
      });
      setSummaryChartDataUrl(url);
    } catch {
      setSummaryChartDataUrl('');
    }
  }, [mode, exportSummaries, exportTotals, persenColors]);

  const cleanMonthHeading = useMemo(
    () =>
      (activePeriodRange.label.replace(/^Bulanan\s*·\s*/i, '').trim() || activePeriodRange.label).toUpperCase(),
    [activePeriodRange.label]
  );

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

  const currentWeekRange = useMemo(() => getWeekRangeSabtuKamis(todayDate), [todayDate]);
  const isCurrentWeek =
    periodMode === 'mingguan' &&
    startDate === currentWeekRange.startDate &&
    endDate === currentWeekRange.endDate;
  const currentMonthKey = useMemo(() => getBulananCutoffKey(todayDate), [todayDate]);
  const isCurrentMonth = periodMode === 'bulanan' && monthKey === currentMonthKey;

  const preset7Start = shiftDateUtc(todayDate, -6);
  const preset30Start = shiftDateUtc(todayDate, -29);
  const activeCustomPreset =
    periodMode === 'custom' && endDate === todayDate
      ? startDate === preset7Start
        ? '7d'
        : startDate === preset30Start
        ? '30d'
        : null
      : null;

  const renderPercentBadge = (pct: number, hasTotal: boolean, size: 'sm' | 'lg' = 'sm') => {
    const c = getPersenBadgeColors(pct, hasTotal, persenColors);
    if (size === 'lg') {
      return (
        <span
          className="inline-block rounded-xl border px-2.5 py-0.5 text-xl sm:text-2xl font-bold font-mono tabular-nums"
          style={{
            color: c.textHex,
            backgroundColor: c.bgHex,
            borderColor: c.borderHex,
          }}
        >
          {hasTotal ? formatPersenIndo(pct) : '—'}
        </span>
      );
    }
    return (
      <span
        className="inline-block rounded-lg border px-2 py-0.5 text-[11px] font-mono font-bold tabular-nums"
        style={{
          color: c.textHex,
          backgroundColor: c.bgHex,
          borderColor: c.borderHex,
        }}
      >
        {hasTotal ? formatPersenIndo(pct) : '—'}
      </span>
    );
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Header + Mode Switch (Semua Guru / Per Guru) */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg sm:text-2xl font-bold tracking-tight text-slate-900">
            Rekap Kehadiran Guru
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Mode kustom, mingguan (Sabtu–Kamis), dan bulanan (26–25) dengan jam efektif &amp; ekspor PDF 1 halaman.
          </p>
        </div>

        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-xl self-start">
          <button
            type="button"
            onClick={() => {
              setShowArsip(false);
              setShowKalender(false);
              setMode('all');
            }}
            className={`px-3 sm:px-4 py-1.5 sm:py-2 text-[11px] sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap min-h-[34px] sm:min-h-[38px] ${
              !showArsip && !showKalender && mode === 'all'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Semua Guru
          </button>
          <button
            type="button"
            onClick={() => {
              setShowArsip(false);
              setShowKalender(false);
              setMode('single');
            }}
            className={`px-3 sm:px-4 py-1.5 sm:py-2 text-[11px] sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap min-h-[34px] sm:min-h-[38px] ${
              !showArsip && !showKalender && mode === 'single'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Per Guru
          </button>
          <button
            type="button"
            onClick={() => {
              setShowArsip(false);
              setShowKalender(true);
            }}
            className={`inline-flex items-center gap-1.5 px-3 sm:px-4 py-1.5 sm:py-2 text-[11px] sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap min-h-[34px] sm:min-h-[38px] ${
              showKalender
                ? 'bg-white text-teal-800 shadow-xs font-semibold'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <CalendarDays className="w-3.5 h-3.5 shrink-0" />
            Kalender Absen
          </button>
          {user && (
            <button
              type="button"
              onClick={() => {
                setShowKalender(false);
                setShowArsip(true);
              }}
              className={`inline-flex items-center gap-1.5 px-3 sm:px-4 py-1.5 sm:py-2 text-[11px] sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap min-h-[34px] sm:min-h-[38px] ${
                showArsip
                  ? 'bg-white text-teal-800 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Archive className="w-3.5 h-3.5 shrink-0" />
              Arsip QR
            </button>
          )}
        </div>
      </div>

      {showKalender && (
        <KalenderAbsensiPanel
          todayDate={todayDate}
          user={user}
          initialMonthKey={periodMode === 'bulanan' ? monthKey : undefined}
        />
      )}

      {showArsip && user && (
        <ArsipPengesahanPanel
          activeApprovalCode={activeApproval?.status === 'disahkan' ? activeApproval.code : null}
          onAttachQr={(approval) => {
            setActiveApproval(approval);
            setShowArsip(false);
          }}
        />
      )}

      {!showArsip && !showKalender && (
      <>
      {/* Filter Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3 sm:p-4 space-y-2.5 sm:space-y-3">
        {/* Period Mode Selector: Custom | Mingguan (Sabtu-Kamis) | Bulanan (26-25) */}
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100">
            {(
              [
                { id: 'custom', label: 'Custom' },
                { id: 'mingguan', label: 'Mingguan', sub: 'Sab–Kam' },
                { id: 'bulanan', label: 'Bulanan', sub: '26–25' },
              ] as Array<{ id: RekapPeriodMode; label: string; sub?: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleSwitchPeriodMode(opt.id)}
                className={`rounded-lg px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap min-h-[34px] ${
                  periodMode === opt.id
                    ? 'bg-white text-teal-800 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
                {opt.sub && (
                  <span className="hidden sm:inline ml-1 text-[10px] opacity-70">
                    ({opt.sub})
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="text-[11px] sm:text-xs text-slate-500 font-medium tabular-nums">
            <span className="font-mono text-slate-700">
              {formatShortDateIndo(startDate)} – {formatShortDateIndo(endDate)}
            </span>
          </div>
        </div>

        {/* Inputs based on Period Mode + Teacher Selector (if single) */}
        <div className="flex flex-col gap-2 sm:gap-3">
          {periodMode === 'custom' && (
            <div
              className={
                mode === 'all'
                  ? 'grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-1.5 sm:gap-2 items-end'
                  : 'grid grid-cols-2 sm:grid-cols-12 gap-2 sm:gap-3 items-end'
              }
            >
              <div className={mode === 'all' ? 'min-w-0' : 'sm:col-span-3 min-w-0'}>
                <label className="block text-[11px] sm:text-xs font-medium text-slate-600 mb-1">
                  Dari
                </label>
                <input
                  type="date"
                  aria-label="Dari Tanggal"
                  value={startDate}
                  onChange={(e) => handleStartDateChange(e.target.value)}
                  className="w-full min-w-0 rounded-xl border border-slate-200 bg-white px-2 sm:px-3 py-1.5 sm:py-2 text-xs sm:text-sm tabular-nums min-h-[40px] sm:min-h-[42px]"
                />
              </div>
              <div className={mode === 'all' ? 'min-w-0' : 'sm:col-span-3 min-w-0'}>
                <label className="block text-[11px] sm:text-xs font-medium text-slate-600 mb-1">
                  Sampai
                </label>
                <input
                  type="date"
                  aria-label="Sampai Tanggal"
                  value={endDate}
                  onChange={(e) => handleEndDateChange(e.target.value)}
                  className="w-full min-w-0 rounded-xl border border-slate-200 bg-white px-2 sm:px-3 py-1.5 sm:py-2 text-xs sm:text-sm tabular-nums min-h-[40px] sm:min-h-[42px]"
                />
              </div>

              {mode === 'all' ? (
                <button
                  type="button"
                  onClick={handleToggleSearch}
                  aria-label="Cari guru"
                  title="Cari guru"
                  className={`relative inline-flex items-center justify-center rounded-xl border transition-colors min-h-[40px] min-w-[40px] sm:min-h-[42px] sm:min-w-[42px] shrink-0 ${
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
              ) : (
                <div className="col-span-2 sm:col-span-6">
                  <label className="block text-[11px] sm:text-xs font-medium text-slate-600 mb-1">
                    Pilih Guru
                  </label>
                  <select
                    value={selectedGuruId}
                    onChange={(e) => setSelectedGuruId(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 bg-white px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs sm:text-sm text-slate-900 min-h-[40px] sm:min-h-[42px]"
                  >
                    {sortedTeachersForDropdown.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.kode} — {t.nama}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {periodMode === 'mingguan' && (
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-3 items-end">
              <div className={mode === 'all' ? 'sm:col-span-11' : 'sm:col-span-6'}>
                <label className="block text-[11px] sm:text-xs font-medium text-slate-600 mb-1">
                  Pilih Minggu (Sabtu – Kamis)
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleShiftWeek(-1)}
                    aria-label="Minggu sebelumnya"
                    className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 min-h-[40px] min-w-[40px] sm:min-h-[42px] sm:min-w-[42px] shrink-0"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <input
                    type="date"
                    aria-label="Pilih tanggal dalam minggu"
                    value={startDate}
                    onChange={(e) => handleWeekAnchorChange(e.target.value)}
                    className="flex-1 min-w-0 rounded-xl border border-slate-200 bg-white px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs sm:text-sm tabular-nums min-h-[40px] sm:min-h-[42px]"
                  />
                  <button
                    type="button"
                    onClick={() => handleShiftWeek(1)}
                    aria-label="Minggu berikutnya"
                    className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 min-h-[40px] min-w-[40px] sm:min-h-[42px] sm:min-w-[42px] shrink-0"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                  {!isCurrentWeek && (
                    <button
                      type="button"
                      onClick={() => {
                        const r = getWeekRangeSabtuKamis(todayDate);
                        updateRekapParams({
                          periodMode: 'mingguan',
                          startDate: r.startDate,
                          endDate: r.endDate,
                        });
                      }}
                      className="rounded-xl border border-teal-200 bg-teal-50 px-2.5 py-2 text-[11px] font-semibold text-teal-800 hover:bg-teal-100 whitespace-nowrap min-h-[40px] sm:min-h-[42px] shrink-0"
                    >
                      Minggu Ini
                    </button>
                  )}
                </div>
              </div>

              {mode === 'all' ? (
                <div className="sm:col-span-1 flex justify-end">
                  <button
                    type="button"
                    onClick={handleToggleSearch}
                    aria-label="Cari guru"
                    title="Cari guru"
                    className={`relative inline-flex items-center justify-center rounded-xl border transition-colors min-h-[40px] min-w-[40px] sm:min-h-[42px] sm:min-w-[42px] shrink-0 ${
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
              ) : (
                <div className="sm:col-span-6">
                  <label className="block text-[11px] sm:text-xs font-medium text-slate-600 mb-1">
                    Pilih Guru
                  </label>
                  <select
                    value={selectedGuruId}
                    onChange={(e) => setSelectedGuruId(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 bg-white px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs sm:text-sm text-slate-900 min-h-[40px] sm:min-h-[42px]"
                  >
                    {sortedTeachersForDropdown.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.kode} — {t.nama}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {periodMode === 'bulanan' && (
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-3 items-end">
              <div className={mode === 'all' ? 'sm:col-span-11' : 'sm:col-span-6'}>
                <label className="block text-[11px] sm:text-xs font-medium text-slate-600 mb-1">
                  Pilih Bulan Rekap (26 bln sebelumnya s.d. 25 bln berjalan)
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleMonthKeyChange(shiftMonthKey(monthKey, -1))}
                    aria-label="Bulan sebelumnya"
                    className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 min-h-[40px] min-w-[40px] sm:min-h-[42px] sm:min-w-[42px] shrink-0"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <input
                    type="month"
                    aria-label="Pilih bulan rekap"
                    value={monthKey}
                    onChange={(e) => handleMonthKeyChange(e.target.value)}
                    className="flex-1 min-w-0 rounded-xl border border-slate-200 bg-white px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs sm:text-sm tabular-nums min-h-[40px] sm:min-h-[42px]"
                  />
                  <button
                    type="button"
                    onClick={() => handleMonthKeyChange(shiftMonthKey(monthKey, 1))}
                    aria-label="Bulan berikutnya"
                    className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 min-h-[40px] min-w-[40px] sm:min-h-[42px] sm:min-w-[42px] shrink-0"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                  {!isCurrentMonth && (
                    <button
                      type="button"
                      onClick={() => handleMonthKeyChange(currentMonthKey)}
                      className="rounded-xl border border-teal-200 bg-teal-50 px-2.5 py-2 text-[11px] font-semibold text-teal-800 hover:bg-teal-100 whitespace-nowrap min-h-[40px] sm:min-h-[42px] shrink-0"
                    >
                      Bulan Ini
                    </button>
                  )}
                </div>
              </div>

              {mode === 'all' ? (
                <div className="sm:col-span-1 flex justify-end">
                  <button
                    type="button"
                    onClick={handleToggleSearch}
                    aria-label="Cari guru"
                    title="Cari guru"
                    className={`relative inline-flex items-center justify-center rounded-xl border transition-colors min-h-[40px] min-w-[40px] sm:min-h-[42px] sm:min-w-[42px] shrink-0 ${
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
              ) : (
                <div className="sm:col-span-6">
                  <label className="block text-[11px] sm:text-xs font-medium text-slate-600 mb-1">
                    Pilih Guru
                  </label>
                  <select
                    value={selectedGuruId}
                    onChange={(e) => setSelectedGuruId(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 bg-white px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs sm:text-sm text-slate-900 min-h-[40px] sm:min-h-[42px]"
                  >
                    {sortedTeachersForDropdown.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.kode} — {t.nama}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}

          {/* Expandable Search Input (all mode) */}
          {mode === 'all' && (searchOpen || search.trim().length > 0) && (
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
        </div>

        {/* Action Bar: Toggle Piket + Quick Custom Presets + Warna % + Export Excel/PDF */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {/* Toggle Sertakan Jam Piket */}
            <button
              type="button"
              role="switch"
              aria-checked={includePiket}
              onClick={handleToggleIncludePiket}
              className={`inline-flex items-center gap-2 rounded-xl border px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium min-h-[38px] transition-colors whitespace-nowrap ${
                includePiket
                  ? 'border-teal-700 bg-teal-50 text-teal-900'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span
                className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                  includePiket ? 'bg-teal-700' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                    includePiket ? 'translate-x-3.5' : 'translate-x-0.5'
                  }`}
                />
              </span>
              Sertakan Jam Piket
            </button>

            {/* Toggle Auto-Hadir Hari Libur */}
            <button
              type="button"
              role="switch"
              aria-checked={autoHadirLibur}
              onClick={handleToggleAutoHadirLibur}
              title={
                autoHadirLibur
                  ? REKAP_FOOTNOTE_AUTO_HADIR_LIBUR
                  : REKAP_FOOTNOTE_MURNI_KBM
              }
              className={`inline-flex items-center gap-2 rounded-xl border px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium min-h-[38px] transition-colors whitespace-nowrap ${
                autoHadirLibur
                  ? 'border-teal-700 bg-teal-50 text-teal-900'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span
                className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                  autoHadirLibur ? 'bg-teal-700' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                    autoHadirLibur ? 'translate-x-3.5' : 'translate-x-0.5'
                  }`}
                />
              </span>
              Auto-Hadir Libur
            </button>

            {/* Quick presets hanya pada mode custom */}
            {periodMode === 'custom' && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    updateRekapParams({
                      periodMode: 'custom',
                      startDate: preset7Start,
                      endDate: todayDate,
                    })
                  }
                  className={`rounded-xl border px-2.5 py-1.5 text-[11px] sm:text-xs font-medium min-h-[38px] whitespace-nowrap transition-colors ${
                    activeCustomPreset === '7d'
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
                      periodMode: 'custom',
                      startDate: preset30Start,
                      endDate: todayDate,
                    })
                  }
                  className={`rounded-xl border px-2.5 py-1.5 text-[11px] sm:text-xs font-medium min-h-[38px] whitespace-nowrap transition-colors ${
                    activeCustomPreset === '30d'
                      ? 'border-teal-700 bg-teal-700 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  30 Hari
                </button>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {user && (
              <button
                type="button"
                disabled={exportDisabled}
                onClick={() => setPengesahanOpen(true)}
                title="Ajukan pengesahan TTD QR Kepala Sekolah via WAHA"
                className={`relative inline-flex items-center gap-1.5 rounded-xl border px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium min-h-[38px] whitespace-nowrap disabled:opacity-40 transition-colors ${
                  activeApproval?.status === 'disahkan'
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <QrCode className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                <span>{activeApproval?.status === 'disahkan' ? 'QR SAH' : 'TTD QR'}</span>
                {activeApproval?.status === 'disahkan' && (
                  <span className="h-2 w-2 rounded-full bg-emerald-500" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => setColorModalOpen(true)}
              title="Atur warna persentase hadir"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[38px] whitespace-nowrap"
            >
              <Palette className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              <span className="hidden sm:inline">Warna %</span>
              <span className="inline-flex items-center gap-0.5 ml-0.5">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: persenColors.perfect }}
                />
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: persenColors.warn }}
                />
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: persenColors.danger }}
                />
              </span>
            </button>

            <button
              type="button"
              disabled={exportDisabled}
              onClick={() => {
                exportRekapExcel(
                  filteredSummaries,
                  filteredRawRows,
                  startDate,
                  endDate,
                  prefix,
                  includePiket,
                  autoHadirLibur
                );
                toastSuccess('File Excel rekap berhasil diunduh.');
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 min-h-[38px] whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
              Excel
            </button>
            <button
              type="button"
              disabled={exportDisabled || exportingJpg}
              onClick={handleDownloadJpg}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 min-h-[38px] whitespace-nowrap"
            >
              <ImageDown className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              {exportingJpg ? 'Membuat...' : 'JPG'}
            </button>
            <button
              type="button"
              disabled={exportDisabled || exportingPdf}
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 min-h-[38px] whitespace-nowrap"
            >
              <FileText className="w-3.5 h-3.5 text-rose-700 shrink-0" />
              {exportingPdf ? 'Membuat...' : 'PDF'}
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
              <div className="text-right shrink-0 space-y-1">
                {renderPercentBadge(
                  singleSummary.persentase_eff,
                  singleSummary.jam_efektif > 0,
                  'lg'
                )}
                <div className="text-[11px] sm:text-xs text-slate-500 tabular-nums">
                  Piket: {singleSummary.piket_hadir}/{singleSummary.piket_total} jam
                  {includePiket ? ' (disertakan)' : ' (terpisah)'}
                </div>
                {singleSummary.ganti_total > 0 && (
                  <div className="text-[11px] sm:text-xs text-indigo-700 font-medium tabular-nums">
                    Ganti Cuti: {singleSummary.ganti_hadir}/{singleSummary.ganti_total} jam
                  </div>
                )}
              </div>
            </div>

            {!singleHasActivity ? (
              <p className="pt-3.5 text-xs text-slate-500">
                Guru ini memiliki 0 jam mengajar dan 0 jam piket pada rentang tanggal yang dipilih.
              </p>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-3 sm:gap-4 pt-3.5 sm:pt-4">
                {[
                  { label: 'Hadir', value: singleSummary.hadir_eff, cls: 'text-emerald-700' },
                  { label: 'Izin', value: singleSummary.izin_eff, cls: 'text-sky-700' },
                  { label: 'Sakit', value: singleSummary.sakit_eff, cls: 'text-amber-700' },
                  { label: 'Alpha', value: singleSummary.alpha_eff, cls: 'text-rose-700' },
                  { label: 'Cuti', value: singleSummary.cuti_eff, cls: 'text-indigo-700' },
                  {
                    label: includePiket ? 'Efektif (+Piket)' : 'Jam Efektif',
                    value: singleSummary.jam_efektif,
                    cls: 'text-teal-800',
                  },
                ].map((m) => (
                  <div key={m.label}>
                    <div className="text-[10px] sm:text-xs text-slate-500 leading-tight">
                      {m.label}
                    </div>
                    <div className={`mt-0.5 text-lg sm:text-xl font-bold font-mono tabular-nums ${m.cls}`}>
                      {m.value}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <p className="mt-3 pt-2.5 border-t border-slate-100 text-[11px] text-slate-500">
              {autoHadirLibur
                ? REKAP_FOOTNOTE_AUTO_HADIR_LIBUR
                : REKAP_FOOTNOTE_MURNI_KBM}
            </p>
          </div>

          {singleHasActivity && (
            <RekapCharts
              summaries={[singleSummary]}
              rawRows={filteredRawRows}
              mode="single"
              includePiket={includePiket}
              persenColors={persenColors}
            />
          )}

          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-3.5 sm:px-4 py-2.5 sm:py-3 text-xs sm:text-sm font-semibold text-slate-900">
              Rincian Absensi ({filteredRawRows.length} baris)
            </div>
            {filteredRawRows.length === 0 ? (
              <div className="p-6 sm:p-8 text-center text-xs sm:text-sm text-slate-500">
                Belum ada catatan absensi pada hari efektif di rentang tanggal ini.
              </div>
            ) : (
              <>
                <div className="sm:hidden divide-y divide-slate-100">
                  {filteredRawRows.map((r) => (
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
                      {filteredRawRows.map((r) => (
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
          {filteredSummaries.length > 0 && (
            <RekapCharts
              summaries={filteredSummaries}
              rawRows={filteredRawRows}
              mode="all"
              includePiket={includePiket}
              persenColors={persenColors}
            />
          )}

          {/* Filter & Sort Toolbar + Legenda Warna */}
          {activeSummaries.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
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
                      (s) => s.izin_eff + s.sakit_eff + s.alpha_eff + s.cuti_eff > 0
                    ).length
                  }
                  )
                </button>

                {/* Inline color legend */}
                <div className="hidden md:flex items-center gap-2 pl-2 ml-1 border-l border-slate-200 text-[10px] text-slate-500">
                  {[
                    { label: '100%', hex: persenColors.perfect },
                    { label: '90–99%', hex: persenColors.good },
                    { label: '<90%', hex: persenColors.warn },
                    { label: '<80%', hex: persenColors.danger },
                  ].map((item) => (
                    <span key={item.label} className="inline-flex items-center gap-1">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: item.hex }}
                      />
                      {item.label}
                    </span>
                  ))}
                </div>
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
                {filteredSummaries.map((s) => (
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
                        <div className="mt-0.5 text-[10px] text-slate-500 font-mono tabular-nums">
                          {includePiket ? 'Efektif (+Piket)' : 'Jam Efektif'}:{' '}
                          <strong className="text-slate-700">{s.jam_efektif}</strong>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {renderPercentBadge(s.persentase_eff, s.jam_efektif > 0, 'sm')}
                        <ChevronRight className="w-4 h-4 text-slate-400" />
                      </div>
                    </div>

                    <div className="grid grid-cols-7 gap-0.5 text-center rounded-xl bg-slate-50/90 border border-slate-100 py-2 px-1">
                      <div>
                        <div className="text-[10px] font-medium text-slate-500">H</div>
                        <div className="text-xs font-mono font-bold tabular-nums text-emerald-700">
                          {s.hadir_eff}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-medium text-slate-500">I</div>
                        <div className="text-xs font-mono font-semibold tabular-nums text-sky-700">
                          {s.izin_eff}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-medium text-slate-500">S</div>
                        <div className="text-xs font-mono font-semibold tabular-nums text-amber-700">
                          {s.sakit_eff}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-medium text-slate-500">A</div>
                        <div className="text-xs font-mono font-semibold tabular-nums text-rose-700">
                          {s.alpha_eff}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-medium text-slate-500">C</div>
                        <div className="text-xs font-mono font-semibold tabular-nums text-indigo-700">
                          {s.cuti_eff}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-medium text-slate-500">Piket</div>
                        <div className="text-[11px] font-mono font-medium tabular-nums text-slate-700">
                          {s.piket_hadir}/{s.piket_total}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-medium text-slate-500">Ganti</div>
                        <div className="text-[11px] font-mono font-medium tabular-nums text-indigo-700">
                          {s.ganti_total > 0 ? `${s.ganti_hadir}/${s.ganti_total}` : '—'}
                        </div>
                      </div>
                    </div>
                  </button>
                ))}
              </div>

              {/* Desktop Table */}
              <div className="hidden sm:block rounded-2xl border border-slate-200 bg-white overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                        <th className="py-3 px-3">Kode</th>
                        <th className="py-3 px-3">Nama Guru</th>
                        <th
                          className="py-3 px-3 text-right whitespace-nowrap"
                          title="Jumlah jam yang sudah diinput (jam kosong tidak dihitung)"
                        >
                          {includePiket ? 'Efektif (+Piket)' : 'Efektif'}
                        </th>
                        <th className="py-3 px-3 text-right">Hadir</th>
                        <th className="py-3 px-3 text-right">Izin</th>
                        <th className="py-3 px-3 text-right">Sakit</th>
                        <th className="py-3 px-3 text-right">Alpha</th>
                        <th className="py-3 px-3 text-right">Cuti</th>
                        <th className="py-3 px-3 text-right">Piket</th>
                        <th
                          className="py-3 px-3 text-right"
                          title="Jam menggantikan guru yang sedang cuti (terpisah dari jam reguler)"
                        >
                          Ganti
                        </th>
                        <th className="py-3 px-3 text-right">Persen</th>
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
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-teal-800">
                            {s.jam_efektif}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 font-medium">
                            {s.hadir_eff}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-sky-700">
                            {s.izin_eff}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700">
                            {s.sakit_eff}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-rose-700">
                            {s.alpha_eff}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-indigo-700">
                            {s.cuti_eff}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                            {s.piket_hadir}/{s.piket_total}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-indigo-700">
                            {s.ganti_total > 0 ? `${s.ganti_hadir}/${s.ganti_total}` : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            {renderPercentBadge(s.persentase_eff, s.jam_efektif > 0, 'sm')}
                          </td>
                          <td className="py-2.5 px-2 text-slate-300 group-hover:text-slate-600">
                            <ChevronRight className="w-4 h-4" />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="border-t border-slate-100 bg-slate-50/70 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span>
                    {autoHadirLibur
                      ? REKAP_FOOTNOTE_AUTO_HADIR_LIBUR
                      : REKAP_FOOTNOTE_MURNI_KBM}
                  </span>
                  <span>
                    {includePiket
                      ? 'Jam piket disertakan ke jam efektif & persentase.'
                      : 'Hanya jam mengajar (piket terpisah).'}
                  </span>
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
      </>
      )}

      <PersenColorSettingsModal
        open={colorModalOpen}
        value={persenColors}
        onSave={handleSavePersenColors}
        onClose={() => setColorModalOpen(false)}
      />

      <AjukanPengesahanModal
        open={pengesahanOpen}
        onClose={() => setPengesahanOpen(false)}
        title={
          mode === 'single' && singleSummary
            ? `Rekapitulasi Kehadiran — ${singleSummary.guru_nama}`
            : 'Rekapitulasi Kehadiran Guru'
        }
        startDate={startDate}
        endDate={endDate}
        periodLabel={activePeriodRange.label}
        includePiket={includePiket}
        summaries={filteredSummaries}
        schoolProfile={schoolProfile}
        activeApproval={activeApproval}
        onApprovalUpdated={setActiveApproval}
      />

      {/* Dedicated Off-screen Portrait JPG Export Canvas (Kop + Tabel + Legenda + TTD Kepala) */}
      <div
        aria-hidden="true"
        style={{ position: 'fixed', left: '-12000px', top: 0, pointerEvents: 'none', zIndex: -1 }}
      >
        <div
          ref={jpgExportRef}
          style={{ width: '900px' }}
          className="bg-white text-slate-900 p-8"
        >
          {/* Kop Sekolah */}
          {schoolProfile &&
            (schoolProfile.nama_sekolah.trim() ||
              schoolProfile.yayasan.trim() ||
              schoolProfile.alamat.trim() ||
              schoolProfile.logo_url.trim()) && (
              <div className="mb-4 pb-3 border-b-4 border-double border-teal-800 flex items-center gap-4">
                {schoolProfile.logo_url.trim() && !logoError && (
                  <div className="h-16 w-16 shrink-0 flex items-center justify-center">
                    <img
                      src={schoolProfile.logo_url}
                      alt={schoolProfile.nama_sekolah || 'Logo Sekolah'}
                      referrerPolicy="no-referrer"
                      onError={() => setLogoError(true)}
                      className="h-full w-full object-contain"
                    />
                  </div>
                )}
                <div className="flex-1 text-center">
                  {schoolProfile.yayasan.trim() && (
                    <div className="text-[11px] font-bold tracking-wider text-slate-600 uppercase">
                      {schoolProfile.yayasan.trim()}
                    </div>
                  )}
                  <div className="text-xl font-bold tracking-tight text-slate-900 uppercase leading-tight">
                    {schoolProfile.nama_sekolah.trim() || 'Laporan KBM Sekolah'}
                  </div>
                  {[
                    schoolProfile.alamat.trim(),
                    schoolProfile.npsn.trim() ? `NPSN: ${schoolProfile.npsn.trim()}` : '',
                    schoolProfile.telepon.trim() ? `Telp. ${schoolProfile.telepon.trim()}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ') && (
                    <div className="text-[10px] text-slate-600 mt-0.5">
                      {[
                        schoolProfile.alamat.trim(),
                        schoolProfile.npsn.trim() ? `NPSN: ${schoolProfile.npsn.trim()}` : '',
                        schoolProfile.telepon.trim() ? `Telp. ${schoolProfile.telepon.trim()}` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  )}
                  {[
                    schoolProfile.email.trim(),
                    schoolProfile.website.trim(),
                    schoolProfile.tahun_ajaran.trim()
                      ? `Tahun Ajaran ${schoolProfile.tahun_ajaran.trim()}`
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ') && (
                    <div className="text-[10px] text-slate-500">
                      {[
                        schoolProfile.email.trim(),
                        schoolProfile.website.trim(),
                        schoolProfile.tahun_ajaran.trim()
                          ? `Tahun Ajaran ${schoolProfile.tahun_ajaran.trim()}`
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  )}
                </div>
                {schoolProfile.logo_url.trim() && !logoError && <div className="w-16 shrink-0" />}
              </div>
            )}

          {/* Judul & Periode */}
          <div className="text-center mb-3.5">
            {mode === 'all' && periodMode === 'bulanan' ? (
              <>
                <div className="text-xs font-bold uppercase tracking-wider text-slate-600">
                  Rekapitulasi Kehadiran Guru
                </div>
                <h2 className="text-2xl font-extrabold uppercase tracking-wide text-slate-900 leading-tight mt-0.5">
                  BULAN {cleanMonthHeading}
                </h2>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Periode: {formatShortDateIndo(startDate)} s.d. {formatShortDateIndo(endDate)}
                </p>
              </>
            ) : (
              <>
                <h2 className="text-base font-bold uppercase tracking-wide text-slate-900">
                  {mode === 'single' && singleSummary
                    ? `Rekapitulasi Kehadiran — ${singleSummary.guru_nama}`
                    : 'Rekapitulasi Kehadiran Guru'}
                </h2>
                {periodMode === 'bulanan' && (
                  <div className="text-xl font-extrabold uppercase tracking-wide text-slate-900 leading-tight mt-0.5">
                    BULAN {cleanMonthHeading}
                  </div>
                )}
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Periode: {formatShortDateIndo(startDate)} s.d. {formatShortDateIndo(endDate)}
                  {periodMode !== 'bulanan' && activePeriodRange.label
                    ? ` (${activePeriodRange.label})`
                    : ''}
                </p>
              </>
            )}
          </div>

          {/* Ringkasan Visual 3 Panel (Pie | Bar | Overall) */}
          {mode === 'all' && summaryChartDataUrl && (
            <img
              src={summaryChartDataUrl}
              alt="Ringkasan Kehadiran Guru"
              className="w-full mb-3.5 block"
            />
          )}

          {/* Tabel Rekap */}
          <table className="w-full border-collapse text-[11px] border border-slate-300">
            <thead>
              <tr className="bg-teal-800 text-white font-semibold">
                <th className="py-2 px-2 text-center border border-teal-700 w-10">No</th>
                <th className="py-2 px-2.5 text-center border border-teal-700">Nama Guru</th>
                <th className="py-2 px-2 text-center border border-teal-700 w-24 whitespace-nowrap">
                  {includePiket ? 'Jam Efektif*' : 'Jam Efektif'}
                </th>
                <th className="py-2 px-1.5 text-center border border-teal-700 w-14">Hadir</th>
                <th className="py-2 px-1.5 text-center border border-teal-700 w-12">Izin</th>
                <th className="py-2 px-1.5 text-center border border-teal-700 w-12">Sakit</th>
                <th className="py-2 px-1.5 text-center border border-teal-700 w-14">Alpha</th>
                <th className="py-2 px-1.5 text-center border border-teal-700 w-12">Cuti</th>
                <th className="py-2 px-2 text-center border border-teal-700 w-16">Piket</th>
                {showGantiCol && (
                  <th className="py-2 px-2 text-center border border-teal-700 w-16">Ganti</th>
                )}
                <th className="py-2 px-2 text-center border border-teal-700 w-24">Persentase</th>
              </tr>
            </thead>
            <tbody>
              {exportSummaries.map((s, idx) => {
                const pc = getPersenBadgeColors(s.persentase_eff, s.jam_efektif > 0, persenColors);
                const fmtZero = (n: number) => (n === 0 ? '-' : n);
                return (
                  <tr
                    key={s.guru_id}
                    className={idx % 2 === 1 ? 'bg-slate-50' : 'bg-white'}
                  >
                    <td className="py-1.5 px-2 text-center border border-slate-200 font-mono tabular-nums text-slate-500">
                      {idx + 1}
                    </td>
                    <td className="py-1.5 px-2.5 text-left border border-slate-200 font-medium text-slate-900">
                      {s.guru_nama}
                    </td>
                    <td className="py-1.5 px-2 text-center border border-slate-200 font-mono tabular-nums font-semibold text-teal-800">
                      {fmtZero(s.jam_efektif)}
                    </td>
                    <td className="py-1.5 px-1.5 text-center border border-slate-200 font-mono tabular-nums text-emerald-700">
                      {fmtZero(s.hadir_eff)}
                    </td>
                    <td className="py-1.5 px-1.5 text-center border border-slate-200 font-mono tabular-nums text-sky-700">
                      {fmtZero(s.izin_eff)}
                    </td>
                    <td className="py-1.5 px-1.5 text-center border border-slate-200 font-mono tabular-nums text-amber-700">
                      {fmtZero(s.sakit_eff)}
                    </td>
                    <td className="py-1.5 px-1.5 text-center border border-slate-200 font-mono tabular-nums text-rose-700">
                      {fmtZero(s.alpha_eff)}
                    </td>
                    <td className="py-1.5 px-1.5 text-center border border-slate-200 font-mono tabular-nums text-indigo-700">
                      {fmtZero(s.cuti_eff)}
                    </td>
                    <td className="py-1.5 px-2 text-center border border-slate-200 font-mono tabular-nums text-slate-600">
                      {s.piket_total > 0 ? `${s.piket_hadir}/${s.piket_total}` : ''}
                    </td>
                    {showGantiCol && (
                      <td className="py-1.5 px-2 text-center border border-slate-200 font-mono tabular-nums text-indigo-700">
                        {s.ganti_total > 0 ? `${s.ganti_hadir}/${s.ganti_total}` : '-'}
                      </td>
                    )}
                    <td
                      className="py-1.5 px-2 text-center border border-slate-200 font-mono font-bold tabular-nums"
                      style={{ color: pc.textHex, backgroundColor: pc.bgHex }}
                    >
                      {s.jam_efektif > 0 ? formatPersenIndo(s.persentase_eff) : '-'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              {(() => {
                const tpc = getPersenBadgeColors(
                  exportTotals.pct,
                  exportTotals.efektif > 0,
                  persenColors
                );
                const fmtZero = (n: number) => (n === 0 ? '-' : n);
                return (
                  <tr className="bg-slate-100 font-bold text-slate-900">
                    <td colSpan={2} className="py-2 px-2.5 border border-slate-300 text-center">
                      TOTAL / RATA-RATA
                    </td>
                    <td className="py-2 px-2 text-center border border-slate-300 font-mono tabular-nums text-teal-900">
                      {fmtZero(exportTotals.efektif)}
                    </td>
                    <td className="py-2 px-1.5 text-center border border-slate-300 font-mono tabular-nums">
                      {fmtZero(exportTotals.hadir)}
                    </td>
                    <td className="py-2 px-1.5 text-center border border-slate-300 font-mono tabular-nums">
                      {fmtZero(exportTotals.izin)}
                    </td>
                    <td className="py-2 px-1.5 text-center border border-slate-300 font-mono tabular-nums">
                      {fmtZero(exportTotals.sakit)}
                    </td>
                    <td className="py-2 px-1.5 text-center border border-slate-300 font-mono tabular-nums">
                      {fmtZero(exportTotals.alpha)}
                    </td>
                    <td className="py-2 px-1.5 text-center border border-slate-300 font-mono tabular-nums">
                      {fmtZero(exportTotals.cuti)}
                    </td>
                    <td className="py-2 px-2 text-center border border-slate-300 font-mono tabular-nums">
                      {exportTotals.piketTotal > 0
                        ? `${exportTotals.piketHadir}/${exportTotals.piketTotal}`
                        : ''}
                    </td>
                    {showGantiCol && (
                      <td className="py-2 px-2 text-center border border-slate-300 font-mono tabular-nums text-indigo-800">
                        {exportTotals.gantiTotal > 0
                          ? `${exportTotals.gantiHadir}/${exportTotals.gantiTotal}`
                          : '-'}
                      </td>
                    )}
                    <td
                      className="py-2 px-2 text-center border border-slate-300 font-mono font-bold tabular-nums"
                      style={{ color: tpc.textHex, backgroundColor: tpc.bgHex }}
                    >
                      {exportTotals.efektif > 0 ? formatPersenIndo(exportTotals.pct) : '-'}
                    </td>
                  </tr>
                );
              })()}
            </tfoot>
          </table>

          {/* Footer: Legenda Warna + TTD Kepala Sekolah */}
          <div className="mt-6 flex items-start justify-between gap-6">
            <div className="space-y-1.5 text-[10px] text-slate-600 min-w-0 flex-1">
              <div className="font-semibold text-slate-700">Keterangan Warna Persentase:</div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                {[
                  { label: '100%', hex: persenColors.perfect },
                  { label: '< 100%', hex: persenColors.good },
                  { label: '< 90%', hex: persenColors.warn },
                  { label: '< 80%', hex: persenColors.danger },
                ].map((item) => (
                  <span
                    key={item.label}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <span
                      className="inline-block h-2.5 w-2.5 rounded-xs shrink-0"
                      style={{ backgroundColor: item.hex }}
                    />
                    <span>{item.label}</span>
                  </span>
                ))}
              </div>
              <div className="pt-1 text-slate-500">
                {autoHadirLibur
                  ? REKAP_FOOTNOTE_AUTO_HADIR_LIBUR
                  : REKAP_FOOTNOTE_MURNI_KBM}
              </div>
              <div className="text-slate-500">
                {includePiket
                  ? '*Jam Efektif & Persentase mencakup jam mengajar + jam piket.'
                  : 'Jam Efektif & Persentase hanya menghitung jam mengajar (tanpa piket).'}
              </div>
              <div className="text-slate-400">
                Tanda (-) pada tabel berarti tidak ada jam pada kategori tersebut.
              </div>
            </div>

            <div className="w-60 text-center text-[11px] text-slate-800 shrink-0">
              <div>
                {schoolProfile?.kota?.trim() ? `${schoolProfile.kota.trim()}, ` : ''}
                {formatTanggalTanpaHariIndo(todayDate)}
              </div>
              <div className="mt-0.5">Kepala Sekolah,</div>
              {activeApproval?.status === 'disahkan' ? (
                <div className="my-2 flex flex-col items-center">
                  <img
                    src={activeApproval.qrDataUrl}
                    alt="QR Verifikasi Dokumen"
                    className="h-20 w-20 border border-slate-200 bg-white p-0.5"
                  />
                  <span className="mt-0.5 text-[9px] text-teal-800">
                    Scan untuk verifikasi
                  </span>
                </div>
              ) : (
                <div className="h-16" />
              )}
              {schoolProfile?.kepala_sekolah?.trim() ? (
                <div className="font-bold underline text-slate-900">
                  {schoolProfile.kepala_sekolah.trim()}
                </div>
              ) : (
                <div className="text-slate-500">( ........................................ )</div>
              )}
            </div>
          </div>

          {/* Footer Validasi Dokumen */}
          <div className="mt-5 pt-2.5 border-t border-slate-200 flex items-center justify-between gap-4 text-[9.5px] text-slate-500">
            <div className="truncate">
              {[
                schoolProfile?.nama_sekolah?.trim() || 'Sistem Laporan KBM',
                schoolProfile?.npsn?.trim() ? `NPSN ${schoolProfile.npsn.trim()}` : '',
                schoolProfile?.website?.trim() || schoolProfile?.email?.trim() || '',
              ]
                .filter(Boolean)
                .join(' · ')}{' '}
              — Dokumen resmi digenerate otomatis oleh Sistem Laporan KBM
            </div>
            <div
              className={`font-semibold whitespace-nowrap shrink-0 ${
                activeApproval?.status === 'disahkan' ? 'text-teal-700' : 'text-slate-500'
              }`}
            >
              {activeApproval?.status === 'disahkan'
                ? `Terverifikasi Digital · Cetak ${formatTanggalTanpaHariIndo(todayDate)} · Hal. 1/1`
                : `Cetak ${formatTanggalTanpaHariIndo(todayDate)} · Hal. 1/1`}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
