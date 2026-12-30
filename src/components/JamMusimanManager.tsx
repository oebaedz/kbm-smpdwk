import React, { useState } from 'react';
import {
  AlertTriangle,
  CalendarRange,
  Clock,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { formatTanggalTanpaHariIndo } from '../lib/exportUtils.ts';
import { DEFAULT_JAM_LIST } from '../lib/jadwalMatrixUtils.ts';
import {
  createJamMusiman,
  deleteJamMusiman,
  saveJadwalSettings,
  updateJamMusiman,
} from '../lib/kbmSupabaseService.ts';
import type { AuthUser, JamMusimanRow, JamPelajaranRow } from '../types/kbm.ts';
import { useToast } from './ToastProvider.tsx';

interface JamMusimanManagerProps {
  user: AuthUser;
  todayDate: string;
  judul: string;
  catatan: string;
  defaultJamList: JamPelajaranRow[];
  musimanList: JamMusimanRow[];
  tableAvailable: boolean;
  onDefaultChanged: (nextJamList: JamPelajaranRow[]) => void;
  onMusimanChanged: () => Promise<void> | void;
  compact?: boolean;
  onClose?: () => void;
}

export const JamMusimanManager: React.FC<JamMusimanManagerProps> = ({
  user,
  todayDate,
  judul,
  catatan,
  defaultJamList,
  musimanList,
  tableAvailable,
  onDefaultChanged,
  onMusimanChanged,
  compact = false,
  onClose,
}) => {
  const { toastSuccess, toastError } = useToast();
  const [subTab, setSubTab] = useState<'normal' | 'musiman'>('musiman');
  const [savingDefault, setSavingDefault] = useState(false);

  // Form tambah / edit jam musiman
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [nama, setNama] = useState('');
  const [tanggalMulai, setTanggalMulai] = useState(todayDate);
  const [tanggalSelesai, setTanggalSelesai] = useState(todayDate);
  const [keterangan, setKeterangan] = useState('');
  const [aktif, setAktif] = useState(true);
  const [formJamList, setFormJamList] = useState<JamPelajaranRow[]>(() =>
    defaultJamList.map((r) => ({ ...r }))
  );
  const [savingMusiman, setSavingMusiman] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const openCreateForm = () => {
    setEditingId(null);
    setNama('');
    setTanggalMulai(todayDate);
    setTanggalSelesai(todayDate);
    setKeterangan('');
    setAktif(true);
    setFormJamList(defaultJamList.map((r) => ({ ...r })));
    setFormOpen(true);
  };

  const openEditForm = (row: JamMusimanRow) => {
    setEditingId(row.id);
    setNama(row.nama);
    setTanggalMulai(row.tanggal_mulai);
    setTanggalSelesai(row.tanggal_selesai);
    setKeterangan(row.keterangan);
    setAktif(row.aktif);
    setFormJamList(row.jam_list.map((r) => ({ ...r })));
    setFormOpen(true);
  };

  const handleSaveDefaultToDb = async () => {
    setSavingDefault(true);
    try {
      await saveJadwalSettings(user, { judul, catatan, jamList: defaultJamList });
      toastSuccess('Jam pelajaran normal berhasil disimpan ke database.');
      await onMusimanChanged();
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Gagal menyimpan jam normal ke database.');
    } finally {
      setSavingDefault(false);
    }
  };

  const handleSubmitMusiman = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingMusiman(true);
    try {
      const payload = {
        nama,
        tanggal_mulai: tanggalMulai,
        tanggal_selesai: tanggalSelesai,
        jam_list: formJamList,
        keterangan,
        aktif,
      };
      if (editingId !== null) {
        await updateJamMusiman(user, editingId, payload);
        toastSuccess(`Jam musiman "${nama.trim()}" diperbarui.`);
      } else {
        await createJamMusiman(user, payload);
        toastSuccess(`Jam musiman "${nama.trim()}" ditambahkan. Klik Perbarui Gambar Harian agar reminder otomatis memakai jam ini.`);
      }
      setFormOpen(false);
      await onMusimanChanged();
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Gagal menyimpan jam musiman.');
    } finally {
      setSavingMusiman(false);
    }
  };

  const handleDeleteMusiman = async (row: JamMusimanRow) => {
    setDeletingId(row.id);
    try {
      await deleteJamMusiman(user, row.id);
      setConfirmDeleteId(null);
      toastSuccess(`Jam musiman "${row.nama}" dihapus.`);
      await onMusimanChanged();
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Gagal menghapus jam musiman.');
    } finally {
      setDeletingId(null);
    }
  };

  const getMusimanStatus = (row: JamMusimanRow): { label: string; cls: string } => {
    if (!row.aktif) {
      return { label: 'Nonaktif', cls: 'bg-slate-100 text-slate-600 border-slate-200' };
    }
    if (row.tanggal_mulai <= todayDate && row.tanggal_selesai >= todayDate) {
      return { label: 'Aktif Hari Ini', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' };
    }
    if (row.tanggal_mulai > todayDate) {
      return { label: 'Akan Datang', cls: 'bg-sky-50 text-sky-800 border-sky-200' };
    }
    return { label: 'Selesai', cls: 'bg-slate-100 text-slate-500 border-slate-200' };
  };

  return (
    <div className={`rounded-xl border border-teal-200 bg-teal-50/40 ${compact ? 'p-3' : 'p-4'} space-y-3`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1 rounded-lg bg-white p-1 border border-slate-200">
          <button
            type="button"
            onClick={() => setSubTab('musiman')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              subTab === 'musiman'
                ? 'bg-teal-700 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <CalendarRange className="w-3.5 h-3.5" />
            Jam Musiman ({musimanList.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('normal')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              subTab === 'normal'
                ? 'bg-teal-700 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            Jam Normal (DB)
          </button>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-500 hover:text-slate-800 rounded-md"
            aria-label="Tutup editor jam"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {!tableAvailable && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span>
            Jalankan migrasi <code className="font-mono font-semibold bg-amber-100 px-1 rounded">supabase/migrations/013_kbm_jam_musiman.sql</code> di Supabase SQL Editor agar Jam Normal dan Jam Musiman tersimpan permanen di database dan terbaca otomatis oleh reminder harian.
          </span>
        </div>
      )}

      {subTab === 'normal' ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-slate-600">
              Jam dasar untuk hari reguler di luar rentang jam musiman. Tersimpan di database Supabase.
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  onDefaultChanged(defaultJamList.map((jr) => ({ ...jr, seninSabtu: jr.ahad })))
                }
                className="inline-flex items-center gap-1 rounded-lg border border-teal-300 bg-white hover:bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-800"
              >
                <Clock className="w-3 h-3" />
                Sen–Sab = Ahad
              </button>
              <button
                type="button"
                onClick={() => onDefaultChanged(DEFAULT_JAM_LIST.map((jr) => ({ ...jr })))}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700"
              >
                <RotateCcw className="w-3 h-3" />
                Reset Bawaan
              </button>
              <button
                type="button"
                onClick={() =>
                  onDefaultChanged([
                    ...defaultJamList,
                    { jam: String(defaultJamList.length + 1), seninSabtu: '', ahad: '' },
                  ])
                }
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700"
              >
                <Plus className="w-3 h-3" />
                Tambah Jam
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            {defaultJamList.map((jr, idx) => (
              <div
                key={`def-${jr.jam}-${idx}`}
                className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px]"
              >
                <span className="w-5 text-center font-bold text-slate-700 shrink-0">{jr.jam}</span>
                <div className="flex-1 min-w-0">
                  <span className="block text-[9px] text-slate-400 leading-none mb-0.5">Sen–Sab</span>
                  <input
                    type="text"
                    value={jr.seninSabtu}
                    onChange={(e) => {
                      const next = [...defaultJamList];
                      next[idx] = { ...next[idx], seninSabtu: e.target.value };
                      onDefaultChanged(next);
                    }}
                    placeholder="09.45–10.10"
                    className="w-full min-w-0 rounded border border-slate-200 px-1.5 py-0.5 font-mono text-[10px] text-slate-800"
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <span className="block text-[9px] text-slate-400 leading-none mb-0.5">Ahad</span>
                  <input
                    type="text"
                    value={jr.ahad}
                    onChange={(e) => {
                      const next = [...defaultJamList];
                      next[idx] = { ...next[idx], ahad: e.target.value };
                      onDefaultChanged(next);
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
              disabled={savingDefault}
              onClick={handleSaveDefaultToDb}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-3.5 py-1.5 text-xs font-semibold text-white"
            >
              <Save className="w-3.5 h-3.5" />
              {savingDefault ? 'Menyimpan...' : 'Simpan Jam Normal ke DB'}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-slate-600">
              Atur jam khusus untuk periode tertentu (mis. <strong>Ramadhan</strong>, <strong>PTS/PAS</strong>). Reminder harian &amp; ekspor otomatis beralih sesuai tanggal lalu kembali normal setelah tanggal selesai.
            </p>
            {!formOpen && (
              <button
                type="button"
                onClick={openCreateForm}
                className="inline-flex items-center gap-1 rounded-lg bg-teal-700 hover:bg-teal-800 px-3 py-1.5 text-[11px] font-semibold text-white shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Tambah Jam Musiman
              </button>
            )}
          </div>

          {formOpen && (
            <form
              onSubmit={handleSubmitMusiman}
              className="rounded-xl border border-teal-300 bg-white p-3.5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900">
                  {editingId !== null ? 'Edit Jam Musiman' : 'Tambah Jam Musiman Baru'}
                </span>
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="p-1 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <div className="sm:col-span-4">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Nama Periode
                  </label>
                  <input
                    type="text"
                    required
                    value={nama}
                    onChange={(e) => setNama(e.target.value)}
                    placeholder="Mis. Jam Ramadhan 1448H"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Mulai
                  </label>
                  <input
                    type="date"
                    required
                    value={tanggalMulai}
                    onChange={(e) => setTanggalMulai(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Selesai
                  </label>
                  <input
                    type="date"
                    required
                    value={tanggalSelesai}
                    onChange={(e) => setTanggalSelesai(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs tabular-nums"
                  />
                </div>
                <div className="sm:col-span-2 flex items-end pb-1">
                  <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={aktif}
                      onChange={(e) => setAktif(e.target.checked)}
                      className="rounded border-slate-300 text-teal-700"
                    />
                    Aktif
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Keterangan (opsional)
                </label>
                <input
                  type="text"
                  value={keterangan}
                  onChange={(e) => setKeterangan(e.target.value)}
                  placeholder="Mis. Jam dimajukan mulai 08.45 selama bulan Ramadhan"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-700">
                    Susunan Jam Pelajaran Periode Ini
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setFormJamList(formJamList.map((jr) => ({ ...jr, seninSabtu: jr.ahad })))
                      }
                      className="rounded-md border border-teal-300 bg-teal-50/60 hover:bg-teal-100 px-2 py-1 text-[10px] font-semibold text-teal-800"
                    >
                      Sen–Sab = Ahad
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormJamList(defaultJamList.map((r) => ({ ...r })))}
                      className="rounded-md border border-slate-200 bg-white hover:bg-slate-50 px-2 py-1 text-[10px] font-semibold text-slate-700"
                    >
                      Salin dari Normal
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  {formJamList.map((jr, idx) => (
                    <div
                      key={`fm-${jr.jam}-${idx}`}
                      className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/70 px-2 py-1.5 text-[11px]"
                    >
                      <span className="w-5 text-center font-bold text-slate-700 shrink-0">
                        {jr.jam}
                      </span>
                      <div className="flex-1 min-w-0">
                        <span className="block text-[9px] text-slate-400 leading-none mb-0.5">
                          Sen–Sab
                        </span>
                        <input
                          type="text"
                          value={jr.seninSabtu}
                          onChange={(e) => {
                            const next = [...formJamList];
                            next[idx] = { ...next[idx], seninSabtu: e.target.value };
                            setFormJamList(next);
                          }}
                          placeholder="08.45–09.10"
                          className="w-full min-w-0 rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px]"
                        />
                      </div>
                      <div className="flex-1 min-w-0">
                        <span className="block text-[9px] text-slate-400 leading-none mb-0.5">
                          Ahad
                        </span>
                        <input
                          type="text"
                          value={jr.ahad}
                          onChange={(e) => {
                            const next = [...formJamList];
                            next[idx] = { ...next[idx], ahad: e.target.value };
                            setFormJamList(next);
                          }}
                          placeholder="08.45–09.10"
                          className="w-full min-w-0 rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px]"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingMusiman}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 disabled:opacity-50 px-3.5 py-1.5 text-xs font-semibold text-white"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingMusiman ? 'Menyimpan...' : editingId !== null ? 'Simpan Perubahan' : 'Simpan Jam Musiman'}
                </button>
              </div>
            </form>
          )}

          {musimanList.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white/70 py-5 text-center text-xs text-slate-500">
              Belum ada jadwal jam musiman. Semua tanggal memakai <strong>Jam Normal (DB)</strong>.
            </div>
          ) : (
            <div className="space-y-2">
              {musimanList.map((row) => {
                const status = getMusimanStatus(row);
                const firstJam = row.jam_list[0];
                const lastJam = row.jam_list[row.jam_list.length - 1];
                return (
                  <div
                    key={row.id}
                    className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-slate-900">{row.nama}</span>
                        <span
                          className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${status.cls}`}
                        >
                          {status.label}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 tabular-nums">
                        {formatTanggalTanpaHariIndo(row.tanggal_mulai)} –{' '}
                        {formatTanggalTanpaHariIndo(row.tanggal_selesai)} ·{' '}
                        <span className="font-mono text-slate-700">
                          Sen–Sab: {firstJam?.seninSabtu.split('–')[0] || '-'}–
                          {lastJam?.seninSabtu.split('–')[1] || lastJam?.seninSabtu || '-'}
                        </span>
                        {firstJam?.ahad && (
                          <span className="font-mono text-slate-500">
                            {' '}
                            · Ahd: {firstJam.ahad.split('–')[0]}–
                            {lastJam?.ahad.split('–')[1] || lastJam?.ahad || '-'}
                          </span>
                        )}
                      </div>
                      {row.keterangan && (
                        <div className="text-[10.5px] text-slate-500">{row.keterangan}</div>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditForm(row)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700"
                      >
                        <Pencil className="w-3 h-3" />
                        Edit
                      </button>
                      {confirmDeleteId === row.id ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={deletingId === row.id}
                            onClick={() => handleDeleteMusiman(row)}
                            className="rounded-lg bg-rose-600 hover:bg-rose-700 px-2.5 py-1 text-[11px] font-semibold text-white"
                          >
                            {deletingId === row.id ? '...' : 'Hapus'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] text-slate-600"
                          >
                            Batal
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(row.id)}
                          aria-label={`Hapus ${row.nama}`}
                          className="inline-flex items-center justify-center rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 p-1.5 text-rose-700"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
