-- ============================================================================
-- MIGRATION 012:
--   Warna Global Guru (kbm_guru.warna)
--   - Hex string opsional (mis. '#bbf7d0'), kosong '' = otomatis dari palet
--   - Dipakai konsisten di Matriks Jadwal, Reminder Harian, PDF per Kelas, dan Input Harian
-- ============================================================================

ALTER TABLE public.kbm_guru
  ADD COLUMN IF NOT EXISTS warna TEXT NOT NULL DEFAULT '';

CREATE OR REPLACE VIEW public.kbm_guru_publik AS
SELECT id, kode, nama, aktif, warna
FROM public.kbm_guru;

GRANT SELECT ON public.kbm_guru_publik TO anon, authenticated;
