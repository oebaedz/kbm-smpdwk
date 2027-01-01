import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { formatPersenIndo, formatTanggalIndo } from '../lib/exportUtils.ts';
import { fetchVerifikasiDokumen, sahkanDokumenByToken } from '../lib/kbmSupabaseService.ts';
import { formatShortDateIndo } from '../lib/rekapUtils.ts';
import type { DokumenPengesahan, SchoolProfile } from '../types/kbm.ts';

interface VerifikasiDokumenViewProps {
  mode: 'verify' | 'approve';
  schoolProfile: SchoolProfile;
}

function formatWaktuIndo(iso: string | null): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  }).format(dt) + ' WIB';
}

export const VerifikasiDokumenView: React.FC<VerifikasiDokumenViewProps> = ({
  mode,
  schoolProfile,
}) => {
  const { kode = '' } = useParams<{ kode: string }>();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';

  const [doc, setDoc] = useState<DokumenPengesahan | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [catatan, setCatatan] = useState('');
  const [submitting, setSubmitting] = useState<'setujui' | 'tolak' | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    fetchVerifikasiDokumen(kode)
      .then((res) => {
        if (!active) return;
        setDoc(res);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Gagal memuat data dokumen.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [kode]);

  const handleDecision = async (aksi: 'setujui' | 'tolak') => {
    if (!doc || !token || submitting) return;
    setSubmitting(aksi);
    setError(null);
    setActionMessage(null);
    try {
      const updated = await sahkanDokumenByToken(doc.kode, token, aksi, catatan);
      setDoc(updated);
      setActionMessage(
        aksi === 'setujui'
          ? 'Dokumen berhasil disahkan. Kode QR pada rekap kini berstatus SAH.'
          : 'Dokumen telah ditolak dan tercatat.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses pengesahan.');
    } finally {
      setSubmitting(null);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
        Memeriksa keaslian dokumen <strong>{kode}</strong>...
      </div>
    );
  }

  if (!doc) {
    return (
      <div className="mx-auto max-w-xl rounded-2xl border border-rose-200 bg-white p-6 sm:p-8 text-center space-y-3">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-700">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h1 className="text-lg font-bold text-slate-900">Dokumen Tidak Ditemukan</h1>
        <p className="text-sm text-slate-600">
          {error || `Kode pengesahan "${kode}" tidak terdaftar di sistem sekolah.`}
        </p>
        <div className="pt-2">
          <Link
            to="/berita-acara"
            className="inline-flex items-center rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
          >
            Kembali ke Berita Acara
          </Link>
        </div>
      </div>
    );
  }

  const isExpired =
    doc.status === 'menunggu' && new Date(doc.kadaluarsa_pada).getTime() < Date.now();
  const canApprove = mode === 'approve' && token.length >= 20 && doc.status === 'menunggu' && !isExpired;

  const statusMeta =
    doc.status === 'disahkan'
      ? {
          icon: ShieldCheck,
          label: 'DOKUMEN SAH & TERVERIFIKASI',
          desc: 'Telah disahkan secara elektronik oleh Kepala Sekolah.',
          box: 'border-emerald-200 bg-emerald-50 text-emerald-900',
          iconCls: 'bg-emerald-600 text-white',
        }
      : doc.status === 'ditolak'
      ? {
          icon: XCircle,
          label: 'DOKUMEN DITOLAK',
          desc: 'Pengesahan ditolak oleh Kepala Sekolah.',
          box: 'border-rose-200 bg-rose-50 text-rose-900',
          iconCls: 'bg-rose-600 text-white',
        }
      : {
          icon: Clock,
          label: isExpired ? 'TAUTAN KEDALUWARSA' : 'MENUNGGU PENGESAHAN',
          desc: isExpired
            ? 'Batas waktu pengesahan telah berakhir. Silakan ajukan ulang.'
            : 'Menunggu persetujuan elektronik dari Kepala Sekolah.',
          box: 'border-amber-200 bg-amber-50 text-amber-900',
          iconCls: 'bg-amber-600 text-white',
        };
  const StatusIcon = statusMeta.icon;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className={`rounded-2xl border p-4 sm:p-5 flex items-start gap-3.5 ${statusMeta.box}`}>
        <div className={`h-11 w-11 rounded-2xl flex items-center justify-center shrink-0 ${statusMeta.iconCls}`}>
          <StatusIcon className="w-6 h-6" />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-mono font-bold tracking-wide opacity-80">{doc.kode}</p>
          <h1 className="text-base sm:text-xl font-bold leading-snug">{statusMeta.label}</h1>
          <p className="text-xs sm:text-sm opacity-90 mt-0.5">{statusMeta.desc}</p>
        </div>
      </div>

      {actionMessage && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs sm:text-sm text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{actionMessage}</span>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs sm:text-sm text-rose-800">
          {error}
        </div>
      )}

      {/* Detail Dokumen */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-100 bg-slate-50/70 px-4 sm:px-5 py-3.5">
          {schoolProfile.nama_sekolah.trim() && (
            <p className="text-[11px] font-semibold uppercase tracking-wider text-teal-700">
              {schoolProfile.nama_sekolah.trim()}
            </p>
          )}
          <h2 className="text-sm sm:text-base font-bold text-slate-900 mt-0.5">
            {doc.judul}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Periode: {formatShortDateIndo(doc.periode_mulai)} s.d. {formatShortDateIndo(doc.periode_selesai)}
            {doc.periode_label ? ` (${doc.periode_label})` : ''}
            {' · '}
            {doc.include_piket ? 'Termasuk Jam Piket' : 'Tanpa Jam Piket'}
          </p>
        </div>

        <div className="p-4 sm:p-5 grid grid-cols-2 sm:grid-cols-4 gap-3 border-b border-slate-100">
          <div>
            <div className="text-[11px] text-slate-500">Jumlah Guru</div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
              {doc.total_guru}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">Total Jam Hadir</div>
            <div className="text-lg font-bold font-mono tabular-nums text-emerald-700">
              {doc.total_hadir}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">Total Jam Efektif</div>
            <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
              {doc.total_jam_efektif}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">Persentase Hadir</div>
            <div className="text-lg font-bold font-mono tabular-nums text-teal-700">
              {formatPersenIndo(Number(doc.persentase || 0))}
            </div>
          </div>
        </div>

        <div className="p-4 sm:p-5 space-y-2 text-xs text-slate-600 border-b border-slate-100">
          <div className="flex flex-wrap justify-between gap-2">
            <span>Diajukan oleh</span>
            <strong className="text-slate-900">{doc.dibuat_oleh_nama || 'Admin'}</strong>
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <span>Waktu pengajuan</span>
            <strong className="text-slate-900">{formatWaktuIndo(doc.dibuat_pada)}</strong>
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <span>Kepala Sekolah</span>
            <strong className="text-slate-900">
              {doc.nama_kepala || schoolProfile.kepala_sekolah || 'Kepala Sekolah'}
            </strong>
          </div>
          {doc.disahkan_pada && (
            <div className="flex flex-wrap justify-between gap-2">
              <span>Waktu pengesahan</span>
              <strong className="text-slate-900">{formatWaktuIndo(doc.disahkan_pada)}</strong>
            </div>
          )}
          {doc.catatan_kepala && (
            <div className="pt-1 text-slate-700">
              Catatan Kepala Sekolah: <strong>{doc.catatan_kepala}</strong>
            </div>
          )}
          <div className="pt-1 text-[11px] text-slate-400">
            Tanggal laporan:{' '}
            <span className="whitespace-nowrap">{formatTanggalIndo(doc.periode_selesai)}</span>
          </div>
        </div>

        {/* Form Pengesahan Kepala Sekolah (hanya pada /pengesahan/:kode?token=...) */}
        {canApprove && (
          <div className="p-4 sm:p-5 bg-teal-50/40 space-y-3 border-b border-slate-100">
            <div>
              <label className="block text-xs font-semibold text-slate-800 mb-1">
                Catatan Pengesahan (opsional)
              </label>
              <input
                type="text"
                value={catatan}
                onChange={(e) => setCatatan(e.target.value)}
                maxLength={300}
                placeholder="Mis. Disetujui untuk arsip laporan bulanan"
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm min-h-[42px]"
              />
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                disabled={submitting !== null}
                onClick={() => handleDecision('setujui')}
                className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 min-h-[44px]"
              >
                <ShieldCheck className="w-4 h-4" />
                {submitting === 'setujui' ? 'Mengesahkan...' : 'Setujui & Sahkan Dokumen'}
              </button>
              <button
                type="button"
                disabled={submitting !== null}
                onClick={() => handleDecision('tolak')}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-rose-200 bg-white px-4 py-2.5 text-xs sm:text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50 min-h-[44px]"
              >
                <XCircle className="w-4 h-4" />
                {submitting === 'tolak' ? 'Memproses...' : 'Tolak'}
              </button>
            </div>
          </div>
        )}

        {mode === 'approve' && !token && doc.status === 'menunggu' && (
          <div className="p-4 bg-amber-50 text-xs text-amber-900 border-b border-amber-100">
            Tautan ini tidak menyertakan token pengesahan. Gunakan tautan lengkap yang dikirim ke WhatsApp Kepala Sekolah.
          </div>
        )}

        {/* Snapshot Tabel Ringkasan */}
        {Array.isArray(doc.ringkasan) && doc.ringkasan.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-600">
                  <th className="py-2 px-3">Kode</th>
                  <th className="py-2 px-3">Nama Guru</th>
                  <th className="py-2 px-2 text-right">Efektif</th>
                  <th className="py-2 px-2 text-right">H</th>
                  <th className="py-2 px-2 text-right">I</th>
                  <th className="py-2 px-2 text-right">S</th>
                  <th className="py-2 px-2 text-right">A</th>
                  <th className="py-2 px-2 text-right">C</th>
                  <th className="py-2 px-3 text-right">Persen</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {doc.ringkasan.map((row) => (
                  <tr key={`${row.kode}-${row.nama}`}>
                    <td className="py-1.5 px-3 font-mono text-slate-500">{row.kode}</td>
                    <td className="py-1.5 px-3 font-medium text-slate-900">{row.nama}</td>
                    <td className="py-1.5 px-2 text-right font-mono tabular-nums">{row.jam_efektif}</td>
                    <td className="py-1.5 px-2 text-right font-mono tabular-nums text-emerald-700">{row.hadir}</td>
                    <td className="py-1.5 px-2 text-right font-mono tabular-nums text-sky-700">{row.izin}</td>
                    <td className="py-1.5 px-2 text-right font-mono tabular-nums text-amber-700">{row.sakit}</td>
                    <td className="py-1.5 px-2 text-right font-mono tabular-nums text-rose-700">{row.alpha}</td>
                    <td className="py-1.5 px-2 text-right font-mono tabular-nums text-indigo-700">{row.cuti}</td>
                    <td className="py-1.5 px-3 text-right font-mono font-semibold tabular-nums text-teal-700">
                      {row.jam_efektif > 0 ? formatPersenIndo(Number(row.persentase || 0)) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="text-center">
        <Link
          to="/berita-acara"
          className="text-xs font-medium text-teal-700 hover:text-teal-900 underline"
        >
          Buka Sistem Laporan KBM
        </Link>
      </div>
    </div>
  );
};
