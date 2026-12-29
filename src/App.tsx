import { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  ClipboardCheck,
  Database,
  FileText,
  History,
  KeyRound,
  LogIn,
  LogOut,
} from 'lucide-react';
import {
  BrowserRouter,
  Link,
  Navigate,
  NavLink,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { AdminLogsImportView } from './components/AdminLogsImportView.tsx';
import { AdminMasterView } from './components/AdminMasterView.tsx';
import { BeritaAcaraView } from './components/BeritaAcaraView.tsx';
import { ChangePasswordModal } from './components/ChangePasswordModal.tsx';
import { InputHarianView } from './components/InputHarianView.tsx';
import { LoginModal } from './components/LoginModal.tsx';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton.tsx';
import { RekapView } from './components/RekapView.tsx';
import { ToastProvider, useToast } from './components/ToastProvider.tsx';
import { VerifikasiDokumenView } from './components/VerifikasiDokumenView.tsx';
import { formatAccountIdentifier } from './lib/authUtils.ts';
import { KbmCacheProvider, useKbmCache } from './lib/KbmCacheContext.tsx';
import {
  checkNeedsAdminSetup,
  fetchCurrentUserProfile,
  fetchCurrentUserProfileDetailed,
  fetchSchoolProfile,
  signOutUser,
} from './lib/kbmSupabaseService.ts';
import { getTodayWib, isSupabaseConfigured, supabase } from './lib/supabase.ts';
import { DEFAULT_SCHOOL_PROFILE, type AuthUser, type SchoolProfile } from './types/kbm.ts';

function AppShell({ todayWib }: { todayWib: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { toastInfo, toastSuccess } = useToast();
  const { remembered, clearPrivateCaches } = useKbmCache();

  const [user, setUser] = useState<AuthUser | null>(null);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [changePwdOpen, setChangePwdOpen] = useState(false);
  const [schoolProfile, setSchoolProfile] = useState<SchoolProfile>(DEFAULT_SCHOOL_PROFILE);
  const [navLogoError, setNavLogoError] = useState(false);
  const [inputDirty, setInputDirty] = useState(false);
  const [pendingLeaveAction, setPendingLeaveAction] = useState<(() => void) | null>(null);

  useEffect(() => {
    setNavLogoError(false);
  }, [schoolProfile.logo_url]);

  useEffect(() => {
    const nama = schoolProfile.nama_sekolah.trim();
    document.title = nama
      ? `Laporan KBM — ${nama}`
      : 'Laporan KBM — Kehadiran Guru Per Jam Pelajaran';
  }, [schoolProfile.nama_sekolah]);

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setAuthReady(true);
      return;
    }

    let mounted = true;
    const init = async () => {
      try {
        const [profil, setupNeeded, sekolah] = await Promise.all([
          fetchCurrentUserProfile(),
          checkNeedsAdminSetup(),
          fetchSchoolProfile(),
        ]);
        if (!mounted) return;
        setUser(profil);
        setNeedsAdminSetup(setupNeeded);
        setSchoolProfile(sekolah);
      } finally {
        if (mounted) setAuthReady(true);
      }
    };
    init();

    let pendingTimer: number | null = null;
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'INITIAL_SESSION') return;
      if (pendingTimer !== null) {
        window.clearTimeout(pendingTimer);
        pendingTimer = null;
      }
      if (event === 'SIGNED_OUT') {
        if (mounted) {
          setUser(null);
          clearPrivateCaches();
        }
        return;
      }
      const sessionUser = session?.user;
      if (!sessionUser) return;
      // Defer async Supabase DB query outside onAuthStateChange callback to avoid auth-lock deadlocks in supabase-js v2
      pendingTimer = window.setTimeout(() => {
        pendingTimer = null;
        fetchCurrentUserProfileDetailed(sessionUser).then((res) => {
          if (!mounted) return;
          if (res.status === 'ok') {
            setUser(res.user);
          } else if (res.status === 'missing' || res.status === 'inactive') {
            setUser(null);
          }
          // On transient 'error', keep current user state instead of forcing logout
        });
      }, 0);
    });

    return () => {
      mounted = false;
      if (pendingTimer !== null) window.clearTimeout(pendingTimer);
      sub.subscription.unsubscribe();
    };
  }, [clearPrivateCaches]);

  const beritaTarget = useMemo(() => {
    const p = new URLSearchParams();
    p.set('tanggal', remembered.beritaTanggal);
    return `/berita-acara?${p.toString()}`;
  }, [remembered.beritaTanggal]);

  const inputTarget = useMemo(() => {
    const p = new URLSearchParams();
    p.set('tanggal', remembered.inputTanggal);
    return `/input-harian?${p.toString()}`;
  }, [remembered.inputTanggal]);

  const rekapTarget = useMemo(() => {
    const p = new URLSearchParams();
    p.set('mode', remembered.rekap.mode);
    p.set('dari', remembered.rekap.startDate);
    p.set('sampai', remembered.rekap.endDate);
    if (remembered.rekap.mode === 'single' && remembered.rekap.selectedGuruId > 0) {
      p.set('guru', String(remembered.rekap.selectedGuruId));
    }
    return `/rekap?${p.toString()}`;
  }, [remembered.rekap]);

  const masterTarget = useMemo(() => {
    const p = new URLSearchParams();
    p.set('tab', remembered.masterTab);
    return `/master?${p.toString()}`;
  }, [remembered.masterTab]);

  const logsTarget = useMemo(() => {
    const p = new URLSearchParams();
    p.set('tab', remembered.logsTab);
    return `/riwayat?${p.toString()}`;
  }, [remembered.logsTab]);

  useEffect(() => {
    if (location.pathname !== '/input-harian' && inputDirty) {
      setInputDirty(false);
    }
  }, [location.pathname, inputDirty]);

  const guardNavigation = (targetPath: string, action: () => void) => {
    if (
      location.pathname === '/input-harian' &&
      inputDirty &&
      targetPath !== '/input-harian'
    ) {
      setPendingLeaveAction(() => action);
      return;
    }
    action();
  };

  const performLogout = async () => {
    await signOutUser();
    setUser(null);
    setInputDirty(false);
    clearPrivateCaches();
    if (
      location.pathname.startsWith('/input-harian') ||
      location.pathname.startsWith('/master') ||
      location.pathname.startsWith('/riwayat')
    ) {
      navigate(beritaTarget, { replace: true });
    }
    toastInfo('Anda telah keluar dari sesi.');
  };

  const handleLogout = () => {
    if (location.pathname === '/input-harian' && inputDirty) {
      setPendingLeaveAction(() => () => {
        void performLogout();
      });
      return;
    }
    void performLogout();
  };

  const handleLoginSuccess = (loggedInUser: AuthUser) => {
    setUser(loggedInUser);
    setNeedsAdminSetup(false);
    navigate(inputTarget);
    toastSuccess(`Selamat datang, ${loggedInUser.nama}.`);
  };

  const navItems: Array<{
    id: string;
    path: string;
    to: string;
    label: string;
    shortLabel: string;
    icon: typeof FileText;
    visible: boolean;
  }> = [
    {
      id: 'berita',
      path: '/berita-acara',
      to: beritaTarget,
      label: 'Berita Acara',
      shortLabel: 'Berita',
      icon: FileText,
      visible: true,
    },
    {
      id: 'input',
      path: '/input-harian',
      to: inputTarget,
      label: 'Input Harian',
      shortLabel: 'Input',
      icon: ClipboardCheck,
      visible: !!user,
    },
    {
      id: 'rekap',
      path: '/rekap',
      to: rekapTarget,
      label: 'Rekap Guru',
      shortLabel: 'Rekap',
      icon: BarChart3,
      visible: true,
    },
    {
      id: 'master',
      path: '/master',
      to: masterTarget,
      label: 'Kelola Master',
      shortLabel: 'Master',
      icon: Database,
      visible: user?.peran === 'admin',
    },
    {
      id: 'logs',
      path: '/riwayat',
      to: logsTarget,
      label: 'Riwayat & Impor',
      shortLabel: 'Riwayat',
      icon: History,
      visible: user?.peran === 'admin',
    },
  ];

  const visibleNavItems = navItems.filter((n) => n.visible);
  const schoolSubTitle = schoolProfile.nama_sekolah.trim();

  if (!isSupabaseConfigured) {
    return (
      <div className="min-h-screen bg-slate-50 text-slate-900 flex items-center justify-center p-4">
        <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 space-y-4">
          <h1 className="text-xl font-bold text-slate-900">
            Konfigurasi Supabase Diperlukan
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            Aplikasi <strong>Laporan KBM</strong> kini terhubung langsung ke Supabase (Postgres, Auth, RLS, RPC, dan Edge Function WAHA). Atur variabel berikut di Secrets / Environment AI Studio:
          </p>
          <ul className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-xs text-slate-800">
            <li>VITE_SUPABASE_URL=&quot;https://PROJECT_ID.supabase.co&quot;</li>
            <li>VITE_SUPABASE_ANON_KEY=&quot;eyJ...&quot;</li>
            <li>VITE_WAHA_EDGE_FUNCTION=&quot;send-waha&quot;</li>
          </ul>
          <p className="text-xs text-slate-500 leading-relaxed">
            Jalankan file migrasi SQL <code>supabase/migrations/001_kbm_schema.sql</code> di Supabase SQL Editor untuk membuat seluruh tabel <code>kbm_*</code>, kebijakan RLS, dan fungsi RPC sebelum membuka aplikasi.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Desktop Top Bar */}
      <header className="hidden md:block sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-6 px-6 h-16">
          <Link
            to={beritaTarget}
            onClick={(e) => {
              if (location.pathname === '/input-harian' && inputDirty) {
                e.preventDefault();
                guardNavigation('/berita-acara', () => navigate(beritaTarget));
              }
            }}
            title={schoolSubTitle ? `Laporan KBM — ${schoolSubTitle}` : 'Laporan KBM'}
            className="flex items-center gap-2.5 shrink-0 max-w-[270px] min-w-0"
          >
            {schoolProfile.logo_url && !navLogoError && (
              <img
                src={schoolProfile.logo_url}
                alt={schoolSubTitle || 'Laporan KBM'}
                referrerPolicy="no-referrer"
                onError={() => setNavLogoError(true)}
                className="h-9 w-9 rounded-lg border border-slate-200 bg-white object-contain p-0.5 shrink-0"
              />
            )}
            <div className="min-w-0 leading-tight">
              <span className="block text-base lg:text-[17px] font-bold tracking-tight text-slate-900 whitespace-nowrap truncate">
                Laporan KBM
              </span>
              {schoolSubTitle && (
                <span className="block text-[11px] font-medium text-slate-500 whitespace-nowrap truncate mt-0.5">
                  {schoolSubTitle}
                </span>
              )}
            </div>
          </Link>

          <nav className="flex items-center gap-6 text-sm font-medium text-slate-600">
            {visibleNavItems.map((item) => {
              const isActive = location.pathname === item.path;
              return (
                <NavLink
                  key={item.id}
                  to={item.to}
                  onClick={(e) => {
                    if (
                      location.pathname === '/input-harian' &&
                      inputDirty &&
                      item.path !== '/input-harian'
                    ) {
                      e.preventDefault();
                      guardNavigation(item.path, () => navigate(item.to));
                    }
                  }}
                  className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                    isActive
                      ? 'border-teal-700 text-slate-900 font-semibold'
                      : 'border-transparent hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </NavLink>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {user ? (
              <>
                <button
                  type="button"
                  onClick={() => setChangePwdOpen(true)}
                  title="Ganti Kata Sandi"
                  aria-label="Ganti Kata Sandi"
                  className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 min-h-[40px] min-w-[40px]"
                >
                  <KeyRound className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 min-h-[40px]"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Keluar ({user.nama.split(' ')[0]})
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setLoginOpen(true)}
                className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 whitespace-nowrap shrink-0 min-h-[40px]"
              >
                <LogIn className="w-3.5 h-3.5" />
                {needsAdminSetup ? 'Aktivasi Admin' : 'Masuk'}
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile Top Bar */}
      <div className="md:hidden sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-md px-3 h-14 flex items-center justify-between gap-2">
        <Link
          to={beritaTarget}
          onClick={(e) => {
            if (location.pathname === '/input-harian' && inputDirty) {
              e.preventDefault();
              guardNavigation('/berita-acara', () => navigate(beritaTarget));
            }
          }}
          className="flex items-center gap-2 min-w-0"
        >
          {schoolProfile.logo_url && !navLogoError && (
            <img
              src={schoolProfile.logo_url}
              alt={schoolSubTitle || 'Laporan KBM'}
              referrerPolicy="no-referrer"
              onError={() => setNavLogoError(true)}
              className="h-7 w-7 rounded-md border border-slate-200 bg-white object-contain p-0.5 shrink-0"
            />
          )}
          <div className="min-w-0 leading-tight">
            <span className="block text-[13px] sm:text-base font-bold tracking-tight text-slate-900 whitespace-nowrap truncate">
              Laporan KBM
            </span>
            {schoolSubTitle && (
              <span className="block text-[10px] font-medium text-slate-500 whitespace-nowrap truncate">
                {schoolSubTitle}
              </span>
            )}
          </div>
        </Link>

        <div className="flex items-center gap-1.5 shrink-0">
          <PWAInstallButton compact />
          {user ? (
            <>
              <button
                type="button"
                onClick={() => setChangePwdOpen(true)}
                aria-label="Ganti Kata Sandi"
                className="inline-flex items-center justify-center rounded-xl border border-slate-200 px-2 py-1.5 text-slate-600 min-h-[36px] min-w-[36px]"
              >
                <KeyRound className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 min-h-[36px] whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                Keluar
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setLoginOpen(true)}
              className="inline-flex items-center gap-1 rounded-xl bg-teal-700 px-3 py-1.5 text-[11px] font-semibold text-white min-h-[36px] whitespace-nowrap"
            >
              <LogIn className="w-3.5 h-3.5" />
              {needsAdminSetup ? 'Aktivasi' : 'Masuk'}
            </button>
          )}
        </div>
      </div>

      <OfflineIndicator />

      {/* Main Content */}
      <main className="flex-1 mx-auto w-full max-w-6xl px-3 sm:px-6 py-4 sm:py-6 pb-24 md:pb-12">
        {!authReady ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Menyiapkan Laporan KBM...
          </div>
        ) : (
          <Routes>
            <Route path="/" element={<Navigate to={beritaTarget} replace />} />
            <Route
              path="/berita-acara"
              element={
                <BeritaAcaraView
                  initialDate={todayWib}
                  user={user}
                  schoolProfile={schoolProfile}
                />
              }
            />
            <Route
              path="/input-harian"
              element={
                user ? (
                  <InputHarianView
                    initialDate={todayWib}
                    user={user}
                    onDirtyChange={setInputDirty}
                    onOpenBeritaAcara={(tgl) => navigate(`/berita-acara?tanggal=${tgl}`)}
                  />
                ) : (
                  <Navigate to={beritaTarget} replace />
                )
              }
            />
            <Route
              path="/rekap"
              element={
                <RekapView
                  todayDate={todayWib}
                  schoolProfile={schoolProfile}
                  user={user}
                />
              }
            />
            <Route
              path="/verifikasi/:kode"
              element={
                <VerifikasiDokumenView mode="verify" schoolProfile={schoolProfile} />
              }
            />
            <Route
              path="/pengesahan/:kode"
              element={
                <VerifikasiDokumenView mode="approve" schoolProfile={schoolProfile} />
              }
            />
            <Route
              path="/master"
              element={
                user?.peran === 'admin' ? (
                  <AdminMasterView
                    todayDate={todayWib}
                    user={user}
                    schoolProfile={schoolProfile}
                    onSchoolProfileUpdated={setSchoolProfile}
                  />
                ) : (
                  <Navigate to={beritaTarget} replace />
                )
              }
            />
            <Route
              path="/riwayat"
              element={
                user?.peran === 'admin' ? (
                  <AdminLogsImportView />
                ) : (
                  <Navigate to={beritaTarget} replace />
                )
              }
            />
            <Route path="*" element={<Navigate to={beritaTarget} replace />} />
          </Routes>
        )}
      </main>

      {/* Quiet Desktop Footer */}
      <footer className="hidden md:block border-t border-slate-200 bg-white py-5">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 text-xs text-slate-500">
          <span>
            {schoolSubTitle
              ? `Laporan KBM · ${schoolSubTitle}`
              : 'Laporan KBM · Pencatatan Kehadiran Guru Per Jam Pelajaran'}
          </span>
          <div className="flex items-center gap-4">
            <PWAInstallButton />
            <span className="tabular-nums">WIB · {todayWib}</span>
          </div>
        </div>
      </footer>

      {/* Mobile Fixed Bottom Tab Bar */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur-md pb-safe">
        <div
          className="grid h-16 items-center"
          style={{ gridTemplateColumns: `repeat(${visibleNavItems.length}, minmax(0, 1fr))` }}
        >
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const active = location.pathname === item.path;
            return (
              <Link
                key={item.id}
                to={item.to}
                onClick={(e) => {
                  if (
                    location.pathname === '/input-harian' &&
                    inputDirty &&
                    item.path !== '/input-harian'
                  ) {
                    e.preventDefault();
                    guardNavigation(item.path, () => navigate(item.to));
                  }
                }}
                className={`flex flex-col items-center justify-center h-full min-h-[44px] transition-colors ${
                  active ? 'text-teal-700 font-semibold' : 'text-slate-500'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="mt-1 text-[10px] tracking-tight whitespace-nowrap">
                  {item.shortLabel}
                </span>
              </Link>
            );
          })}
        </div>
      </nav>

      {/* Unsaved Changes Confirmation Modal */}
      {pendingLeaveAction && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">
              Perubahan Belum Disimpan
            </h3>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              Ada isian absensi harian yang belum disimpan. Jika berpindah halaman sekarang, perubahan tersebut akan hilang.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingLeaveAction(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
              >
                Tetap di Sini
              </button>
              <button
                type="button"
                onClick={() => {
                  const action = pendingLeaveAction;
                  setPendingLeaveAction(null);
                  setInputDirty(false);
                  action();
                }}
                className="rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 min-h-[44px]"
              >
                Buang &amp; Pindah
              </button>
            </div>
          </div>
        </div>
      )}

      <LoginModal
        isOpen={loginOpen}
        needsAdminSetup={needsAdminSetup}
        onClose={() => setLoginOpen(false)}
        onSuccess={handleLoginSuccess}
      />

      {user && (
        <ChangePasswordModal
          isOpen={changePwdOpen}
          userLabel={`${user.nama} (${formatAccountIdentifier(user.email)})`}
          onClose={() => setChangePwdOpen(false)}
        />
      )}
    </div>
  );
}

export default function App() {
  const [todayWib] = useState(() => getTodayWib());
  return (
    <BrowserRouter>
      <ToastProvider>
        <KbmCacheProvider todayWib={todayWib}>
          <AppShell todayWib={todayWib} />
        </KbmCacheProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
