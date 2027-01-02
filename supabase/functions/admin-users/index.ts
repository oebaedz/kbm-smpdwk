// Supabase Edge Function: admin-users
// Deploy via Supabase CLI:
//   supabase functions deploy admin-users
//
// Env vars otomatis tersedia di runtime Supabase Edge Functions:
//   SUPABASE_URL
//   SUPABASE_ANON_KEY
//   SUPABASE_SERVICE_ROLE_KEY
//
// Env vars opsional (set via `supabase secrets set`):
//   ALLOWED_ORIGINS="https://app-anda.com,https://preview-anda.run.app"
//   AUTH_USERNAME_DOMAIN="akun.kbmsekolah.id"

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const USERNAME_DOMAIN = (
  Deno.env.get('AUTH_USERNAME_DOMAIN') || 'akun.kbmsekolah.id'
)
  .trim()
  .toLowerCase();

function normalizeOrigin(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .replace(/\/+$/, '');
  if (!cleaned) return '';
  try {
    return new URL(cleaned).origin.toLowerCase();
  } catch {
    return cleaned.toLowerCase();
  }
}

const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') || '')
  .split(',')
  .map(normalizeOrigin)
  .filter(Boolean);

const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getCorsHeaders(req: Request): Record<string, string> {
  const origin = (req.headers.get('Origin') || '').trim();
  const normalizedOrigin = normalizeOrigin(origin);
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };

  if (ALLOWED_ORIGINS.length > 0) {
    if (normalizedOrigin && ALLOWED_ORIGINS.includes(normalizedOrigin)) {
      headers['Access-Control-Allow-Origin'] = origin;
    }
    return headers;
  }

  // Fallback saat ALLOWED_ORIGINS belum diatur: hanya izinkan origin https atau localhost.
  if (
    origin &&
    (origin.startsWith('https://') ||
      origin.startsWith('http://localhost:') ||
      origin.startsWith('http://127.0.0.1:'))
  ) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function jsonResponse(
  req: Request,
  status: number,
  payload: Record<string, unknown>
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...getCorsHeaders(req),
      'Content-Type': 'application/json',
    },
  });
}

function resolveIdentifierToEmail(raw: string): {
  email: string | null;
  error: string | null;
} {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) {
    return { email: null, error: 'Username atau email wajib diisi.' };
  }
  if (cleaned.includes('@')) {
    if (!EMAIL_RE.test(cleaned)) {
      return { email: null, error: 'Format email tidak valid.' };
    }
    return { email: cleaned, error: null };
  }
  if (!USERNAME_RE.test(cleaned)) {
    return {
      email: null,
      error:
        'Username harus 3–32 karakter (huruf kecil, angka, titik, underscore, atau strip).',
    };
  }
  return { email: `${cleaned}@${USERNAME_DOMAIN}`, error: null };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: getCorsHeaders(req) });
  }

  if (req.method !== 'POST') {
    return jsonResponse(req, 405, { error: 'Metode tidak diizinkan.' });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
    return jsonResponse(req, 500, {
      error: 'Konfigurasi server Supabase Edge Function belum lengkap.',
    });
  }

  const authHeader = req.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return jsonResponse(req, 401, { error: 'Autentikasi diperlukan.' });
  }

  // 1. Verifikasi JWT pemanggil memakai client anon dengan Authorization header
  const callerClient = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userErr } = await callerClient.auth.getUser();
  if (userErr || !userData.user) {
    return jsonResponse(req, 401, {
      error: 'Sesi tidak valid atau sudah kedaluwarsa. Silakan masuk ulang.',
    });
  }

  const callerId = userData.user.id;

  // 2. Verifikasi bahwa pemanggil adalah Admin aktif di kbm_profil
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: callerProfil, error: profilErr } = await adminClient
    .from('kbm_profil')
    .select('pengguna_id, nama, peran, aktif')
    .eq('pengguna_id', callerId)
    .maybeSingle();

  if (
    profilErr ||
    !callerProfil ||
    !callerProfil.aktif ||
    callerProfil.peran !== 'admin'
  ) {
    return jsonResponse(req, 403, {
      error: 'Hanya Admin aktif yang dapat mengelola akun.',
    });
  }

  const callerNama = (callerProfil.nama as string) || 'Admin';

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse(req, 400, { error: 'Payload JSON tidak valid.' });
  }

  const action = typeof body.action === 'string' ? body.action : '';

  // ========================
  // ACTION: CREATE
  // ========================
  if (action === 'create') {
    const rawIdentifier =
      typeof body.identifier === 'string'
        ? body.identifier
        : typeof body.email === 'string'
        ? body.email
        : '';
    const { email, error: idErr } = resolveIdentifierToEmail(rawIdentifier);
    if (idErr || !email) {
      return jsonResponse(req, 400, { error: idErr || 'Identifier tidak valid.' });
    }

    const nama = typeof body.nama === 'string' ? body.nama.trim() : '';
    const peran = body.peran === 'admin' ? 'admin' : body.peran === 'petugas' ? 'petugas' : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const rawGuruId = body.guru_id;
    const guruId =
      peran === 'petugas' && rawGuruId !== null && rawGuruId !== undefined
        ? Number(rawGuruId)
        : null;

    if (!nama || nama.length > 120) {
      return jsonResponse(req, 400, { error: 'Nama lengkap wajib diisi (maks. 120 karakter).' });
    }
    if (!peran) {
      return jsonResponse(req, 400, { error: 'Peran harus admin atau petugas.' });
    }
    if (password.length < 6) {
      return jsonResponse(req, 400, { error: 'Kata sandi minimal 6 karakter.' });
    }
    if (peran === 'petugas' && (!guruId || !Number.isInteger(guruId) || guruId <= 0)) {
      return jsonResponse(req, 400, { error: 'Akun Petugas wajib ditautkan ke data guru.' });
    }

    const { data: created, error: createErr } =
      await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {
          nama,
          username: rawIdentifier.trim().toLowerCase().includes('@')
            ? undefined
            : rawIdentifier.trim().toLowerCase(),
        },
      });

    if (createErr || !created.user?.id) {
      const msg = createErr?.message || 'Gagal membuat akun di Supabase Auth.';
      const status = msg.toLowerCase().includes('already') ? 409 : 400;
      return jsonResponse(req, status, { error: msg });
    }

    const newUserId = created.user.id;

    const { error: insertErr } = await adminClient.from('kbm_profil').upsert({
      pengguna_id: newUserId,
      email,
      nama,
      peran,
      guru_id: peran === 'petugas' ? guruId : null,
      aktif: true,
    });

    if (insertErr) {
      // Rollback auth user agar tidak meninggalkan akun yatim tanpa profil
      await adminClient.auth.admin.deleteUser(newUserId).catch(() => {});
      return jsonResponse(req, 500, {
        error: `Gagal menyimpan profil akun: ${insertErr.message}`,
      });
    }

    await adminClient.from('kbm_log').insert({
      pengguna_id: callerId,
      pengguna_nama: callerNama,
      aksi: 'simpan',
      tabel: 'kbm_profil',
      kunci: email,
      sebelum: null,
      sesudah: { email, nama, peran, guru_id: peran === 'petugas' ? guruId : null },
    });

    return jsonResponse(req, 200, {
      ok: true,
      pengguna_id: newUserId,
      email,
    });
  }

  // ========================
  // ACTION: RESET PASSWORD
  // ========================
  if (action === 'reset_password') {
    const targetId = typeof body.pengguna_id === 'string' ? body.pengguna_id.trim() : '';
    const newPassword = typeof body.password === 'string' ? body.password : '';

    if (!UUID_RE.test(targetId)) {
      return jsonResponse(req, 400, { error: 'ID pengguna tidak valid.' });
    }
    if (newPassword.length < 6) {
      return jsonResponse(req, 400, { error: 'Kata sandi baru minimal 6 karakter.' });
    }

    const { data: targetProfil } = await adminClient
      .from('kbm_profil')
      .select('email, nama')
      .eq('pengguna_id', targetId)
      .maybeSingle();

    if (!targetProfil) {
      return jsonResponse(req, 404, { error: 'Profil akun tidak ditemukan.' });
    }

    const { error: updateErr } = await adminClient.auth.admin.updateUserById(
      targetId,
      { password: newPassword, email_confirm: true }
    );

    if (updateErr) {
      return jsonResponse(req, 400, {
        error: updateErr.message || 'Gagal mereset kata sandi.',
      });
    }

    // Jangan pernah mencatat kata sandi ke kbm_log
    await adminClient.from('kbm_log').insert({
      pengguna_id: callerId,
      pengguna_nama: callerNama,
      aksi: 'ubah',
      tabel: 'kbm_profil',
      kunci: (targetProfil.email as string) || targetId,
      sebelum: null,
      sesudah: { reset_password: true, nama: targetProfil.nama },
    });

    return jsonResponse(req, 200, { ok: true });
  }

  // ========================
  // ACTION: DELETE (PERMANEN)
  // ========================
  if (action === 'delete') {
    const targetId = typeof body.pengguna_id === 'string' ? body.pengguna_id.trim() : '';

    if (!UUID_RE.test(targetId)) {
      return jsonResponse(req, 400, { error: 'ID pengguna tidak valid.' });
    }
    if (targetId === callerId) {
      return jsonResponse(req, 400, {
        error: 'Anda tidak dapat menghapus akun Anda sendiri.',
      });
    }

    const { data: targetProfil } = await adminClient
      .from('kbm_profil')
      .select('email, nama, peran')
      .eq('pengguna_id', targetId)
      .maybeSingle();

    const { error: delAuthErr } = await adminClient.auth.admin.deleteUser(targetId);
    if (delAuthErr && !delAuthErr.message.toLowerCase().includes('not found')) {
      return jsonResponse(req, 400, {
        error: delAuthErr.message || 'Gagal menghapus akun dari Supabase Auth.',
      });
    }

    // Pastikan profil ikut terhapus (jika FK ON DELETE CASCADE tidak aktif)
    await adminClient.from('kbm_profil').delete().eq('pengguna_id', targetId);

    await adminClient.from('kbm_log').insert({
      pengguna_id: callerId,
      pengguna_nama: callerNama,
      aksi: 'hapus',
      tabel: 'kbm_profil',
      kunci: (targetProfil?.email as string) || targetId,
      sebelum: targetProfil || { pengguna_id: targetId },
      sesudah: null,
    });

    return jsonResponse(req, 200, { ok: true });
  }

  return jsonResponse(req, 400, { error: `Aksi "${action}" tidak dikenali.` });
});
