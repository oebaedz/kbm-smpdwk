-- ============================================================================
-- Migrasi 009: Pengaturan Reminder Jadwal Harian Otomatis (Opsi A)
--              + Bucket Supabase Storage "jadwal-harian"
-- Jalankan file ini di Supabase SQL Editor.
-- ============================================================================

-- 1. Tabel pengaturan reminder otomatis (singleton id = 1)
CREATE TABLE IF NOT EXISTS public.kbm_reminder_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  aktif BOOLEAN NOT NULL DEFAULT FALSE,
  mode_hari TEXT NOT NULL DEFAULT 'besok' CHECK (mode_hari IN ('besok', 'hari_ini')),
  waktu_kirim TEXT NOT NULL DEFAULT '20:00', -- WIB (Asia/Jakarta), format HH:MM
  group_chat_id TEXT NOT NULL DEFAULT '',
  group_name TEXT NOT NULL DEFAULT '',
  session_name TEXT NOT NULL DEFAULT 'default',
  skip_jumat BOOLEAN NOT NULL DEFAULT TRUE,
  skip_libur BOOLEAN NOT NULL DEFAULT TRUE,
  cache_updated_at TIMESTAMPTZ,
  last_sent_at TIMESTAMPTZ,
  last_sent_status TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.kbm_reminder_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.kbm_reminder_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS kbm_reminder_admin_all ON public.kbm_reminder_settings;
CREATE POLICY kbm_reminder_admin_all
  ON public.kbm_reminder_settings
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

-- 2. Bucket Supabase Storage untuk menyimpan 6 gambar jadwal harian (hari-0.jpg .. hari-6.jpg)
INSERT INTO storage.buckets (id, name, public)
VALUES ('jadwal-harian', 'jadwal-harian', TRUE)
ON CONFLICT (id) DO UPDATE SET public = TRUE;

DROP POLICY IF EXISTS jadwal_harian_public_read ON storage.objects;
CREATE POLICY jadwal_harian_public_read
  ON storage.objects
  FOR SELECT
  TO anon, authenticated
  USING (bucket_id = 'jadwal-harian');

DROP POLICY IF EXISTS jadwal_harian_admin_insert ON storage.objects;
CREATE POLICY jadwal_harian_admin_insert
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'jadwal-harian'
    AND EXISTS (
      SELECT 1 FROM public.kbm_profil p
      WHERE p.pengguna_id = auth.uid() AND p.peran = 'admin' AND p.aktif = TRUE
    )
  );

DROP POLICY IF EXISTS jadwal_harian_admin_update ON storage.objects;
CREATE POLICY jadwal_harian_admin_update
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'jadwal-harian'
    AND EXISTS (
      SELECT 1 FROM public.kbm_profil p
      WHERE p.pengguna_id = auth.uid() AND p.peran = 'admin' AND p.aktif = TRUE
    )
  )
  WITH CHECK (
    bucket_id = 'jadwal-harian'
    AND EXISTS (
      SELECT 1 FROM public.kbm_profil p
      WHERE p.pengguna_id = auth.uid() AND p.peran = 'admin' AND p.aktif = TRUE
    )
  );

DROP POLICY IF EXISTS jadwal_harian_admin_delete ON storage.objects;
CREATE POLICY jadwal_harian_admin_delete
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'jadwal-harian'
    AND EXISTS (
      SELECT 1 FROM public.kbm_profil p
      WHERE p.pengguna_id = auth.uid() AND p.peran = 'admin' AND p.aktif = TRUE
    )
  );

-- ============================================================================
-- 3. CONTOH AKTIVASI CRON OTOMATIS (JALANKAN TERPISAH SETELAH EDGE FUNCTION
--    "send-jadwal-reminder" DI-DEPLOY)
--
--    Catatan waktu: Supabase pg_cron memakai UTC.
--    WIB = UTC + 7 jam.
--    Contoh: kirim pukul 20:00 WIB => cron '0 13 * * *' (13:00 UTC)
--            kirim pukul 06:00 WIB => cron '0 23 * * *' (23:00 UTC)
--
--    Pastikan ekstensi pg_cron & pg_net aktif, lalu sesuaikan PROJECT_REF & CRON_SECRET:
--
--    CREATE EXTENSION IF NOT EXISTS pg_cron;
--    CREATE EXTENSION IF NOT EXISTS pg_net;
--
--    SELECT cron.schedule(
--      'kirim-reminder-jadwal-harian',
--      '0 13 * * *',
--      $$
--      SELECT net.http_post(
--        url := 'https://<PROJECT_REF>.supabase.co/functions/v1/send-jadwal-reminder',
--        headers := jsonb_build_object(
--          'Content-Type', 'application/json',
--          'x-cron-secret', '<CRON_SECRET>'
--        ),
--        body := '{}'::jsonb
--      );
--      $$
--    );
-- ============================================================================
