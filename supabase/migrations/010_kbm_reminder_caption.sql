-- ============================================================================
-- Migrasi 010: Tambah kolom template caption WA default di kbm_reminder_settings
-- Jalankan file ini di Supabase SQL Editor.
-- ============================================================================

ALTER TABLE public.kbm_reminder_settings
  ADD COLUMN IF NOT EXISTS caption_template TEXT NOT NULL DEFAULT '';
