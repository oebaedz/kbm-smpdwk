import {
  ADMIN_USERS_EDGE_FUNCTION,
  supabase,
  WAHA_EDGE_FUNCTION,
} from './supabase.ts';
import { resolveLoginEmail, validateLoginIdentifier } from './authUtils.ts';
import {
  DEFAULT_SCHOOL_PROFILE,
  type AuthUser,
  type BeritaAcaraResponse,
  type CutiPengalihanRow,
  type DailyLoadResponse,
  type DokumenPengesahan,
  type DokumenPengesahanRingkasanItem,
  type Guru,
  type JadwalRow,
  type JadwalSettingsDb,
  type JamMusimanRow,
  type JamPelajaranRow,
  type KalenderAbsensiDay,
  type Kelas,
  type LiburRow,
  type LogEntry,
  type PiketRow,
  type RekapGuruSummary,
  type RekapHolidayDataResponse,
  type RekapRawRow,
  type SchoolProfile,
  type SlotP2atqRow,
  type WahaGroup,
  type WahaSettings,
} from '../types/kbm.ts';
import {
  DEFAULT_JAM_LIST,
  getJamMusimanStoragePath,
  loadJadwalPrintMeta,
  saveJadwalPrintMeta,
} from './jadwalMatrixUtils.ts';

function unwrapError(err: unknown, fallback: string): never {
  if (err && typeof err === 'object' && 'message' in err) {
    throw new Error(String((err as { message: string }).message) || fallback);
  }
  throw new Error(fallback);
}

// ========================
// AUTH & PROFIL
// ========================
export async function checkNeedsAdminSetup(): Promise<boolean> {
  const { data, error } = await supabase.rpc('kbm_needs_admin_setup');
  if (error) return false;
  return Boolean(data);
}

export type ProfileLookupResult =
  | { status: 'ok'; user: AuthUser }
  | { status: 'unauthenticated' }
  | { status: 'missing' }
  | { status: 'inactive' }
  | { status: 'error'; message: string };

export async function fetchCurrentUserProfileDetailed(knownUser?: {
  id: string;
  email?: string | null;
}): Promise<ProfileLookupResult> {
  let authUser = knownUser ?? null;
  if (!authUser) {
    const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
    if (sessionErr) {
      return { status: 'error', message: sessionErr.message || 'Gagal membaca sesi login.' };
    }
    authUser = sessionData.session?.user ?? null;
  }
  if (!authUser) return { status: 'unauthenticated' };

  const { data, error } = await supabase
    .from('kbm_profil')
    .select('pengguna_id, email, nama, peran, guru_id, aktif')
    .eq('pengguna_id', authUser.id)
    .maybeSingle();

  if (error) {
    return {
      status: 'error',
      message: error.message || 'Gagal membaca profil pengguna dari database.',
    };
  }
  if (!data) {
    return { status: 'missing' };
  }
  if (!data.aktif) {
    return { status: 'inactive' };
  }

  return {
    status: 'ok',
    user: {
      id: data.pengguna_id as string,
      email: (data.email as string) || authUser.email || '',
      nama: data.nama as string,
      peran: data.peran as 'admin' | 'petugas',
      guru_id: (data.guru_id as number | null) ?? null,
      aktif: Boolean(data.aktif),
    },
  };
}

export async function fetchCurrentUserProfile(knownUser?: {
  id: string;
  email?: string | null;
}): Promise<AuthUser | null> {
  const res = await fetchCurrentUserProfileDetailed(knownUser);
  return res.status === 'ok' ? res.user : null;
}

export async function signInWithEmailPassword(
  identifier: string,
  password: string
): Promise<{ user: AuthUser | null; needsClaimAdmin: boolean; authEmail: string }> {
  const cleanedIdentifier = identifier.trim();
  const idErr = validateLoginIdentifier(cleanedIdentifier);
  if (idErr) throw new Error(idErr);
  const email = resolveLoginEmail(cleanedIdentifier);

  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });
  if (error) {
    const rawMsg = (error.message || '').toLowerCase();
    if (rawMsg.includes('invalid login credentials')) {
      if (!cleanedIdentifier.includes('@')) {
        throw new Error(
          `Username atau kata sandi salah (mencoba "${email}"). Pastikan username tanpa spasi/domain, periksa huruf besar-kecil kata sandi, dan pastikan konfigurasi domain akun (AUTH_USERNAME_DOMAIN & VITE_AUTH_USERNAME_DOMAIN) sama.`
        );
      }
      throw new Error(
        'Email atau kata sandi salah. Periksa kembali penulisan email serta huruf besar-kecil kata sandi.'
      );
    }
    if (rawMsg.includes('email not confirmed')) {
      throw new Error(
        'Email akun ini belum dikonfirmasi di Supabase Auth. Minta Admin mereset kata sandi akun tersebut atau mengonfirmasinya di dashboard Supabase.'
      );
    }
    unwrapError(error, 'Username/email atau kata sandi salah.');
  }

  const lookup = await fetchCurrentUserProfileDetailed(data.user ?? undefined);
  if (lookup.status === 'ok') {
    return { user: lookup.user, needsClaimAdmin: false, authEmail: lookup.user.email };
  }
  if (lookup.status === 'inactive') {
    await supabase.auth.signOut();
    throw new Error('Akun Anda sedang dinonaktifkan oleh Admin.');
  }
  if (lookup.status === 'error') {
    throw new Error(`Gagal memuat profil akun: ${lookup.message}`);
  }

  const canClaim = await checkNeedsAdminSetup();
  if (canClaim) {
    return {
      user: null,
      needsClaimAdmin: true,
      authEmail: data.user?.email || email,
    };
  }

  await supabase.auth.signOut();
  throw new Error('Akun Anda belum terdaftar di profil pengguna (kbm_profil). Hubungi Admin.');
}

export async function signUpAndClaimFirstAdmin(
  identifier: string,
  nama: string,
  password: string
): Promise<AuthUser> {
  const cleanedIdentifier = identifier.trim();
  const idErr = validateLoginIdentifier(cleanedIdentifier);
  if (idErr) throw new Error(idErr);
  const email = resolveLoginEmail(cleanedIdentifier);

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
  });
  if (error) unwrapError(error, 'Gagal membuat akun Admin.');

  if (!data.session) {
    throw new Error(
      'Akun auth dibuat, silakan konfirmasi email Anda lalu masuk untuk menyelesaikan klaim Admin.'
    );
  }

  const { error: claimErr } = await supabase.rpc('kbm_claim_first_admin', {
    p_nama: nama.trim(),
  });
  if (claimErr) unwrapError(claimErr, 'Gagal mengklaim peran Admin pertama.');

  const profil = await fetchCurrentUserProfile(data.user ?? undefined);
  if (!profil) {
    throw new Error('Gagal memuat profil Admin yang baru dibuat.');
  }
  return profil;
}

export async function claimFirstAdminForSignedInUser(nama: string): Promise<AuthUser> {
  const { error } = await supabase.rpc('kbm_claim_first_admin', {
    p_nama: nama.trim(),
  });
  if (error) unwrapError(error, 'Gagal mengklaim peran Admin.');
  const profil = await fetchCurrentUserProfile();
  if (!profil) throw new Error('Profil Admin tidak ditemukan.');
  return profil;
}

export async function changeOwnPassword(newPassword: string): Promise<void> {
  if (newPassword.length < 6) {
    throw new Error('Kata sandi baru minimal 6 karakter.');
  }
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) unwrapError(error, 'Gagal mengganti kata sandi.');
}

export async function signOutUser(): Promise<void> {
  await supabase.auth.signOut();
}

// ========================
// PUBLIC READS (BERITA ACARA, REKAP, MASTER PUBLIK)
// ========================
export async function fetchPublicGuru(): Promise<Guru[]> {
  let { data, error } = await supabase
    .from('kbm_guru_publik')
    .select('id, kode, nama, aktif, warna, warna_teks')
    .order('aktif', { ascending: false })
    .order('nama', { ascending: true });
  if (error && (error.message || '').toLowerCase().includes('warna_teks')) {
    const retry = await supabase
      .from('kbm_guru_publik')
      .select('id, kode, nama, aktif, warna')
      .order('aktif', { ascending: false })
      .order('nama', { ascending: true });
    data = retry.data as typeof data;
    error = retry.error;
  }
  if (error && (error.message || '').toLowerCase().includes('warna')) {
    const retry = await supabase
      .from('kbm_guru_publik')
      .select('id, kode, nama, aktif')
      .order('aktif', { ascending: false })
      .order('nama', { ascending: true });
    data = retry.data as typeof data;
    error = retry.error;
  }
  if (error) unwrapError(error, 'Gagal memuat daftar guru.');
  return ((data || []) as Guru[]).map((g) => ({
    ...g,
    warna: g.warna || '',
    warna_teks: normalizeGuruWarnaTeks(g.warna_teks),
  }));
}

export async function fetchPublicKelas(): Promise<Kelas[]> {
  const { data, error } = await supabase
    .from('kbm_kelas')
    .select('id, nama, jenis, aktif, jam_awal, jam_akhir')
    .order('nama', { ascending: true });
  if (error) unwrapError(error, 'Gagal memuat daftar kelas.');
  const rows = (data || []) as Kelas[];
  const rank = (j: string) => (j === 'reguler' ? 1 : j === 'P2ATQ' ? 2 : 3);
  return rows.sort(
    (a, b) => rank(a.jenis) - rank(b.jenis) || a.nama.localeCompare(b.nama, 'id', { numeric: true })
  );
}

export async function fetchBeritaAcara(tanggal: string): Promise<BeritaAcaraResponse> {
  const { data, error } = await supabase.rpc('kbm_get_berita_acara', {
    p_tanggal: tanggal,
  });
  if (error) unwrapError(error, 'Gagal memuat Berita Acara.');
  return data as BeritaAcaraResponse;
}

export async function fetchRekapRange(
  startDate: string,
  endDate: string,
  guruId?: number
): Promise<{ summaries: RekapGuruSummary[]; rawRows: RekapRawRow[] }> {
  const { data, error } = await supabase.rpc('kbm_get_rekap', {
    p_start: startDate,
    p_end: endDate,
    p_guru_id: guruId ?? null,
  });
  if (error) unwrapError(error, 'Gagal memuat rekap kehadiran.');
  return data as { summaries: RekapGuruSummary[]; rawRows: RekapRawRow[] };
}

export async function fetchRekapHolidayData(
  startDate: string,
  endDate: string,
  guruId?: number
): Promise<RekapHolidayDataResponse> {
  const { data, error } = await supabase.rpc('kbm_get_rekap_holiday_data', {
    p_start: startDate,
    p_end: endDate,
    p_guru_id: guruId ?? null,
  });
  if (!error && data) {
    const parsed = data as RekapHolidayDataResponse;
    return {
      holiday_dates: Array.isArray(parsed.holiday_dates) ? parsed.holiday_dates : [],
      libur_aktif_count: Number(parsed.libur_aktif_count || 0),
      bonus_by_guru: Array.isArray(parsed.bonus_by_guru) ? parsed.bonus_by_guru : [],
      rpcAvailable: true,
    };
  }

  // Fallback jika migrasi 006 belum dijalankan: tetap ambil daftar tanggal libur dari kbm_libur
  const { data: liburRows } = await supabase
    .from('kbm_libur')
    .select('tanggal')
    .eq('tipe', 'libur')
    .gte('tanggal', startDate)
    .lte('tanggal', endDate);
  const dates = ((liburRows || []) as Array<{ tanggal: string }>).map((r) => r.tanggal);
  const activeCount = dates.filter((d) => {
    const [y, m, day] = d.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, day)).getUTCDay() !== 5;
  }).length;
  return {
    holiday_dates: dates,
    libur_aktif_count: activeCount,
    bonus_by_guru: [],
    rpcAvailable: false,
  };
}

// ========================
// PENGESAHAN DOKUMEN (QR + WAHA + VERIFIKASI)
// ========================
export async function ajukanPengesahanDokumen(payload: {
  kode: string;
  token: string;
  judul: string;
  periode_mulai: string;
  periode_selesai: string;
  periode_label: string;
  include_piket: boolean;
  total_guru: number;
  total_hadir: number;
  total_jam_efektif: number;
  persentase: number;
  ringkasan: DokumenPengesahanRingkasanItem[];
  nomor_hp_kepala: string;
  nama_kepala: string;
}): Promise<{ kode: string; status: string; dibuat_pada: string; kadaluarsa_pada: string }> {
  const { data, error } = await supabase.rpc('kbm_ajukan_pengesahan', {
    p_kode: payload.kode,
    p_token: payload.token,
    p_judul: payload.judul,
    p_periode_mulai: payload.periode_mulai,
    p_periode_selesai: payload.periode_selesai,
    p_periode_label: payload.periode_label,
    p_include_piket: payload.include_piket,
    p_total_guru: payload.total_guru,
    p_total_hadir: payload.total_hadir,
    p_total_jam_efektif: payload.total_jam_efektif,
    p_persentase: Number(payload.persentase.toFixed(1)),
    p_ringkasan: payload.ringkasan,
    p_nomor_hp_kepala: payload.nomor_hp_kepala,
    p_nama_kepala: payload.nama_kepala,
  });
  if (error) {
    unwrapError(
      error,
      'Gagal mengajukan pengesahan. Pastikan migrasi 005_kbm_piket_multisession_and_pengesahan.sql sudah dijalankan di Supabase.'
    );
  }
  return data as { kode: string; status: string; dibuat_pada: string; kadaluarsa_pada: string };
}

export async function fetchVerifikasiDokumen(kode: string): Promise<DokumenPengesahan | null> {
  const { data, error } = await supabase.rpc('kbm_verifikasi_dokumen', {
    p_kode: kode.trim().toUpperCase(),
  });
  if (error) {
    unwrapError(error, 'Gagal memuat data verifikasi dokumen.');
  }
  return (data as DokumenPengesahan | null) ?? null;
}

export async function sahkanDokumenByToken(
  kode: string,
  token: string,
  aksi: 'setujui' | 'tolak',
  catatan: string
): Promise<DokumenPengesahan> {
  const { data, error } = await supabase.rpc('kbm_sahkan_dokumen', {
    p_kode: kode.trim().toUpperCase(),
    p_token: token.trim(),
    p_aksi: aksi,
    p_catatan: catatan.trim(),
  });
  if (error) unwrapError(error, 'Gagal memproses pengesahan dokumen.');
  return data as DokumenPengesahan;
}

export async function fetchDaftarPengesahan(limit = 100): Promise<DokumenPengesahan[]> {
  const { data, error } = await supabase
    .from('kbm_dokumen_pengesahan')
    .select(
      'kode, jenis, judul, periode_mulai, periode_selesai, periode_label, include_piket, total_guru, total_hadir, total_jam_efektif, persentase, ringkasan_json, status, nama_kepala, dibuat_oleh_nama, dibuat_pada, disahkan_pada, catatan_kepala, kadaluarsa_pada'
    )
    .order('dibuat_pada', { ascending: false })
    .limit(limit);

  if (error) {
    unwrapError(
      error,
      'Gagal memuat arsip pengesahan. Pastikan Anda sudah login dan migrasi 005 sudah dijalankan.'
    );
  }

  return ((data || []) as Array<Record<string, unknown>>).map((row) => ({
    kode: String(row.kode ?? ''),
    jenis: String(row.jenis ?? 'rekap_guru'),
    judul: String(row.judul ?? ''),
    periode_mulai: String(row.periode_mulai ?? ''),
    periode_selesai: String(row.periode_selesai ?? ''),
    periode_label: String(row.periode_label ?? ''),
    include_piket: Boolean(row.include_piket),
    total_guru: Number(row.total_guru ?? 0),
    total_hadir: Number(row.total_hadir ?? 0),
    total_jam_efektif: Number(row.total_jam_efektif ?? 0),
    persentase: Number(row.persentase ?? 0),
    ringkasan: Array.isArray(row.ringkasan_json)
      ? (row.ringkasan_json as DokumenPengesahanRingkasanItem[])
      : [],
    status: (row.status as DokumenPengesahan['status']) ?? 'menunggu',
    nama_kepala: String(row.nama_kepala ?? ''),
    dibuat_oleh_nama: String(row.dibuat_oleh_nama ?? ''),
    dibuat_pada: String(row.dibuat_pada ?? ''),
    disahkan_pada: row.disahkan_pada ? String(row.disahkan_pada) : null,
    catatan_kepala: String(row.catatan_kepala ?? ''),
    kadaluarsa_pada: String(row.kadaluarsa_pada ?? ''),
  }));
}

export async function sendWahaTextMessage(payload: {
  chatId: string;
  message: string;
}): Promise<void> {
  const { data, error } = await supabase.functions.invoke(WAHA_EDGE_FUNCTION, {
    body: {
      target: payload.chatId,
      message: payload.message,
    },
  });

  if (error) {
    let detail = '';
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.text === 'function') {
      try {
        const raw = await ctx.text();
        const parsed = JSON.parse(raw) as {
          error?: string;
          waha?: { message?: string; error?: string; raw?: string };
        };
        detail =
          parsed.error ||
          parsed.waha?.message ||
          parsed.waha?.error ||
          parsed.waha?.raw ||
          raw;
      } catch {
        // fallback
      }
    }
    throw new Error(
      detail ||
        (error instanceof Error
          ? error.message
          : `Gagal mengirim pesan lewat Edge Function "${WAHA_EDGE_FUNCTION}".`)
    );
  }

  if (data && typeof data === 'object') {
    const resObj = data as {
      success?: boolean;
      error?: string;
      httpStatus?: number;
      waha?: { message?: string; error?: string; raw?: string };
    };
    if (resObj.error) throw new Error(resObj.error);
    if (resObj.success === false) {
      const wahaMsg = resObj.waha?.message || resObj.waha?.error || resObj.waha?.raw;
      throw new Error(wahaMsg || `WAHA mengembalikan status HTTP ${resObj.httpStatus || 'error'}.`);
    }
  }
}

export async function fetchSchoolProfile(): Promise<SchoolProfile> {
  const { data, error } = await supabase
    .from('kbm_sekolah_profil')
    .select(
      'nama_sekolah, yayasan, npsn, alamat, kota, telepon, email, website, tahun_ajaran, kepala_sekolah, logo_url'
    )
    .eq('id', 1)
    .maybeSingle();

  if (error) {
    // Fallback bila migrasi 008 (kolom kota) belum dijalankan
    const { data: legacy, error: legacyErr } = await supabase
      .from('kbm_sekolah_profil')
      .select(
        'nama_sekolah, yayasan, npsn, alamat, telepon, email, website, tahun_ajaran, kepala_sekolah, logo_url'
      )
      .eq('id', 1)
      .maybeSingle();
    if (legacyErr || !legacy) {
      return { ...DEFAULT_SCHOOL_PROFILE };
    }
    return {
      nama_sekolah: String(legacy.nama_sekolah || ''),
      yayasan: String(legacy.yayasan || ''),
      npsn: String(legacy.npsn || ''),
      alamat: String(legacy.alamat || ''),
      kota: '',
      telepon: String(legacy.telepon || ''),
      email: String(legacy.email || ''),
      website: String(legacy.website || ''),
      tahun_ajaran: String(legacy.tahun_ajaran || ''),
      kepala_sekolah: String(legacy.kepala_sekolah || ''),
      logo_url: String(legacy.logo_url || ''),
    };
  }

  if (!data) {
    return { ...DEFAULT_SCHOOL_PROFILE };
  }

  return {
    nama_sekolah: String(data.nama_sekolah || ''),
    yayasan: String(data.yayasan || ''),
    npsn: String(data.npsn || ''),
    alamat: String(data.alamat || ''),
    kota: String(data.kota || ''),
    telepon: String(data.telepon || ''),
    email: String(data.email || ''),
    website: String(data.website || ''),
    tahun_ajaran: String(data.tahun_ajaran || ''),
    kepala_sekolah: String(data.kepala_sekolah || ''),
    logo_url: String(data.logo_url || ''),
  };
}

// ========================
// INPUT HARIAN (PETUGAS & ADMIN)
// ========================
export async function fetchDailySchedule(tanggal: string): Promise<DailyLoadResponse> {
  const { data, error } = await supabase.rpc('kbm_get_daily_schedule', {
    p_tanggal: tanggal,
  });
  if (error) unwrapError(error, 'Gagal memuat jadwal harian.');
  return data as DailyLoadResponse;
}

export async function saveDailyAttendanceBatch(
  tanggal: string,
  items: Array<{
    kelas_id: number;
    jam: number;
    guru_id: number;
    cuti_dari_guru_id?: number | null;
    mapel?: string;
    status: string;
    pengganti_guru_id: number | null;
    tugas: string | null;
    keterangan: string | null;
  }>
): Promise<{ savedCount: number; updatedCount: number; unchangedCount: number }> {
  const { data, error } = await supabase.rpc('kbm_save_absensi_batch', {
    p_tanggal: tanggal,
    p_items: items,
  });
  if (error) unwrapError(error, 'Gagal menyimpan absensi.');
  return data as { savedCount: number; updatedCount: number; unchangedCount: number };
}

export async function deleteAttendanceRow(rowId: number): Promise<void> {
  const { error } = await supabase.rpc('kbm_delete_absensi_row', { p_id: rowId });
  if (error) unwrapError(error, 'Gagal menghapus baris absensi.');
}

export async function deleteAttendanceDay(tanggal: string): Promise<number> {
  const { data, error } = await supabase.rpc('kbm_delete_absensi_day', {
    p_tanggal: tanggal,
  });
  if (error) unwrapError(error, 'Gagal menghapus absensi harian.');
  return Number((data as { deleted?: number })?.deleted || 0);
}

// ========================
// WAHA SUPABASE EDGE FUNCTION
// ========================
export async function fetchWahaSettings(): Promise<WahaSettings> {
  const { data, error } = await supabase
    .from('kbm_waha_settings')
    .select('session_name, groups_json')
    .eq('id', 1)
    .maybeSingle();

  if (error) unwrapError(error, 'Gagal memuat pengaturan WAHA.');

  return {
    session_name: (data?.session_name as string) || 'default',
    groups: Array.isArray(data?.groups_json) ? (data.groups_json as WahaGroup[]) : [],
    edge_function_name: WAHA_EDGE_FUNCTION,
  };
}

export async function sendBeritaAcaraViaEdgeFunction(payload: {
  session: string;
  chatId: string;
  groupId: string;
  groupName: string;
  imageBase64: string;
  caption: string;
  tanggal: string;
}): Promise<void> {
  const { data, error } = await supabase.functions.invoke(WAHA_EDGE_FUNCTION, {
    body: {
      target: payload.chatId,
      message: payload.caption,
      image: payload.imageBase64,
      filename: `berita-acara-kbm-${payload.tanggal}.png`,
    },
  });

  if (error) {
    let detail = '';
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.text === 'function') {
      try {
        const raw = await ctx.text();
        const parsed = JSON.parse(raw) as {
          error?: string;
          waha?: { message?: string; error?: string; raw?: string };
        };
        detail =
          parsed.error ||
          parsed.waha?.message ||
          parsed.waha?.error ||
          parsed.waha?.raw ||
          raw;
      } catch {
        // fallback ke pesan default
      }
    }
    throw new Error(
      detail ||
        (error instanceof Error
          ? error.message
          : `Gagal memanggil Edge Function "${WAHA_EDGE_FUNCTION}".`)
    );
  }

  if (data && typeof data === 'object') {
    const resObj = data as {
      success?: boolean;
      error?: string;
      httpStatus?: number;
      waha?: { message?: string; error?: string; raw?: string };
    };
    if (resObj.error) {
      throw new Error(resObj.error);
    }
    if (resObj.success === false) {
      const wahaMsg = resObj.waha?.message || resObj.waha?.error || resObj.waha?.raw;
      throw new Error(wahaMsg || `WAHA mengembalikan status HTTP ${resObj.httpStatus || 'error'}.`);
    }
  }
}

export async function sendWahaImageMessage(payload: {
  target: string;
  message: string;
  imageBase64: string;
  filename: string;
}): Promise<void> {
  const { data, error } = await supabase.functions.invoke(WAHA_EDGE_FUNCTION, {
    body: {
      target: payload.target,
      message: payload.message,
      image: payload.imageBase64,
      filename: payload.filename,
    },
  });

  if (error) {
    let detail = '';
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.text === 'function') {
      try {
        const raw = await ctx.text();
        const parsed = JSON.parse(raw) as {
          error?: string;
          waha?: { message?: string; error?: string; raw?: string };
        };
        detail =
          parsed.error ||
          parsed.waha?.message ||
          parsed.waha?.error ||
          parsed.waha?.raw ||
          raw;
      } catch {
        // fallback ke pesan default
      }
    }
    throw new Error(
      detail ||
        (error instanceof Error
          ? error.message
          : `Gagal memanggil Edge Function "${WAHA_EDGE_FUNCTION}".`)
    );
  }

  if (data && typeof data === 'object') {
    const resObj = data as {
      success?: boolean;
      error?: string;
      httpStatus?: number;
      waha?: { message?: string; error?: string; raw?: string };
    };
    if (resObj.error) {
      throw new Error(resObj.error);
    }
    if (resObj.success === false) {
      const wahaMsg = resObj.waha?.message || resObj.waha?.error || resObj.waha?.raw;
      throw new Error(wahaMsg || `WAHA mengembalikan status HTTP ${resObj.httpStatus || 'error'}.`);
    }
  }
}

// ========================
// ADMIN MASTER & AUDIT LOGS
// ========================
async function writeAdminLog(
  user: AuthUser,
  aksi: 'simpan' | 'ubah' | 'hapus' | 'impor',
  tabel: string,
  kunci: string,
  sebelum: Record<string, unknown> | null,
  sesudah: Record<string, unknown> | null
): Promise<void> {
  await supabase.from('kbm_log').insert({
    pengguna_id: user.id,
    pengguna_nama: user.nama,
    aksi,
    tabel,
    kunci,
    sebelum,
    sesudah,
  });
}

export async function fetchAdminGuru(): Promise<Guru[]> {
  let { data, error } = await supabase
    .from('kbm_guru')
    .select('id, kode, nama, aktif, warna, warna_teks, kbm_guru_privat(nomor_hp)')
    .order('aktif', { ascending: false })
    .order('kode', { ascending: true });
  if (error && (error.message || '').toLowerCase().includes('warna_teks')) {
    const retry = await supabase
      .from('kbm_guru')
      .select('id, kode, nama, aktif, warna, kbm_guru_privat(nomor_hp)')
      .order('aktif', { ascending: false })
      .order('kode', { ascending: true });
    data = retry.data as typeof data;
    error = retry.error;
  }
  if (error && (error.message || '').toLowerCase().includes('warna')) {
    const retry = await supabase
      .from('kbm_guru')
      .select('id, kode, nama, aktif, kbm_guru_privat(nomor_hp)')
      .order('aktif', { ascending: false })
      .order('kode', { ascending: true });
    data = retry.data as typeof data;
    error = retry.error;
  }
  if (error) unwrapError(error, 'Gagal memuat master guru.');

  return ((data || []) as Array<Record<string, unknown>>).map((row) => {
    const priv = row.kbm_guru_privat as { nomor_hp?: string } | { nomor_hp?: string }[] | null;
    const hp = Array.isArray(priv) ? priv[0]?.nomor_hp : priv?.nomor_hp;
    return {
      id: row.id as number,
      kode: row.kode as string,
      nama: row.nama as string,
      aktif: Boolean(row.aktif),
      warna: typeof row.warna === 'string' ? row.warna : '',
      warna_teks: normalizeGuruWarnaTeks(
        typeof row.warna_teks === 'string' ? row.warna_teks : ''
      ),
      nomor_hp: hp || '',
    };
  });
}

function normalizeGuruWarna(raw?: string): string {
  const clean = (raw || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(clean) ? clean.toLowerCase() : '';
}

function normalizeGuruWarnaTeks(raw?: string): string {
  const clean = (raw || '').trim().toLowerCase();
  if (clean === '#000000' || clean === '#0f172a' || clean === 'hitam' || clean === 'black') {
    return '#000000';
  }
  if (clean === '#ffffff' || clean === '#fff' || clean === 'putih' || clean === 'white') {
    return '#ffffff';
  }
  return '';
}

export async function createAdminGuru(
  user: AuthUser,
  input: { kode: string; nama: string; nomor_hp: string; warna?: string; warna_teks?: string }
): Promise<void> {
  const cleanKode = input.kode.trim().toUpperCase();
  const cleanNama = input.nama.trim();
  const cleanWarna = normalizeGuruWarna(input.warna);
  const cleanWarnaTeks = normalizeGuruWarnaTeks(input.warna_teks);
  let { data, error } = await supabase
    .from('kbm_guru')
    .insert({
      kode: cleanKode,
      nama: cleanNama,
      aktif: true,
      warna: cleanWarna,
      warna_teks: cleanWarnaTeks,
    })
    .select('id')
    .single();
  if (error && (error.message || '').toLowerCase().includes('warna_teks')) {
    const retry = await supabase
      .from('kbm_guru')
      .insert({ kode: cleanKode, nama: cleanNama, aktif: true, warna: cleanWarna })
      .select('id')
      .single();
    data = retry.data;
    error = retry.error;
  }
  if (error && (error.message || '').toLowerCase().includes('warna')) {
    const retry = await supabase
      .from('kbm_guru')
      .insert({ kode: cleanKode, nama: cleanNama, aktif: true })
      .select('id')
      .single();
    data = retry.data;
    error = retry.error;
  }
  if (error || !data) unwrapError(error, 'Gagal menambah guru (kode mungkin sudah digunakan).');

  const id = data.id as number;
  await supabase
    .from('kbm_guru_privat')
    .upsert({ guru_id: id, nomor_hp: input.nomor_hp.trim() }, { onConflict: 'guru_id' });

  await writeAdminLog(user, 'simpan', 'kbm_guru', cleanKode, null, {
    id,
    kode: cleanKode,
    nama: cleanNama,
    warna: cleanWarna,
    warna_teks: cleanWarnaTeks,
  });
}

export async function updateAdminGuru(
  user: AuthUser,
  id: number,
  patch: {
    aktif?: boolean;
    nomor_hp?: string;
    nama?: string;
    kode?: string;
    warna?: string;
    warna_teks?: string;
  }
): Promise<void> {
  if (
    patch.aktif !== undefined ||
    patch.nama !== undefined ||
    patch.kode !== undefined ||
    patch.warna !== undefined ||
    patch.warna_teks !== undefined
  ) {
    const updateObj: Record<string, unknown> = {};
    if (patch.aktif !== undefined) updateObj.aktif = patch.aktif;
    if (patch.nama !== undefined) updateObj.nama = patch.nama.trim();
    if (patch.kode !== undefined) updateObj.kode = patch.kode.trim().toUpperCase();
    if (patch.warna !== undefined) updateObj.warna = normalizeGuruWarna(patch.warna);
    if (patch.warna_teks !== undefined)
      updateObj.warna_teks = normalizeGuruWarnaTeks(patch.warna_teks);
    const { error } = await supabase.from('kbm_guru').update(updateObj).eq('id', id);
    if (error) {
      const msg = (error.message || '').toLowerCase();
      if (msg.includes('warna_teks') && patch.warna_teks !== undefined) {
        throw new Error(
          'Jalankan migrasi supabase/migrations/016_kbm_guru_warna_teks.sql terlebih dahulu untuk menyimpan warna teks guru.'
        );
      }
      if (msg.includes('warna') && patch.warna !== undefined) {
        throw new Error(
          'Jalankan migrasi supabase/migrations/012_kbm_guru_warna.sql terlebih dahulu untuk menyimpan warna global guru.'
        );
      }
      unwrapError(error, 'Gagal memperbarui data guru.');
    }
  }

  if (patch.nomor_hp !== undefined) {
    const { error } = await supabase
      .from('kbm_guru_privat')
      .upsert({ guru_id: id, nomor_hp: patch.nomor_hp.trim() }, { onConflict: 'guru_id' });
    if (error) unwrapError(error, 'Gagal menyimpan nomor HP privat.');
  }

  await writeAdminLog(user, 'ubah', 'kbm_guru', String(id), null, patch as Record<string, unknown>);
}

export async function upsertAdminGuruBatch(
  user: AuthUser,
  items: Array<{ kode: string; nama: string; nomor_hp?: string }>
): Promise<number> {
  if (items.length === 0) return 0;

  const chunkSize = 500;
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    const guruRows = chunk.map((item) => ({
      kode: item.kode.trim().toUpperCase(),
      nama: item.nama.trim(),
      aktif: true,
    }));

    const { data, error } = await supabase
      .from('kbm_guru')
      .upsert(guruRows, { onConflict: 'kode' })
      .select('id, kode');
    if (error) unwrapError(error, 'Gagal menyimpan batch guru.');

    const idByKode = new Map<string, number>();
    for (const row of data || []) {
      idByKode.set(String(row.kode).toUpperCase(), row.id as number);
    }

    const hpRows = chunk
      .filter((item) => item.nomor_hp !== undefined && item.nomor_hp.trim() !== '')
      .map((item) => {
        const guruId = idByKode.get(item.kode.trim().toUpperCase());
        return guruId ? { guru_id: guruId, nomor_hp: item.nomor_hp!.trim() } : null;
      })
      .filter((r): r is { guru_id: number; nomor_hp: string } => r !== null);

    if (hpRows.length > 0) {
      const { error: hpErr } = await supabase
        .from('kbm_guru_privat')
        .upsert(hpRows, { onConflict: 'guru_id' });
      if (hpErr) unwrapError(hpErr, 'Gagal menyimpan nomor HP privat guru.');
    }
  }

  await writeAdminLog(user, 'impor', 'kbm_guru', `batch-tsv-${items.length}`, null, {
    jumlah: items.length,
  });
  return items.length;
}

export async function deleteAdminGuru(user: AuthUser, id: number): Promise<void> {
  const { error } = await supabase.from('kbm_guru').delete().eq('id', id);
  if (error) {
    throw new Error(
      'Gagal menghapus guru (guru ini kemungkinan masih dipakai pada jadwal atau absensi tersimpan; gunakan tombol Nonaktif jika masih memiliki riwayat).'
    );
  }
  await writeAdminLog(user, 'hapus', 'kbm_guru', String(id), { id }, null);
}

export async function createAdminKelas(
  user: AuthUser,
  input: {
    nama: string;
    jenis: 'reguler' | 'P2ATQ' | 'piket';
    jam_awal?: number | null;
    jam_akhir?: number | null;
  }
): Promise<void> {
  const cleanNama = input.nama.trim();
  const isP2atq = input.jenis === 'P2ATQ';
  const jamAwal = isP2atq && input.jam_awal ? input.jam_awal : null;
  const jamAkhir = isP2atq && input.jam_akhir ? input.jam_akhir : jamAwal;

  const { data, error } = await supabase
    .from('kbm_kelas')
    .insert({
      nama: cleanNama,
      jenis: input.jenis,
      aktif: true,
      jam_awal: jamAwal,
      jam_akhir: jamAkhir,
    })
    .select('id')
    .single();
  if (error) unwrapError(error, 'Gagal menambah kelas.');
  await writeAdminLog(user, 'simpan', 'kbm_kelas', cleanNama, null, {
    id: data.id,
    nama: cleanNama,
    jenis: input.jenis,
    jam_awal: jamAwal,
    jam_akhir: jamAkhir,
  });
}

export async function toggleAdminKelas(id: number, aktif: boolean): Promise<void> {
  const { error } = await supabase.from('kbm_kelas').update({ aktif }).eq('id', id);
  if (error) unwrapError(error, 'Gagal memperbarui status kelas.');
}

export async function updateAdminKelasJam(
  user: AuthUser,
  id: number,
  jamAwal: number | null,
  jamAkhir: number | null
): Promise<void> {
  if ((jamAwal !== null && jamAkhir === null) || (jamAwal === null && jamAkhir !== null)) {
    throw new Error('Isi kedua batas jam (Awal & Akhir), atau kosongkan keduanya untuk otomatis.');
  }
  if (jamAwal !== null && jamAkhir !== null && (jamAwal < 1 || jamAkhir > 12 || jamAkhir < jamAwal)) {
    throw new Error('Rentang jam harus antara 1–12 dan Jam Akhir >= Jam Awal.');
  }
  const { error } = await supabase
    .from('kbm_kelas')
    .update({ jam_awal: jamAwal, jam_akhir: jamAkhir })
    .eq('id', id);
  if (error) unwrapError(error, 'Gagal memperbarui rentang jam kelas.');
  await writeAdminLog(user, 'ubah', 'kbm_kelas', String(id), null, {
    jam_awal: jamAwal,
    jam_akhir: jamAkhir,
  });
}

export async function upsertAdminKelasBatch(
  user: AuthUser,
  items: Array<{
    nama: string;
    jenis: 'reguler' | 'P2ATQ' | 'piket';
    jam_awal?: number | null;
    jam_akhir?: number | null;
  }>
): Promise<number> {
  if (items.length === 0) return 0;

  const chunkSize = 500;
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize).map((item) => {
      const isP2atq = item.jenis === 'P2ATQ';
      const jamAwal = isP2atq && item.jam_awal ? item.jam_awal : null;
      const jamAkhir = isP2atq && item.jam_akhir ? item.jam_akhir : jamAwal;
      return {
        nama: item.nama.trim(),
        jenis: item.jenis,
        aktif: true,
        jam_awal: jamAwal,
        jam_akhir: jamAkhir,
      };
    });
    const { error } = await supabase.from('kbm_kelas').upsert(chunk, { onConflict: 'nama' });
    if (error) unwrapError(error, 'Gagal menyimpan batch kelas.');
  }

  await writeAdminLog(user, 'impor', 'kbm_kelas', `batch-tsv-${items.length}`, null, {
    jumlah: items.length,
  });
  return items.length;
}

export async function deleteAdminKelas(user: AuthUser, id: number): Promise<void> {
  const { error } = await supabase.from('kbm_kelas').delete().eq('id', id);
  if (error) {
    throw new Error(
      'Gagal menghapus kelas (kelas ini kemungkinan masih dipakai pada data absensi tersimpan; gunakan Nonaktif jika masih memiliki riwayat).'
    );
  }
  await writeAdminLog(user, 'hapus', 'kbm_kelas', String(id), { id }, null);
}

export async function fetchAdminJadwal(hari: number): Promise<JadwalRow[]> {
  const { data, error } = await supabase
    .from('kbm_jadwal')
    .select(
      'id, kelas_id, hari, jam, mapel, guru_id, berlaku_mulai, kbm_kelas(nama, jenis), kbm_guru(kode, nama)'
    )
    .eq('hari', hari)
    .order('berlaku_mulai', { ascending: false })
    .order('jam', { ascending: true });
  if (error) unwrapError(error, 'Gagal memuat jadwal.');

  return (data || []).map((r) => {
    const k = r.kbm_kelas as { nama?: string; jenis?: string } | null;
    const g = r.kbm_guru as { kode?: string; nama?: string } | null;
    return {
      id: r.id as number,
      kelas_id: r.kelas_id as number,
      kelas_nama: k?.nama || '',
      kelas_jenis: (k?.jenis as JadwalRow['kelas_jenis']) || 'reguler',
      hari: r.hari as number,
      jam: r.jam as number,
      mapel: r.mapel as string,
      guru_id: r.guru_id as number,
      guru_kode: g?.kode || '',
      guru_nama: g?.nama || '',
      berlaku_mulai: r.berlaku_mulai as string,
    };
  });
}

export async function fetchAdminAllJadwal(): Promise<JadwalRow[]> {
  const { data, error } = await supabase
    .from('kbm_jadwal')
    .select(
      'id, kelas_id, hari, jam, mapel, guru_id, berlaku_mulai, kbm_kelas(nama, jenis), kbm_guru(kode, nama)'
    )
    .order('berlaku_mulai', { ascending: false })
    .order('hari', { ascending: true })
    .order('jam', { ascending: true });
  if (error) unwrapError(error, 'Gagal memuat seluruh jadwal.');

  return (data || []).map((r) => {
    const k = r.kbm_kelas as { nama?: string; jenis?: string } | null;
    const g = r.kbm_guru as { kode?: string; nama?: string } | null;
    return {
      id: r.id as number,
      kelas_id: r.kelas_id as number,
      kelas_nama: k?.nama || '',
      kelas_jenis: (k?.jenis as JadwalRow['kelas_jenis']) || 'reguler',
      hari: r.hari as number,
      jam: r.jam as number,
      mapel: r.mapel as string,
      guru_id: r.guru_id as number,
      guru_kode: g?.kode || '',
      guru_nama: g?.nama || '',
      berlaku_mulai: r.berlaku_mulai as string,
    };
  });
}

export async function upsertAdminJadwal(
  user: AuthUser,
  input: {
    kelas_id: number;
    hari: number;
    jam: number;
    mapel: string;
    guru_id: number;
    berlaku_mulai: string;
  }
): Promise<void> {
  const { error } = await supabase.from('kbm_jadwal').upsert(
    {
      kelas_id: input.kelas_id,
      hari: input.hari,
      jam: input.jam,
      mapel: input.mapel.trim(),
      guru_id: input.guru_id,
      berlaku_mulai: input.berlaku_mulai,
    },
    { onConflict: 'kelas_id,hari,jam,berlaku_mulai' }
  );
  if (error) unwrapError(error, 'Gagal menyimpan versi jadwal.');

  await writeAdminLog(
    user,
    'simpan',
    'kbm_jadwal',
    `${input.kelas_id}|${input.hari}|${input.jam}|${input.berlaku_mulai}`,
    null,
    input
  );
}

export async function updateAdminJadwalById(
  user: AuthUser,
  id: number,
  input: {
    kelas_id: number;
    hari: number;
    jam: number;
    mapel: string;
    guru_id: number;
    berlaku_mulai: string;
  }
): Promise<void> {
  const payload = {
    kelas_id: input.kelas_id,
    hari: input.hari,
    jam: input.jam,
    mapel: input.mapel.trim(),
    guru_id: input.guru_id,
    berlaku_mulai: input.berlaku_mulai,
  };
  const { error } = await supabase.from('kbm_jadwal').update(payload).eq('id', id);
  if (error) unwrapError(error, 'Gagal memperbarui jadwal (kombinasi kelas/hari/jam/tanggal mungkin sudah ada).');
  await writeAdminLog(user, 'ubah', 'kbm_jadwal', String(id), null, payload);
}

export async function upsertAdminJadwalBatch(
  user: AuthUser,
  items: Array<{
    kelas_id: number;
    hari: number;
    jam: number;
    mapel: string;
    guru_id: number;
    berlaku_mulai: string;
  }>
): Promise<number> {
  if (items.length === 0) return 0;

  const chunkSize = 500;
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize).map((item) => ({
      kelas_id: item.kelas_id,
      hari: item.hari,
      jam: item.jam,
      mapel: item.mapel.trim() || '-',
      guru_id: item.guru_id,
      berlaku_mulai: item.berlaku_mulai,
    }));
    const { error } = await supabase
      .from('kbm_jadwal')
      .upsert(chunk, { onConflict: 'kelas_id,hari,jam,berlaku_mulai' });
    if (error) unwrapError(error, 'Gagal menyimpan batch jadwal.');
  }

  await writeAdminLog(user, 'impor', 'kbm_jadwal', `batch-tsv-${items.length}`, null, {
    jumlah: items.length,
  });
  return items.length;
}

export async function deleteAdminJadwal(user: AuthUser, id: number): Promise<void> {
  const { error } = await supabase.from('kbm_jadwal').delete().eq('id', id);
  if (error) unwrapError(error, 'Gagal menghapus baris jadwal.');
  await writeAdminLog(user, 'hapus', 'kbm_jadwal', String(id), { id }, null);
}

export async function deleteAdminJadwalByHari(user: AuthUser, hari: number): Promise<void> {
  const { error } = await supabase.from('kbm_jadwal').delete().eq('hari', hari);
  if (error) unwrapError(error, 'Gagal menghapus seluruh jadwal pada hari ini.');
  await writeAdminLog(user, 'hapus', 'kbm_jadwal', `hari-${hari}`, { hari }, null);
}

export async function fetchAdminSlotP2atq(): Promise<SlotP2atqRow[]> {
  const { data, error } = await supabase
    .from('kbm_slot_p2atq')
    .select('id, kelas_id, hari, jam_awal, jam_akhir, keterangan, berlaku_mulai, kbm_kelas(nama)')
    .order('berlaku_mulai', { ascending: false })
    .order('kelas_id', { ascending: true })
    .order('jam_awal', { ascending: true });
  if (error) unwrapError(error, 'Gagal memuat alokasi jam P2ATQ reguler.');

  return (data || []).map((r) => {
    const k = r.kbm_kelas as { nama?: string } | null;
    return {
      id: r.id as number,
      kelas_id: r.kelas_id as number,
      kelas_nama: k?.nama || '',
      hari: r.hari as number,
      jam_awal: r.jam_awal as number,
      jam_akhir: r.jam_akhir as number,
      keterangan: (r.keterangan as string) || 'Jam diisi P2ATQ',
      berlaku_mulai: r.berlaku_mulai as string,
    };
  });
}

export async function upsertAdminSlotP2atq(
  user: AuthUser,
  input: {
    kelas_id: number;
    hari: number;
    jam_awal: number;
    jam_akhir: number;
    keterangan: string;
    berlaku_mulai: string;
  }
): Promise<void> {
  const payload = {
    kelas_id: input.kelas_id,
    hari: input.hari,
    jam_awal: input.jam_awal,
    jam_akhir: input.jam_akhir,
    keterangan: input.keterangan.trim() || 'Jam diisi P2ATQ',
    berlaku_mulai: input.berlaku_mulai,
  };
  const { error } = await supabase
    .from('kbm_slot_p2atq')
    .upsert(payload, { onConflict: 'kelas_id,hari,jam_awal,berlaku_mulai' });
  if (error) unwrapError(error, 'Gagal menyimpan alokasi jam P2ATQ.');
  await writeAdminLog(
    user,
    'simpan',
    'kbm_slot_p2atq',
    `${input.kelas_id}|${input.hari}|${input.jam_awal}|${input.berlaku_mulai}`,
    null,
    payload
  );
}

export async function updateAdminSlotP2atqById(
  user: AuthUser,
  id: number,
  input: {
    kelas_id: number;
    hari: number;
    jam_awal: number;
    jam_akhir: number;
    keterangan: string;
    berlaku_mulai: string;
  }
): Promise<void> {
  const payload = {
    kelas_id: input.kelas_id,
    hari: input.hari,
    jam_awal: input.jam_awal,
    jam_akhir: input.jam_akhir,
    keterangan: input.keterangan.trim() || 'Jam diisi P2ATQ',
    berlaku_mulai: input.berlaku_mulai,
  };
  const { error } = await supabase.from('kbm_slot_p2atq').update(payload).eq('id', id);
  if (error) unwrapError(error, 'Gagal memperbarui alokasi jam P2ATQ (aturan mungkin sudah ada).');
  await writeAdminLog(user, 'ubah', 'kbm_slot_p2atq', String(id), null, payload);
}

export async function upsertAdminSlotP2atqBatch(
  user: AuthUser,
  items: Array<{
    kelas_id: number;
    hari: number;
    jam_awal: number;
    jam_akhir: number;
    keterangan: string;
    berlaku_mulai: string;
  }>
): Promise<number> {
  if (items.length === 0) return 0;

  const chunkSize = 500;
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize).map((item) => ({
      kelas_id: item.kelas_id,
      hari: item.hari,
      jam_awal: item.jam_awal,
      jam_akhir: item.jam_akhir,
      keterangan: item.keterangan.trim() || 'Jam diisi P2ATQ',
      berlaku_mulai: item.berlaku_mulai,
    }));
    const { error } = await supabase
      .from('kbm_slot_p2atq')
      .upsert(chunk, { onConflict: 'kelas_id,hari,jam_awal,berlaku_mulai' });
    if (error) unwrapError(error, 'Gagal menyimpan batch jam P2ATQ.');
  }

  await writeAdminLog(user, 'impor', 'kbm_slot_p2atq', `batch-tsv-${items.length}`, null, {
    jumlah: items.length,
  });
  return items.length;
}

export async function deleteAdminSlotP2atq(user: AuthUser, id: number): Promise<void> {
  const { error } = await supabase.from('kbm_slot_p2atq').delete().eq('id', id);
  if (error) unwrapError(error, 'Gagal menghapus alokasi jam P2ATQ.');
  await writeAdminLog(user, 'hapus', 'kbm_slot_p2atq', String(id), { id }, null);
}

export async function fetchAdminPiket(): Promise<PiketRow[]> {
  const { data, error } = await supabase
    .from('kbm_piket')
    .select('id, guru_id, hari, jam_awal, jam_akhir, berlaku_mulai, kbm_guru(kode, nama)')
    .order('berlaku_mulai', { ascending: false })
    .order('hari', { ascending: true });
  if (error) unwrapError(error, 'Gagal memuat jadwal piket.');

  return (data || []).map((r) => {
    const g = r.kbm_guru as { kode?: string; nama?: string } | null;
    return {
      id: r.id as number,
      guru_id: r.guru_id as number,
      guru_kode: g?.kode || '',
      guru_nama: g?.nama || '',
      hari: r.hari as number,
      jam_awal: r.jam_awal as number,
      jam_akhir: r.jam_akhir as number,
      berlaku_mulai: r.berlaku_mulai as string,
    };
  });
}

export async function upsertAdminPiket(
  user: AuthUser,
  input: {
    guru_id: number;
    hari: number;
    jam_awal: number;
    jam_akhir: number;
    berlaku_mulai: string;
  }
): Promise<void> {
  const { error } = await supabase.from('kbm_piket').upsert(input, {
    onConflict: 'guru_id,hari,jam_awal,jam_akhir,berlaku_mulai',
  });
  if (error) unwrapError(error, 'Gagal menyimpan jadwal piket.');
  await writeAdminLog(
    user,
    'simpan',
    'kbm_piket',
    `${input.guru_id}|${input.hari}|${input.jam_awal}-${input.jam_akhir}|${input.berlaku_mulai}`,
    null,
    input
  );
}

export async function updateAdminPiketById(
  user: AuthUser,
  id: number,
  input: {
    guru_id: number;
    hari: number;
    jam_awal: number;
    jam_akhir: number;
    berlaku_mulai: string;
  }
): Promise<void> {
  const { error } = await supabase.from('kbm_piket').update(input).eq('id', id);
  if (error) unwrapError(error, 'Gagal memperbarui jadwal piket (kombinasi guru/hari/tanggal mungkin sudah ada).');
  await writeAdminLog(user, 'ubah', 'kbm_piket', String(id), null, input);
}

export async function upsertAdminPiketBatch(
  user: AuthUser,
  items: Array<{
    guru_id: number;
    hari: number;
    jam_awal: number;
    jam_akhir: number;
    berlaku_mulai: string;
  }>
): Promise<number> {
  if (items.length === 0) return 0;

  const chunkSize = 500;
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    const { error } = await supabase
      .from('kbm_piket')
      .upsert(chunk, { onConflict: 'guru_id,hari,jam_awal,jam_akhir,berlaku_mulai' });
    if (error) unwrapError(error, 'Gagal menyimpan batch jadwal piket.');
  }

  await writeAdminLog(user, 'impor', 'kbm_piket', `batch-tsv-${items.length}`, null, {
    jumlah: items.length,
  });
  return items.length;
}

export async function deleteAdminPiket(user: AuthUser, id: number): Promise<void> {
  const { error } = await supabase.from('kbm_piket').delete().eq('id', id);
  if (error) unwrapError(error, 'Gagal menghapus jadwal piket.');
  await writeAdminLog(user, 'hapus', 'kbm_piket', String(id), { id }, null);
}

export async function fetchAdminLibur(): Promise<LiburRow[]> {
  const { data, error } = await supabase
    .from('kbm_libur')
    .select('id, tanggal, tipe, keterangan')
    .order('tanggal', { ascending: false });
  if (error) unwrapError(error, 'Gagal memuat kalender libur.');
  return (data || []) as LiburRow[];
}

export async function upsertAdminLibur(
  user: AuthUser,
  input: { tanggal: string; tipe: 'libur' | 'buka_khusus'; keterangan: string }
): Promise<void> {
  const { error } = await supabase
    .from('kbm_libur')
    .upsert(
      { tanggal: input.tanggal, tipe: input.tipe, keterangan: input.keterangan.trim() },
      { onConflict: 'tanggal' }
    );
  if (error) unwrapError(error, 'Gagal menyimpan kalender sekolah.');
  await writeAdminLog(user, 'simpan', 'kbm_libur', input.tanggal, null, input);
}

export async function updateAdminLiburById(
  user: AuthUser,
  id: number,
  input: { tanggal: string; tipe: 'libur' | 'buka_khusus'; keterangan: string }
): Promise<void> {
  const payload = {
    tanggal: input.tanggal,
    tipe: input.tipe,
    keterangan: input.keterangan.trim(),
  };
  const { error } = await supabase.from('kbm_libur').update(payload).eq('id', id);
  if (error) unwrapError(error, 'Gagal memperbarui kalender sekolah (tanggal mungkin sudah ada).');
  await writeAdminLog(user, 'ubah', 'kbm_libur', String(id), null, payload);
}

export async function upsertAdminLiburBatch(
  user: AuthUser,
  items: Array<{ tanggal: string; tipe: 'libur' | 'buka_khusus'; keterangan: string }>
): Promise<number> {
  if (items.length === 0) return 0;

  const chunkSize = 500;
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize).map((item) => ({
      tanggal: item.tanggal,
      tipe: item.tipe,
      keterangan: item.keterangan.trim(),
    }));
    const { error } = await supabase.from('kbm_libur').upsert(chunk, { onConflict: 'tanggal' });
    if (error) unwrapError(error, 'Gagal menyimpan batch kalender libur.');
  }

  await writeAdminLog(user, 'impor', 'kbm_libur', `batch-tsv-${items.length}`, null, {
    jumlah: items.length,
  });
  return items.length;
}

export async function deleteAdminLibur(user: AuthUser, id: number): Promise<void> {
  const { error } = await supabase.from('kbm_libur').delete().eq('id', id);
  if (error) unwrapError(error, 'Gagal menghapus entri kalender.');
  await writeAdminLog(user, 'hapus', 'kbm_libur', String(id), { id }, null);
}

// ========================
// CUTI & PENGALIHAN PENGGANTI TETAP
// ========================
export async function fetchAdminCutiPengalihan(): Promise<CutiPengalihanRow[]> {
  let { data, error } = await supabase
    .from('kbm_cuti_pengalihan')
    .select(
      'id, guru_cuti_id, kelas_id, pengganti_guru_id, tanggal_mulai, tanggal_selesai, keterangan, guru_cuti:kbm_guru!kbm_cuti_pengalihan_guru_cuti_id_fkey(kode, nama), pengganti_guru:kbm_guru!kbm_cuti_pengalihan_pengganti_guru_id_fkey(kode, nama), kelas:kbm_kelas(nama)'
    )
    .order('tanggal_selesai', { ascending: false })
    .order('tanggal_mulai', { ascending: false });

  // Fallback jika migrasi 011 (kolom kelas_id) belum dijalankan
  if (error && (error.message || '').toLowerCase().includes('kelas_id')) {
    const retry = await supabase
      .from('kbm_cuti_pengalihan')
      .select(
        'id, guru_cuti_id, pengganti_guru_id, tanggal_mulai, tanggal_selesai, keterangan, guru_cuti:kbm_guru!kbm_cuti_pengalihan_guru_cuti_id_fkey(kode, nama), pengganti_guru:kbm_guru!kbm_cuti_pengalihan_pengganti_guru_id_fkey(kode, nama)'
      )
      .order('tanggal_selesai', { ascending: false })
      .order('tanggal_mulai', { ascending: false });
    data = retry.data as typeof data;
    error = retry.error;
  }

  if (error) {
    // Jika migrasi 007 belum dijalankan, jangan blokir tab master lainnya
    const msg = (error.message || '').toLowerCase();
    if (msg.includes('kbm_cuti_pengalihan') && (msg.includes('does not exist') || msg.includes('schema cache'))) {
      return [];
    }
    unwrapError(error, 'Gagal memuat daftar pengalihan cuti guru.');
  }

  return ((data || []) as Array<Record<string, unknown>>).map((r) => {
    const gc = r.guru_cuti as { kode?: string; nama?: string } | null;
    const pg = r.pengganti_guru as { kode?: string; nama?: string } | null;
    const kl = r.kelas as { nama?: string } | null;
    return {
      id: r.id as number,
      guru_cuti_id: r.guru_cuti_id as number,
      guru_cuti_kode: gc?.kode || '',
      guru_cuti_nama: gc?.nama || '',
      kelas_id: (r.kelas_id as number | null | undefined) ?? null,
      kelas_nama: kl?.nama || '',
      pengganti_guru_id: r.pengganti_guru_id as number,
      pengganti_guru_kode: pg?.kode || '',
      pengganti_guru_nama: pg?.nama || '',
      tanggal_mulai: r.tanggal_mulai as string,
      tanggal_selesai: r.tanggal_selesai as string,
      keterangan: (r.keterangan as string) || '',
    };
  });
}

export async function createAdminCutiPengalihan(
  user: AuthUser,
  input: {
    guru_cuti_id: number;
    kelas_id?: number | null;
    pengganti_guru_id: number;
    tanggal_mulai: string;
    tanggal_selesai: string;
    keterangan: string;
  }
): Promise<void> {
  if (input.guru_cuti_id === input.pengganti_guru_id) {
    throw new Error('Guru pengganti harus berbeda dari guru yang cuti.');
  }
  if (input.tanggal_selesai < input.tanggal_mulai) {
    throw new Error('Tanggal selesai tidak boleh lebih awal dari tanggal mulai.');
  }
  const normalizedKelasId = input.kelas_id && input.kelas_id > 0 ? input.kelas_id : null;
  const payload: Record<string, unknown> = {
    guru_cuti_id: input.guru_cuti_id,
    kelas_id: normalizedKelasId,
    pengganti_guru_id: input.pengganti_guru_id,
    tanggal_mulai: input.tanggal_mulai,
    tanggal_selesai: input.tanggal_selesai,
    keterangan: input.keterangan.trim(),
    dibuat_oleh: user.id,
  };
  let { error } = await supabase.from('kbm_cuti_pengalihan').insert(payload);
  if (error && (error.message || '').toLowerCase().includes('kelas_id')) {
    if (normalizedKelasId !== null) {
      throw new Error(
        'Jalankan migrasi supabase/migrations/011_kbm_cuti_kelas_override.sql terlebih dahulu untuk mengatur pengganti khusus per kelas.'
      );
    }
    const fallbackPayload = { ...payload };
    delete fallbackPayload.kelas_id;
    const retry = await supabase.from('kbm_cuti_pengalihan').insert(fallbackPayload);
    error = retry.error;
  }
  if (error) {
    unwrapError(
      error,
      'Gagal menyimpan pengalihan cuti. Pastikan migrasi 007_kbm_cuti_pengalihan.sql sudah dijalankan.'
    );
  }
  await writeAdminLog(
    user,
    'simpan',
    'kbm_cuti_pengalihan',
    `${input.guru_cuti_id}|${normalizedKelasId ?? 'ALL'}|${input.tanggal_mulai}..${input.tanggal_selesai}`,
    null,
    payload
  );
}

export async function updateAdminCutiPengalihan(
  user: AuthUser,
  id: number,
  input: {
    guru_cuti_id: number;
    kelas_id?: number | null;
    pengganti_guru_id: number;
    tanggal_mulai: string;
    tanggal_selesai: string;
    keterangan: string;
  }
): Promise<void> {
  if (input.guru_cuti_id === input.pengganti_guru_id) {
    throw new Error('Guru pengganti harus berbeda dari guru yang cuti.');
  }
  if (input.tanggal_selesai < input.tanggal_mulai) {
    throw new Error('Tanggal selesai tidak boleh lebih awal dari tanggal mulai.');
  }
  const normalizedKelasId = input.kelas_id && input.kelas_id > 0 ? input.kelas_id : null;
  const payload: Record<string, unknown> = {
    guru_cuti_id: input.guru_cuti_id,
    kelas_id: normalizedKelasId,
    pengganti_guru_id: input.pengganti_guru_id,
    tanggal_mulai: input.tanggal_mulai,
    tanggal_selesai: input.tanggal_selesai,
    keterangan: input.keterangan.trim(),
  };
  let { error } = await supabase.from('kbm_cuti_pengalihan').update(payload).eq('id', id);
  if (error && (error.message || '').toLowerCase().includes('kelas_id')) {
    if (normalizedKelasId !== null) {
      throw new Error(
        'Jalankan migrasi supabase/migrations/011_kbm_cuti_kelas_override.sql terlebih dahulu untuk mengatur pengganti khusus per kelas.'
      );
    }
    const fallbackPayload = { ...payload };
    delete fallbackPayload.kelas_id;
    const retry = await supabase.from('kbm_cuti_pengalihan').update(fallbackPayload).eq('id', id);
    error = retry.error;
  }
  if (error) unwrapError(error, 'Gagal memperbarui pengalihan cuti.');
  await writeAdminLog(user, 'ubah', 'kbm_cuti_pengalihan', String(id), null, payload);
}

export async function deleteAdminCutiPengalihan(user: AuthUser, id: number): Promise<void> {
  const { error } = await supabase.from('kbm_cuti_pengalihan').delete().eq('id', id);
  if (error) unwrapError(error, 'Gagal menghapus pengalihan cuti.');
  await writeAdminLog(user, 'hapus', 'kbm_cuti_pengalihan', String(id), { id }, null);
}

export interface AdminUserRow {
  pengguna_id: string;
  email: string;
  nama: string;
  peran: 'admin' | 'petugas';
  guru_id: number | null;
  guru_nama: string | null;
  aktif: boolean;
}

export async function fetchAdminUsers(): Promise<AdminUserRow[]> {
  const { data, error } = await supabase
    .from('kbm_profil')
    .select('pengguna_id, email, nama, peran, guru_id, aktif, kbm_guru(nama)')
    .order('peran', { ascending: true })
    .order('nama', { ascending: true });
  if (error) unwrapError(error, 'Gagal memuat daftar akun.');

  return (data || []).map((r) => {
    const g = r.kbm_guru as { nama?: string } | null;
    return {
      pengguna_id: r.pengguna_id as string,
      email: r.email as string,
      nama: r.nama as string,
      peran: r.peran as 'admin' | 'petugas',
      guru_id: (r.guru_id as number | null) ?? null,
      guru_nama: g?.nama || null,
      aktif: Boolean(r.aktif),
    };
  });
}

async function invokeAdminUsersEdgeFunction(
  body: Record<string, unknown>,
  fallbackError: string
): Promise<Record<string, unknown>> {
  const { data, error } = await supabase.functions.invoke(ADMIN_USERS_EDGE_FUNCTION, {
    body,
  });

  if (error) {
    let detail = '';
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.text === 'function') {
      try {
        const raw = await ctx.text();
        const parsed = JSON.parse(raw) as { error?: string; message?: string };
        detail = parsed.error || parsed.message || '';
      } catch {
        // fallback ke pesan default
      }
    }
    const rawMsg = error.message || '';
    if (!detail && rawMsg.includes('404')) {
      throw new Error(
        `Edge Function "${ADMIN_USERS_EDGE_FUNCTION}" belum aktif atau belum di-deploy di Supabase.`
      );
    }
    if (!detail && rawMsg.includes('Failed to send')) {
      const originHint =
        typeof window !== 'undefined' && window.location?.origin
          ? ` dari ${window.location.origin}`
          : '';
      throw new Error(
        `Gagal menghubungi Edge Function "${ADMIN_USERS_EDGE_FUNCTION}"${originHint} (kemungkinan diblokir CORS ALLOWED_ORIGINS, koneksi, atau URL Supabase berbeda).`
      );
    }
    throw new Error(detail || rawMsg || fallbackError);
  }

  const parsed = (data || {}) as Record<string, unknown>;
  if (parsed.error && typeof parsed.error === 'string') {
    throw new Error(parsed.error);
  }
  return parsed;
}

export async function createAdminUser(input: {
  email: string; // username atau email asli
  nama: string;
  peran: 'admin' | 'petugas';
  guru_id: number | null;
  password: string;
}): Promise<{ email: string; pengguna_id?: string }> {
  const idErr = validateLoginIdentifier(input.email);
  if (idErr) throw new Error(idErr);

  const parsed = await invokeAdminUsersEdgeFunction(
    {
      action: 'create',
      identifier: input.email.trim().toLowerCase(),
      nama: input.nama.trim(),
      peran: input.peran,
      guru_id: input.peran === 'petugas' ? input.guru_id : null,
      password: input.password,
    },
    'Gagal membuat akun lewat Supabase Edge Function.'
  );
  return {
    email: typeof parsed.email === 'string' ? parsed.email : '',
    pengguna_id: typeof parsed.pengguna_id === 'string' ? parsed.pengguna_id : undefined,
  };
}

export async function resetAdminUserPassword(
  penggunaId: string,
  newPassword: string
): Promise<void> {
  if (newPassword.length < 6) {
    throw new Error('Kata sandi baru minimal 6 karakter.');
  }
  await invokeAdminUsersEdgeFunction(
    {
      action: 'reset_password',
      pengguna_id: penggunaId,
      password: newPassword,
    },
    'Gagal mereset kata sandi akun.'
  );
}

export async function toggleAdminUser(
  user: AuthUser,
  penggunaId: string,
  aktif: boolean
): Promise<void> {
  if (penggunaId === user.id && !aktif) {
    throw new Error('Anda tidak dapat menonaktifkan akun Anda sendiri.');
  }
  const { error } = await supabase
    .from('kbm_profil')
    .update({ aktif })
    .eq('pengguna_id', penggunaId);
  if (error) unwrapError(error, 'Gagal memperbarui status akun.');
  await writeAdminLog(user, 'ubah', 'kbm_profil', penggunaId, null, { aktif });
}

export async function deleteAdminUser(user: AuthUser, penggunaId: string): Promise<void> {
  if (penggunaId === user.id) {
    throw new Error('Anda tidak dapat menghapus akun Anda sendiri.');
  }
  await invokeAdminUsersEdgeFunction(
    {
      action: 'delete',
      pengguna_id: penggunaId,
    },
    'Gagal menghapus akun secara permanen.'
  );
}

export async function saveAdminWahaSettings(
  user: AuthUser,
  sessionName: string,
  groups: WahaGroup[]
): Promise<void> {
  const { error } = await supabase.from('kbm_waha_settings').upsert(
    {
      id: 1,
      session_name: sessionName.trim() || 'default',
      groups_json: groups,
    },
    { onConflict: 'id' }
  );
  if (error) unwrapError(error, 'Gagal menyimpan pengaturan WAHA.');
  await writeAdminLog(user, 'ubah', 'kbm_waha_settings', '1', null, {
    session_name: sessionName,
    group_count: groups.length,
  });
}

export async function saveAdminSchoolProfile(
  user: AuthUser,
  input: SchoolProfile
): Promise<SchoolProfile> {
  const payload: SchoolProfile = {
    nama_sekolah: input.nama_sekolah.trim(),
    yayasan: input.yayasan.trim(),
    npsn: input.npsn.trim(),
    alamat: input.alamat.trim(),
    kota: input.kota.trim(),
    telepon: input.telepon.trim(),
    email: input.email.trim(),
    website: input.website.trim(),
    tahun_ajaran: input.tahun_ajaran.trim(),
    kepala_sekolah: input.kepala_sekolah.trim(),
    logo_url: input.logo_url.trim(),
  };

  const { error } = await supabase.from('kbm_sekolah_profil').upsert(
    {
      id: 1,
      ...payload,
      diubah_pada: new Date().toISOString(),
    },
    { onConflict: 'id' }
  );
  if (error) {
    unwrapError(
      error,
      'Gagal menyimpan profil sekolah. Pastikan migrasi 008_fix_mapel_and_kota_ttd.sql sudah dijalankan.'
    );
  }

  await writeAdminLog(user, 'ubah', 'kbm_sekolah_profil', '1', null, {
    nama_sekolah: payload.nama_sekolah,
    yayasan: payload.yayasan,
    npsn: payload.npsn,
    kota: payload.kota,
    tahun_ajaran: payload.tahun_ajaran,
    kepala_sekolah: payload.kepala_sekolah,
    has_logo: Boolean(payload.logo_url),
  });

  return payload;
}

export async function fetchAdminLogs(limit = 150): Promise<LogEntry[]> {
  const { data, error } = await supabase
    .from('kbm_log')
    .select('id, waktu, pengguna_id, pengguna_nama, aksi, tabel, kunci, sebelum, sesudah')
    .order('id', { ascending: false })
    .limit(limit);
  if (error) unwrapError(error, 'Gagal memuat riwayat perubahan.');
  return (data || []) as LogEntry[];
}

export async function importLegacyBatch(
  rows: Array<{
    tanggal: string;
    kelas: string;
    jam: number;
    mapel?: string;
    guru: string;
    status: string;
    pengganti?: string;
    tugas?: string;
    keterangan?: string;
  }>
): Promise<{
  totalInput: number;
  imported: number;
  skipped: number;
  duplicatesRemoved: number;
  errors: string[];
}> {
  const { data, error } = await supabase.rpc('kbm_import_absensi_batch', {
    p_rows: rows,
  });
  if (error) unwrapError(error, 'Gagal mengimpor data lama.');
  return data as {
    totalInput: number;
    imported: number;
    skipped: number;
    duplicatesRemoved: number;
    errors: string[];
  };
}

// ========================
// REMINDER JADWAL HARIAN (OPSI A)
// ========================
export const JADWAL_HARIAN_BUCKET = 'jadwal-harian';

export interface ReminderSettings {
  aktif: boolean;
  mode_hari: 'besok' | 'hari_ini';
  waktu_kirim: string; // HH:MM WIB
  group_chat_id: string;
  group_name: string;
  session_name: string;
  skip_jumat: boolean;
  skip_libur: boolean;
  caption_template: string;
  cache_updated_at: string | null;
  last_sent_at: string | null;
  last_sent_status: string;
  tableAvailable: boolean;
  captionColumnAvailable?: boolean;
}

export interface CachedDailyImageInfo {
  name: string;
  hari: number;
  updated_at: string | null;
  size: number | null;
  publicUrl: string;
}

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  aktif: false,
  mode_hari: 'besok',
  waktu_kirim: '20:00',
  group_chat_id: '',
  group_name: '',
  session_name: 'default',
  skip_jumat: true,
  skip_libur: true,
  caption_template: '',
  cache_updated_at: null,
  last_sent_at: null,
  last_sent_status: '',
  tableAvailable: true,
  captionColumnAvailable: true,
};

export async function fetchReminderSettings(): Promise<ReminderSettings> {
  let captionColumnAvailable = true;
  let { data, error } = await supabase
    .from('kbm_reminder_settings')
    .select(
      'aktif, mode_hari, waktu_kirim, group_chat_id, group_name, session_name, skip_jumat, skip_libur, caption_template, cache_updated_at, last_sent_at, last_sent_status'
    )
    .eq('id', 1)
    .maybeSingle();

  if (error) {
    const msg = (error.message || '').toLowerCase();
    if (msg.includes('caption_template') && (msg.includes('does not exist') || msg.includes('schema cache'))) {
      captionColumnAvailable = false;
      const retry = await supabase
        .from('kbm_reminder_settings')
        .select(
          'aktif, mode_hari, waktu_kirim, group_chat_id, group_name, session_name, skip_jumat, skip_libur, cache_updated_at, last_sent_at, last_sent_status'
        )
        .eq('id', 1)
        .maybeSingle();
      data = retry.data ? { ...retry.data, caption_template: '' } : null;
      error = retry.error;
    }
  }

  if (error) {
    const msg = (error.message || '').toLowerCase();
    if (
      msg.includes('kbm_reminder_settings') &&
      (msg.includes('does not exist') || msg.includes('schema cache'))
    ) {
      return { ...DEFAULT_REMINDER_SETTINGS, tableAvailable: false, captionColumnAvailable: false };
    }
    unwrapError(error, 'Gagal memuat pengaturan reminder jadwal.');
  }

  if (!data) {
    return { ...DEFAULT_REMINDER_SETTINGS, tableAvailable: true, captionColumnAvailable };
  }

  return {
    aktif: Boolean(data.aktif),
    mode_hari: data.mode_hari === 'hari_ini' ? 'hari_ini' : 'besok',
    waktu_kirim: typeof data.waktu_kirim === 'string' && data.waktu_kirim ? data.waktu_kirim : '20:00',
    group_chat_id: (data.group_chat_id as string) || '',
    group_name: (data.group_name as string) || '',
    session_name: (data.session_name as string) || 'default',
    skip_jumat: data.skip_jumat !== false,
    skip_libur: data.skip_libur !== false,
    caption_template: typeof data.caption_template === 'string' ? data.caption_template : '',
    cache_updated_at: (data.cache_updated_at as string | null) || null,
    last_sent_at: (data.last_sent_at as string | null) || null,
    last_sent_status: (data.last_sent_status as string) || '',
    tableAvailable: true,
    captionColumnAvailable,
  };
}

export async function saveReminderSettings(
  user: AuthUser,
  input: Omit<
    ReminderSettings,
    'last_sent_at' | 'last_sent_status' | 'tableAvailable' | 'captionColumnAvailable'
  >
): Promise<void> {
  const payload = {
    id: 1,
    aktif: Boolean(input.aktif),
    mode_hari: input.mode_hari === 'hari_ini' ? 'hari_ini' : 'besok',
    waktu_kirim: input.waktu_kirim.trim() || '20:00',
    group_chat_id: input.group_chat_id.trim(),
    group_name: input.group_name.trim(),
    session_name: input.session_name.trim() || 'default',
    skip_jumat: Boolean(input.skip_jumat),
    skip_libur: Boolean(input.skip_libur),
    caption_template: input.caption_template ?? '',
    cache_updated_at: input.cache_updated_at,
    updated_at: new Date().toISOString(),
  };

  const { error } = await supabase
    .from('kbm_reminder_settings')
    .upsert(payload, { onConflict: 'id' });

  if (error) {
    const msg = (error.message || '').toLowerCase();
    if (msg.includes('caption_template') && (msg.includes('does not exist') || msg.includes('schema cache'))) {
      throw new Error(
        'Kolom caption_template belum tersedia. Jalankan migrasi supabase/migrations/010_kbm_reminder_caption.sql di Supabase SQL Editor.'
      );
    }
    unwrapError(
      error,
      'Gagal menyimpan pengaturan reminder. Pastikan migrasi 009_kbm_jadwal_reminder.sql sudah dijalankan.'
    );
  }

  await writeAdminLog(user, 'ubah', 'kbm_reminder_settings', '1', null, {
    aktif: payload.aktif,
    mode_hari: payload.mode_hari,
    waktu_kirim: payload.waktu_kirim,
    group_name: payload.group_name,
    skip_jumat: payload.skip_jumat,
    skip_libur: payload.skip_libur,
    has_custom_caption: Boolean(payload.caption_template.trim()),
  });
}

export async function uploadDailyScheduleImage(
  hari: number,
  blob: Blob,
  musimanId?: number
): Promise<string> {
  const filePath = musimanId ? getJamMusimanStoragePath(musimanId, hari) : `hari-${hari}.jpg`;
  const { error } = await supabase.storage
    .from(JADWAL_HARIAN_BUCKET)
    .upload(filePath, blob, {
      contentType: 'image/jpeg',
      upsert: true,
      cacheControl: '60',
    });

  if (error) {
    unwrapError(
      error,
      `Gagal mengunggah ${filePath} ke Storage "${JADWAL_HARIAN_BUCKET}". Pastikan migrasi 009 sudah dijalankan.`
    );
  }

  const { data } = supabase.storage.from(JADWAL_HARIAN_BUCKET).getPublicUrl(filePath);
  return data.publicUrl;
}

export async function markReminderCacheUpdated(timestampIso: string): Promise<void> {
  const { error } = await supabase
    .from('kbm_reminder_settings')
    .update({ cache_updated_at: timestampIso, updated_at: timestampIso })
    .eq('id', 1);
  if (error) {
    const msg = (error.message || '').toLowerCase();
    if (msg.includes('kbm_reminder_settings')) return;
    unwrapError(error, 'Gagal memperbarui waktu cache gambar harian.');
  }
}

export async function listCachedDailyScheduleImages(): Promise<{
  bucketAvailable: boolean;
  items: CachedDailyImageInfo[];
}> {
  const { data, error } = await supabase.storage
    .from(JADWAL_HARIAN_BUCKET)
    .list('', { limit: 20, sortBy: { column: 'name', order: 'asc' } });

  if (error) {
    const msg = (error.message || '').toLowerCase();
    if (msg.includes('not found') || msg.includes('bucket')) {
      return { bucketAvailable: false, items: [] };
    }
    return { bucketAvailable: false, items: [] };
  }

  const items: CachedDailyImageInfo[] = [];
  for (const obj of data || []) {
    const match = /^hari-([0-6])\.jpg$/i.exec(obj.name);
    if (!match) continue;
    const hari = Number(match[1]);
    const { data: pub } = supabase.storage.from(JADWAL_HARIAN_BUCKET).getPublicUrl(obj.name);
    const metaSize =
      obj.metadata && typeof (obj.metadata as { size?: number }).size === 'number'
        ? (obj.metadata as { size: number }).size
        : null;
    items.push({
      name: obj.name,
      hari,
      updated_at: obj.updated_at || obj.created_at || null,
      size: metaSize,
      publicUrl: pub.publicUrl,
    });
  }

  return { bucketAvailable: true, items };
}

export async function testSendJadwalReminder(targetDate?: string): Promise<string> {
  const { data, error } = await supabase.functions.invoke('send-jadwal-reminder', {
    body: {
      force: true,
      ...(targetDate ? { targetDate } : {}),
    },
  });

  if (error) {
    let detail = '';
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.text === 'function') {
      try {
        const raw = await ctx.text();
        const parsed = JSON.parse(raw) as { error?: string };
        detail = parsed.error || raw;
      } catch {
        // abaikan
      }
    }
    throw new Error(
      detail ||
        (error instanceof Error
          ? error.message
          : 'Gagal memanggil Edge Function "send-jadwal-reminder".')
    );
  }

  if (data && typeof data === 'object') {
    const res = data as { ok?: boolean; error?: string; status?: string; reason?: string };
    if (res.ok === false || res.error) {
      throw new Error(res.error || 'Edge Function mengembalikan error.');
    }
    return res.status || res.reason || 'Reminder berhasil dikirim.';
  }
  return 'Reminder berhasil dikirim.';
}

// ========================
// JAM PELAJARAN DEFAULT (DB) & JAM MUSIMAN
// ========================
function normalizeJamListDb(raw: unknown): JamPelajaranRow[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    return DEFAULT_JAM_LIST.map((r) => ({ ...r }));
  }
  const normalized = raw
    .map((item, idx) => {
      const obj = (item || {}) as Partial<JamPelajaranRow>;
      return {
        jam: String(obj.jam ?? idx + 1).trim() || String(idx + 1),
        seninSabtu: typeof obj.seninSabtu === 'string' ? obj.seninSabtu : '',
        ahad: typeof obj.ahad === 'string' ? obj.ahad : '',
      };
    })
    .filter((r) => r.jam.length > 0);
  return normalized.length > 0 ? normalized : DEFAULT_JAM_LIST.map((r) => ({ ...r }));
}

export async function fetchJadwalSettings(): Promise<JadwalSettingsDb> {
  const local = loadJadwalPrintMeta();
  const { data, error } = await supabase
    .from('kbm_jadwal_settings')
    .select('judul, catatan, jam_list, updated_at')
    .eq('id', 1)
    .maybeSingle();

  if (error) {
    const msg = (error.message || '').toLowerCase();
    if (msg.includes('kbm_jadwal_settings') || msg.includes('does not exist') || msg.includes('schema cache')) {
      return {
        judul: local.judul,
        catatan: local.catatan,
        jamList: local.jamList,
        tableAvailable: false,
      };
    }
    return {
      judul: local.judul,
      catatan: local.catatan,
      jamList: local.jamList,
      tableAvailable: false,
    };
  }

  if (!data) {
    return {
      judul: local.judul,
      catatan: local.catatan,
      jamList: local.jamList,
      tableAvailable: true,
    };
  }

  const row = data as {
    judul?: string;
    catatan?: string;
    jam_list?: unknown;
    updated_at?: string;
  };
  const resolved: JadwalSettingsDb = {
    judul: typeof row.judul === 'string' && row.judul.trim() ? row.judul : 'JADWAL PELAJARAN',
    catatan: typeof row.catatan === 'string' ? row.catatan : '',
    jamList: normalizeJamListDb(row.jam_list),
    updated_at: row.updated_at,
    tableAvailable: true,
  };
  // Sinkronkan salinan lokal agar fallback offline/render tetap akurat
  saveJadwalPrintMeta({
    judul: resolved.judul,
    catatan: resolved.catatan,
    jamList: resolved.jamList,
  });
  return resolved;
}

export async function saveJadwalSettings(
  user: AuthUser,
  payload: { judul: string; catatan: string; jamList: JamPelajaranRow[] }
): Promise<{ savedToDb: boolean }> {
  const cleanJamList = normalizeJamListDb(payload.jamList);
  const cleanJudul = payload.judul.trim() || 'JADWAL PELAJARAN';
  const cleanCatatan = payload.catatan;

  saveJadwalPrintMeta({
    judul: cleanJudul,
    catatan: cleanCatatan,
    jamList: cleanJamList,
  });

  const { error } = await supabase.from('kbm_jadwal_settings').upsert(
    {
      id: 1,
      judul: cleanJudul,
      catatan: cleanCatatan,
      jam_list: cleanJamList,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' }
  );

  if (error) {
    const msg = (error.message || '').toLowerCase();
    if (msg.includes('kbm_jadwal_settings') || msg.includes('does not exist') || msg.includes('schema cache')) {
      throw new Error(
        'Tabel kbm_jadwal_settings belum tersedia. Jalankan migrasi supabase/migrations/013_kbm_jam_musiman.sql di Supabase SQL Editor agar Jam KBM tersimpan ke database.'
      );
    }
    unwrapError(error, 'Gagal menyimpan pengaturan Jam Pelajaran ke database.');
  }

  await writeAdminLog(user, 'ubah', 'kbm_jadwal_settings', '1', null, {
    judul: cleanJudul,
    jam_count: cleanJamList.length,
    jam_1: cleanJamList[0] || null,
  });

  return { savedToDb: true };
}

export async function fetchJamMusiman(): Promise<{
  tableAvailable: boolean;
  rows: JamMusimanRow[];
}> {
  const { data, error } = await supabase
    .from('kbm_jam_musiman')
    .select('id, nama, tanggal_mulai, tanggal_selesai, jam_list, keterangan, aktif, created_at, updated_at')
    .order('tanggal_mulai', { ascending: false });

  if (error) {
    const msg = (error.message || '').toLowerCase();
    if (msg.includes('kbm_jam_musiman') || msg.includes('does not exist') || msg.includes('schema cache')) {
      return { tableAvailable: false, rows: [] };
    }
    unwrapError(error, 'Gagal memuat daftar jam musiman.');
  }

  const rows = ((data || []) as Array<Record<string, unknown>>).map((r) => ({
    id: Number(r.id),
    nama: String(r.nama || ''),
    tanggal_mulai: String(r.tanggal_mulai || ''),
    tanggal_selesai: String(r.tanggal_selesai || ''),
    jam_list: normalizeJamListDb(r.jam_list),
    keterangan: String(r.keterangan || ''),
    aktif: r.aktif !== false,
    created_at: r.created_at ? String(r.created_at) : undefined,
    updated_at: r.updated_at ? String(r.updated_at) : undefined,
  }));

  return { tableAvailable: true, rows };
}

export async function createJamMusiman(
  user: AuthUser,
  payload: {
    nama: string;
    tanggal_mulai: string;
    tanggal_selesai: string;
    jam_list: JamPelajaranRow[];
    keterangan: string;
    aktif: boolean;
  }
): Promise<JamMusimanRow> {
  const nama = payload.nama.trim();
  if (!nama) throw new Error('Nama jam musiman wajib diisi.');
  if (!payload.tanggal_mulai || !payload.tanggal_selesai) {
    throw new Error('Rentang tanggal mulai dan selesai wajib diisi.');
  }
  if (payload.tanggal_selesai < payload.tanggal_mulai) {
    throw new Error('Tanggal selesai tidak boleh lebih awal dari tanggal mulai.');
  }

  const cleanJam = normalizeJamListDb(payload.jam_list);
  const { data, error } = await supabase
    .from('kbm_jam_musiman')
    .insert({
      nama,
      tanggal_mulai: payload.tanggal_mulai,
      tanggal_selesai: payload.tanggal_selesai,
      jam_list: cleanJam,
      keterangan: payload.keterangan.trim(),
      aktif: payload.aktif,
      updated_at: new Date().toISOString(),
    })
    .select('id, nama, tanggal_mulai, tanggal_selesai, jam_list, keterangan, aktif, created_at, updated_at')
    .single();

  if (error) {
    const msg = (error.message || '').toLowerCase();
    if (msg.includes('kbm_jam_musiman') || msg.includes('does not exist') || msg.includes('schema cache')) {
      throw new Error(
        'Tabel kbm_jam_musiman belum tersedia. Jalankan migrasi supabase/migrations/013_kbm_jam_musiman.sql di Supabase SQL Editor.'
      );
    }
    unwrapError(error, 'Gagal menambahkan jam musiman.');
  }

  await writeAdminLog(user, 'simpan', 'kbm_jam_musiman', String(data.id), null, {
    nama,
    tanggal_mulai: payload.tanggal_mulai,
    tanggal_selesai: payload.tanggal_selesai,
    aktif: payload.aktif,
  });

  return {
    id: Number(data.id),
    nama: String(data.nama),
    tanggal_mulai: String(data.tanggal_mulai),
    tanggal_selesai: String(data.tanggal_selesai),
    jam_list: normalizeJamListDb(data.jam_list),
    keterangan: String(data.keterangan || ''),
    aktif: data.aktif !== false,
    created_at: data.created_at ? String(data.created_at) : undefined,
    updated_at: data.updated_at ? String(data.updated_at) : undefined,
  };
}

export async function updateJamMusiman(
  user: AuthUser,
  id: number,
  payload: {
    nama: string;
    tanggal_mulai: string;
    tanggal_selesai: string;
    jam_list: JamPelajaranRow[];
    keterangan: string;
    aktif: boolean;
  }
): Promise<void> {
  const nama = payload.nama.trim();
  if (!nama) throw new Error('Nama jam musiman wajib diisi.');
  if (!payload.tanggal_mulai || !payload.tanggal_selesai) {
    throw new Error('Rentang tanggal mulai dan selesai wajib diisi.');
  }
  if (payload.tanggal_selesai < payload.tanggal_mulai) {
    throw new Error('Tanggal selesai tidak boleh lebih awal dari tanggal mulai.');
  }

  const cleanJam = normalizeJamListDb(payload.jam_list);
  const { error } = await supabase
    .from('kbm_jam_musiman')
    .update({
      nama,
      tanggal_mulai: payload.tanggal_mulai,
      tanggal_selesai: payload.tanggal_selesai,
      jam_list: cleanJam,
      keterangan: payload.keterangan.trim(),
      aktif: payload.aktif,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id);

  if (error) {
    unwrapError(error, 'Gagal memperbarui jam musiman.');
  }

  await writeAdminLog(user, 'ubah', 'kbm_jam_musiman', String(id), null, {
    nama,
    tanggal_mulai: payload.tanggal_mulai,
    tanggal_selesai: payload.tanggal_selesai,
    aktif: payload.aktif,
  });
}

export async function deleteJamMusiman(user: AuthUser, id: number): Promise<void> {
  const { error } = await supabase.from('kbm_jam_musiman').delete().eq('id', id);
  if (error) {
    unwrapError(error, 'Gagal menghapus jam musiman.');
  }
  await writeAdminLog(user, 'hapus', 'kbm_jam_musiman', String(id), null, null);
}

// ========================
// KALENDER ABSENSI HARIAN
// ========================
export async function fetchKalenderAbsensi(
  startDate: string,
  endDate: string
): Promise<{ rpcAvailable: boolean; days: KalenderAbsensiDay[] }> {
  const { data, error } = await supabase.rpc('kbm_get_kalender_absensi', {
    p_start: startDate,
    p_end: endDate,
  });

  if (!error && Array.isArray(data)) {
    const days = (data as Array<Record<string, unknown>>).map((d) => ({
      tanggal: String(d.tanggal || ''),
      hari: Number(d.hari ?? 0),
      is_holiday: Boolean(d.is_holiday),
      holiday_reason: d.holiday_reason ? String(d.holiday_reason) : null,
      total_jadwal: Number(d.total_jadwal ?? 0),
      terisi: Number(d.terisi ?? 0),
    }));
    return { rpcAvailable: true, days };
  }

  // Fallback jika migrasi 014 belum dijalankan: bangun ringkasan dari kbm_libur + rawRows rekap
  const [liburRes, rekapRes] = await Promise.all([
    supabase
      .from('kbm_libur')
      .select('tanggal, tipe, keterangan')
      .gte('tanggal', startDate)
      .lte('tanggal', endDate),
    fetchRekapRange(startDate, endDate).catch(() => ({ summaries: [], rawRows: [] })),
  ]);

  const liburByDate = new Map<string, { tipe: string; keterangan: string }>();
  for (const l of (liburRes.data || []) as Array<{ tanggal: string; tipe: string; keterangan: string }>) {
    liburByDate.set(l.tanggal, { tipe: l.tipe, keterangan: l.keterangan || '' });
  }

  const slotCountByDate = new Map<string, Set<string>>();
  for (const r of rekapRes.rawRows || []) {
    if ((r.kelas_jenis || '').toLowerCase() === 'piket') continue;
    const key = r.tanggal;
    const set = slotCountByDate.get(key) || new Set<string>();
    set.add(`${r.kelas_nama}|${r.jam}`);
    slotCountByDate.set(key, set);
  }

  const days: KalenderAbsensiDay[] = [];
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);
  const startDt = new Date(Date.UTC(sy, sm - 1, sd));
  const endDt = new Date(Date.UTC(ey, em - 1, ed));
  for (let dt = new Date(startDt); dt <= endDt; dt.setUTCDate(dt.getUTCDate() + 1)) {
    const tgl = dt.toISOString().slice(0, 10);
    const hari = dt.getUTCDay();
    const lib = liburByDate.get(tgl);
    const isHoliday = lib?.tipe === 'libur' || (hari === 5 && lib?.tipe !== 'buka_khusus');
    const terisi = slotCountByDate.get(tgl)?.size || 0;
    days.push({
      tanggal: tgl,
      hari,
      is_holiday: isHoliday,
      holiday_reason:
        lib?.tipe === 'libur'
          ? lib.keterangan || 'Hari Libur'
          : hari === 5 && lib?.tipe !== 'buka_khusus'
            ? 'Libur Jumat'
            : null,
      total_jadwal: isHoliday ? 0 : terisi,
      terisi,
    });
  }

  return { rpcAvailable: false, days };
}


