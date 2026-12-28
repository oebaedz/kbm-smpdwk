-- ============================================================================
-- MIGRATION 008:
--   1. Pastikan kolom mapel tersedia di public.kbm_absensi (fix error:
--      "column a.mapel does not exist" pada Berita Acara & Input Harian)
--   2. Tambahkan kolom kota (tempat penandatangan) di public.kbm_sekolah_profil
-- ============================================================================

ALTER TABLE public.kbm_absensi
  ADD COLUMN IF NOT EXISTS mapel TEXT NOT NULL DEFAULT '';

ALTER TABLE public.kbm_sekolah_profil
  ADD COLUMN IF NOT EXISTS kota TEXT NOT NULL DEFAULT '';
