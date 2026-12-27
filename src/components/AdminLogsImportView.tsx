import React, { useCallback, useEffect, useState } from 'react';
import { ClipboardPaste, FileUp, History, RefreshCw } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import * as XLSX from 'xlsx';
import { useKbmCache, type LogsTabKey } from '../lib/KbmCacheContext.tsx';
import { fetchAdminLogs, importLegacyBatch } from '../lib/kbmSupabaseService.ts';
import { normalizeDateString, parseAbsensiTsv } from '../lib/tsvUtils.ts';
import type { LogEntry } from '../types/kbm.ts';
import { useToast } from './ToastProvider.tsx';

interface ImportCandidateRow {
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

const LOG_FIELD_LABELS: Record<string, string> = {
  id: 'ID',
  kode: 'Kode',
  nama: 'Nama',
  aktif: 'Status Aktif',
  nomor_hp: 'No. HP',
  jenis: 'Jenis',
  jam_awal: 'Jam Awal',
  jam_akhir: 'Jam Akhir',
  kelas_id: 'ID Kelas',
  hari: 'Hari',
  jam: 'Jam',
  mapel: 'Mapel',
  guru_id: 'ID Guru',
  berlaku_mulai: 'Berlaku Mulai',
  keterangan: 'Keterangan',
  tanggal: 'Tanggal',
  tipe: 'Tipe',
  status: 'Status',
  pengganti_guru_id: 'ID Pengganti',
  tugas: 'Tugas',
  session_name: 'Sesi WAHA',
  group_count: 'Jumlah Grup',
  jumlah: 'Jumlah Baris',
  nama_sekolah: 'Nama Sekolah',
  yayasan: 'Yayasan',
  npsn: 'NPSN',
  tahun_ajaran: 'Tahun Ajaran',
  kepala_sekolah: 'Kepala Sekolah',
  has_logo: 'Logo',
};

function formatLogValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  return JSON.stringify(value);
}

const LogDataSummary: React.FC<{ data: Record<string, unknown> | null }> = ({ data }) => {
  if (!data || Object.keys(data).length === 0) {
    return <span className="text-slate-400">—</span>;
  }
  const entries = Object.entries(data).filter(([, v]) => v !== undefined);
  return (
    <dl className="space-y-0.5 text-[11px] leading-snug">
      {entries.map(([key, val]) => (
        <div key={key} className="flex flex-wrap gap-x-1.5">
          <dt className="font-medium text-slate-500">{LOG_FIELD_LABELS[key] || key}:</dt>
          <dd className="text-slate-800 break-words">{formatLogValue(val)}</dd>
        </div>
      ))}
    </dl>
  );
};

export const AdminLogsImportView: React.FC = () => {
  const { toastSuccess, toastError } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    remembered,
    setRememberedLogsTab,
    getAdminLogsCache,
    setAdminLogsCache,
    isEntryFresh,
    invalidateAttendanceCaches,
  } = useKbmCache();

  const urlTab = searchParams.get('tab');
  const subTab: LogsTabKey =
    urlTab === 'logs' || urlTab === 'import' ? urlTab : remembered.logsTab;

  const initialCachedLogs = getAdminLogsCache();
  const [logs, setLogs] = useState<LogEntry[]>(() => initialCachedLogs?.data ?? []);
  const [loadingLogs, setLoadingLogs] = useState(() => !initialCachedLogs);

  const [importMode, setImportMode] = useState<'tsv' | 'file'>('tsv');
  const [tsvText, setTsvText] = useState('');
  const [parsedRows, setParsedRows] = useState<ImportCandidateRow[]>([]);
  const [showAllPreview, setShowAllPreview] = useState(false);
  const [fileName, setFileName] = useState('');
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<{
    totalInput: number;
    imported: number;
    skipped: number;
    duplicatesRemoved: number;
    errors: string[];
  } | null>(null);

  useEffect(() => {
    setRememberedLogsTab(subTab);
    if (urlTab !== subTab) {
      setSearchParams({ tab: subTab }, { replace: true });
    }
  }, [subTab, urlTab, setRememberedLogsTab, setSearchParams]);

  const setSubTab = (next: LogsTabKey) => {
    setRememberedLogsTab(next);
    setSearchParams({ tab: next }, { replace: true });
  };

  const loadLogs = useCallback(
    async (force = false) => {
      const cached = getAdminLogsCache();
      if (cached && !force) {
        setLogs(cached.data);
        setLoadingLogs(false);
        if (isEntryFresh(cached)) return;
      } else if (!cached) {
        setLoadingLogs(true);
      }
      try {
        const res = await fetchAdminLogs(150);
        setAdminLogsCache(res);
        setLogs(res);
      } catch (err) {
        toastError(err, 'Gagal memuat log perubahan.');
      } finally {
        setLoadingLogs(false);
      }
    },
    [getAdminLogsCache, isEntryFresh, setAdminLogsCache, toastError]
  );

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setShowAllPreview(false);
    setImportResult(null);

    try {
      const buffer = await file.arrayBuffer();
      const wb = XLSX.read(buffer, { type: 'array' });
      const firstSheet = wb.Sheets[wb.SheetNames[0]];
      const rawJson = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, {
        defval: '',
      });

      const mapped: ImportCandidateRow[] = rawJson.map((r) => {
        const norm = (keys: string[]) => {
          for (const k of Object.keys(r)) {
            if (keys.includes(k.trim().toLowerCase())) {
              return String(r[k] ?? '').trim();
            }
          }
          return '';
        };
        return {
          tanggal: normalizeDateString(norm(['tanggal', 'date', 'tgl'])),
          kelas: norm(['kelas', 'class', 'ruang']),
          jam: Number(norm(['jam', 'jam ke', 'period']) || 0),
          mapel: norm(['mapel', 'mata pelajaran', 'pelajaran', 'subject']),
          guru: norm(['guru', 'kode guru', 'nama guru', 'teacher']),
          status: norm(['status', 'kehadiran']),
          pengganti: norm(['pengganti', 'guru pengganti', 'substitute']),
          tugas: norm(['tugas', 'task']),
          keterangan: norm(['keterangan', 'alasan', 'catatan', 'notes']),
        };
      });

      setParsedRows(mapped);
    } catch {
      toastError('Gagal membaca file CSV/Excel. Pastikan format kolom valid.');
    }
  };

  const handleTsvChange = (value: string) => {
    setTsvText(value);
    setShowAllPreview(false);
    setImportResult(null);
    setFileName('');
    const { rows } = parseAbsensiTsv(value);
    setParsedRows(rows);
  };

  const handleRunImport = async () => {
    if (parsedRows.length === 0) return;
    setImporting(true);
    try {
      const chunkSize = 2000;
      let totalInput = 0;
      let imported = 0;
      let skipped = 0;
      let duplicatesRemoved = 0;
      const errors: string[] = [];

      for (let i = 0; i < parsedRows.length; i += chunkSize) {
        const chunk = parsedRows.slice(i, i + chunkSize);
        const res = await importLegacyBatch(chunk);
        totalInput += res.totalInput;
        imported += res.imported;
        skipped += res.skipped;
        duplicatesRemoved += res.duplicatesRemoved;
        errors.push(...(res.errors || []));
      }

      setImportResult({
        totalInput,
        imported,
        skipped,
        duplicatesRemoved,
        errors: errors.slice(0, 15),
      });
      invalidateAttendanceCaches();
      await loadLogs(true);
      toastSuccess(`Impor selesai: ${imported} baris berhasil tersimpan.`);
    } catch (err) {
      toastError(err, 'Proses impor gagal.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3">
        <div>
          <h1 className="text-lg sm:text-2xl font-bold tracking-tight text-slate-900">
            Riwayat Perubahan &amp; Impor Arsip
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            Catatan perubahan data dan alat impor arsip absensi sebelumnya.
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl self-start">
          <button
            type="button"
            onClick={() => setSubTab('logs')}
            className={`inline-flex items-center gap-1.5 px-3 sm:px-4 py-1.5 sm:py-2 text-[11px] sm:text-sm font-medium rounded-lg min-h-[36px] sm:min-h-[38px] whitespace-nowrap ${
              subTab === 'logs' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <History className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            Riwayat
          </button>
          <button
            type="button"
            onClick={() => setSubTab('import')}
            className={`inline-flex items-center gap-1.5 px-3 sm:px-4 py-1.5 sm:py-2 text-[11px] sm:text-sm font-medium rounded-lg min-h-[36px] sm:min-h-[38px] whitespace-nowrap ${
              subTab === 'import' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <FileUp className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            Impor Data
          </button>
        </div>
      </div>

      {subTab === 'logs' && (
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-3.5 sm:px-4 py-2.5 sm:py-3">
            <span className="text-xs sm:text-sm font-semibold text-slate-900">
              150 Aktivitas Terbaru
            </span>
            <button
              type="button"
              onClick={() => loadLogs(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Muat Ulang
            </button>
          </div>

          {loadingLogs ? (
            <div className="p-6 sm:p-8 text-center text-xs sm:text-sm text-slate-500">Memuat riwayat...</div>
          ) : logs.length === 0 ? (
            <div className="p-6 sm:p-8 text-center text-xs sm:text-sm text-slate-500">
              Belum ada aktivitas tercatat di log.
            </div>
          ) : (
            <>
              {/* Mobile Card List */}
              <div className="md:hidden divide-y divide-slate-100">
                {logs.map((l) => (
                  <div key={l.id} className="p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {l.pengguna_nama}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                          {new Date(l.waktu).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}
                        </div>
                      </div>
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-medium capitalize shrink-0 ${
                          l.aksi === 'hapus'
                            ? 'border-rose-200 bg-rose-50 text-rose-800'
                            : l.aksi === 'ubah'
                            ? 'border-amber-200 bg-amber-50 text-amber-800'
                            : 'border-teal-200 bg-teal-50 text-teal-800'
                        }`}
                      >
                        {l.aksi}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-600 bg-slate-50 rounded-lg px-2.5 py-1.5 border border-slate-100 break-words">
                      {l.tabel} · <span className="text-slate-500">{l.kunci}</span>
                    </div>
                    {(l.sebelum || l.sesudah) && (
                      <div className="grid grid-cols-1 gap-2 pt-0.5">
                        {l.sebelum && (
                          <div className="rounded-lg border border-slate-100 bg-slate-50/70 p-2">
                            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 mb-1">
                              Sebelum
                            </div>
                            <LogDataSummary data={l.sebelum} />
                          </div>
                        )}
                        {l.sesudah && (
                          <div className="rounded-lg border border-teal-100 bg-teal-50/40 p-2">
                            <div className="text-[10px] font-semibold uppercase tracking-wide text-teal-700 mb-1">
                              Sesudah
                            </div>
                            <LogDataSummary data={l.sesudah} />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="py-2.5 px-3">Waktu</th>
                      <th className="py-2.5 px-3">Pengguna</th>
                      <th className="py-2.5 px-3">Aksi</th>
                      <th className="py-2.5 px-3">Data &amp; Kunci</th>
                      <th className="py-2.5 px-3">Sebelum</th>
                      <th className="py-2.5 px-3">Sesudah</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {logs.map((l) => (
                      <tr key={l.id} className="align-top hover:bg-slate-50/60">
                        <td className="py-2.5 px-3 font-mono text-xs tabular-nums whitespace-nowrap text-slate-500">
                          {new Date(l.waktu).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-900 whitespace-nowrap">
                          {l.pengguna_nama}
                        </td>
                        <td className="py-2.5 px-3 capitalize font-medium">
                          <span
                            className={`rounded-md border px-2 py-0.5 text-xs ${
                              l.aksi === 'hapus'
                                ? 'border-rose-200 bg-rose-50 text-rose-800'
                                : l.aksi === 'ubah'
                                ? 'border-amber-200 bg-amber-50 text-amber-800'
                                : 'border-teal-200 bg-teal-50 text-teal-800'
                            }`}
                          >
                            {l.aksi}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-xs text-slate-700">
                          <div>{l.tabel}</div>
                          <div className="text-slate-400">{l.kunci}</div>
                        </td>
                        <td className="py-2.5 px-3 max-w-xs">
                          <LogDataSummary data={l.sebelum} />
                        </td>
                        <td className="py-2.5 px-3 max-w-xs">
                          <LogDataSummary data={l.sesudah} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {subTab === 'import' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-sm sm:text-base font-semibold text-slate-900">
                Impor Arsip Absensi Sebelumnya
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-1">
                Kolom: <code>tanggal</code> (YYYY-MM-DD / DD/MM/YYYY), <code>kelas</code>,{' '}
                <code>jam</code>, <code>mapel</code> (opsional), <code>guru</code> (kode atau nama),{' '}
                <code>status</code>, <code>pengganti</code>, <code>tugas</code>, <code>keterangan</code>. Baris kosong dilewati dan duplikat dibersihkan otomatis.
              </p>
            </div>

            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl self-start shrink-0">
              <button
                type="button"
                onClick={() => {
                  setImportMode('tsv');
                  const { rows } = parseAbsensiTsv(tsvText);
                  setParsedRows(rows);
                  setFileName('');
                  setImportResult(null);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium rounded-lg whitespace-nowrap min-h-[34px] sm:min-h-[36px] ${
                  importMode === 'tsv'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ClipboardPaste className="w-3.5 h-3.5" />
                Paste TSV
              </button>
              <button
                type="button"
                onClick={() => {
                  setImportMode('file');
                  setParsedRows([]);
                  setImportResult(null);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium rounded-lg whitespace-nowrap min-h-[34px] sm:min-h-[36px] ${
                  importMode === 'file'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileUp className="w-3.5 h-3.5" />
                Unggah File
              </button>
            </div>
          </div>

          {importMode === 'tsv' ? (
            <div className="space-y-3">
              <textarea
                rows={8}
                value={tsvText}
                onChange={(e) => handleTsvChange(e.target.value)}
                placeholder={
                  'Salin & tempel baris dari Google Sheet / Excel di sini (dipisah Tab, header opsional)...\ntanggal\tkelas\tjam\tmapel\tguru\tstatus\tpengganti\ttugas\tketerangan\n2026-01-10\t7A\t1\tMatematika\tG01\tHadir\t\t\t\n2026-01-10\t7A\t2\tBahasa Arab\tG02\tIzin\tG05\tYa\tIzin acara keluarga'
                }
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-xs font-mono text-slate-800 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
              />
              {parsedRows.length > 0 && (
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <div className="text-xs text-slate-700 tabular-nums">
                    <strong>{parsedRows.length}</strong> baris TSV terbaca siap diimpor.
                  </div>
                  <button
                    type="button"
                    disabled={importing}
                    onClick={handleRunImport}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 sm:px-5 py-2 sm:py-2.5 text-xs sm:text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 min-h-[40px] sm:min-h-[44px] whitespace-nowrap"
                  >
                    <FileUp className="w-4 h-4" />
                    {importing ? 'Mengimpor...' : `Impor ${parsedRows.length} Baris`}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                <input
                  type="file"
                  accept=".xlsx,.xls,.csv"
                  onChange={handleFileUpload}
                  className="block w-full text-xs sm:text-sm text-slate-600 file:mr-3 sm:file:mr-4 file:rounded-xl file:border file:border-slate-200 file:bg-slate-50 file:px-3 sm:file:px-4 file:py-2 sm:file:py-2.5 file:text-xs sm:file:text-sm file:font-medium file:text-slate-700 hover:file:bg-slate-100"
                />
                {parsedRows.length > 0 && (
                  <button
                    type="button"
                    disabled={importing}
                    onClick={handleRunImport}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 sm:px-5 py-2 sm:py-2.5 text-xs sm:text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 min-h-[40px] sm:min-h-[44px] whitespace-nowrap"
                  >
                    <FileUp className="w-4 h-4" />
                    {importing ? 'Mengimpor...' : `Impor ${parsedRows.length} Baris`}
                  </button>
                )}
              </div>

              {fileName && parsedRows.length > 0 && (
                <div className="text-xs text-slate-600 tabular-nums">
                  File <strong>{fileName}</strong> terbaca: <strong>{parsedRows.length}</strong> baris siap diproses.
                </div>
              )}
            </>
          )}

          {parsedRows.length > 0 && (
            <div className="space-y-2">
              {/* Mobile Preview Cards */}
              <div className="md:hidden max-h-96 overflow-y-auto rounded-xl border border-slate-200 divide-y divide-slate-100">
                {(showAllPreview ? parsedRows : parsedRows.slice(0, 200)).map((r, idx) => (
                  <div key={idx} className="p-3 space-y-1 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                        #{idx + 1} · {r.tanggal || '—'} · <strong className="text-slate-900">{r.kelas || '—'}</strong> · Jam {r.jam || '—'}
                      </span>
                      <span className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 shrink-0">
                        {r.status || '—'}
                      </span>
                    </div>
                    <div className="text-slate-900 font-medium">
                      {r.guru || '—'}
                      {r.mapel ? <span className="font-normal text-slate-500"> · {r.mapel}</span> : null}
                    </div>
                    {(r.keterangan || r.tugas || r.pengganti) && (
                      <div className="text-[11px] text-slate-600 space-y-0.5">
                        {r.keterangan && <div>Ket: {r.keterangan}</div>}
                        {r.tugas && <div>Tugas: {r.tugas}</div>}
                        {r.pengganti && <div>Pengganti: {r.pengganti}</div>}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Desktop Preview Table */}
              <div className="hidden md:block max-h-80 overflow-auto rounded-xl border border-slate-200">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-slate-50 shadow-[0_1px_0_0_rgba(226,232,240,1)]">
                    <tr className="text-slate-600">
                      <th className="py-2 px-3 w-10">#</th>
                      <th className="py-2 px-3">Tanggal</th>
                      <th className="py-2 px-3">Kelas</th>
                      <th className="py-2 px-3">Jam</th>
                      <th className="py-2 px-3">Mapel</th>
                      <th className="py-2 px-3">Guru</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3">Pengganti</th>
                      <th className="py-2 px-3">Tugas</th>
                      <th className="py-2 px-3">Keterangan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(showAllPreview ? parsedRows : parsedRows.slice(0, 200)).map((r, idx) => (
                      <tr key={idx}>
                        <td className="py-1.5 px-3 font-mono text-slate-400 tabular-nums">{idx + 1}</td>
                        <td className="py-1.5 px-3 font-mono tabular-nums">{r.tanggal || '—'}</td>
                        <td className="py-1.5 px-3 font-mono">{r.kelas || '—'}</td>
                        <td className="py-1.5 px-3 font-mono tabular-nums">{r.jam || '—'}</td>
                        <td className="py-1.5 px-3 text-slate-700">{r.mapel || '—'}</td>
                        <td className="py-1.5 px-3">{r.guru || '—'}</td>
                        <td className="py-1.5 px-3">{r.status || '—'}</td>
                        <td className="py-1.5 px-3">{r.pengganti || '—'}</td>
                        <td className="py-1.5 px-3">{r.tugas || '—'}</td>
                        <td className="py-1.5 px-3 text-slate-600">{r.keterangan || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 tabular-nums">
                <span>
                  Menampilkan {showAllPreview || parsedRows.length <= 200 ? parsedRows.length : 200} dari {parsedRows.length} baris.
                </span>
                {parsedRows.length > 200 && (
                  <button
                    type="button"
                    onClick={() => setShowAllPreview((v) => !v)}
                    className="font-medium text-teal-700 hover:text-teal-900 underline"
                  >
                    {showAllPreview
                      ? 'Ringkas ke 200 baris pertama'
                      : `Tampilkan semua ${parsedRows.length} baris`}
                  </button>
                )}
              </div>
            </div>
          )}

          {importResult && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 space-y-2 text-sm text-emerald-900">
              <div className="font-semibold">Hasil Impor Data</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
                <div>Total Input: <strong>{importResult.totalInput}</strong></div>
                <div>Tersimpan (Upsert): <strong>{importResult.imported}</strong></div>
                <div>Duplikat Dibersihkan: <strong>{importResult.duplicatesRemoved}</strong></div>
                <div>Kosong/Dilewati: <strong>{importResult.skipped}</strong></div>
              </div>
              {importResult.errors.length > 0 && (
                <ul className="list-disc pl-5 text-xs text-amber-800 pt-2">
                  {importResult.errors.map((e, idx) => (
                    <li key={idx}>{e}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
