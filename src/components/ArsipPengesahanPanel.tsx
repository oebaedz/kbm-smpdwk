import React, { useCallback, useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Clock,
  Copy,
  ExternalLink,
  QrCode,
  RefreshCw,
  Search,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { formatPersenIndo } from '../lib/exportUtils.ts';
import { fetchDaftarPengesahan } from '../lib/kbmSupabaseService.ts';
import { formatShortDateIndo } from '../lib/rekapUtils.ts';
import type { DokumenPengesahan } from '../types/kbm.ts';
import type { ActiveQrApproval } from './AjukanPengesahanModal.tsx';
import { useToast } from './ToastProvider.tsx';

interface ArsipPengesahanPanelProps {
  activeApprovalCode?: string | null;
  onAttachQr: (approval: ActiveQrApproval) => void;
}

type StatusFilter = 'all' | 'disahkan' | 'menunggu' | 'ditolak';

function formatWaktuSingkatIndo(iso: string | null): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return (
    new Intl.DateTimeFormat('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Jakarta',
    }).format(dt) + ' WIB'
  );
}

export const ArsipPengesahanPanel: React.FC<ArsipPengesahanPanelProps> = ({
  activeApprovalCode,
  onAttachQr,
}) => {
  const { toastSuccess, toastError } = useToast();
  const [docs, setDocs] = useState<DokumenPengesahan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [attachingCode, setAttachingCode] = useState<string | null>(null);

  const loadDocs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchDaftarPengesahan(100);
      setDocs(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat arsip pengesahan.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDocs();
  }, [loadDocs]);

  const counts = useMemo(() => {
    const c = { all: docs.length, disahkan: 0, menunggu: 0, ditolak: 0 };
    for (const d of docs) {
      if (d.status === 'disahkan') c.disahkan += 1;
      else if (d.status === 'ditolak') c.ditolak += 1;
      else c.menunggu += 1;
    }
    return c;
  }, [docs]);

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return docs.filter((d) => {
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      if (!q) return true;
      return (
        d.kode.toLowerCase().includes(q) ||
        d.judul.toLowerCase().includes(q) ||
        d.periode_label.toLowerCase().includes(q) ||
        d.nama_kepala.toLowerCase().includes(q) ||
        d.dibuat_oleh_nama.toLowerCase().includes(q)
      );
    });
  }, [docs, search, statusFilter]);

  const buildVerifyUrl = (kode: string) =>
    `${window.location.origin}/verifikasi/${encodeURIComponent(kode)}`;

  const handleCopyVerifyLink = async (kode: string) => {
    try {
      await navigator.clipboard.writeText(buildVerifyUrl(kode));
      setCopiedCode(kode);
      toastSuccess(`Tautan verifikasi ${kode} disalin.`);
      window.setTimeout(() => setCopiedCode(null), 1800);
    } catch {
      toastError('Gagal menyalin tautan verifikasi.');
    }
  };

  const handleAttach = async (doc: DokumenPengesahan) => {
    if (doc.status !== 'disahkan' || attachingCode) return;
    setAttachingCode(doc.kode);
    try {
      const verifyUrl = buildVerifyUrl(doc.kode);
      const qrDataUrl = await QRCode.toDataURL(verifyUrl, {
        width: 280,
        margin: 1,
        errorCorrectionLevel: 'M',
      });
      onAttachQr({
        code: doc.kode,
        qrDataUrl,
        status: doc.status,
        verifyUrl,
        approvedAt: doc.disahkan_pada,
      });
      toastSuccess(`QR ${doc.kode} dipasang aktif di Rekap (siap cetak PDF/JPG).`);
    } catch {
      toastError('Gagal membuat gambar QR untuk dokumen ini.');
    } finally {
      setAttachingCode(null);
    }
  };

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* Filter & Search */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3 sm:p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari kode dokumen, judul, periode, atau kepala sekolah..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50/60 pl-9 pr-3 py-2 text-xs sm:text-sm min-h-[40px] focus:bg-white focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
            />
          </div>
          <button
            type="button"
            onClick={loadDocs}
            disabled={loading}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 min-h-[40px] shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Muat Ulang
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: `Semua (${counts.all})` },
              { id: 'disahkan', label: `SAH (${counts.disahkan})` },
              { id: 'menunggu', label: `Menunggu (${counts.menunggu})` },
              { id: 'ditolak', label: `Ditolak (${counts.ditolak})` },
            ] as Array<{ id: StatusFilter; label: string }>
          ).map((chip) => {
            const active = statusFilter === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => setStatusFilter(chip.id)}
                className={`rounded-lg border px-2.5 py-1.5 text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'border-teal-700 bg-teal-700 text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs sm:text-sm text-rose-800">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs sm:text-sm text-slate-500">
          Memuat arsip dokumen pengesahan...
        </div>
      ) : filteredDocs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center space-y-1.5">
          <QrCode className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-semibold text-slate-700">
            {docs.length === 0
              ? 'Belum ada dokumen pengesahan QR'
              : 'Tidak ada dokumen yang cocok dengan filter'}
          </p>
          <p className="text-xs text-slate-500">
            {docs.length === 0
              ? 'Ajukan pengesahan lewat tombol TTD QR di tab Semua Guru atau Per Guru.'
              : 'Coba ubah kata kunci pencarian atau pilih filter status lain.'}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredDocs.map((doc) => {
            const isExpired =
              doc.status === 'menunggu' &&
              new Date(doc.kadaluarsa_pada).getTime() < Date.now();
            const isActive = activeApprovalCode === doc.kode;

            const badgeMeta =
              doc.status === 'disahkan'
                ? {
                    label: 'SAH',
                    cls: 'border-emerald-200 bg-emerald-50 text-emerald-800',
                    Icon: ShieldCheck,
                  }
                : doc.status === 'ditolak'
                ? {
                    label: 'Ditolak',
                    cls: 'border-rose-200 bg-rose-50 text-rose-800',
                    Icon: XCircle,
                  }
                : {
                    label: isExpired ? 'Kedaluwarsa' : 'Menunggu',
                    cls: 'border-amber-200 bg-amber-50 text-amber-800',
                    Icon: Clock,
                  };
            const StatusIcon = badgeMeta.Icon;

            return (
              <div
                key={doc.kode}
                className={`rounded-2xl border bg-white p-3.5 sm:p-4 transition-colors ${
                  isActive ? 'border-emerald-400 ring-1 ring-emerald-200' : 'border-slate-200'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${badgeMeta.cls}`}
                      >
                        <StatusIcon className="w-3 h-3" />
                        {badgeMeta.label}
                      </span>
                      <span className="font-mono text-xs font-semibold text-slate-700">
                        {doc.kode}
                      </span>
                      {isActive && (
                        <span className="rounded-md bg-emerald-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                          QR Aktif
                        </span>
                      )}
                    </div>

                    <h3 className="text-sm sm:text-base font-bold text-slate-900">
                      {doc.judul}
                    </h3>

                    <p className="text-xs text-slate-600">
                      Periode: <strong>{formatShortDateIndo(doc.periode_mulai)}</strong> s.d.{' '}
                      <strong>{formatShortDateIndo(doc.periode_selesai)}</strong>
                      {doc.periode_label ? ` (${doc.periode_label})` : ''}
                      {' · '}
                      {doc.include_piket ? 'Termasuk Piket' : 'Tanpa Piket'}
                    </p>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 pt-0.5">
                      <span className="font-mono tabular-nums text-slate-700">
                        {doc.total_guru} guru · {doc.total_hadir}/{doc.total_jam_efektif} jam (
                        <strong className="text-teal-700">
                          {formatPersenIndo(doc.persentase)}
                        </strong>
                        )
                      </span>
                      <span>Diajukan: {formatWaktuSingkatIndo(doc.dibuat_pada)}</span>
                      {doc.disahkan_pada && (
                        <span className="text-emerald-700 font-medium">
                          Disahkan: {formatWaktuSingkatIndo(doc.disahkan_pada)}
                        </span>
                      )}
                      {doc.nama_kepala && <span>Kepala: {doc.nama_kepala}</span>}
                    </div>

                    {doc.catatan_kepala && (
                      <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-1.5 mt-1">
                        Catatan: <strong>{doc.catatan_kepala}</strong>
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap sm:flex-col items-stretch gap-1.5 shrink-0 sm:min-w-[152px]">
                    <a
                      href={buildVerifyUrl(doc.kode)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[36px]"
                    >
                      <ExternalLink className="w-3.5 h-3.5 text-teal-700" />
                      Lihat Laporan
                    </a>
                    <button
                      type="button"
                      onClick={() => handleCopyVerifyLink(doc.kode)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[36px]"
                    >
                      {copiedCode === doc.kode ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-slate-500" />
                      )}
                      {copiedCode === doc.kode ? 'Disalin' : 'Salin Link'}
                    </button>
                    {doc.status === 'disahkan' && (
                      <button
                        type="button"
                        disabled={attachingCode === doc.kode}
                        onClick={() => handleAttach(doc)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 min-h-[36px]"
                      >
                        <QrCode className="w-3.5 h-3.5" />
                        {isActive ? 'Terpasang' : attachingCode === doc.kode ? 'Membuat...' : 'Pasang QR'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
