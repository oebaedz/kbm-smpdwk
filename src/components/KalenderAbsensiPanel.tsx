import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  FileText,
  RefreshCw,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { formatTanggalTanpaHariIndo } from '../lib/exportUtils.ts';
import { fetchKalenderAbsensi } from '../lib/kbmSupabaseService.ts';
import {
  getBulananCutoffKey,
  getBulananRange,
  shiftMonthKey,
} from '../lib/rekapUtils.ts';
import { HARI_NAMES, type AuthUser, type KalenderAbsensiDay } from '../types/kbm.ts';

interface KalenderAbsensiPanelProps {
  todayDate: string;
  user?: AuthUser | null;
  initialMonthKey?: string;
}

const WEEKDAY_HEADERS = ['Sab', 'Ahd', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum'] as const;
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const FULL_MONTHS = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
];

function getCalendarMonthRange(monthKey: string): { startDate: string; endDate: string; label: string } {
  const [y, m] = monthKey.split('-').map(Number);
  const startDate = `${y}-${String(m).padStart(2, '0')}-01`;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const endDate = `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  return {
    startDate,
    endDate,
    label: `${FULL_MONTHS[m - 1] || monthKey} ${y}`,
  };
}

type DayStatusKind = 'lengkap' | 'sebagian' | 'kosong' | 'libur' | 'masa_depan' | 'tanpa_jadwal';

function classifyDay(day: KalenderAbsensiDay, todayDate: string): DayStatusKind {
  if (day.is_holiday) return 'libur';
  if (day.tanggal > todayDate) return 'masa_depan';
  if (day.total_jadwal <= 0 && day.terisi <= 0) return 'tanpa_jadwal';
  if (day.total_jadwal > 0 && day.terisi >= day.total_jadwal) return 'lengkap';
  if (day.terisi > 0) return 'sebagian';
  return 'kosong';
}

export const KalenderAbsensiPanel: React.FC<KalenderAbsensiPanelProps> = ({
  todayDate,
  user,
  initialMonthKey,
}) => {
  const navigate = useNavigate();
  const [mode, setMode] = useState<'bulanan26' | 'kalender'>('bulanan26');
  const [monthKey, setMonthKey] = useState<string>(
    () => initialMonthKey || getBulananCutoffKey(todayDate)
  );
  const [days, setDays] = useState<KalenderAbsensiDay[]>([]);
  const [rpcAvailable, setRpcAvailable] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const currentRange = useMemo(() => {
    if (mode === 'bulanan26') {
      return getBulananRange(monthKey);
    }
    return getCalendarMonthRange(monthKey);
  }, [mode, monthKey]);

  const currentMonthKeyNow = useMemo(
    () => (mode === 'bulanan26' ? getBulananCutoffKey(todayDate) : todayDate.slice(0, 7)),
    [mode, todayDate]
  );

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchKalenderAbsensi(currentRange.startDate, currentRange.endDate);
      setDays(res.days);
      setRpcAvailable(res.rpcAvailable);
      if (selectedDate && !res.days.some((d) => d.tanggal === selectedDate)) {
        setSelectedDate(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat kalender absensi.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentRange.startDate, currentRange.endDate]);

  const stats = useMemo(() => {
    let lengkap = 0;
    let sebagian = 0;
    let kosong = 0;
    let libur = 0;
    let masaDepan = 0;
    for (const d of days) {
      const kind = classifyDay(d, todayDate);
      if (kind === 'lengkap') lengkap++;
      else if (kind === 'sebagian') sebagian++;
      else if (kind === 'kosong') kosong++;
      else if (kind === 'libur') libur++;
      else if (kind === 'masa_depan') masaDepan++;
    }
    const aktifSampaiHariIni = lengkap + sebagian + kosong;
    return { lengkap, sebagian, kosong, libur, masaDepan, aktifSampaiHariIni };
  }, [days, todayDate]);

  const leadingEmptyCount = useMemo(() => {
    if (days.length === 0) return 0;
    // Sab=0, Ahd=1, Sen=2, Sel=3, Rab=4, Kam=5, Jum=6
    return (days[0].hari + 1) % 7;
  }, [days]);

  const selectedDay = useMemo(
    () => (selectedDate ? days.find((d) => d.tanggal === selectedDate) || null : null),
    [selectedDate, days]
  );

  const cellStyleByKind: Record<DayStatusKind, string> = {
    lengkap: 'bg-emerald-50 border-emerald-200 text-emerald-950 hover:bg-emerald-100/80',
    sebagian: 'bg-amber-50 border-amber-300 text-amber-950 hover:bg-amber-100/80',
    kosong: 'bg-rose-50 border-rose-300 text-rose-950 hover:bg-rose-100/80',
    libur: 'bg-slate-100 border-slate-200 text-slate-500 hover:bg-slate-200/70',
    masa_depan: 'bg-white border-slate-200/80 text-slate-400 hover:bg-slate-50',
    tanpa_jadwal: 'bg-slate-50 border-slate-200 text-slate-500 hover:bg-slate-100',
  };

  const progressDenom = Math.max(1, stats.aktifSampaiHariIni);
  const pctLengkap = (stats.lengkap / progressDenom) * 100;
  const pctSebagian = (stats.sebagian / progressDenom) * 100;
  const pctKosong = (stats.kosong / progressDenom) * 100;

  return (
    <div className="space-y-4">
      {/* Controls & Summary */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="inline-flex items-center gap-1 rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => {
                setMode('bulanan26');
                setMonthKey(getBulananCutoffKey(todayDate));
              }}
              className={`rounded-lg px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium transition-colors min-h-[34px] ${
                mode === 'bulanan26'
                  ? 'bg-white text-teal-800 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Bulanan (26–25)
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('kalender');
                setMonthKey(todayDate.slice(0, 7));
              }}
              className={`rounded-lg px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium transition-colors min-h-[34px] ${
                mode === 'kalender'
                  ? 'bg-white text-teal-800 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Bulan Kalender
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setMonthKey((m) => shiftMonthKey(m, -1))}
              aria-label="Periode sebelumnya"
              className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 min-h-[36px] min-w-[36px]"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="px-2 text-[11px] sm:text-sm font-bold text-slate-900 text-center min-w-[132px] whitespace-nowrap">
              {currentRange.label}
            </div>
            <button
              type="button"
              onClick={() => setMonthKey((m) => shiftMonthKey(m, 1))}
              aria-label="Periode berikutnya"
              className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 min-h-[36px] min-w-[36px]"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            {monthKey !== currentMonthKeyNow && (
              <button
                type="button"
                onClick={() => setMonthKey(currentMonthKeyNow)}
                className="rounded-xl border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-[11px] font-semibold text-teal-800 hover:bg-teal-100 min-h-[36px] whitespace-nowrap"
              >
                Bulan Ini
              </button>
            )}
            <button
              type="button"
              onClick={loadData}
              disabled={loading}
              aria-label="Muat ulang kalender"
              className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 min-h-[36px] min-w-[36px]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Summary KPI line + segmented progress */}
        <div className="space-y-2 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-bold text-slate-900 tabular-nums">
                {stats.lengkap}/{stats.aktifSampaiHariIni} hari aktif lengkap
              </span>
              <span className="text-slate-300">·</span>
              <span className="font-medium text-amber-800 tabular-nums">
                {stats.sebagian} sebagian
              </span>
              <span className="text-slate-300">·</span>
              <span className="font-semibold text-rose-700 tabular-nums">
                {stats.kosong} belum diisi
              </span>
              <span className="text-slate-300">·</span>
              <span className="text-slate-500 tabular-nums">{stats.libur} libur/Jumat</span>
            </div>
            <span className="text-[11px] font-mono text-slate-500 tabular-nums">
              {currentRange.startDate} s.d. {currentRange.endDate}
            </span>
          </div>

          {stats.aktifSampaiHariIni > 0 && (
            <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden flex">
              {pctLengkap > 0 && (
                <div
                  className="h-full bg-emerald-500 transition-all"
                  style={{ width: `${pctLengkap}%` }}
                />
              )}
              {pctSebagian > 0 && (
                <div
                  className="h-full bg-amber-400 transition-all"
                  style={{ width: `${pctSebagian}%` }}
                />
              )}
              {pctKosong > 0 && (
                <div
                  className="h-full bg-rose-400 transition-all"
                  style={{ width: `${pctKosong}%` }}
                />
              )}
            </div>
          )}

          {/* Legend */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600 pt-0.5">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-400 border border-emerald-500/40" />
              Lengkap 100%
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-amber-300 border border-amber-500/40" />
              Terisi Sebagian
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-rose-300 border border-rose-500/40" />
              Belum Diisi
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-slate-200 border border-slate-300" />
              Libur / Jumat
            </span>
          </div>
        </div>
      </div>

      {!rpcAvailable && !loading && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span>
            Mode ringkas aktif. Jalankan migrasi <code className="font-mono font-semibold bg-amber-100 px-1 rounded">supabase/migrations/014_kbm_kalender_absensi.sql</code> di Supabase SQL Editor agar status <strong>Terisi Sebagian</strong> vs <strong>Lengkap</strong> dibandingkan tepat dengan jumlah jadwal harian.
          </span>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          {error}
        </div>
      )}

      {/* Calendar Grid */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        <div className="grid grid-cols-7 bg-slate-50 border-b border-slate-200">
          {WEEKDAY_HEADERS.map((label, idx) => (
            <div
              key={label}
              className={`py-2 text-center text-[11px] font-bold uppercase tracking-wide ${
                idx === 6 ? 'text-rose-700 bg-rose-50/60' : 'text-slate-600'
              }`}
            >
              {label}
            </div>
          ))}
        </div>

        {loading ? (
          <div className="py-12 text-center text-xs text-slate-500">
            Memuat kalender absensi...
          </div>
        ) : days.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500">
            Tidak ada data tanggal untuk periode ini.
          </div>
        ) : (
          <div className="grid grid-cols-7 gap-1.5 p-2 sm:p-3">
            {Array.from({ length: leadingEmptyCount }).map((_, idx) => (
              <div key={`pad-${idx}`} className="min-h-[58px] sm:min-h-[72px]" />
            ))}
            {days.map((day, idx) => {
              const kind = classifyDay(day, todayDate);
              const [, mmStr, ddStr] = day.tanggal.split('-');
              const dayNum = Number(ddStr);
              const monthIdx = Number(mmStr) - 1;
              const showMonthTag = idx === 0 || dayNum === 1;
              const isToday = day.tanggal === todayDate;
              const isSelected = day.tanggal === selectedDate;

              return (
                <button
                  key={day.tanggal}
                  type="button"
                  onClick={() => setSelectedDate(day.tanggal)}
                  className={`relative flex flex-col justify-between rounded-xl border p-1.5 sm:p-2 min-h-[58px] sm:min-h-[72px] text-left transition-all ${
                    cellStyleByKind[kind]
                  } ${
                    isSelected
                      ? 'ring-2 ring-slate-900 ring-offset-1'
                      : isToday
                        ? 'ring-2 ring-teal-600'
                        : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-0.5 w-full">
                    <span className="text-xs sm:text-sm font-bold tabular-nums leading-none">
                      {dayNum}
                      {showMonthTag && (
                        <span className="ml-0.5 sm:ml-1 text-[9px] sm:text-[10px] font-semibold opacity-70">
                          {SHORT_MONTHS[monthIdx]}
                        </span>
                      )}
                    </span>
                    {isToday && (
                      <span className="hidden sm:inline-block rounded bg-teal-700 px-1 py-0.2 text-[8px] font-bold text-white leading-tight">
                        HARI INI
                      </span>
                    )}
                  </div>

                  <div className="mt-1 w-full">
                    {kind === 'lengkap' && (
                      <div className="text-[9.5px] sm:text-[11px] font-bold text-emerald-800 font-mono tabular-nums truncate">
                        {day.terisi}/{day.total_jadwal}
                      </div>
                    )}
                    {kind === 'sebagian' && (
                      <div className="text-[9.5px] sm:text-[11px] font-bold text-amber-900 font-mono tabular-nums truncate">
                        {day.terisi}/{day.total_jadwal}
                      </div>
                    )}
                    {kind === 'kosong' && (
                      <div className="text-[9px] sm:text-[10.5px] font-bold text-rose-800 truncate">
                        Belum
                      </div>
                    )}
                    {kind === 'libur' && (
                      <div className="text-[9px] sm:text-[10px] font-medium text-slate-500 truncate">
                        {day.hari === 5 && (!day.holiday_reason || day.holiday_reason === 'Libur Jumat')
                          ? 'Jumat'
                          : day.holiday_reason || 'Libur'}
                      </div>
                    )}
                    {kind === 'masa_depan' && (
                      <div className="text-[9px] sm:text-[10px] text-slate-400 truncate">—</div>
                    )}
                    {kind === 'tanpa_jadwal' && (
                      <div className="text-[9px] sm:text-[10px] text-slate-400 truncate">0 jam</div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Selected Day Action Card */}
      {selectedDay ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-[13px] sm:text-sm font-bold text-slate-900">
              <CalendarDays className="w-4 h-4 text-teal-700 shrink-0" />
              <span className="whitespace-nowrap">
                {HARI_NAMES[selectedDay.hari]}, {formatTanggalTanpaHariIndo(selectedDay.tanggal)}
              </span>
            </div>
            <p className="text-xs text-slate-600 pl-6">
              {selectedDay.is_holiday
                ? `Hari non-aktif: ${selectedDay.holiday_reason || 'Libur'}.`
                : selectedDay.tanggal > todayDate
                  ? 'Tanggal belum berjalan.'
                  : selectedDay.total_jadwal === 0
                    ? 'Tidak ada jadwal KBM aktif yang tercatat.'
                    : selectedDay.terisi >= selectedDay.total_jadwal
                      ? `Lengkap — ${selectedDay.terisi} dari ${selectedDay.total_jadwal} jam pelajaran sudah diabsen.`
                      : selectedDay.terisi > 0
                        ? `Sebagian terisi — ${selectedDay.terisi} dari ${selectedDay.total_jadwal} jam (${selectedDay.total_jadwal - selectedDay.terisi} jam belum diisi).`
                        : `Belum diisi sama sekali — ${selectedDay.total_jadwal} jam pelajaran menunggu input.`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {user && !selectedDay.is_holiday && (
              <button
                type="button"
                onClick={() => navigate(`/input-harian?tanggal=${selectedDay.tanggal}`)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-800 px-3.5 py-2 text-xs font-semibold text-white min-h-[38px]"
              >
                <ClipboardCheck className="w-3.5 h-3.5" />
                {selectedDay.terisi === 0 ? 'Isi Absensi' : 'Buka Input Harian'}
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate(`/berita-acara?tanggal=${selectedDay.tanggal}`)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 min-h-[38px]"
            >
              <FileText className="w-3.5 h-3.5" />
              Berita Acara
            </button>
          </div>
        </div>
      ) : (
        <p className="text-center text-[11px] text-slate-500">
          Klik salah satu tanggal di kalender untuk melihat detail jam terisi dan membuka Input Harian atau Berita Acara.
        </p>
      )}
    </div>
  );
};
