export const USERNAME_EMAIL_DOMAIN =
  (import.meta.env.VITE_AUTH_USERNAME_DOMAIN as string | undefined)?.trim().toLowerCase() ||
  'akun.kbmsekolah.id';

export const USERNAME_REGEX = /^[a-z0-9._-]{3,32}$/;

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidUsername(raw: string): boolean {
  return USERNAME_REGEX.test(normalizeUsername(raw));
}

/**
 * Mengubah username menjadi email internal untuk Supabase Auth.
 * Jika input sudah mengandung '@' (mis. akun Admin lama berbasis email asli),
 * input dipakai langsung apa adanya agar tetap kompatibel.
 */
export function resolveLoginEmail(identifier: string): string {
  const cleaned = identifier.trim().toLowerCase();
  if (!cleaned) return '';
  if (cleaned.includes('@')) return cleaned;
  return `${cleaned}@${USERNAME_EMAIL_DOMAIN}`;
}

/**
 * Memvalidasi identifier login (email asli atau username).
 */
export function validateLoginIdentifier(identifier: string): string | null {
  const cleaned = identifier.trim().toLowerCase();
  if (!cleaned) return 'Username atau email wajib diisi.';
  if (cleaned.includes('@')) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
      return 'Format email tidak valid.';
    }
    return null;
  }
  if (!USERNAME_REGEX.test(cleaned)) {
    return 'Username 3–32 karakter, hanya huruf kecil, angka, titik (.), garis bawah (_), atau strip (-).';
  }
  return null;
}

/**
 * Menampilkan username ringkas untuk akun internal, atau email asli untuk akun lama.
 */
export function formatAccountIdentifier(email: string): string {
  const cleaned = (email || '').trim().toLowerCase();
  const suffix = `@${USERNAME_EMAIL_DOMAIN}`;
  if (cleaned.endsWith(suffix)) {
    return cleaned.slice(0, -suffix.length);
  }
  return cleaned;
}

export function generateTemporaryPassword(length = 10): string {
  const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const array = new Uint32Array(length);
  crypto.getRandomValues(array);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[array[i] % chars.length];
  }
  return out;
}
