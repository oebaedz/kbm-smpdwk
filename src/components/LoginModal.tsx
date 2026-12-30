import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, ShieldCheck, X } from 'lucide-react';
import {
  claimFirstAdminForSignedInUser,
  signInWithEmailPassword,
  signUpAndClaimFirstAdmin,
} from '../lib/kbmSupabaseService.ts';
import type { AuthUser } from '../types/kbm.ts';

interface LoginModalProps {
  isOpen: boolean;
  needsAdminSetup: boolean;
  onClose: () => void;
  onSuccess: (user: AuthUser) => void;
}

export const LoginModal: React.FC<LoginModalProps> = ({
  isOpen,
  needsAdminSetup,
  onClose,
  onSuccess,
}) => {
  const [email, setEmail] = useState('');
  const [nama, setNama] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [claimStep, setClaimStep] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setError(null);
      setClaimStep(false);
      setLoading(false);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      if (claimStep) {
        if (!nama.trim()) {
          setError('Nama lengkap Admin wajib diisi.');
          setLoading(false);
          return;
        }
        const user = await claimFirstAdminForSignedInUser(nama);
        onSuccess(user);
        onClose();
        return;
      }

      if (needsAdminSetup) {
        if (password !== confirmPassword) {
          setError('Konfirmasi kata sandi tidak cocok.');
          setLoading(false);
          return;
        }
        const user = await signUpAndClaimFirstAdmin(email.trim(), nama, password);
        setPassword('');
        setConfirmPassword('');
        onSuccess(user);
        onClose();
        return;
      }

      const res = await signInWithEmailPassword(email.trim(), password);
      if (res.needsClaimAdmin) {
        setClaimStep(true);
        setLoading(false);
        return;
      }
      if (res.user) {
        setPassword('');
        onSuccess(res.user);
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal masuk ke sistem.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4">
      <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700 border border-teal-200">
              {needsAdminSetup || claimStep ? (
                <ShieldCheck className="w-4 h-4 sm:w-5 sm:h-5" />
              ) : (
                <Lock className="w-4 h-4 sm:w-5 sm:h-5" />
              )}
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-semibold text-slate-900">
                {claimStep
                  ? 'Lengkapi Profil Admin Pertama'
                  : needsAdminSetup
                  ? 'Aktivasi Admin Pertama'
                  : 'Masuk Petugas & Admin'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {claimStep
                  ? 'Akun berhasil masuk. Daftarkan sebagai Administrator pertama.'
                  : needsAdminSetup
                  ? 'Buat akun Administrator utama (boleh memakai email asli atau username).'
                  : 'Masuk memakai username (atau email Admin lama) dan kata sandi.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-700 rounded-lg min-h-[40px] min-w-[40px] flex items-center justify-center"
            aria-label="Tutup dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {(needsAdminSetup || claimStep) && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Nama Lengkap Admin
              </label>
              <input
                type="text"
                required
                value={nama}
                onChange={(e) => setNama(e.target.value)}
                placeholder="Contoh: Kepala Kurikulum / Operator"
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 min-h-[44px]"
              />
            </div>
          )}

          {!claimStep && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  {needsAdminSetup ? 'Username atau Email Admin' : 'Username'}
                </label>
                <input
                  type="text"
                  required
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={needsAdminSetup ? 'admin atau nama@sekolah.sch.id' : 'Contoh: piket01 atau g01'}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 min-h-[44px]"
                />
                {!needsAdminSetup && (
                  <p className="mt-1 text-[11px] text-slate-500">
                    Akun lama tetap bisa masuk menggunakan email lengkap.
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Kata Sandi
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={needsAdminSetup ? 6 : 1}
                    autoComplete={needsAdminSetup ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={needsAdminSetup ? 'Minimal 6 karakter' : 'Masukkan kata sandi'}
                    className="w-full rounded-xl border border-slate-300 bg-white pl-3.5 pr-11 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 min-h-[44px]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                    title={showPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {!needsAdminSetup && (
                  <p className="mt-1.5 text-[11px] text-slate-500">
                    Lupa kata sandi? Hubungi Admin untuk mereset kata sandi akun Anda.
                  </p>
                )}
              </div>
            </>
          )}

          {needsAdminSetup && !claimStep && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Ulangi Kata Sandi
              </label>
              <input
                type={showPassword ? 'text' : 'password'}
                required
                minLength={6}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Ketik ulang kata sandi"
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 min-h-[44px]"
              />
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-50 min-h-[44px]"
            >
              <KeyRound className="w-4 h-4" />
              {loading
                ? 'Memproses...'
                : claimStep
                ? 'Simpan Profil Admin'
                : needsAdminSetup
                ? 'Aktifkan Admin'
                : 'Masuk'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
