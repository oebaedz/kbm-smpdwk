import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  FileText,
  ImageDown,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Settings2,
  UploadCloud,
} from 'lucide-react';
import { triggerDownloadDataUrl } from '../lib/exportUtils.ts';
import {
  buildDailyReminderCaption,
  dataUrlToBlob,
  DEFAULT_REMINDER_CAPTION_TEMPLATE,
  loadLogoImage,
  REMINDER_CAPTION_PLACEHOLDERS,
  renderDailyScheduleImageDataUrl,
} from '../lib/jadwalDailyImageUtils.ts';
import {
  buildEffectiveScheduleMatrix,
  DEFAULT_JAM_LIST,
  exportJadwalPerKelasPdf,
  loadJadwalPrintMeta,
  saveJadwalPrintMeta,
  SCHOOL_DAYS,
  type JamPelajaranRow,
} from '../lib/jadwalMatrixUtils.ts';
import {
  DEFAULT_REMINDER_SETTINGS,
  fetchAdminAllJadwal,
  fetchReminderSettings,
  listCachedDailyScheduleImages,
  markReminderCacheUpdated,
  saveReminderSettings,
  sendWahaImageMessage,
  testSendJadwalReminder,
  uploadDailyScheduleImage,
  type CachedDailyImageInfo,
  type ReminderSettings,
} from '../lib/kbmSupabaseService.ts';
import {
  HARI_NAMES,
  type AuthUser,
  type CutiPengalihanRow,
  type Guru,
  type JadwalRow,
  type Kelas,
  type PiketRow,
  type SchoolProfile,
  type SlotP2atqRow,
  type WahaSettings,
} from '../types/kbm.ts';
import { useToast } from './ToastProvider.tsx';

interface JadwalReminderViewProps {
  user: AuthUser;
  todayDate: string;
  guruList: Guru[];
  kelasList: Kelas[];
  slotP2atqList: SlotP2atqRow[];
  piketList: PiketRow[];
  cutiList: CutiPengalihanRow[];
  wahaSettings: WahaSettings;
  schoolProfile: SchoolProfile;
}

function addDaysIso(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function getDowFromIso(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Ahad..6=Sabtu
}

function wibTimeToUtcCron(timeWib: string): { cron: string; utcLabel: string } {
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeWib.trim());
  const hh = match ? Math.min(23, Math.max(0, Number(match[1]))) : 20;
  const mm = match ? Math.min(59, Math.max(0, Number(match[2]))) : 0;
  const utcH = (hh - 7 + 24) % 24;
  return {
    cron: `${mm} ${utcH} * * *`,
    utcLabel: `${String(utcH).padStart(2, '0')}:${String(mm).padStart(2, '0')} UTC`,
  };
}

function formatShortTimestamp(iso: string | null): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(dt);
}

function isCustomJamList(jamList: JamPelajaranRow[]): boolean {
  if (jamList.length !== DEFAULT_JAM_LIST.length) return true;
  return jamList.some(
    (row, idx) =>
      row.seninSabtu.trim() !== DEFAULT_JAM_LIST[idx].seninSabtu.trim() ||
      row.ahad.trim() !== DEFAULT_JAM_LIST[idx].ahad.trim()
  );
}

export const JadwalReminderView: React.FC<JadwalReminderViewProps> = ({
  user,
  todayDate,
  guruList,
  kelasList,
  slotP2atqList,
  piketList,
  cutiList,
  wahaSettings,
  schoolProfile,
}) => {
  const { toastSuccess, toastError } = useToast();

  const [loading, setLoading] = useState(true);
  const [allJadwal, setAllJadwal] = useState<JadwalRow[]>([]);
  const [meta, setMeta] = useState(() => loadJadwalPrintMeta());
  const [logoImage, setLogoImage] = useState<HTMLImageElement | null>(null);

  useEffect(() => {
    let active = true;
    loadLogoImage(schoolProfile.logo_url).then((img) => {
      if (active) setLogoImage(img);
    });
    return () => {
      active = false;
    };
  }, [schoolProfile.logo_url]);

  // Mode pratinjau manual
  const [useSpecificDate, setUseSpecificDate] = useState(true);
  const [targetDate, setTargetDate] = useState(todayDate);
  const [selectedHari, setSelectedHari] = useState<number>(() => getDowFromIso(todayDate));
  const [showJamEditor, setShowJamEditor] = useState(false);
  const [manualGroupId, setManualGroupId] = useState<string>(
    () => wahaSettings.groups[0]?.chatId || ''
  );
  const [sendingManual, setSendingManual] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [copiedCaption, setCopiedCaption] = useState(false);

  // Opsi A: Storage cache & Cron settings
  const [settings, setSettings] = useState<ReminderSettings>(DEFAULT_REMINDER_SETTINGS);
  const [bucketAvailable, setBucketAvailable] = useState(true);
  const [cachedImages, setCachedImages] = useState<CachedDailyImageInfo[]>([]);
  const [uploadingCache, setUploadingCache] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<string>('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [testingCron, setTestingCron] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      setMeta(loadJadwalPrintMeta());
      const [jadwalRows, remSettings, storageInfo] = await Promise.all([
        fetchAdminAllJadwal(),
        fetchReminderSettings(),
        listCachedDailyScheduleImages(),
      ]);
      setAllJadwal(jadwalRows);
      setSettings((prev) => ({
        ...remSettings,
        session_name: remSettings.session_name || wahaSettings.session_name || prev.session_name,
        group_chat_id: remSettings.group_chat_id || wahaSettings.groups[0]?.chatId || '',
        group_name: remSettings.group_name || wahaSettings.groups[0]?.name || '',
      }));
      setBucketAvailable(storageInfo.bucketAvailable);
      setCachedImages(storageInfo.items);
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Gagal memuat data reminder jadwal.');
    } finally {
      setLoading(false);
    }
  }, [toastError, wahaSettings.groups, wahaSettings.session_name]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (!manualGroupId && wahaSettings.groups.length > 0) {
      setManualGroupId(wahaSettings.groups[0].chatId);
    }
  }, [manualGroupId, wahaSettings.groups]);

  const effectiveAsOfDate = useSpecificDate ? targetDate : todayDate;
  const activeHari = useSpecificDate ? getDowFromIso(targetDate) : selectedHari;

  const matrix = useMemo(
    () =>
      buildEffectiveScheduleMatrix({
        allJadwal,
        slotP2atq: slotP2atqList,
        kelasList,
        guruList,
        piketList,
        asOfDate: effectiveAsOfDate,
      }),
    [allJadwal, slotP2atqList, kelasList, guruList, piketList, effectiveAsOfDate]
  );

  const previewDataUrl = useMemo(() => {
    if (activeHari === 5 || matrix.regulerClasses.length === 0) return '';
    return renderDailyScheduleImageDataUrl({
      matrix,
      hari: activeHari,
      meta,
      schoolProfile,
      logoImage,
      targetDate: useSpecificDate ? targetDate : undefined,
      cutiList: useSpecificDate ? cutiList : [],
      showP2atqTeachers: false,
    });
  }, [activeHari, matrix, meta, schoolProfile, logoImage, useSpecificDate, targetDate, cutiList]);

  const piketSummary = useMemo(
    () => matrix.piketByDay.find((p) => p.hari === activeHari),
    [matrix.piketByDay, activeHari]
  );

  const captionLabelWaktu: 'Hari Ini' | 'Besok' | undefined = useMemo(() => {
    if (!useSpecificDate) return undefined;
    if (targetDate === todayDate) return 'Hari Ini';
    if (targetDate === addDaysIso(todayDate, 1)) return 'Besok';
    return undefined;
  }, [useSpecificDate, targetDate, todayDate]);

  const captionText = useMemo(
    () =>
      buildDailyReminderCaption({
        hari: activeHari,
        targetDate: useSpecificDate ? targetDate : undefined,
        piketItems: piketSummary?.items,
        piketText: piketSummary?.displayText || '',
        cutiList: useSpecificDate ? cutiList : [],
        labelWaktu: captionLabelWaktu,
        schoolName: schoolProfile.nama_sekolah,
        template: settings.caption_template,
      }),
    [
      activeHari,
      useSpecificDate,
      targetDate,
      piketSummary,
      cutiList,
      captionLabelWaktu,
      schoolProfile.nama_sekolah,
      settings.caption_template,
    ]
  );

  const activeCutiOnDate = useMemo(() => {
    if (!useSpecificDate) return [];
    return cutiList.filter((c) => c.tanggal_mulai <= targetDate && c.tanggal_selesai >= targetDate);
  }, [useSpecificDate, cutiList, targetDate]);

  const handleSelectDate = (nextDate: string) => {
    if (!nextDate) return;
    setTargetDate(nextDate);
    setSelectedHari(getDowFromIso(nextDate));
    setUseSpecificDate(true);
  };

  const handleSelectHariTab = (hari: number) => {
    setSelectedHari(hari);
    setUseSpecificDate(false);
  };

  const handleDownloadJpg = () => {
    if (!previewDataUrl) {
      toastError('Gambar jadwal belum tersedia untuk hari ini.');
      return;
    }
    const suffix = useSpecificDate ? targetDate : 'mingguan';
    const filename = `jadwal-${HARI_NAMES[activeHari].toLowerCase()}-${suffix}.jpg`;
    triggerDownloadDataUrl(previewDataUrl, filename);
    toastSuccess(`Berhasil mengunduh ${filename}`);
  };

  const handleExportPerKelasPdf = async () => {
    if (exportingPdf || matrix.regulerClasses.length === 0) return;
    setExportingPdf(true);
    try {
      await exportJadwalPerKelasPdf({
        matrix,
        schoolProfile,
        meta,
        printDate: todayDate,
      });
      toastSuccess(`PDF jadwal per kelas (${matrix.regulerClasses.length} halaman) berhasil diunduh.`);
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Gagal membuat PDF jadwal per kelas.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleCopyCaption = async () => {
    try {
      await navigator.clipboard.writeText(captionText);
      setCopiedCaption(true);
      toastSuccess('Caption berhasil disalin.');
      setTimeout(() => setCopiedCaption(false), 1800);
    } catch {
      toastError('Gagal menyalin caption ke clipboard.');
    }
  };

  const handleSendManual = async () => {
    if (!previewDataUrl) {
      toastError('Gambar jadwal belum tersedia.');
      return;
    }
    if (!manualGroupId) {
      toastError('Pilih grup WA tujuan terlebih dahulu.');
      return;
    }
    const groupObj = wahaSettings.groups.find((g) => g.chatId === manualGroupId);
    const suffix = useSpecificDate ? targetDate : 'mingguan';
    const filename = `jadwal-${HARI_NAMES[activeHari].toLowerCase()}-${suffix}.jpg`;

    setSendingManual(true);
    try {
      await sendWahaImageMessage({
        target: manualGroupId,
        message: captionText,
        imageBase64: previewDataUrl,
        filename,
      });
      toastSuccess(`Jadwal ${HARI_NAMES[activeHari]} terkirim ke ${groupObj?.name || manualGroupId}.`);
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Gagal mengirim gambar jadwal ke WAHA.');
    } finally {
      setSendingManual(false);
    }
  };

  const handleRebuildSixDayCache = async () => {
    if (matrix.regulerClasses.length === 0) {
      toastError('Belum ada kelas reguler aktif untuk dirender.');
      return;
    }
    setUploadingCache(true);
    setUploadProgress('');
    try {
      // Gunakan matriks per todayDate untuk gambar mingguan (tanpa tanggal & tanpa catatan cuti spesifik)
      const evergreenMatrix = buildEffectiveScheduleMatrix({
        allJadwal,
        slotP2atq: slotP2atqList,
        kelasList,
        guruList,
        piketList,
        asOfDate: todayDate,
      });

      const resolvedLogo = logoImage || (await loadLogoImage(schoolProfile.logo_url));

      for (const dow of SCHOOL_DAYS) {
        setUploadProgress(`Merender & mengunggah ${HARI_NAMES[dow]}...`);
        const dataUrl = renderDailyScheduleImageDataUrl({
          matrix: evergreenMatrix,
          hari: dow,
          meta,
          schoolProfile,
          logoImage: resolvedLogo,
          targetDate: undefined,
          cutiList: [],
          showP2atqTeachers: false,
        });
        if (!dataUrl) continue;
        const blob = dataUrlToBlob(dataUrl);
        await uploadDailyScheduleImage(dow, blob);
      }

      const nowIso = new Date().toISOString();
      await markReminderCacheUpdated(nowIso);
      const storageInfo = await listCachedDailyScheduleImages();
      setBucketAvailable(storageInfo.bucketAvailable);
      setCachedImages(storageInfo.items);
      setSettings((prev) => ({ ...prev, cache_updated_at: nowIso }));
      toastSuccess('6 gambar jadwal harian (Sabtu–Kamis) berhasil diperbarui ke Storage.');
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Gagal memperbarui gambar harian ke Storage.');
    } finally {
      setUploadingCache(false);
      setUploadProgress('');
    }
  };

  const handleSaveSettings = async () => {
    setSavingSettings(true);
    try {
      const groupObj = wahaSettings.groups.find((g) => g.chatId === settings.group_chat_id);
      await saveReminderSettings(user, {
        aktif: settings.aktif,
        mode_hari: settings.mode_hari,
        waktu_kirim: settings.waktu_kirim,
        group_chat_id: settings.group_chat_id,
        group_name: groupObj?.name || settings.group_name,
        session_name: wahaSettings.session_name || settings.session_name || 'default',
        skip_jumat: settings.skip_jumat,
        skip_libur: settings.skip_libur,
        caption_template: settings.caption_template,
        cache_updated_at: settings.cache_updated_at,
      });
      toastSuccess('Pengaturan reminder otomatis tersimpan.');
      const refreshed = await fetchReminderSettings();
      setSettings(refreshed);
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan reminder.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleTestCronFunction = async () => {
    setTestingCron(true);
    try {
      const msg = await testSendJadwalReminder(useSpecificDate ? targetDate : undefined);
      toastSuccess(msg);
      const refreshed = await fetchReminderSettings();
      setSettings(refreshed);
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Gagal menguji Edge Function send-jadwal-reminder.');
    } finally {
      setTestingCron(false);
    }
  };

  const cronCalc = useMemo(() => wibTimeToUtcCron(settings.waktu_kirim), [settings.waktu_kirim]);
  const pgCronSqlSnippet = useMemo(
    () => `CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

SELECT cron.schedule(
  'kirim-reminder-jadwal-harian',
  '${cronCalc.cron}', -- ${settings.waktu_kirim} WIB (${cronCalc.utcLabel})
  $$
  SELECT net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/send-jadwal-reminder',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', '<CRON_SECRET>'
    ),
    body := '{}'::jsonb
  );
  $$
);`,
    [cronCalc.cron, cronCalc.utcLabel, settings.waktu_kirim]
  );

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(pgCronSqlSnippet);
      setCopiedSql(true);
      toastSuccess('Snippet SQL pg_cron disalin.');
      setTimeout(() => setCopiedSql(false), 1800);
    } catch {
      toastError('Gagal menyalin SQL.');
    }
  };

  const cachedMap = useMemo(() => {
    const m = new Map<number, CachedDailyImageInfo>();
    for (const it of cachedImages) m.set(it.hari, it);
    return m;
  }, [cachedImages]);

  const migrationMissing = !settings.tableAvailable || !bucketAvailable;

  return (
    <div className="space-y-5">
      {/* SECTION 1: PRATINJAU, UNDUH & KIRIM MANUAL */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-teal-700" />
              Pratinjau &amp; Kirim Jadwal Harian
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Format banner harian 2 kelas per baris dengan warna per guru, nama lengkap, guru piket, serta catatan pengganti cuti otomatis.
            </p>
          </div>
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 min-h-[34px] shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Muat Ulang
          </button>
        </div>

        {/* Kontrol Pilihan Tanggal & Hari */}
        <div className="flex flex-col lg:flex-row lg:items-center gap-3 pt-1 border-t border-slate-100">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleSelectDate(todayDate)}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold border transition-colors min-h-[34px] ${
                useSpecificDate && targetDate === todayDate
                  ? 'bg-teal-700 text-white border-teal-700'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              Hari Ini
            </button>
            <button
              type="button"
              onClick={() => handleSelectDate(addDaysIso(todayDate, 1))}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold border transition-colors min-h-[34px] ${
                useSpecificDate && targetDate === addDaysIso(todayDate, 1)
                  ? 'bg-teal-700 text-white border-teal-700'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              Besok
            </button>
            <input
              type="date"
              value={targetDate}
              onChange={(e) => handleSelectDate(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 min-h-[34px]"
            />
          </div>

          <div className="hidden lg:block h-5 w-px bg-slate-200" />

          <div className="flex flex-wrap items-center gap-1">
            {SCHOOL_DAYS.map((dow) => {
              const isSelected = !useSpecificDate && selectedHari === dow;
              return (
                <button
                  key={dow}
                  type="button"
                  onClick={() => handleSelectHariTab(dow)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors min-h-[34px] ${
                    isSelected
                      ? 'bg-slate-800 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {HARI_NAMES[dow]}
                </button>
              );
            })}
          </div>
        </div>

        {/* Info Mode & Tombol Atur Jam Pelajaran */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowJamEditor((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 min-h-[32px]"
            >
              <Settings2 className="w-3.5 h-3.5 text-teal-700" />
              Atur Jam Pelajaran
              {showJamEditor ? (
                <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              )}
            </button>
            {isCustomJamList(meta.jamList) && (
              <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                Jam khusus aktif ({meta.jamList[0]?.seninSabtu || '-'})
              </span>
            )}
          </div>
          <span className="text-slate-500">
            {useSpecificDate
              ? `Mode tanggal spesifik (${HARI_NAMES[activeHari]}, ${targetDate})${activeCutiOnDate.length > 0 ? ` · ${activeCutiOnDate.length} pengalihan cuti` : ''}`
              : `Mode template mingguan (${HARI_NAMES[activeHari]}, tanpa tanggal)`}
          </span>
        </div>

        {showJamEditor && (
          <div className="rounded-xl border border-teal-200 bg-teal-50/40 p-3.5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-slate-900">
                  Pengaturan Jam Pelajaran (tersinkron dengan Matriks &amp; Ekspor)
                </p>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Ubah jam sementara (mis. bulan ini maju mulai 08.45), lalu simpan &amp; klik <strong>Perbarui 6 Gambar Harian</strong> bila memakai cron otomatis.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    const matchedAhad = meta.jamList.map((jr) => ({
                      ...jr,
                      seninSabtu: jr.ahad,
                    }));
                    const nextMeta = { ...meta, jamList: matchedAhad };
                    setMeta(nextMeta);
                    saveJadwalPrintMeta(nextMeta);
                    toastSuccess('Jam Sen–Sab disamakan dengan jam hari Ahad (08.45–12.20).');
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-teal-300 bg-white hover:bg-teal-50 px-2.5 py-1.5 text-[11px] font-semibold text-teal-800"
                >
                  <Clock className="w-3 h-3" />
                  Maju = Ahad (08.45–12.20)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const nextMeta = {
                      ...meta,
                      jamList: DEFAULT_JAM_LIST.map((jr) => ({ ...jr })),
                    };
                    setMeta(nextMeta);
                    saveJadwalPrintMeta(nextMeta);
                    toastSuccess('Jam pelajaran dikembalikan ke jadwal normal (09.45).');
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700"
                >
                  <RotateCcw className="w-3 h-3" />
                  Normal (09.45)
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {meta.jamList.map((jr, idx) => (
                <div
                  key={`${jr.jam}-${idx}`}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px]"
                >
                  <span className="w-5 text-center font-bold text-slate-700 shrink-0">{jr.jam}</span>
                  <div className="flex-1 min-w-0">
                    <span className="block text-[9px] text-slate-400 leading-none mb-0.5">Sen–Sab</span>
                    <input
                      type="text"
                      value={jr.seninSabtu}
                      onChange={(e) => {
                        const nextList = [...meta.jamList];
                        nextList[idx] = { ...nextList[idx], seninSabtu: e.target.value };
                        setMeta({ ...meta, jamList: nextList });
                      }}
                      placeholder="08.45–09.10"
                      className="w-full min-w-0 rounded border border-slate-200 px-1.5 py-0.5 font-mono text-[10px] text-slate-800"
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    <span className="block text-[9px] text-slate-400 leading-none mb-0.5">Ahad</span>
                    <input
                      type="text"
                      value={jr.ahad}
                      onChange={(e) => {
                        const nextList = [...meta.jamList];
                        nextList[idx] = { ...nextList[idx], ahad: e.target.value };
                        setMeta({ ...meta, jamList: nextList });
                      }}
                      placeholder="08.45–09.10"
                      className="w-full min-w-0 rounded border border-slate-200 px-1.5 py-0.5 font-mono text-[10px] text-slate-800"
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  saveJadwalPrintMeta(meta);
                  setShowJamEditor(false);
                  toastSuccess('Pengaturan jam pelajaran disimpan dan diterapkan.');
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                <Save className="w-3.5 h-3.5" />
                Simpan Jam
              </button>
            </div>
          </div>
        )}

        {/* Pratinjau Gambar */}
        {loading ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 py-14 text-center text-xs text-slate-500">
            Memuat data jadwal...
          </div>
        ) : activeHari === 5 ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-8 text-center space-y-1">
            <p className="text-sm font-bold text-amber-900">Hari Jumat (Libur Rutin)</p>
            <p className="text-xs text-amber-800">
              Tidak ada jadwal pelajaran reguler pada hari Jumat. Pilih tanggal atau tab hari Sabtu–Kamis untuk pratinjau.
            </p>
          </div>
        ) : !previewDataUrl ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 py-12 text-center text-xs text-slate-500">
            Belum ada kelas reguler aktif atau jadwal yang dapat ditampilkan.
          </div>
        ) : (
          <div className="space-y-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-2 sm:p-3 overflow-x-auto">
              <img
                src={previewDataUrl}
                alt={`Jadwal Hari ${HARI_NAMES[activeHari]}`}
                className="w-full max-w-[920px] mx-auto rounded-lg border border-slate-200 shadow-xs bg-white block"
              />
            </div>

            {/* Aksi Unduh & Kirim Manual */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
              <div className="lg:col-span-5 space-y-1">
                <label className="block text-[11px] font-semibold text-slate-600">
                  Caption WA (otomatis)
                </label>
                <pre className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] leading-relaxed text-slate-700 whitespace-pre-wrap font-sans max-h-28 overflow-y-auto">
                  {captionText}
                </pre>
              </div>

              <div className="lg:col-span-7 flex flex-col gap-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <select
                    value={manualGroupId}
                    onChange={(e) => setManualGroupId(e.target.value)}
                    disabled={wahaSettings.groups.length === 0}
                    className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 min-h-[38px] disabled:bg-slate-100 disabled:text-slate-400"
                  >
                    {wahaSettings.groups.length === 0 ? (
                      <option value="">Belum ada grup WA di Pengaturan WAHA</option>
                    ) : (
                      wahaSettings.groups.map((g) => (
                        <option key={g.chatId} value={g.chatId}>
                          {g.name} ({g.chatId})
                        </option>
                      ))
                    )}
                  </select>
                  <button
                    type="button"
                    onClick={handleSendManual}
                    disabled={sendingManual || !manualGroupId}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white px-4 py-2 text-xs font-semibold transition-colors disabled:opacity-50 min-h-[38px] shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {sendingManual ? 'Mengirim...' : 'Kirim ke Grup WAHA'}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadJpg}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 px-3.5 py-2 text-xs font-semibold transition-colors min-h-[36px]"
                  >
                    <ImageDown className="w-3.5 h-3.5 text-teal-700" />
                    Unduh JPG
                  </button>
                  <button
                    type="button"
                    onClick={handleExportPerKelasPdf}
                    disabled={exportingPdf || matrix.regulerClasses.length === 0}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 px-3.5 py-2 text-xs font-semibold transition-colors disabled:opacity-50 min-h-[36px]"
                  >
                    <FileText className="w-3.5 h-3.5 text-slate-700" />
                    {exportingPdf ? 'Membuat PDF...' : 'PDF per Kelas'}
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyCaption}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 px-3.5 py-2 text-xs font-semibold transition-colors min-h-[36px]"
                  >
                    {copiedCaption ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-slate-500" />
                    )}
                    {copiedCaption ? 'Tersalin' : 'Salin Caption'}
                  </button>
                  <span className="text-[11px] text-slate-400">
                    Jam pelajaran otomatis menyesuaikan khusus hari Ahad.
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* SECTION 2: OPSI A — REMINDER OTOMATIS (STORAGE + EDGE FUNCTION + CRON) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Bell className="w-4 h-4 text-teal-700" />
              Reminder Otomatis (Opsi A: 6 Gambar Harian di Storage)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Simpan 6 gambar jadwal (Sabtu–Kamis) ke Supabase Storage agar cron dapat mengirim gambar tajam otomatis setiap hari tanpa server browser.
            </p>
          </div>
          <button
            type="button"
            onClick={handleRebuildSixDayCache}
            disabled={uploadingCache || loading}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white px-3.5 py-2 text-xs font-semibold transition-colors disabled:opacity-50 min-h-[36px] shrink-0"
          >
            <UploadCloud className={`w-3.5 h-3.5 ${uploadingCache ? 'animate-pulse' : ''}`} />
            {uploadingCache ? uploadProgress || 'Mengunggah...' : 'Perbarui 6 Gambar Harian'}
          </button>
        </div>

        {migrationMissing && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 flex items-start gap-2.5 text-xs text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-semibold">Migrasi database 009 belum terdeteksi</p>
              <p className="text-amber-800">
                Jalankan file <code className="font-mono bg-amber-100/80 px-1 rounded">supabase/migrations/009_kbm_jadwal_reminder.sql</code> di Supabase SQL Editor untuk membuat tabel pengaturan reminder dan bucket Storage <code className="font-mono bg-amber-100/80 px-1 rounded">jadwal-harian</code>.
              </p>
            </div>
          </div>
        )}

        {/* Status 6 Gambar di Storage */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {SCHOOL_DAYS.map((dow) => {
            const info = cachedMap.get(dow);
            return (
              <div
                key={dow}
                className={`rounded-xl border px-3 py-2 text-xs ${
                  info
                    ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
                    : 'border-slate-200 bg-slate-50 text-slate-500'
                }`}
              >
                <div className="flex items-center justify-between gap-1 font-semibold">
                  <span>{HARI_NAMES[dow]}</span>
                  {info ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  ) : (
                    <span className="text-[10px] font-medium text-slate-400">Belum</span>
                  )}
                </div>
                <p className="text-[10px] mt-1 opacity-80">
                  {info
                    ? `${info.size ? `${Math.round(info.size / 1024)} KB · ` : ''}${formatShortTimestamp(info.updated_at)}`
                    : `hari-${dow}.jpg`}
                </p>
              </div>
            );
          })}
        </div>

        {/* Form Pengaturan Cron */}
        <div className="border-t border-slate-100 pt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={settings.aktif}
                onChange={(e) => setSettings((prev) => ({ ...prev, aktif: e.target.checked }))}
                className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              Aktifkan Reminder Otomatis
            </label>
            {settings.last_sent_at && (
              <span className="text-[11px] text-slate-500">
                Terakhir: {formatShortTimestamp(settings.last_sent_at)}
                {settings.last_sent_status ? ` — ${settings.last_sent_status}` : ''}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="space-y-1 text-xs">
              <span className="font-semibold text-slate-600">Mode Jadwal Dikirim</span>
              <select
                value={settings.mode_hari}
                onChange={(e) =>
                  setSettings((prev) => ({
                    ...prev,
                    mode_hari: e.target.value === 'hari_ini' ? 'hari_ini' : 'besok',
                  }))
                }
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 min-h-[38px]"
              >
                <option value="besok">Besok (H-1 malam)</option>
                <option value="hari_ini">Hari Ini (pagi)</option>
              </select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-semibold text-slate-600 inline-flex items-center gap-1">
                <Clock className="w-3 h-3" /> Waktu Kirim (WIB)
              </span>
              <input
                type="time"
                value={settings.waktu_kirim}
                onChange={(e) => setSettings((prev) => ({ ...prev, waktu_kirim: e.target.value }))}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 min-h-[38px]"
              />
              <span className="block text-[10px] text-slate-400">
                Setara {cronCalc.utcLabel} → cron <code className="font-mono">{cronCalc.cron}</code>
              </span>
            </label>

            <label className="space-y-1 text-xs sm:col-span-2">
              <span className="font-semibold text-slate-600">Grup WA Tujuan Otomatis</span>
              <select
                value={settings.group_chat_id}
                onChange={(e) => {
                  const found = wahaSettings.groups.find((g) => g.chatId === e.target.value);
                  setSettings((prev) => ({
                    ...prev,
                    group_chat_id: e.target.value,
                    group_name: found?.name || '',
                  }));
                }}
                disabled={wahaSettings.groups.length === 0}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 min-h-[38px] disabled:bg-slate-100 disabled:text-slate-400"
              >
                {wahaSettings.groups.length === 0 ? (
                  <option value="">Belum ada grup WA di Pengaturan WAHA</option>
                ) : (
                  wahaSettings.groups.map((g) => (
                    <option key={g.chatId} value={g.chatId}>
                      {g.name} ({g.chatId})
                    </option>
                  ))
                )}
              </select>
            </label>
          </div>

          {/* Template Caption WA Default (disimpan di database) */}
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-700">
                Template Caption WA Default{' '}
                <span className="font-normal text-slate-500">
                  (dipakai untuk kirim manual &amp; otomatis cron)
                </span>
              </label>
              <button
                type="button"
                onClick={() =>
                  setSettings((prev) => ({
                    ...prev,
                    caption_template: DEFAULT_REMINDER_CAPTION_TEMPLATE,
                  }))
                }
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-700"
              >
                <RotateCcw className="w-3 h-3" />
                Reset Default
              </button>
            </div>
            {settings.captionColumnAvailable === false && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800">
                Jalankan migrasi{' '}
                <code className="font-mono bg-amber-100/80 px-1 rounded">
                  supabase/migrations/010_kbm_reminder_caption.sql
                </code>{' '}
                agar template caption dapat disimpan ke database.
              </p>
            )}
            <textarea
              rows={4}
              value={settings.caption_template}
              onChange={(e) =>
                setSettings((prev) => ({ ...prev, caption_template: e.target.value }))
              }
              placeholder={DEFAULT_REMINDER_CAPTION_TEMPLATE}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 leading-relaxed focus:border-teal-600 focus:outline-none"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-medium text-slate-500">Sisipkan placeholder:</span>
              {REMINDER_CAPTION_PLACEHOLDERS.map((ph) => (
                <button
                  key={ph.key}
                  type="button"
                  title={ph.desc}
                  onClick={() =>
                    setSettings((prev) => {
                      const base = prev.caption_template || DEFAULT_REMINDER_CAPTION_TEMPLATE;
                      const sep = base.endsWith('\n') || !base.trim() ? '' : '\n';
                      return { ...prev, caption_template: `${base}${sep}${ph.key}` };
                    })
                  }
                  className="rounded-md border border-teal-200 bg-white hover:bg-teal-50 px-1.5 py-0.5 font-mono text-[10px] text-teal-800"
                >
                  {ph.key}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={settings.skip_jumat}
                  onChange={(e) =>
                    setSettings((prev) => ({ ...prev, skip_jumat: e.target.checked }))
                  }
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                Lewati Hari Jumat
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={settings.skip_libur}
                  onChange={(e) =>
                    setSettings((prev) => ({ ...prev, skip_libur: e.target.checked }))
                  }
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                Lewati Tanggal Libur
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleTestCronFunction}
                disabled={testingCron || migrationMissing}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-50 min-h-[36px]"
              >
                <Send className="w-3.5 h-3.5 text-slate-600" />
                {testingCron ? 'Menguji...' : 'Test Kirim Edge Function'}
              </button>
              <button
                type="button"
                onClick={handleSaveSettings}
                disabled={savingSettings || !settings.tableAvailable}
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white px-4 py-2 text-xs font-semibold transition-colors disabled:opacity-50 min-h-[36px]"
              >
                <Save className="w-3.5 h-3.5" />
                {savingSettings ? 'Menyimpan...' : 'Simpan Pengaturan'}
              </button>
            </div>
          </div>
        </div>

        {/* Panduan Aktivasi Ringkas */}
        <div className="border-t border-slate-100 pt-3">
          <button
            type="button"
            onClick={() => setShowGuide((v) => !v)}
            className="w-full flex items-center justify-between text-xs font-semibold text-slate-700 hover:text-slate-900 py-1"
          >
            <span>Panduan Aktivasi Cron Otomatis (3 Langkah)</span>
            {showGuide ? (
              <ChevronUp className="w-4 h-4 text-slate-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400" />
            )}
          </button>

          {showGuide && (
            <div className="mt-2.5 space-y-2.5 text-xs text-slate-600">
              <ol className="list-decimal list-inside space-y-1.5">
                <li>
                  Jalankan <code className="font-mono bg-slate-100 px-1 rounded">supabase/migrations/009_kbm_jadwal_reminder.sql</code> di Supabase SQL Editor, lalu klik <strong>Perbarui 6 Gambar Harian</strong> di atas setiap kali jadwal utama berubah.
                </li>
                <li>
                  Deploy Edge Function <code className="font-mono bg-slate-100 px-1 rounded">supabase/functions/send-jadwal-reminder/index.ts</code> dan tambahkan secret <code className="font-mono bg-slate-100 px-1 rounded">CRON_SECRET</code> di Supabase Edge Function Secrets.
                </li>
                <li>
                  Jalankan SQL <code className="font-mono bg-slate-100 px-1 rounded">pg_cron</code> di bawah (waktu otomatis dikonversi dari <strong>{settings.waktu_kirim} WIB</strong> ke <strong>{cronCalc.utcLabel}</strong>):
                </li>
              </ol>

              <div className="relative">
                <pre className="rounded-xl bg-slate-900 text-slate-100 p-3 text-[11px] font-mono overflow-x-auto leading-relaxed">
                  {pgCronSqlSnippet}
                </pre>
                <button
                  type="button"
                  onClick={handleCopySql}
                  className="absolute top-2 right-2 inline-flex items-center gap-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 px-2 py-1 text-[10px] font-semibold"
                >
                  {copiedSql ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  {copiedSql ? 'Disalin' : 'Salin SQL'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
