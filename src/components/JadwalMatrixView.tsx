import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  FileText,
  ImageDown,
  Plus,
  RefreshCw,
  Save,
  Settings2,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  formatTanggalTanpaHariIndo,
  renderElementToImage,
  triggerDownloadDataUrl,
} from '../lib/exportUtils.ts';
import {
  buildEffectiveScheduleMatrix,
  exportJadwalMatrixPdf,
  exportJadwalPerKelasPdf,
  loadJadwalPrintMeta,
  saveJadwalPrintMeta,
  SCHOOL_DAYS,
  type JadwalPrintMeta,
  type MatrixCell,
} from '../lib/jadwalMatrixUtils.ts';
import {
  deleteAdminJadwal,
  fetchAdminAllJadwal,
  upsertAdminJadwal,
  upsertAdminJadwalBatch,
} from '../lib/kbmSupabaseService.ts';
import {
  HARI_NAMES,
  type AuthUser,
  type Guru,
  type JadwalRow,
  type Kelas,
  type PiketRow,
  type SchoolProfile,
  type SlotP2atqRow,
} from '../types/kbm.ts';
import { useToast } from './ToastProvider.tsx';

interface JadwalMatrixViewProps {
  user: AuthUser;
  todayDate: string;
  guruList: Guru[];
  kelasList: Kelas[];
  slotP2atqList: SlotP2atqRow[];
  piketList: PiketRow[];
  schoolProfile?: SchoolProfile;
  onScheduleChanged?: () => void;
}

export const JadwalMatrixView: React.FC<JadwalMatrixViewProps> = ({
  user,
  todayDate,
  guruList,
  kelasList,
  slotP2atqList,
  piketList,
  schoolProfile,
  onScheduleChanged,
}) => {
  const { toastSuccess, toastError, toastInfo } = useToast();
  const [allJadwal, setAllJadwal] = useState<JadwalRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [asOfDate, setAsOfDate] = useState(todayDate);
  const [maxJamOverride, setMaxJamOverride] = useState<number | undefined>(undefined);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportingPerKelasPdf, setExportingPerKelasPdf] = useState(false);
  const [exportingJpg, setExportingJpg] = useState(false);
  const [showMetaEditor, setShowMetaEditor] = useState(false);
  const [printMeta, setPrintMeta] = useState<JadwalPrintMeta>(() => loadJadwalPrintMeta());

  // Cell editing & swap state
  const [selectedCell, setSelectedCell] = useState<MatrixCell | null>(null);
  const [swapSource, setSwapSource] = useState<MatrixCell | null>(null);
  const [swapDate, setSwapDate] = useState<string>(todayDate);
  const [undoStack, setUndoStack] = useState<
    Array<{
      label: string;
      previousAsOfDate: string;
      createdKeys: Array<{ kelas_id: number; hari: number; jam: number; berlaku_mulai: string }>;
      restoreRows: Array<{
        kelas_id: number;
        hari: number;
        jam: number;
        mapel: string;
        guru_id: number;
        berlaku_mulai: string;
      }>;
    }>
  >([]);
  const [undoing, setUndoing] = useState(false);
  const [editMapel, setEditMapel] = useState('');
  const [editGuruId, setEditGuruId] = useState<number>(0);
  const [editBerlaku, setEditBerlaku] = useState(todayDate);
  const [savingCell, setSavingCell] = useState(false);

  const jpgExportRef = useRef<HTMLDivElement | null>(null);

  const guruAktif = useMemo(
    () =>
      guruList
        .filter((g) => g.aktif)
        .sort((a, b) => a.nama.localeCompare(b.nama, 'id')),
    [guruList]
  );

  const loadAll = async () => {
    setLoading(true);
    try {
      const rows = await fetchAdminAllJadwal();
      setAllJadwal(rows);
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Gagal memuat data matriks jadwal.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const matrix = useMemo(
    () =>
      buildEffectiveScheduleMatrix({
        allJadwal,
        slotP2atq: slotP2atqList,
        kelasList,
        guruList,
        piketList,
        asOfDate,
        maxJamOverride,
      }),
    [allJadwal, slotP2atqList, kelasList, guruList, piketList, asOfDate, maxJamOverride]
  );

  const uniqueMapelSuggestions = useMemo(() => {
    const s = new Set<string>();
    for (const r of allJadwal) {
      const m = r.mapel.trim();
      if (m && m !== '-') s.add(m);
    }
    return Array.from(s).sort((a, b) => a.localeCompare(b, 'id'));
  }, [allJadwal]);

  const openCellEditor = async (cell: MatrixCell) => {
    // Jika sedang mode swap
    if (swapSource) {
      if (
        swapSource.kelas_id === cell.kelas_id &&
        swapSource.hari === cell.hari &&
        swapSource.jam === cell.jam
      ) {
        setSwapSource(null);
        return;
      }
      if (cell.kind === 'p2atq') {
        toastError('Tidak bisa menukar ke slot P2ATQ yang terkunci.');
        return;
      }
      if (swapSource.kind !== 'jadwal' && cell.kind !== 'jadwal') {
        setSwapSource(null);
        return;
      }

      setSavingCell(true);
      try {
        // Pastikan tanggal berlaku >= kedua sel agar tidak ada sel yang tertimpa versi tanggal lebih baru
        let targetDate = swapDate || asOfDate;
        const maxSrcDst = [swapSource.berlaku_mulai || '', cell.berlaku_mulai || '']
          .filter(Boolean)
          .sort()
          .pop();
        if (maxSrcDst && targetDate < maxSrcDst) {
          targetDate = maxSrcDst;
        }

        const batch: Array<{
          kelas_id: number;
          hari: number;
          jam: number;
          mapel: string;
          guru_id: number;
          berlaku_mulai: string;
        }> = [];
        const createdKeys: Array<{
          kelas_id: number;
          hari: number;
          jam: number;
          berlaku_mulai: string;
        }> = [];
        const restoreRows: Array<{
          kelas_id: number;
          hari: number;
          jam: number;
          mapel: string;
          guru_id: number;
          berlaku_mulai: string;
        }> = [];
        let deleteSrcId: number | null = null;

        const recordTargetSlotBeforeWrite = (
          kelas_id: number,
          hari: number,
          jam: number,
          berlaku_mulai: string
        ) => {
          const existingAtExactDate = allJadwal.find(
            (r) =>
              r.kelas_id === kelas_id &&
              r.hari === hari &&
              r.jam === jam &&
              r.berlaku_mulai === berlaku_mulai
          );
          if (existingAtExactDate) {
            restoreRows.push({
              kelas_id: existingAtExactDate.kelas_id,
              hari: existingAtExactDate.hari,
              jam: existingAtExactDate.jam,
              mapel: existingAtExactDate.mapel,
              guru_id: existingAtExactDate.guru_id,
              berlaku_mulai: existingAtExactDate.berlaku_mulai,
            });
          } else {
            createdKeys.push({ kelas_id, hari, jam, berlaku_mulai });
          }
        };

        // 1. Jika swapSource berisi guru/mapel -> pindah ke cell tujuan
        if (swapSource.kind === 'jadwal' && swapSource.guru_id) {
          recordTargetSlotBeforeWrite(cell.kelas_id, cell.hari, cell.jam, targetDate);
          batch.push({
            kelas_id: cell.kelas_id,
            hari: cell.hari,
            jam: cell.jam,
            mapel: swapSource.mapel,
            guru_id: swapSource.guru_id,
            berlaku_mulai: targetDate,
          });
        }

        // 2. Jika cell tujuan berisi guru/mapel -> pindah ke swapSource (tukar penuh tanpa ada yang hilang)
        if (cell.kind === 'jadwal' && cell.guru_id) {
          recordTargetSlotBeforeWrite(
            swapSource.kelas_id,
            swapSource.hari,
            swapSource.jam,
            targetDate
          );
          batch.push({
            kelas_id: swapSource.kelas_id,
            hari: swapSource.hari,
            jam: swapSource.jam,
            mapel: cell.mapel,
            guru_id: cell.guru_id,
            berlaku_mulai: targetDate,
          });
        } else if (swapSource.jadwal_id) {
          // Memindahkan sel terisi ke sel kosong -> hapus baris asal agar tidak duplikat
          const origSrc = allJadwal.find((r) => r.id === swapSource.jadwal_id);
          if (origSrc) {
            restoreRows.push({
              kelas_id: origSrc.kelas_id,
              hari: origSrc.hari,
              jam: origSrc.jam,
              mapel: origSrc.mapel,
              guru_id: origSrc.guru_id,
              berlaku_mulai: origSrc.berlaku_mulai,
            });
            deleteSrcId = origSrc.id;
          }
        }

        if (batch.length > 0) {
          await upsertAdminJadwalBatch(user, batch);
        }
        if (deleteSrcId !== null) {
          await deleteAdminJadwal(user, deleteSrcId);
        }

        const label = `${swapSource.kelas_nama} (${HARI_NAMES[swapSource.hari]} jam ${swapSource.jam}) ↔ ${cell.kelas_nama} (${HARI_NAMES[cell.hari]} jam ${cell.jam})`;
        const previousAsOfDate = asOfDate;
        setUndoStack((prev) => [
          ...prev.slice(-14),
          { label, previousAsOfDate, createdKeys, restoreRows },
        ]);

        // Sinkronkan tanggal aktif agar perubahan berlaku_mulai langsung terlihat
        setEditBerlaku(targetDate);
        setSwapDate(targetDate);
        if (targetDate > asOfDate) {
          setAsOfDate(targetDate);
        }

        toastSuccess(
          `Berhasil ditukar: ${label} · berlaku mulai ${formatTanggalTanpaHariIndo(targetDate)}.`
        );
        setSwapSource(null);
        setSelectedCell(null);
        await loadAll();
        onScheduleChanged?.();
      } catch (err) {
        toastError(err instanceof Error ? err.message : 'Gagal menukar posisi slot.');
      } finally {
        setSavingCell(false);
      }
      return;
    }

    if (cell.kind === 'p2atq') {
      setSelectedCell(cell);
      return;
    }
    setSelectedCell(cell);
    setEditMapel(cell.kind === 'jadwal' ? cell.mapel : '');
    setEditGuruId(cell.guru_id || guruAktif[0]?.id || 0);
    setEditBerlaku(cell.berlaku_mulai || asOfDate);
  };

  const handleUndoSwap = async () => {
    if (undoStack.length === 0 || undoing || savingCell) return;
    const last = undoStack[undoStack.length - 1];
    setUndoing(true);
    try {
      const freshRows = await fetchAdminAllJadwal();
      // Hapus baris baru yang dibuat saat swap
      for (const ck of last.createdKeys) {
        const match = freshRows.find(
          (r) =>
            r.kelas_id === ck.kelas_id &&
            r.hari === ck.hari &&
            r.jam === ck.jam &&
            r.berlaku_mulai === ck.berlaku_mulai
        );
        if (match) {
          await deleteAdminJadwal(user, match.id);
        }
      }
      // Pulihkan baris lama yang sempat ditimpa/dihapus
      if (last.restoreRows.length > 0) {
        await upsertAdminJadwalBatch(user, last.restoreRows);
      }
      setUndoStack((prev) => prev.slice(0, -1));
      setAsOfDate(last.previousAsOfDate);
      await loadAll();
      onScheduleChanged?.();
      toastSuccess(`Tukar dibatalkan (Undo): ${last.label}`);
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Gagal membatalkan penukaran jadwal.');
    } finally {
      setUndoing(false);
    }
  };

  const handleSaveCell = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCell || selectedCell.kind === 'p2atq') return;
    if (!editGuruId || !editMapel.trim()) {
      toastError('Guru dan Mapel wajib diisi.');
      return;
    }
    setSavingCell(true);
    try {
      await upsertAdminJadwal(user, {
        kelas_id: selectedCell.kelas_id,
        hari: selectedCell.hari,
        jam: selectedCell.jam,
        mapel: editMapel.trim(),
        guru_id: editGuruId,
        berlaku_mulai: editBerlaku || asOfDate,
      });
      toastSuccess(
        `Slot ${selectedCell.kelas_nama} (${HARI_NAMES[selectedCell.hari]} jam ${selectedCell.jam}) disimpan.`
      );
      setSelectedCell(null);
      await loadAll();
      onScheduleChanged?.();
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Gagal menyimpan slot jadwal.');
    } finally {
      setSavingCell(false);
    }
  };

  const handleDeleteCell = async () => {
    if (!selectedCell?.jadwal_id) return;
    setSavingCell(true);
    try {
      await deleteAdminJadwal(user, selectedCell.jadwal_id);
      toastSuccess('Slot jadwal dihapus.');
      setSelectedCell(null);
      await loadAll();
      onScheduleChanged?.();
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Gagal menghapus slot jadwal.');
    } finally {
      setSavingCell(false);
    }
  };

  const handleExportPdf = async () => {
    if (exportingPdf || matrix.regulerClasses.length === 0) return;
    setExportingPdf(true);
    try {
      await exportJadwalMatrixPdf({
        matrix,
        schoolProfile,
        meta: printMeta,
        printDate: todayDate,
      });
      toastSuccess('PDF matriks jadwal 1 halaman berhasil diunduh.');
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Gagal mengekspor PDF jadwal.');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportPerKelasPdf = async () => {
    if (exportingPerKelasPdf || matrix.regulerClasses.length === 0) return;
    setExportingPerKelasPdf(true);
    try {
      await exportJadwalPerKelasPdf({
        matrix,
        schoolProfile,
        meta: printMeta,
        printDate: todayDate,
      });
      toastSuccess(`PDF jadwal per kelas (${matrix.regulerClasses.length} halaman) berhasil diunduh.`);
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Gagal mengekspor PDF jadwal per kelas.');
    } finally {
      setExportingPerKelasPdf(false);
    }
  };

  const handleExportJpg = async () => {
    if (exportingJpg || !jpgExportRef.current || matrix.regulerClasses.length === 0) return;
    setExportingJpg(true);
    try {
      const dataUrl = await renderElementToImage(jpgExportRef.current, 'jpeg');
      triggerDownloadDataUrl(dataUrl, `jadwal-pelajaran_${matrix.asOfDate}.jpg`);
      toastSuccess('JPG matriks jadwal berhasil diunduh.');
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Gagal mengekspor JPG jadwal.');
    } finally {
      setExportingJpg(false);
    }
  };

  const handleSaveMeta = () => {
    saveJadwalPrintMeta(printMeta);
    setShowMetaEditor(false);
    toastSuccess('Pengaturan cetak matriks jadwal disimpan.');
  };

  const renderMatrixLegendContent = (compact = false) => (
    <div className={compact ? 'space-y-2.5 text-[9.5px]' : 'space-y-3 text-xs'}>
      {/* Kode Guru */}
      <div className="border border-slate-300 rounded-lg overflow-hidden bg-white">
        <div className="bg-slate-800 text-white font-bold px-2.5 py-1.5 text-center text-[11px] uppercase tracking-wide">
          Kode Guru
        </div>
        <table className="w-full border-collapse">
          <tbody>
            {matrix.guruLegend.length === 0 ? (
              <tr>
                <td className="px-2.5 py-2 text-center text-slate-400">Belum ada data guru</td>
              </tr>
            ) : (
              matrix.guruLegend.map((g) => (
                <tr key={g.kg} className="border-t border-slate-200">
                  <td
                    className="w-8 font-bold text-center border-r border-slate-200 py-1 px-1"
                    style={{ backgroundColor: g.bgHex, color: g.textHex }}
                  >
                    {g.kg}
                  </td>
                  <td
                    className={`py-1 px-2 text-slate-800 leading-snug ${
                      g.isGroup ? 'bg-teal-50/70' : 'bg-white'
                    }`}
                  >
                    {g.label}
                    {g.isGroup && (
                      <span className="ml-1.5 inline-block rounded bg-teal-100 px-1 py-0.2 text-[9px] font-semibold text-teal-800">
                        P2ATQ
                      </span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Kode Pelajaran */}
      <div className="border border-slate-300 rounded-lg overflow-hidden bg-white">
        <div className="bg-teal-800 text-white font-bold px-2.5 py-1.5 text-center text-[11px] uppercase tracking-wide">
          Kode Pelajaran
        </div>
        <table className="w-full border-collapse">
          <tbody>
            {matrix.mapelLegend.length === 0 ? (
              <tr>
                <td className="px-2.5 py-2 text-center text-slate-400">Belum ada mapel</td>
              </tr>
            ) : (
              matrix.mapelLegend.map((m) => (
                <tr key={m.kp} className="border-t border-slate-200">
                  <td
                    className="w-8 font-bold text-center border-r border-slate-200 py-1 px-1"
                    style={{ backgroundColor: m.bgHex, color: m.textHex }}
                  >
                    {m.kp}
                  </td>
                  <td className="py-1 px-2 text-slate-800">{m.mapel}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Jadwal Piket */}
      <div className="border border-slate-300 rounded-lg overflow-hidden bg-white">
        <div className="bg-slate-600 text-white font-bold px-2.5 py-1.5 text-center text-[11px] uppercase tracking-wide">
          Jadwal Guru Piket
        </div>
        <table className="w-full border-collapse">
          <tbody>
            {matrix.piketByDay.map((p) => (
              <tr key={p.hari} className="border-t border-slate-200">
                <td className="w-16 font-semibold bg-slate-50 border-r border-slate-200 py-1 px-2 text-center text-slate-700">
                  {HARI_NAMES[p.hari]}
                </td>
                <td className="py-1 px-2 text-slate-700 leading-snug">{p.displayText}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Jam Pelajaran */}
      <div className="border border-slate-300 rounded-lg overflow-hidden bg-white">
        <div className="bg-teal-700 text-white font-bold px-2.5 py-1.5 text-center text-[11px] uppercase tracking-wide">
          Jam Pelajaran
        </div>
        <table className="w-full border-collapse text-center">
          <thead>
            <tr className="bg-slate-50 border-t border-slate-200 text-[10px] font-semibold text-slate-600">
              <th className="py-1 px-1 border-r border-slate-200 w-9">Jam</th>
              <th className="py-1 px-1 border-r border-slate-200">Senin–Sabtu</th>
              <th className="py-1 px-1">Ahad</th>
            </tr>
          </thead>
          <tbody>
            {printMeta.jamList.slice(0, matrix.maxJam).map((jr) => (
              <tr key={jr.jam} className="border-t border-slate-200 font-mono text-[10px] tabular-nums">
                <td className="py-0.5 px-1 font-bold border-r border-slate-200 bg-slate-50">
                  {jr.jam}
                </td>
                <td className="py-0.5 px-1 border-r border-slate-200">{jr.seninSabtu}</td>
                <td className="py-0.5 px-1">{jr.ahad}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-2.5">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Berlaku per Tanggal
            </label>
            <input
              type="date"
              value={asOfDate}
              onChange={(e) => setAsOfDate(e.target.value || todayDate)}
              className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:text-sm tabular-nums min-h-[38px]"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Jumlah Jam
            </label>
            <select
              value={maxJamOverride ?? 'auto'}
              onChange={(e) =>
                setMaxJamOverride(e.target.value === 'auto' ? undefined : Number(e.target.value))
              }
              className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:text-sm min-h-[38px]"
            >
              <option value="auto">Otomatis ({matrix.maxJam})</option>
              {[6, 7, 8, 9, 10].map((j) => (
                <option key={j} value={j}>
                  {j} Jam
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={loadAll}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[38px]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Muat Ulang
          </button>
          <button
            type="button"
            onClick={() => setShowMetaEditor((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[38px]"
          >
            <Settings2 className="w-3.5 h-3.5" />
            Info Cetak &amp; Jam
          </button>
          {undoStack.length > 0 && (
            <button
              type="button"
              onClick={handleUndoSwap}
              disabled={undoing || savingCell}
              title={`Batalkan penukaran terakhir: ${undoStack[undoStack.length - 1].label}`}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 min-h-[38px]"
            >
              <Undo2 className="w-3.5 h-3.5" />
              {undoing ? 'Membatalkan...' : `Undo Tukar (${undoStack.length})`}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading || exportingPdf || matrix.regulerClasses.length === 0}
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-40 min-h-[38px]"
          >
            <FileText className="w-3.5 h-3.5" />
            {exportingPdf ? 'Membuat PDF...' : 'Ekspor PDF'}
          </button>
          <button
            type="button"
            disabled={loading || exportingPerKelasPdf || matrix.regulerClasses.length === 0}
            onClick={handleExportPerKelasPdf}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 min-h-[38px]"
          >
            <FileText className="w-3.5 h-3.5" />
            {exportingPerKelasPdf ? 'Membuat PDF...' : 'PDF per Kelas'}
          </button>
          <button
            type="button"
            disabled={loading || exportingJpg || matrix.regulerClasses.length === 0}
            onClick={handleExportJpg}
            className="inline-flex items-center gap-1.5 rounded-xl border border-teal-700 bg-white px-3.5 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-50 disabled:opacity-40 min-h-[38px]"
          >
            <ImageDown className="w-3.5 h-3.5" />
            {exportingJpg ? 'Membuat JPG...' : 'Ekspor JPG'}
          </button>
        </div>
      </div>

      {/* Editor Judul, Jam Pelajaran & Catatan Kaki */}
      {showMetaEditor && (
        <div className="rounded-2xl border border-teal-200 bg-teal-50/40 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs sm:text-sm font-bold text-slate-900">
              Pengaturan Judul, Jam Pelajaran &amp; Catatan Cetak
            </h3>
            <button
              type="button"
              onClick={() => setShowMetaEditor(false)}
              className="p-1 text-slate-500 hover:text-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Judul Jadwal (PDF &amp; JPG)
              </label>
              <input
                type="text"
                value={printMeta.judul}
                onChange={(e) => setPrintMeta({ ...printMeta, judul: e.target.value })}
                placeholder="JADWAL PELAJARAN SEMESTER GENAP"
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs sm:text-sm"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Catatan Kaki (1 baris per poin, opsional)
              </label>
              <textarea
                rows={2}
                value={printMeta.catatan}
                onChange={(e) => setPrintMeta({ ...printMeta, catatan: e.target.value })}
                placeholder="Mis. Jadwal berlaku mulai 26 September 2026..."
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-700">Daftar Jam Pelajaran</span>
              <button
                type="button"
                onClick={() =>
                  setPrintMeta({
                    ...printMeta,
                    jamList: [
                      ...printMeta.jamList,
                      {
                        jam: String(printMeta.jamList.length + 1),
                        seninSabtu: '',
                        ahad: '',
                      },
                    ],
                  })
                }
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-800 hover:underline"
              >
                <Plus className="w-3.5 h-3.5" /> Tambah Jam
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {printMeta.jamList.map((jr, idx) => (
                <div
                  key={idx}
                  className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1.5 text-[11px]"
                >
                  <span className="w-6 text-center font-bold text-slate-700">{jr.jam}</span>
                  <input
                    type="text"
                    value={jr.seninSabtu}
                    onChange={(e) => {
                      const next = [...printMeta.jamList];
                      next[idx] = { ...next[idx], seninSabtu: e.target.value };
                      setPrintMeta({ ...printMeta, jamList: next });
                    }}
                    placeholder="Sen-Sab"
                    className="w-full min-w-0 rounded border border-slate-200 px-1.5 py-0.5 font-mono text-[10px]"
                  />
                  <input
                    type="text"
                    value={jr.ahad}
                    onChange={(e) => {
                      const next = [...printMeta.jamList];
                      next[idx] = { ...next[idx], ahad: e.target.value };
                      setPrintMeta({ ...printMeta, jamList: next });
                    }}
                    placeholder="Ahad"
                    className="w-full min-w-0 rounded border border-slate-200 px-1.5 py-0.5 font-mono text-[10px]"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleSaveMeta}
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
            >
              <Save className="w-3.5 h-3.5" /> Simpan Info Cetak
            </button>
          </div>
        </div>
      )}

      {/* Banner Swap Aktif */}
      {swapSource && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-indigo-300 bg-indigo-50 px-3.5 py-2.5 text-xs text-indigo-900">
          <div className="flex flex-wrap items-center gap-2 font-medium">
            <ArrowLeftRight className="w-4 h-4 shrink-0" />
            <span>
              Mode Tukar: pilih sel tujuan untuk bertukar dengan{' '}
              <strong>
                {swapSource.kelas_nama} ({HARI_NAMES[swapSource.hari]} jam {swapSource.jam})
              </strong>
              .
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-indigo-900">
              <span>Berlaku mulai:</span>
              <input
                type="date"
                value={swapDate}
                onChange={(e) => setSwapDate(e.target.value || asOfDate)}
                className="rounded-lg border border-indigo-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 tabular-nums"
              />
            </label>
            <button
              type="button"
              onClick={() => setSwapSource(null)}
              className="rounded-lg border border-indigo-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-100"
            >
              Batal Tukar
            </button>
          </div>
        </div>
      )}

      {/* Banner Detektor Bentrok */}
      {!loading &&
        (matrix.conflicts.length === 0 ? (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              <strong>0 Bentrok Guru</strong> — jadwal kelas reguler &amp; P2ATQ terverifikasi aman (
              {matrix.totalFilledSlots} jam reguler · {matrix.totalP2atqSlots} slot P2ATQ).
            </span>
          </div>
        ) : (
          <div className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-3 space-y-1.5 text-xs text-rose-900">
            <div className="flex items-center gap-2 font-bold">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              Terdeteksi {matrix.conflicts.length} Bentrok Guru (ditandai merah pada matriks):
            </div>
            <ul className="list-disc pl-5 space-y-0.5 text-[11px]">
              {matrix.conflicts.slice(0, 12).map((c) => (
                <li key={c.key}>
                  <strong>
                    {HARI_NAMES[c.hari]} Jam {c.jam}
                  </strong>
                  : {c.guru_nama} ({c.guru_kode}) bentrok di{' '}
                  <strong>{c.kelasNames.join(' & ')}</strong>
                  {c.hasP2atq ? ' (termasuk P2ATQ)' : ''}
                </li>
              ))}
              {matrix.conflicts.length > 12 && (
                <li>...dan {matrix.conflicts.length - 12} bentrok lainnya.</li>
              )}
            </ul>
          </div>
        ))}

      {/* Main Content: Matrix Left + Legend Right */}
      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
          Memuat matriks jadwal...
        </div>
      ) : matrix.regulerClasses.length === 0 ? (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-center text-xs text-amber-900">
          Belum ada kelas reguler aktif. Tambahkan kelas reguler terlebih dahulu di tab <strong>Kelas</strong>.
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Matrix Table */}
          <div className="xl:col-span-8 rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-3.5 py-2 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
              <span>
                Klik sel untuk <strong>edit</strong>, <strong>hapus</strong>, atau{' '}
                <strong>tukar posisi</strong> slot reguler.
              </span>
              <span className="font-mono text-slate-500">KG = Kode Guru · KP = Kode Mapel</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[11px] min-w-[600px]">
                <thead>
                  <tr className="bg-teal-800 text-white">
                    <th
                      rowSpan={2}
                      className="py-2 px-1.5 border border-teal-700 text-center w-14 sticky left-0 bg-teal-800 z-10"
                    >
                      Hari
                    </th>
                    <th rowSpan={2} className="py-2 px-1 border border-teal-700 text-center w-8">
                      Jam
                    </th>
                    {matrix.regulerClasses.map((k) => (
                      <th
                        key={k.id}
                        colSpan={2}
                        className="py-1.5 px-1 border border-teal-700 text-center font-bold"
                      >
                        {k.nama}
                      </th>
                    ))}
                  </tr>
                  <tr className="bg-teal-700 text-teal-50 text-[10px]">
                    {matrix.regulerClasses.map((k) => (
                      <React.Fragment key={`sub-${k.id}`}>
                        <th className="py-1 px-0.5 border border-teal-600 text-center">KG</th>
                        <th className="py-1 px-0.5 border border-teal-600 text-center">KP</th>
                      </React.Fragment>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {SCHOOL_DAYS.map((hari) =>
                    Array.from({ length: matrix.maxJam }, (_, i) => i + 1).map((jam) => (
                      <tr
                        key={`${hari}-${jam}`}
                        className={jam === 1 ? 'border-t-2 border-slate-700' : 'border-t border-slate-200'}
                      >
                        {jam === 1 && (
                          <td
                            rowSpan={matrix.maxJam}
                            className="bg-slate-100 font-bold text-slate-800 text-center border-r border-slate-300 px-1 uppercase text-[10px] sticky left-0 z-10"
                          >
                            {HARI_NAMES[hari]}
                          </td>
                        )}
                        <td className="bg-slate-50 font-bold text-slate-600 text-center border-r border-slate-300 py-1 px-1">
                          {jam}
                        </td>
                        {matrix.regulerClasses.map((k) => {
                          const cell = matrix.cells.get(`${hari}|${jam}|${k.id}`);
                          if (!cell) return null;
                          const isSwapSrc =
                            swapSource?.kelas_id === k.id &&
                            swapSource?.hari === hari &&
                            swapSource?.jam === jam;
                          const tip =
                            cell.kind === 'jadwal'
                              ? `${k.nama} · ${HARI_NAMES[hari]} Jam ${jam}\n${cell.mapel}\n${cell.guru_nama} (${cell.guru_kode})\nBerlaku: ${cell.berlaku_mulai}${cell.hasConflict ? `\n⚠ ${cell.conflictDetail}` : ''}`
                              : cell.kind === 'p2atq'
                                ? `${k.nama} · P2ATQ\n${
                                    cell.p2atqTeachers && cell.p2atqTeachers.length > 0
                                      ? cell.p2atqTeachers.map((t) => t.nama).join(' | ')
                                      : cell.p2atqKeterangan || 'Mengikuti P2ATQ'
                                  }`
                                : `${k.nama} · Kosong (klik untuk isi)`;
                          return (
                            <React.Fragment key={`${hari}-${jam}-${k.id}`}>
                              <td
                                onClick={() => openCellEditor(cell)}
                                title={tip}
                                style={{
                                  backgroundColor: cell.hasConflict ? '#fecaca' : cell.bgHex,
                                  color: cell.hasConflict ? '#991b1b' : cell.textHex,
                                }}
                                className={`cursor-pointer text-center font-bold py-1 px-0.5 border border-slate-200 transition-opacity hover:opacity-80 ${
                                  cell.hasConflict ? 'ring-2 ring-inset ring-rose-600' : ''
                                } ${isSwapSrc ? 'ring-2 ring-inset ring-indigo-600' : ''}`}
                              >
                                {cell.kg || '·'}
                              </td>
                              <td
                                onClick={() => openCellEditor(cell)}
                                title={tip}
                                style={{
                                  backgroundColor: cell.hasConflict ? '#fee2e2' : cell.kpBgHex,
                                  color: cell.hasConflict ? '#991b1b' : cell.kpTextHex,
                                }}
                                className={`cursor-pointer text-center font-medium py-1 px-0.5 border-r border-slate-300 border-y border-y-slate-200 transition-opacity hover:opacity-80 ${
                                  cell.hasConflict ? 'ring-2 ring-inset ring-rose-600' : ''
                                } ${isSwapSrc ? 'ring-2 ring-inset ring-indigo-600' : ''}`}
                              >
                                {cell.kp || ''}
                              </td>
                            </React.Fragment>
                          );
                        })}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Right Legend */}
          <div className="xl:col-span-4">{renderMatrixLegendContent(false)}</div>
        </div>
      )}

      {/* Modal / Panel Edit Sel */}
      {selectedCell && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 bg-slate-50">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {selectedCell.kelas_nama} — {HARI_NAMES[selectedCell.hari]} Jam {selectedCell.jam}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {selectedCell.kind === 'p2atq'
                    ? 'Slot terkunci P2ATQ (dikelola di tab Jam P2ATQ)'
                    : selectedCell.kind === 'jadwal'
                      ? `Kode Matriks: ${selectedCell.kg} | ${selectedCell.kp}`
                      : 'Slot kosong — isi guru & mata pelajaran'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCell(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {selectedCell.kind === 'p2atq' ? (
              <div className="p-4 space-y-3 text-xs text-slate-700">
                <p>
                  Pada jam ini, kelas <strong>{selectedCell.kelas_nama}</strong> mengikuti program{' '}
                  <strong>P2ATQ</strong>.
                </p>
                {selectedCell.p2atqTeachers && selectedCell.p2atqTeachers.length > 0 ? (
                  <div className="rounded-xl border border-teal-200 bg-teal-50 p-3 space-y-1">
                    <div className="font-semibold text-teal-900">
                      Guru P2ATQ Aktif (digabung sebagai kode {selectedCell.kg}):
                    </div>
                    <ul className="list-disc pl-4 text-teal-800 space-y-0.5">
                      {selectedCell.p2atqTeachers.map((t) => (
                        <li key={t.id}>
                          {t.nama} ({t.kode})
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : (
                  <p className="text-slate-500">
                    Belum ada jadwal kelompok P2ATQ pada hari &amp; jam ini.
                  </p>
                )}
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setSelectedCell(null)}
                    className="rounded-xl bg-slate-800 px-4 py-2 text-xs font-semibold text-white"
                  >
                    Tutup
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSaveCell} className="p-4 space-y-3">
                {selectedCell.hasConflict && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-800">
                    <strong>Bentrok:</strong> {selectedCell.conflictDetail}.
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Guru</label>
                  <select
                    value={editGuruId}
                    onChange={(e) => setEditGuruId(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm min-h-[40px]"
                    required
                  >
                    <option value={0}>Pilih guru...</option>
                    {guruAktif.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.nama} ({g.kode})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Mata Pelajaran
                  </label>
                  <input
                    type="text"
                    list="matrix-mapel-suggestions"
                    value={editMapel}
                    onChange={(e) => setEditMapel(e.target.value)}
                    placeholder="Contoh: Matematika"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px]"
                    required
                  />
                  <datalist id="matrix-mapel-suggestions">
                    {uniqueMapelSuggestions.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Berlaku Mulai
                  </label>
                  <input
                    type="date"
                    value={editBerlaku}
                    onChange={(e) => setEditBerlaku(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm tabular-nums min-h-[40px]"
                    required
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                  <div className="flex items-center gap-1.5">
                    {selectedCell.kind === 'jadwal' && (
                      <>
                        <button
                          type="button"
                          onClick={handleDeleteCell}
                          disabled={savingCell}
                          className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Hapus
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const initialSwapDate =
                              selectedCell.berlaku_mulai && selectedCell.berlaku_mulai > asOfDate
                                ? selectedCell.berlaku_mulai
                                : asOfDate;
                            setSwapDate(initialSwapDate);
                            setSwapSource(selectedCell);
                            setSelectedCell(null);
                            toastInfo(
                              'Pilih sel lain pada matriks untuk menukar posisi. Tanggal berlaku dapat diatur di banner atas.'
                            );
                          }}
                          className="inline-flex items-center gap-1 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-800 hover:bg-indigo-100"
                        >
                          <ArrowLeftRight className="w-3.5 h-3.5" /> Tukar
                        </button>
                      </>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={savingCell}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingCell ? 'Menyimpan...' : 'Simpan'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Offscreen Print Sheet untuk Ekspor JPG */}
      <div
        aria-hidden="true"
        style={{ position: 'fixed', left: '-14000px', top: 0, pointerEvents: 'none', zIndex: -1 }}
      >
        <div
          ref={jpgExportRef}
          style={{ width: '1120px' }}
          className="bg-white text-slate-900 p-6"
        >
          {/* Header / Kop */}
          <div className="flex items-center gap-4 pb-2.5 mb-3 border-b-2 border-teal-800">
            {schoolProfile?.logo_url?.trim() && (
              <img
                src={schoolProfile.logo_url}
                alt="Logo"
                className="h-14 w-14 object-contain shrink-0"
              />
            )}
            <div className="flex-1 text-center">
              <div className="text-sm font-extrabold uppercase tracking-wide text-slate-900">
                {(printMeta.judul.trim() || 'JADWAL PELAJARAN').toUpperCase()}
              </div>
              {schoolProfile?.nama_sekolah?.trim() && (
                <div className="text-lg font-extrabold uppercase text-teal-800 leading-tight">
                  {schoolProfile.nama_sekolah.trim()}
                </div>
              )}
              <div className="text-[11px] text-slate-600">
                {[
                  schoolProfile?.tahun_ajaran?.trim()
                    ? `Tahun Ajaran ${schoolProfile.tahun_ajaran.trim()}`
                    : '',
                  `Berlaku per ${formatTanggalTanpaHariIndo(matrix.asOfDate)}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
              {schoolProfile?.alamat?.trim() && (
                <div className="text-[10px] text-slate-500">{schoolProfile.alamat.trim()}</div>
              )}
            </div>
            {schoolProfile?.logo_url?.trim() && <div className="w-14 shrink-0" />}
          </div>

          {/* Grid Kiri (Matriks) + Kanan (Legenda) */}
          <div className="grid grid-cols-12 gap-3.5 items-start">
            <div className="col-span-7">
              <table className="w-full border-collapse text-[10px] border border-slate-500">
                <thead>
                  <tr className="bg-teal-800 text-white">
                    <th rowSpan={2} className="py-1.5 px-1 border border-teal-700 w-12">
                      HARI
                    </th>
                    <th rowSpan={2} className="py-1.5 px-1 border border-teal-700 w-7">
                      JAM
                    </th>
                    {matrix.regulerClasses.map((k) => (
                      <th
                        key={k.id}
                        colSpan={2}
                        className="py-1 px-0.5 border border-teal-700 text-center font-bold"
                      >
                        {k.nama}
                      </th>
                    ))}
                  </tr>
                  <tr className="bg-teal-700 text-white text-[9px]">
                    {matrix.regulerClasses.map((k) => (
                      <React.Fragment key={`jpg-sub-${k.id}`}>
                        <th className="py-0.5 px-0.5 border border-teal-600">KG</th>
                        <th className="py-0.5 px-0.5 border border-teal-600">KP</th>
                      </React.Fragment>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {SCHOOL_DAYS.map((hari) =>
                    Array.from({ length: matrix.maxJam }, (_, i) => i + 1).map((jam) => (
                      <tr
                        key={`jpg-${hari}-${jam}`}
                        className={
                          jam === 1 ? 'border-t-2 border-slate-800' : 'border-t border-slate-300'
                        }
                      >
                        {jam === 1 && (
                          <td
                            rowSpan={matrix.maxJam}
                            className="bg-slate-100 font-bold text-slate-900 text-center border-r border-slate-400 uppercase text-[9px]"
                          >
                            {HARI_NAMES[hari]}
                          </td>
                        )}
                        <td className="bg-slate-50 font-bold text-slate-700 text-center border-r border-slate-400 py-1">
                          {jam}
                        </td>
                        {matrix.regulerClasses.map((k) => {
                          const cell = matrix.cells.get(`${hari}|${jam}|${k.id}`);
                          if (!cell) return null;
                          return (
                            <React.Fragment key={`jpg-${hari}-${jam}-${k.id}`}>
                              <td
                                style={{
                                  backgroundColor: cell.hasConflict ? '#fecaca' : cell.bgHex,
                                  color: cell.hasConflict ? '#991b1b' : cell.textHex,
                                }}
                                className="text-center font-bold py-1 border border-slate-300"
                              >
                                {cell.kg}
                              </td>
                              <td
                                style={{
                                  backgroundColor: cell.hasConflict ? '#fee2e2' : cell.kpBgHex,
                                  color: cell.hasConflict ? '#991b1b' : cell.kpTextHex,
                                }}
                                className="text-center font-medium py-1 border-r border-slate-400 border-y border-slate-300"
                              >
                                {cell.kp}
                              </td>
                            </React.Fragment>
                          );
                        })}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="col-span-5">{renderMatrixLegendContent(true)}</div>
          </div>

          {/* Footer Catatan & TTD */}
          <div className="mt-4 flex items-start justify-between gap-6 text-[10px]">
            <div className="text-slate-600 space-y-0.5 max-w-[650px]">
              {printMeta.catatan.trim() ? (
                <>
                  <div className="font-bold text-slate-700">Catatan:</div>
                  {printMeta.catatan
                    .split('\n')
                    .map((l) => l.trim())
                    .filter(Boolean)
                    .map((line, i) => (
                      <div key={i}>{line}</div>
                    ))}
                </>
              ) : (
                <>
                  <div>
                    {matrix.conflicts.length > 0
                      ? `Peringatan: terdeteksi ${matrix.conflicts.length} bentrok guru antar kelas.`
                      : 'Status verifikasi: 0 bentrok guru antar kelas.'}
                  </div>
                  {matrix.p2atqClasses.length > 0 && (
                    <div>
                      Kode guru gabungan P2ATQ merangkum guru P2ATQ aktif pada hari &amp; jam yang sama.
                    </div>
                  )}
                </>
              )}
            </div>
            <div className="w-56 text-center text-[11px] shrink-0">
              <div>
                {schoolProfile?.kota?.trim() ? `${schoolProfile.kota.trim()}, ` : ''}
                {formatTanggalTanpaHariIndo(todayDate)}
              </div>
              <div className="mt-0.5">Kepala Sekolah,</div>
              <div className="h-12" />
              {schoolProfile?.kepala_sekolah?.trim() ? (
                <div className="font-bold underline">{schoolProfile.kepala_sekolah.trim()}</div>
              ) : (
                <div className="text-slate-500">( .............................. )</div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
