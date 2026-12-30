-- ============================================================================
-- Migrasi 013: Jam Pelajaran Default (DB) & Jam Musiman (mis. Ramadhan/Ujian)
-- Jalankan file ini di Supabase SQL Editor.
-- ============================================================================

-- 1. Pengaturan default jam pelajaran & info cetak matriks (singleton id = 1)
CREATE TABLE IF NOT EXISTS public.kbm_jadwal_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  judul TEXT NOT NULL DEFAULT 'JADWAL PELAJARAN',
  catatan TEXT NOT NULL DEFAULT '',
  jam_list JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.kbm_jadwal_settings (id, judul, catatan, jam_list)
VALUES (
  1,
  'JADWAL PELAJARAN',
  '',
  '[
    {"jam":"1","seninSabtu":"09.45–10.10","ahad":"08.45–09.10"},
    {"jam":"2","seninSabtu":"10.10–10.35","ahad":"09.10–09.35"},
    {"jam":"3","seninSabtu":"10.35–11.00","ahad":"09.35–10.00"},
    {"jam":"4","seninSabtu":"11.00–11.25","ahad":"10.00–10.25"},
    {"jam":"5","seninSabtu":"12.20–12.45","ahad":"10.40–11.05"},
    {"jam":"6","seninSabtu":"12.45–13.10","ahad":"11.05–11.30"},
    {"jam":"7","seninSabtu":"13.10–13.35","ahad":"11.30–11.55"},
    {"jam":"8","seninSabtu":"13.35–14.00","ahad":"11.55–12.20"}
  ]'::jsonb
)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.kbm_jadwal_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS kbm_jadwal_settings_read_all ON public.kbm_jadwal_settings;
CREATE POLICY kbm_jadwal_settings_read_all
  ON public.kbm_jadwal_settings
  FOR SELECT
  TO anon, authenticated
  USING (TRUE);

DROP POLICY IF EXISTS kbm_jadwal_settings_admin_write ON public.kbm_jadwal_settings;
CREATE POLICY kbm_jadwal_settings_admin_write
  ON public.kbm_jadwal_settings
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.kbm_profil p
      WHERE p.pengguna_id = auth.uid() AND p.peran = 'admin' AND p.aktif = TRUE
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.kbm_profil p
      WHERE p.pengguna_id = auth.uid() AND p.peran = 'admin' AND p.aktif = TRUE
    )
  );

-- 2. Jam Musiman (override rentang tanggal, mis. Ramadhan, PTS/PAS, dll.)
CREATE TABLE IF NOT EXISTS public.kbm_jam_musiman (
  id BIGSERIAL PRIMARY KEY,
  nama TEXT NOT NULL,
  tanggal_mulai DATE NOT NULL,
  tanggal_selesai DATE NOT NULL,
  jam_list JSONB NOT NULL DEFAULT '[]'::jsonb,
  keterangan TEXT NOT NULL DEFAULT '',
  aktif BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_jam_musiman_range CHECK (tanggal_selesai >= tanggal_mulai)
);

CREATE INDEX IF NOT EXISTS idx_kbm_jam_musiman_dates
  ON public.kbm_jam_musiman (tanggal_mulai, tanggal_selesai)
  WHERE aktif = TRUE;

ALTER TABLE public.kbm_jam_musiman ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS kbm_jam_musiman_read_all ON public.kbm_jam_musiman;
CREATE POLICY kbm_jam_musiman_read_all
  ON public.kbm_jam_musiman
  FOR SELECT
  TO anon, authenticated
  USING (TRUE);

DROP POLICY IF EXISTS kbm_jam_musiman_admin_write ON public.kbm_jam_musiman;
CREATE POLICY kbm_jam_musiman_admin_write
  ON public.kbm_jam_musiman
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.kbm_profil p
      WHERE p.pengguna_id = auth.uid() AND p.peran = 'admin' AND p.aktif = TRUE
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.kbm_profil p
      WHERE p.pengguna_id = auth.uid() AND p.peran = 'admin' AND p.aktif = TRUE
    )
  );

GRANT SELECT ON public.kbm_jadwal_settings TO anon, authenticated;
GRANT SELECT ON public.kbm_jam_musiman TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.kbm_jadwal_settings TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.kbm_jam_musiman TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.kbm_jam_musiman_id_seq TO authenticated;
