-- ============================================================================
-- MIGRATION 016:
--   Warna Teks Global Guru (kbm_guru.warna_teks)
--   - Pilihan sederhana: '' (otomatis kontras), '#000000' (hitam), '#ffffff' (putih)
--   - Dipakai konsisten bersama kbm_guru.warna di Matriks Jadwal, Reminder Harian,
--     PDF per Kelas, dan pratinjau Master Guru
--   - Tidak perlu redeploy Edge Function (SEF)
-- ============================================================================

ALTER TABLE public.kbm_guru
  ADD COLUMN IF NOT EXISTS warna_teks TEXT NOT NULL DEFAULT '';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'kbm_guru_warna_teks_check'
  ) THEN
    ALTER TABLE public.kbm_guru
      ADD CONSTRAINT kbm_guru_warna_teks_check
      CHECK (warna_teks IN ('', '#000000', '#ffffff'));
  END IF;
END $$;

CREATE OR REPLACE VIEW public.kbm_guru_publik AS
SELECT id, kode, nama, aktif, warna, warna_teks
FROM public.kbm_guru;

GRANT SELECT ON public.kbm_guru_publik TO anon, authenticated;
