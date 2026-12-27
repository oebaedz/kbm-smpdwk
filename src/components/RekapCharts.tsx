import React, { useMemo, useState } from 'react';
import { BarChart3, CalendarDays, DoorOpen, PieChart, Users } from 'lucide-react';
import { formatPersenIndo } from '../lib/exportUtils.ts';
import type { RekapRawRow } from '../types/kbm.ts';
import type { PersenColorConfig, RekapDisplaySummary } from '../lib/rekapUtils.ts';
import { getPersenColorHex } from '../lib/rekapUtils.ts';

interface RekapChartsProps {
  summaries: RekapDisplaySummary[];
  rawRows: RekapRawRow[];
  mode: 'all' | 'single';
  includePiket?: boolean;
  persenColors?: PersenColorConfig;
}

function formatShortDate(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}`;
}

export const RekapCharts: React.FC<RekapChartsProps> = ({
  summaries,
  rawRows,
  mode,
  includePiket = false,
  persenColors,
}) => {
  const [activeDayIdx, setActiveDayIdx] = useState<number | null>(null);

  const statusBreakdown = useMemo(() => {
    const totals = summaries.reduce(
      (acc, s) => {
        acc.hadir += s.hadir_eff;
        acc.izin += s.izin_eff;
        acc.sakit += s.sakit_eff;
        acc.alpha += s.alpha_eff;
        acc.cuti += s.cuti_eff;
        acc.total += s.jam_efektif;
        return acc;
      },
      { hadir: 0, izin: 0, sakit: 0, alpha: 0, cuti: 0, total: 0 }
    );

    const items = [
      { key: 'Hadir', count: totals.hadir, color: '#059669', dotClass: 'bg-emerald-600', textClass: 'text-emerald-700' },
      { key: 'Izin', count: totals.izin, color: '#0284c7', dotClass: 'bg-sky-600', textClass: 'text-sky-700' },
      { key: 'Sakit', count: totals.sakit, color: '#d97706', dotClass: 'bg-amber-600', textClass: 'text-amber-700' },
      { key: 'Alpha', count: totals.alpha, color: '#e11d48', dotClass: 'bg-rose-600', textClass: 'text-rose-700' },
      { key: 'Cuti', count: totals.cuti, color: '#4f46e5', dotClass: 'bg-indigo-600', textClass: 'text-indigo-700' },
    ];

    const pctHadir = totals.total > 0 ? (totals.hadir / totals.total) * 100 : 0;

    return { totals, items, pctHadir };
  }, [summaries]);

  const kelasKosongStats = useMemo(() => {
    const absentTeaching = rawRows.filter(
      (r) => r.kelas_jenis !== 'piket' && r.status !== 'Hadir'
    );

    let kosongPenuh = 0;
    let adaTugas = 0;
    let adaPengganti = 0;

    const byClass = new Map<
      string,
      {
        kelas: string;
        jenis: string;
        kosongPenuh: number;
        adaTugas: number;
        adaPengganti: number;
        totalKosong: number;
        totalAbsen: number;
      }
    >();

    for (const r of absentTeaching) {
      const hasSubstitute = Boolean(r.pengganti_guru_nama && r.pengganti_guru_nama.trim());
      const hasTask = r.tugas === 'Ya';

      if (hasSubstitute) {
        adaPengganti += 1;
      } else if (hasTask) {
        adaTugas += 1;
      } else {
        kosongPenuh += 1;
      }

      const existing = byClass.get(r.kelas_nama) || {
        kelas: r.kelas_nama,
        jenis: r.kelas_jenis,
        kosongPenuh: 0,
        adaTugas: 0,
        adaPengganti: 0,
        totalKosong: 0,
        totalAbsen: 0,
      };

      if (hasSubstitute) {
        existing.adaPengganti += 1;
      } else if (hasTask) {
        existing.adaTugas += 1;
        existing.totalKosong += 1;
      } else {
        existing.kosongPenuh += 1;
        existing.totalKosong += 1;
      }
      existing.totalAbsen += 1;
      byClass.set(r.kelas_nama, existing);
    }

    const classes = Array.from(byClass.values())
      .sort((a, b) => {
        if (b.totalKosong !== a.totalKosong) return b.totalKosong - a.totalKosong;
        if (b.totalAbsen !== a.totalAbsen) return b.totalAbsen - a.totalAbsen;
        return a.kelas.localeCompare(b.kelas, 'id', { numeric: true });
      })
      .slice(0, 7);

    const maxClassAbsen = classes.reduce((m, c) => Math.max(m, c.totalAbsen), 0);

    return {
      totalAbsen: absentTeaching.length,
      totalKosong: kosongPenuh + adaTugas,
      kosongPenuh,
      adaTugas,
      adaPengganti,
      classes,
      maxClassAbsen,
    };
  }, [rawRows]);

  const dailyTrend = useMemo(() => {
    const map = new Map<string, { tanggal: string; hadir: number; total: number }>();
    for (const r of rawRows) {
      if (!includePiket && r.kelas_jenis === 'piket') continue;
      const cur = map.get(r.tanggal) || { tanggal: r.tanggal, hadir: 0, total: 0 };
      cur.total += 1;
      if (r.status === 'Hadir') cur.hadir += 1;
      map.set(r.tanggal, cur);
    }

    const sorted = Array.from(map.values()).sort((a, b) => a.tanggal.localeCompare(b.tanggal));
    const truncated = sorted.length > 14;
    const days = (truncated ? sorted.slice(-14) : sorted).map((d) => ({
      ...d,
      tidakHadir: d.total - d.hadir,
      pct: d.total > 0 ? (d.hadir / d.total) * 100 : 0,
    }));

    return { days, truncated };
  }, [rawRows, includePiket]);

  const jenisComparison = useMemo(() => {
    let regTotal = 0;
    let regHadir = 0;
    let p2Total = 0;
    let p2Hadir = 0;
    let piketTotal = 0;
    let piketHadir = 0;

    for (const r of rawRows) {
      if (r.kelas_jenis === 'reguler') {
        regTotal += 1;
        if (r.status === 'Hadir') regHadir += 1;
      } else if (r.kelas_jenis === 'P2ATQ') {
        p2Total += 1;
        if (r.status === 'Hadir') p2Hadir += 1;
      } else if (r.kelas_jenis === 'piket') {
        piketTotal += 1;
        if (r.status === 'Hadir') piketHadir += 1;
      }
    }

    return {
      reguler: { total: regTotal, hadir: regHadir, pct: regTotal > 0 ? (regHadir / regTotal) * 100 : 0 },
      p2atq: { total: p2Total, hadir: p2Hadir, pct: p2Total > 0 ? (p2Hadir / p2Total) * 100 : 0 },
      piket: { total: piketTotal, hadir: piketHadir, pct: piketTotal > 0 ? (piketHadir / piketTotal) * 100 : 0 },
    };
  }, [rawRows]);

  const topAbsentTeachers = useMemo(() => {
    if (mode !== 'all') return [];
    return summaries
      .map((s) => ({
        ...s,
        izin: s.izin_eff,
        sakit: s.sakit_eff,
        alpha: s.alpha_eff,
        cuti: s.cuti_eff,
        absen: s.izin_eff + s.sakit_eff + s.alpha_eff + s.cuti_eff,
      }))
      .filter((s) => s.absen > 0)
      .sort((a, b) => {
        if (b.absen !== a.absen) return b.absen - a.absen;
        return a.guru_kode.localeCompare(b.guru_kode, 'id', { numeric: true });
      })
      .slice(0, 5);
  }, [summaries, mode]);

  if (statusBreakdown.totals.total === 0 && jenisComparison.piket.total === 0) {
    return null;
  }

  // SVG Donut geometry
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  let runningOffset = 0;

  const selectedDay =
    activeDayIdx !== null && dailyTrend.days[activeDayIdx]
      ? dailyTrend.days[activeDayIdx]
      : dailyTrend.days[dailyTrend.days.length - 1] || null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 sm:gap-4">
      {/* 1. Komposisi Kehadiran (Donut + Breakdown) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <PieChart className="w-4 h-4 text-teal-700 shrink-0" />
            <h2 className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
              Komposisi Kehadiran Mengajar
            </h2>
          </div>
          <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
            {statusBreakdown.totals.total} jam
          </span>
        </div>

        <div className="flex flex-col min-[430px]:flex-row items-center gap-3 sm:gap-4">
          <div className="relative w-28 h-28 sm:w-32 sm:h-32 shrink-0">
            <svg viewBox="0 0 120 120" className="w-full h-full">
              <circle
                cx="60"
                cy="60"
                r={radius}
                fill="none"
                stroke="#f1f5f9"
                strokeWidth="14"
              />
              {statusBreakdown.totals.total > 0 &&
                statusBreakdown.items.map((item) => {
                  if (item.count === 0) return null;
                  const segLen = (item.count / statusBreakdown.totals.total) * circumference;
                  const dashArray = `${segLen} ${circumference - segLen}`;
                  const dashOffset = -runningOffset;
                  runningOffset += segLen;
                  return (
                    <circle
                      key={item.key}
                      cx="60"
                      cy="60"
                      r={radius}
                      fill="none"
                      stroke={item.color}
                      strokeWidth="14"
                      strokeDasharray={dashArray}
                      strokeDashoffset={dashOffset}
                      transform="rotate(-90 60 60)"
                    />
                  );
                })}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
              <span className="text-base sm:text-lg font-bold font-mono tabular-nums text-slate-900">
                {statusBreakdown.totals.total > 0
                  ? formatPersenIndo(statusBreakdown.pctHadir)
                  : '—'}
              </span>
              <span className="text-[10px] font-medium text-slate-500">Hadir</span>
            </div>
          </div>

          <div className="flex-1 w-full space-y-2">
            {/* Stacked horizontal bar */}
            {statusBreakdown.totals.total > 0 && (
              <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
                {statusBreakdown.items.map((item) => {
                  if (item.count === 0) return null;
                  const w = (item.count / statusBreakdown.totals.total) * 100;
                  return (
                    <div
                      key={item.key}
                      style={{ width: `${w}%`, backgroundColor: item.color }}
                      title={`${item.key}: ${item.count} jam (${w.toFixed(1)}%)`}
                    />
                  );
                })}
              </div>
            )}

            <div className="grid grid-cols-1 gap-y-1.5">
              {statusBreakdown.items.map((item) => {
                const pct =
                  statusBreakdown.totals.total > 0
                    ? (item.count / statusBreakdown.totals.total) * 100
                    : 0;
                return (
                  <div
                    key={item.key}
                    className="flex items-center justify-between text-xs"
                  >
                    <span className="inline-flex items-center gap-1.5 text-slate-700">
                      <span className={`w-2 h-2 rounded-full ${item.dotClass}`} />
                      {item.key}
                    </span>
                    <span className="font-mono tabular-nums text-slate-600">
                      <strong className={item.textClass}>{item.count}</strong>{' '}
                      <span className="text-[10px] text-slate-400">
                        ({formatPersenIndo(pct)})
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* 2. Kelas Kosong & Penanganan Pengganti */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <DoorOpen className="w-4 h-4 text-rose-600 shrink-0" />
            <h2 className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
              Kelas Kosong &amp; Guru Pengganti
            </h2>
          </div>
          <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
            {kelasKosongStats.totalKosong} jam tanpa pengganti
          </span>
        </div>

        {kelasKosongStats.totalAbsen === 0 ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 text-center text-xs text-emerald-800">
            Tidak ada jam kelas kosong maupun ketidakhadiran guru pada rentang tanggal ini.
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
              <div className="rounded-xl border border-rose-200/80 bg-rose-50/60 px-2 py-2 sm:px-2.5">
                <div className="text-[10px] sm:text-[11px] leading-tight text-rose-700 font-medium">
                  Kosong Penuh
                </div>
                <div className="mt-0.5 text-sm sm:text-base font-bold font-mono tabular-nums text-rose-700">
                  {kelasKosongStats.kosongPenuh}
                </div>
              </div>
              <div className="rounded-xl border border-amber-200/80 bg-amber-50/60 px-2 py-2 sm:px-2.5">
                <div className="text-[10px] sm:text-[11px] leading-tight text-amber-800 font-medium">
                  Ada Tugas
                </div>
                <div className="mt-0.5 text-sm sm:text-base font-bold font-mono tabular-nums text-amber-800">
                  {kelasKosongStats.adaTugas}
                </div>
              </div>
              <div className="rounded-xl border border-sky-200/80 bg-sky-50/60 px-2 py-2 sm:px-2.5">
                <div className="text-[10px] sm:text-[11px] leading-tight text-sky-800 font-medium">
                  Digantikan
                </div>
                <div className="mt-0.5 text-sm sm:text-base font-bold font-mono tabular-nums text-sky-800">
                  {kelasKosongStats.adaPengganti}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              {kelasKosongStats.classes.map((c) => {
                const denom = kelasKosongStats.maxClassAbsen || 1;
                const wKosong = (c.kosongPenuh / denom) * 100;
                const wTugas = (c.adaTugas / denom) * 100;
                const wGanti = (c.adaPengganti / denom) * 100;
                return (
                  <div key={c.kelas} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] sm:text-xs">
                      <span className="font-mono font-semibold text-slate-800">{c.kelas}</span>
                      <span className="text-slate-500 font-mono tabular-nums">
                        {c.totalKosong > 0 ? (
                          <strong className="text-rose-700">{c.totalKosong} kosong</strong>
                        ) : (
                          <span className="text-sky-700">0 kosong</span>
                        )}
                        {' · '}
                        {c.totalAbsen} absen
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden flex">
                      {c.kosongPenuh > 0 && (
                        <div
                          className="bg-rose-500 h-full"
                          style={{ width: `${wKosong}%` }}
                          title={`Kosong penuh: ${c.kosongPenuh} jam`}
                        />
                      )}
                      {c.adaTugas > 0 && (
                        <div
                          className="bg-amber-400 h-full"
                          style={{ width: `${wTugas}%` }}
                          title={`Ada tugas tanpa pengganti: ${c.adaTugas} jam`}
                        />
                      )}
                      {c.adaPengganti > 0 && (
                        <div
                          className="bg-sky-400 h-full"
                          style={{ width: `${wGanti}%` }}
                          title={`Ada pengganti: ${c.adaPengganti} jam`}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-500 pt-0.5">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-xs bg-rose-500" />
                Tanpa Pengganti &amp; Tugas
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-xs bg-amber-400" />
                Ada Tugas
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-xs bg-sky-400" />
                Ada Pengganti
              </span>
            </div>
          </div>
        )}
      </div>

      {/* 3. Tren Kehadiran Harian */}
      {dailyTrend.days.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <CalendarDays className="w-4 h-4 text-teal-700 shrink-0" />
              <h2 className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                Tren Kehadiran Harian
              </h2>
            </div>
            <span className="text-[10px] text-slate-400 shrink-0">
              {dailyTrend.truncated ? '14 hari terakhir · ketuk batang' : 'Ketuk batang untuk detail'}
            </span>
          </div>

          {selectedDay && (
            <div className="flex items-center justify-between rounded-xl bg-slate-50 border border-slate-200/80 px-2.5 py-1.5 text-[11px] sm:text-xs">
              <span className="font-mono font-medium text-slate-700">{selectedDay.tanggal}</span>
              <span className="font-mono tabular-nums text-slate-700">
                <strong className="text-teal-700">{formatPersenIndo(selectedDay.pct)}</strong>
                {' · '}
                {selectedDay.hadir}/{selectedDay.total} jam
                {selectedDay.tidakHadir > 0 && (
                  <span className="text-rose-600"> ({selectedDay.tidakHadir} absen)</span>
                )}
              </span>
            </div>
          )}

          <div className="relative pt-2 overflow-x-auto">
            <div className="min-w-[280px]">
              <div className="relative h-28 flex items-end gap-1.5 border-b border-slate-200 pb-1">
              {/* Guide lines */}
              <div
                className="pointer-events-none absolute inset-x-0 border-t border-dashed border-slate-200/80"
                style={{ bottom: '80%' }}
              />
              {dailyTrend.days.map((d, idx) => {
                const isSelected =
                  activeDayIdx !== null
                    ? activeDayIdx === idx
                    : idx === dailyTrend.days.length - 1;
                const customBarHex = persenColors
                  ? getPersenColorHex(d.pct, d.total > 0, persenColors)
                  : null;
                const barColor = customBarHex
                  ? ''
                  : d.pct >= 90
                  ? 'bg-emerald-600'
                  : d.pct >= 75
                  ? 'bg-teal-500'
                  : d.pct >= 60
                  ? 'bg-amber-500'
                  : 'bg-rose-500';
                return (
                  <button
                    key={d.tanggal}
                    type="button"
                    onClick={() => setActiveDayIdx(idx)}
                    onMouseEnter={() => setActiveDayIdx(idx)}
                    aria-label={`${d.tanggal}: ${formatPersenIndo(d.pct)}`}
                    className="flex-1 h-full flex flex-col justify-end items-center group focus:outline-none"
                  >
                    <div
                      className={`w-full max-w-[26px] rounded-t-md transition-all ${barColor} ${
                        isSelected ? 'ring-2 ring-slate-900/20 opacity-100' : 'opacity-80 hover:opacity-100'
                      }`}
                      style={{
                        height: `${Math.max(6, Math.round(d.pct))}%`,
                        ...(customBarHex ? { backgroundColor: customBarHex } : {}),
                      }}
                    />
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-1 pt-1 text-[9px] sm:text-[10px] font-mono tabular-nums text-slate-400">
              {dailyTrend.days.length <= 7 ? (
                dailyTrend.days.map((d) => (
                  <span key={d.tanggal} className="flex-1 text-center truncate">
                    {formatShortDate(d.tanggal)}
                  </span>
                ))
              ) : (
                <>
                  <span>{formatShortDate(dailyTrend.days[0].tanggal)}</span>
                  <span>
                    {formatShortDate(
                      dailyTrend.days[Math.floor(dailyTrend.days.length / 2)].tanggal
                    )}
                  </span>
                  <span>{formatShortDate(dailyTrend.days[dailyTrend.days.length - 1].tanggal)}</span>
                </>
              )}
            </div>
            </div>
          </div>
        </div>
      )}

      {/* 4. Perbandingan Program (Reguler vs P2ATQ) & Top Ketidakhadiran */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 space-y-3.5">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-teal-700 shrink-0" />
          <h2 className="text-xs sm:text-sm font-semibold text-slate-900">
            Program Reguler vs P2ATQ{mode === 'all' ? ' & Perlu Perhatian' : ''}
          </h2>
        </div>

        <div className="space-y-2.5">
          {[
            { label: 'Reguler', stat: jenisComparison.reguler, bar: 'bg-teal-700' },
            { label: 'P2ATQ', stat: jenisComparison.p2atq, bar: 'bg-sky-600' },
            ...(jenisComparison.piket.total > 0
              ? [{ label: 'Piket', stat: jenisComparison.piket, bar: 'bg-slate-600' }]
              : []),
          ].map((row) => (
            <div key={row.label} className="space-y-1">
              <div className="flex items-center justify-between text-[11px] sm:text-xs">
                <span className="font-medium text-slate-700">{row.label}</span>
                <span className="font-mono tabular-nums text-slate-600">
                  <strong className="text-slate-900">
                    {row.stat.total > 0 ? formatPersenIndo(row.stat.pct) : '—'}
                  </strong>
                  {' · '}
                  {row.stat.hadir}/{row.stat.total} jam
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full rounded-full ${row.bar}`}
                  style={{ width: `${row.stat.total > 0 ? row.stat.pct : 0}%` }}
                />
              </div>
            </div>
          ))}
        </div>

        {mode === 'all' && (
          <div className="pt-2 border-t border-slate-100 space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
              <Users className="w-3.5 h-3.5 text-slate-500" />
              Guru dengan Jam Tidak Hadir Terbanyak
            </div>
            {topAbsentTeachers.length === 0 ? (
              <p className="text-[11px] text-emerald-700">
                Semua guru aktif tercatat hadir penuh (0 jam I/S/A/C).
              </p>
            ) : (
              <div className="space-y-1.5">
                {topAbsentTeachers.map((t) => (
                  <div
                    key={t.guru_id}
                    className="flex items-center justify-between gap-2 text-[11px]"
                  >
                    <span className="truncate text-slate-700">
                      <span className="font-mono text-slate-400 mr-1.5">{t.guru_kode}</span>
                      {t.guru_nama}
                    </span>
                    <span className="shrink-0 font-mono tabular-nums text-rose-700 font-semibold">
                      {t.absen} jam
                      <span className="text-slate-400 font-normal ml-1">
                        ({t.izin > 0 ? `I:${t.izin} ` : ''}
                        {t.sakit > 0 ? `S:${t.sakit} ` : ''}
                        {t.alpha > 0 ? `A:${t.alpha} ` : ''}
                        {t.cuti > 0 ? `C:${t.cuti}` : ''})
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
