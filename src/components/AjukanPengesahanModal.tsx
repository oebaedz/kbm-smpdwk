import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  ExternalLink,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { formatPersenIndo } from '../lib/exportUtils.ts';
import {
  ajukanPengesahanDokumen,
  fetchVerifikasiDokumen,
  sendWahaTextMessage,
} from '../lib/kbmSupabaseService.ts';
import {
  formatShortDateIndo,
  generateApprovalCode,
  generateApprovalToken,
  loadKepalaWaNumber,
  normalizeWaPhone,
  saveKepalaWaNumber,
  type RekapDisplaySummary,
} from '../lib/rekapUtils.ts';
import type { DokumenPengesahan, SchoolProfile } from '../types/kbm.ts';
import { useToast } from './ToastProvider.tsx';

export interface ActiveQrApproval {
  code: string;
  qrDataUrl: string;
  status: 'menunggu' | 'disahkan' | 'ditolak';
  verifyUrl: string;
  approvedAt?: string | null;
}

interface AjukanPengesahanModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  startDate: string;
  endDate: string;
  periodLabel: string;
  includePiket: boolean;
  summaries: RekapDisplaySummary[];
  schoolProfile?: SchoolProfile;
  activeApproval: ActiveQrApproval | null;
  onApprovalUpdated: (approval: ActiveQrApproval | null) => void;
}

export const AjukanPengesahanModal: React.FC<AjukanPengesahanModalProps> = ({
  open,
  onClose,
  title,
  startDate,
  endDate,
  periodLabel,
  includePiket,
  summaries,
  schoolProfile,
  activeApproval,
  onApprovalUpdated,
}) => {
  const { toastSuccess, toastError, toastInfo } = useToast();
  const [waNumber, setWaNumber] = useState(() => loadKepalaWaNumber());
  const [lookupCode, setLookupCode] = useState('');
  const [approvalLink, setApprovalLink] = useState('');
  const [currentDoc, setCurrentDoc] = useState<DokumenPengesahan | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [wahaNote, setWahaNote] = useState<string | null>(null);
  const submittingRef = useRef(false);

  useEffect(() => {
    if (open && activeApproval?.code && !lookupCode) {
      setLookupCode(activeApproval.code);
    }
  }, [open, activeApproval, lookupCode]);

  if (!open) return null;

  const totals = summaries.reduce(
    (acc, s) => {
      acc.hadir += s.hadir_eff;
      acc.efektif += s.jam_efektif;
      return acc;
    },
    { hadir: 0, efektif: 0 }
  );
  const overallPct = totals.efektif > 0 ? (totals.hadir / totals.efektif) * 100 : 0;

  const buildVerifyUrl = (code: string) =>
    `${window.location.origin}/verifikasi/${encodeURIComponent(code)}`;

  const syncApprovalState = async (doc: DokumenPengesahan) => {
    setCurrentDoc(doc);
    const verifyUrl = buildVerifyUrl(doc.kode);
    if (doc.status === 'disahkan') {
      const qrDataUrl = await QRCode.toDataURL(verifyUrl, {
        width: 280,
        margin: 1,
        errorCorrectionLevel: 'M',
      });
      onApprovalUpdated({
        code: doc.kode,
        qrDataUrl,
        status: doc.status,
        verifyUrl,
        approvedAt: doc.disahkan_pada,
      });
    } else {
      onApprovalUpdated(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || submitting || summaries.length === 0) return;

    const normalizedPhone = normalizeWaPhone(waNumber);
    if (normalizedPhone && normalizedPhone.length < 10) {
      toastError('Nomor WhatsApp Kepala Sekolah tidak valid (contoh: 081234567890).');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setWahaNote(null);
    try {
      const code = generateApprovalCode(endDate);
      const token = generateApprovalToken();
      const approveUrl = `${window.location.origin}/pengesahan/${encodeURIComponent(
        code
      )}?token=${encodeURIComponent(token)}`;
      const verifyUrl = buildVerifyUrl(code);

      const ringkasan = summaries.map((s) => ({
        kode: s.guru_kode,
        nama: s.guru_nama,
        jam_efektif: s.jam_efektif,
        hadir: s.hadir_eff,
        izin: s.izin_eff,
        sakit: s.sakit_eff,
        alpha: s.alpha_eff,
        cuti: s.cuti_eff,
        piket_hadir: s.piket_hadir,
        piket_total: s.piket_total,
        persentase: Number(s.persentase_eff.toFixed(1)),
      }));

      await ajukanPengesahanDokumen({
        kode: code,
        token,
        judul: title,
        periode_mulai: startDate,
        periode_selesai: endDate,
        periode_label: periodLabel,
        include_piket: includePiket,
        total_guru: summaries.length,
        total_hadir: totals.hadir,
        total_jam_efektif: totals.efektif,
        persentase: overallPct,
        ringkasan,
        nomor_hp_kepala: normalizedPhone,
        nama_kepala: schoolProfile?.kepala_sekolah?.trim() || '',
      });

      if (normalizedPhone) saveKepalaWaNumber(normalizedPhone);
      setApprovalLink(approveUrl);
      setLookupCode(code);
      setCurrentDoc({
        kode: code,
        jenis: 'rekap_guru',
        judul: title,
        periode_mulai: startDate,
        periode_selesai: endDate,
        periode_label: periodLabel,
        include_piket: includePiket,
        total_guru: summaries.length,
        total_hadir: totals.hadir,
        total_jam_efektif: totals.efektif,
        persentase: overallPct,
        ringkasan,
        status: 'menunggu',
        nama_kepala: schoolProfile?.kepala_sekolah?.trim() || '',
        dibuat_oleh_nama: 'Anda',
        dibuat_pada: new Date().toISOString(),
        disahkan_pada: null,
        catatan_kepala: '',
        kadaluarsa_pada: new Date(Date.now() + 7 * 86400_000).toISOString(),
      });

      // Coba kirim via WAHA bila nomor WA diisi
      if (normalizedPhone) {
        const schoolName = schoolProfile?.nama_sekolah?.trim() || 'Laporan KBM';
        const message = [
          `*PERMOHONAN PENGESAHAN REKAP KBM*`,
          `${schoolName}`,
          ``,
          `Judul: ${title}`,
          `Periode: ${formatShortDateIndo(startDate)} s.d. ${formatShortDateIndo(endDate)} (${periodLabel})`,
          `Kehadiran: *${formatPersenIndo(overallPct)}* (${totals.hadir}/${totals.efektif} jam efektif)`,
          `Kode Dokumen: *${code}*`,
          ``,
          `Silakan buka tautan berikut untuk meninjau & mengesahkan dokumen:`,
          approveUrl,
          ``,
          `Verifikasi publik setelah disahkan:`,
          verifyUrl,
        ].join('\n');

        try {
          await sendWahaTextMessage({
            chatId: `${normalizedPhone}@c.us`,
            message,
          });
          setWahaNote('Pesan WhatsApp berhasil dikirim ke Kepala Sekolah via WAHA.');
          toastSuccess(`Pengajuan ${code} dikirim ke WhatsApp Kepala Sekolah.`);
        } catch (wahaErr) {
          const msg = wahaErr instanceof Error ? wahaErr.message : 'WAHA belum mendukung pesan teks.';
          setWahaNote(
            `Dokumen tersimpan (${code}), tetapi pengiriman WAHA gagal (${msg}). Silakan salin tautan di bawah lalu kirim manual ke Kepala Sekolah.`
          );
          toastInfo(`Dokumen ${code} dibuat — salin tautan untuk kirim manual.`);
        }
      } else {
        setWahaNote(
          `Dokumen tersimpan (${code}). Salin tautan persetujuan di bawah dan kirim ke Kepala Sekolah.`
        );
        toastSuccess(`Kode pengesahan ${code} berhasil dibuat.`);
      }
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Gagal mengajukan pengesahan.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleCheckStatus = async () => {
    const clean = lookupCode.trim().toUpperCase();
    if (!clean) return;
    setChecking(true);
    try {
      const doc = await fetchVerifikasiDokumen(clean);
      if (!doc) {
        toastError(`Kode "${clean}" tidak ditemukan.`);
        return;
      }
      await syncApprovalState(doc);
      if (doc.status === 'disahkan') {
        toastSuccess(`Dokumen ${doc.kode} sudah SAH! QR otomatis dipasang di PDF & JPG.`);
      } else if (doc.status === 'ditolak') {
        toastInfo(`Dokumen ${doc.kode} ditolak Kepala Sekolah.`);
      } else {
        toastInfo(`Dokumen ${doc.kode} masih menunggu pengesahan.`);
      }
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Gagal memeriksa status dokumen.');
    } finally {
      setChecking(false);
    }
  };

  const handleCopyLink = async () => {
    if (!approvalLink) return;
    try {
      await navigator.clipboard.writeText(approvalLink);
      setCopiedLink(true);
      toastSuccess('Tautan pengesahan disalin.');
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      toastError('Gagal menyalin tautan.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-[1px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pengesahan-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 sm:px-5 py-3.5">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-teal-50 text-teal-700 shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="pengesahan-modal-title"
                className="text-sm sm:text-base font-bold text-slate-900 truncate"
              >
                TTD QR &amp; Pengesahan Kepala Sekolah
              </h2>
              <p className="text-[11px] text-slate-500">
                Kirim tautan persetujuan via WAHA agar QR SAH muncul di PDF &amp; JPG.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal pengesahan"
            className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 min-h-[36px] min-w-[36px] inline-flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
          {/* Status QR aktif jika sudah disahkan */}
          {activeApproval?.status === 'disahkan' && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 flex items-center gap-3">
              <img
                src={activeApproval.qrDataUrl}
                alt={`QR ${activeApproval.code}`}
                className="h-16 w-16 rounded-lg border border-emerald-200 bg-white p-1 shrink-0"
              />
              <div className="min-w-0 flex-1 text-xs">
                <div className="font-bold text-emerald-900">
                  QR Aktif: {activeApproval.code}
                </div>
                <p className="text-emerald-800 mt-0.5">
                  Status SAH. Unduhan PDF &amp; JPG akan otomatis menyematkan QR ini.
                </p>
                <div className="mt-1.5 flex items-center gap-2">
                  <a
                    href={activeApproval.verifyUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-teal-800 underline"
                  >
                    Lihat Halaman Verifikasi <ExternalLink className="w-3 h-3" />
                  </a>
                  <button
                    type="button"
                    onClick={() => onApprovalUpdated(null)}
                    className="text-rose-700 font-medium hover:underline"
                  >
                    Lepas QR
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Form ajukan baru */}
          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs text-slate-600 space-y-1">
              <div className="font-semibold text-slate-900">{title}</div>
              <div>
                {formatShortDateIndo(startDate)} – {formatShortDateIndo(endDate)} ({periodLabel})
              </div>
              <div className="font-mono tabular-nums text-slate-700">
                {summaries.length} guru · {totals.hadir}/{totals.efektif} jam efektif (
                <strong>{formatPersenIndo(overallPct)}</strong>)
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                No. WhatsApp Kepala Sekolah (opsional jika ingin salin link manual)
              </label>
              <input
                type="tel"
                value={waNumber}
                onChange={(e) => setWaNumber(e.target.value)}
                placeholder="Contoh: 081234567890"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[42px]"
              />
            </div>

            <button
              type="submit"
              disabled={submitting || summaries.length === 0}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 disabled:cursor-not-allowed min-h-[44px]"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
              {submitting ? 'Memproses...' : 'Ajukan Pengesahan & Kirim WAHA'}
            </button>
          </form>

          {wahaNote && (
            <div className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900 space-y-2">
              <p>{wahaNote}</p>
              {approvalLink && (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={approvalLink}
                    className="flex-1 min-w-0 rounded-lg border border-sky-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-700"
                  />
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="inline-flex items-center gap-1 rounded-lg bg-sky-700 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-800 shrink-0"
                  >
                    {copiedLink ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedLink ? 'Disalin' : 'Salin'}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Cek / Pasang Kode Pengesahan */}
          <div className="pt-3 border-t border-slate-100 space-y-2">
            <label className="block text-xs font-semibold text-slate-700">
              Cek Status / Pasang QR dari Kode Dokumen
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={lookupCode}
                onChange={(e) => setLookupCode(e.target.value.toUpperCase())}
                placeholder="Mis. KBM-202612-AB12CD"
                className="flex-1 min-w-0 rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs uppercase min-h-[40px]"
              />
              <button
                type="button"
                disabled={checking || !lookupCode.trim()}
                onClick={handleCheckStatus}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 min-h-[40px] shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
                Cek Status
              </button>
            </div>
            {currentDoc && (
              <p className="text-[11px] text-slate-500">
                Status terakhir <strong>{currentDoc.kode}</strong>:{' '}
                <strong className="uppercase text-slate-800">{currentDoc.status}</strong>
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
