-- ============================================================================
-- MIGRATION 005:
--   1. Jadwal Piket Multi-Sesi (mis. jam 1-2 & 5-8, atau 1-4 & 7-8)
--   2. Impor Absensi dengan pencocokan nama guru lebih fleksibel
--   3. Tabel & RPC Pengesahan Dokumen Kepala Sekolah (QR + WAHA + Verifikasi)
-- ============================================================================

-- 1. Ubah constraint unik kbm_piket agar 1 guru di hari & berlaku_mulai yang sama
--    dapat memiliki lebih dari 1 sesi jam piket (mis. 1-2 dan 5-8).
DO $$
DECLARE
  v_conname TEXT;
BEGIN
  FOR v_conname IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'kbm_piket'
      AND c.contype = 'u'
  LOOP
    EXECUTE format('ALTER TABLE public.kbm_piket DROP CONSTRAINT IF EXISTS %I', v_conname);
  END LOOP;
END;
$$;

ALTER TABLE public.kbm_piket
  ADD CONSTRAINT kbm_piket_guru_hari_jam_berlaku_key
  UNIQUE (guru_id, hari, jam_awal, jam_akhir, berlaku_mulai);

-- 2. Pencocokan nama guru lebih fleksibel pada kbm_import_absensi_batch
--    (tahan beda huruf besar/kecil, spasi ganda, titik/koma gelar).
CREATE OR REPLACE FUNCTION public.kbm_find_guru_id_flexible(p_input TEXT)
RETURNS BIGINT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_raw TEXT := TRIM(COALESCE(p_input, ''));
  v_norm TEXT;
  v_id BIGINT;
BEGIN
  IF v_raw = '' THEN
    RETURN NULL;
  END IF;

  -- Prioritas 1: cocok persis kode atau nama (case-insensitive)
  SELECT id INTO v_id
  FROM public.kbm_guru
  WHERE LOWER(TRIM(kode)) = LOWER(v_raw)
     OR LOWER(TRIM(nama)) = LOWER(v_raw)
  LIMIT 1;
  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;

  -- Prioritas 2: cocok tanpa tanda baca & spasi ganda (mis. "Budi Santoso S Pd" == "Budi Santoso, S.Pd.")
  v_norm := regexp_replace(LOWER(v_raw), '[^a-z0-9]+', '', 'g');
  IF v_norm <> '' THEN
    SELECT id INTO v_id
    FROM public.kbm_guru
    WHERE regexp_replace(LOWER(nama), '[^a-z0-9]+', '', 'g') = v_norm
       OR regexp_replace(LOWER(kode), '[^a-z0-9]+', '', 'g') = v_norm
    LIMIT 1;
  END IF;

  RETURN v_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.kbm_find_guru_id_flexible(TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.kbm_import_absensi_batch(p_rows JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_uname TEXT := public.kbm_current_user_name();
  v_total INTEGER := 0;
  v_imported INTEGER := 0;
  v_skipped INTEGER := 0;
  v_dups INTEGER := 0;
  v_errors TEXT[] := ARRAY[]::TEXT[];
  v_idx INTEGER := 0;
  v_row JSONB;
  v_tgl DATE;
  v_kelas_id BIGINT;
  v_kelas_jenis TEXT;
  v_guru_id BIGINT;
  v_pengganti_id BIGINT;
  v_jam SMALLINT;
  v_mapel TEXT;
  v_status TEXT;
  v_tugas TEXT;
  v_ket TEXT;
BEGIN
  IF NOT public.kbm_is_admin() THEN
    RAISE EXCEPTION 'Hanya Admin yang dapat melakukan impor data lama.';
  END IF;

  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'Format baris impor tidak valid.';
  END IF;

  v_total := jsonb_array_length(p_rows);
  IF v_total > 5000 THEN
    RAISE EXCEPTION 'Maksimal 5.000 baris per impor.';
  END IF;

  CREATE TEMP TABLE IF NOT EXISTS tmp_imp (
    tanggal DATE,
    kelas_id BIGINT,
    jam SMALLINT,
    guru_id BIGINT,
    mapel TEXT,
    status TEXT,
    pengganti_guru_id BIGINT,
    tugas TEXT,
    keterangan TEXT
  ) ON COMMIT DROP;
  TRUNCATE tmp_imp;

  FOR v_row IN SELECT * FROM jsonb_array_elements(p_rows)
  LOOP
    v_idx := v_idx + 1;
    IF NULLIF(TRIM(COALESCE(v_row->>'tanggal', '')), '') IS NULL
       OR NULLIF(TRIM(COALESCE(v_row->>'kelas', '')), '') IS NULL
       OR NULLIF(TRIM(COALESCE(v_row->>'guru', '')), '') IS NULL
       OR NULLIF(TRIM(COALESCE(v_row->>'status', '')), '') IS NULL THEN
      v_skipped := v_skipped + 1;
      CONTINUE;
    END IF;

    BEGIN
      v_tgl := (TRIM(v_row->>'tanggal'))::DATE;
    EXCEPTION WHEN OTHERS THEN
      v_skipped := v_skipped + 1;
      IF ARRAY_LENGTH(v_errors, 1) IS NULL OR ARRAY_LENGTH(v_errors, 1) < 15 THEN
        v_errors := ARRAY_APPEND(v_errors, 'Baris ' || v_idx || ': tanggal tidak valid');
      END IF;
      CONTINUE;
    END;

    v_jam := COALESCE(NULLIF(TRIM(v_row->>'jam'), ''), '0')::SMALLINT;
    v_status := TRIM(v_row->>'status');
    v_mapel := LEFT(TRIM(COALESCE(v_row->>'mapel', '')), 120);
    IF v_mapel = '-' THEN
      v_mapel := '';
    END IF;

    SELECT id, jenis INTO v_kelas_id, v_kelas_jenis
    FROM public.kbm_kelas
    WHERE LOWER(nama) = LOWER(TRIM(v_row->>'kelas'))
    LIMIT 1;

    v_guru_id := public.kbm_find_guru_id_flexible(v_row->>'guru');

    IF v_kelas_id IS NULL OR v_guru_id IS NULL OR v_jam < 1 OR v_jam > 12 OR v_status NOT IN ('Hadir', 'Izin', 'Sakit', 'Alpha', 'Cuti') THEN
      v_skipped := v_skipped + 1;
      IF ARRAY_LENGTH(v_errors, 1) IS NULL OR ARRAY_LENGTH(v_errors, 1) < 15 THEN
        v_errors := ARRAY_APPEND(v_errors, 'Baris ' || v_idx || ': kelas/guru/jam/status tidak cocok');
      END IF;
      CONTINUE;
    END IF;

    IF v_kelas_jenis = 'piket' AND v_mapel = '' THEN
      v_mapel := 'Guru Piket';
    END IF;

    IF v_status = 'Hadir' OR v_kelas_jenis = 'piket' THEN
      v_pengganti_id := NULL;
      v_tugas := NULL;
    ELSE
      IF NULLIF(TRIM(COALESCE(v_row->>'pengganti', '')), '') IS NULL THEN
        v_pengganti_id := NULL;
      ELSE
        v_pengganti_id := public.kbm_find_guru_id_flexible(v_row->>'pengganti');
        IF v_pengganti_id IS NULL THEN
          v_skipped := v_skipped + 1;
          IF ARRAY_LENGTH(v_errors, 1) IS NULL OR ARRAY_LENGTH(v_errors, 1) < 15 THEN
            v_errors := ARRAY_APPEND(v_errors, 'Baris ' || v_idx || ': guru pengganti tidak ditemukan');
          END IF;
          CONTINUE;
        END IF;
      END IF;
      v_tugas := CASE WHEN TRIM(COALESCE(v_row->>'tugas', '')) = 'Tidak' THEN 'Tidak' ELSE 'Ya' END;
    END IF;

    v_ket := LEFT(TRIM(COALESCE(v_row->>'keterangan', '')), 500);
    INSERT INTO tmp_imp VALUES (v_tgl, v_kelas_id, v_jam, v_guru_id, v_mapel, v_status, v_pengganti_id, v_tugas, v_ket);
  END LOOP;

  WITH deduped AS (
    SELECT DISTINCT ON (tanggal, kelas_id, jam, guru_id)
      tanggal, kelas_id, jam, guru_id, mapel, status, pengganti_guru_id, tugas, keterangan
    FROM tmp_imp
  )
  INSERT INTO public.kbm_absensi (
    tanggal, kelas_id, jam, guru_id, mapel, status, pengganti_guru_id, tugas, keterangan, dibuat_oleh, diubah_oleh, diubah_pada
  )
  SELECT tanggal, kelas_id, jam, guru_id, mapel, status, pengganti_guru_id, tugas, keterangan, v_uid, v_uid, NOW()
  FROM deduped
  ON CONFLICT (tanggal, kelas_id, jam, guru_id) DO UPDATE SET
    mapel = CASE WHEN EXCLUDED.mapel <> '' THEN EXCLUDED.mapel ELSE public.kbm_absensi.mapel END,
    status = EXCLUDED.status,
    pengganti_guru_id = EXCLUDED.pengganti_guru_id,
    tugas = EXCLUDED.tugas,
    keterangan = EXCLUDED.keterangan,
    diubah_oleh = v_uid,
    diubah_pada = NOW();

  GET DIAGNOSTICS v_imported = ROW_COUNT;
  SELECT GREATEST(0, (SELECT COUNT(*) FROM tmp_imp) - v_imported) INTO v_dups;

  INSERT INTO public.kbm_log (pengguna_id, pengguna_nama, aksi, tabel, kunci, sebelum, sesudah)
  VALUES (
    v_uid, v_uname, 'impor', 'kbm_absensi', 'batch-csv', NULL,
    jsonb_build_object('total', v_total, 'imported', v_imported, 'duplicates', v_dups, 'skipped', v_skipped)
  );

  RETURN jsonb_build_object(
    'total', v_total,
    'imported', v_imported,
    'duplicates', v_dups,
    'skipped', v_skipped,
    'errors', to_jsonb(v_errors)
  );
END;
$$;

-- 3. Tabel Pengesahan Dokumen Kepala Sekolah (QR + WAHA + Verifikasi Publik)
CREATE TABLE IF NOT EXISTS public.kbm_dokumen_pengesahan (
  id BIGSERIAL PRIMARY KEY,
  kode TEXT NOT NULL UNIQUE,
  jenis TEXT NOT NULL DEFAULT 'rekap_guru',
  judul TEXT NOT NULL,
  periode_mulai DATE NOT NULL,
  periode_selesai DATE NOT NULL,
  periode_label TEXT NOT NULL DEFAULT '',
  include_piket BOOLEAN NOT NULL DEFAULT FALSE,
  total_guru INTEGER NOT NULL DEFAULT 0,
  total_hadir INTEGER NOT NULL DEFAULT 0,
  total_jam_efektif INTEGER NOT NULL DEFAULT 0,
  persentase NUMERIC(5, 1) NOT NULL DEFAULT 0,
  ringkasan_json JSONB NOT NULL DEFAULT '[]'::JSONB,
  status TEXT NOT NULL DEFAULT 'menunggu' CHECK (status IN ('menunggu', 'disahkan', 'ditolak')),
  token_hash TEXT NOT NULL,
  nomor_hp_kepala TEXT NOT NULL DEFAULT '',
  nama_kepala TEXT NOT NULL DEFAULT '',
  dibuat_oleh UUID,
  dibuat_oleh_nama TEXT NOT NULL DEFAULT '',
  dibuat_pada TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  disahkan_pada TIMESTAMPTZ,
  catatan_kepala TEXT NOT NULL DEFAULT '',
  kadaluarsa_pada TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '7 days')
);

ALTER TABLE public.kbm_dokumen_pengesahan ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS kbm_pengesahan_select_auth ON public.kbm_dokumen_pengesahan;
CREATE POLICY kbm_pengesahan_select_auth ON public.kbm_dokumen_pengesahan
  FOR SELECT USING (public.kbm_is_active_user());

-- Helper internal SHA-256 hex (built-in Postgres, tanpa perlu ekstensi pgcrypto)
CREATE OR REPLACE FUNCTION public.kbm_sha256_hex(p_text TEXT)
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
AS $$
  SELECT encode(sha256(convert_to(COALESCE(p_text, ''), 'UTF8')), 'hex');
$$;

-- Ajukan pengesahan dokumen (hanya user aktif: admin/petugas)
CREATE OR REPLACE FUNCTION public.kbm_ajukan_pengesahan(
  p_kode TEXT,
  p_token TEXT,
  p_judul TEXT,
  p_periode_mulai DATE,
  p_periode_selesai DATE,
  p_periode_label TEXT,
  p_include_piket BOOLEAN,
  p_total_guru INTEGER,
  p_total_hadir INTEGER,
  p_total_jam_efektif INTEGER,
  p_persentase NUMERIC,
  p_ringkasan JSONB,
  p_nomor_hp_kepala TEXT,
  p_nama_kepala TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_uname TEXT := public.kbm_current_user_name();
  v_row public.kbm_dokumen_pengesahan;
BEGIN
  IF NOT public.kbm_is_active_user() THEN
    RAISE EXCEPTION 'Autentikasi diperlukan untuk mengajukan pengesahan.';
  END IF;
  IF LENGTH(TRIM(COALESCE(p_kode, ''))) < 6 THEN
    RAISE EXCEPTION 'Kode dokumen tidak valid.';
  END IF;
  IF LENGTH(TRIM(COALESCE(p_token, ''))) < 20 THEN
    RAISE EXCEPTION 'Token pengesahan terlalu pendek.';
  END IF;

  INSERT INTO public.kbm_dokumen_pengesahan (
    kode, jenis, judul, periode_mulai, periode_selesai, periode_label,
    include_piket, total_guru, total_hadir, total_jam_efektif, persentase,
    ringkasan_json, status, token_hash, nomor_hp_kepala, nama_kepala,
    dibuat_oleh, dibuat_oleh_nama, dibuat_pada, kadaluarsa_pada
  ) VALUES (
    UPPER(TRIM(p_kode)),
    'rekap_guru',
    LEFT(TRIM(COALESCE(p_judul, 'Rekapitulasi Kehadiran Guru')), 160),
    p_periode_mulai,
    p_periode_selesai,
    LEFT(TRIM(COALESCE(p_periode_label, '')), 80),
    COALESCE(p_include_piket, FALSE),
    GREATEST(0, COALESCE(p_total_guru, 0)),
    GREATEST(0, COALESCE(p_total_hadir, 0)),
    GREATEST(0, COALESCE(p_total_jam_efektif, 0)),
    COALESCE(p_persentase, 0),
    COALESCE(p_ringkasan, '[]'::JSONB),
    'menunggu',
    public.kbm_sha256_hex(TRIM(p_token)),
    LEFT(TRIM(COALESCE(p_nomor_hp_kepala, '')), 30),
    LEFT(TRIM(COALESCE(p_nama_kepala, '')), 120),
    v_uid,
    v_uname,
    NOW(),
    NOW() + INTERVAL '7 days'
  )
  RETURNING * INTO v_row;

  INSERT INTO public.kbm_log (pengguna_id, pengguna_nama, aksi, tabel, kunci, sebelum, sesudah)
  VALUES (
    v_uid, v_uname, 'simpan', 'kbm_dokumen_pengesahan', v_row.kode, NULL,
    jsonb_build_object(
      'kode', v_row.kode,
      'judul', v_row.judul,
      'periode', v_row.periode_mulai::TEXT || ' s.d. ' || v_row.periode_selesai::TEXT,
      'status', v_row.status
    )
  );

  RETURN jsonb_build_object(
    'kode', v_row.kode,
    'status', v_row.status,
    'dibuat_pada', v_row.dibuat_pada,
    'kadaluarsa_pada', v_row.kadaluarsa_pada
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.kbm_ajukan_pengesahan(
  TEXT, TEXT, TEXT, DATE, DATE, TEXT, BOOLEAN, INTEGER, INTEGER, INTEGER, NUMERIC, JSONB, TEXT, TEXT
) TO authenticated;

-- Verifikasi dokumen publik (TANPA token_hash dan TANPA nomor HP kepala sekolah)
CREATE OR REPLACE FUNCTION public.kbm_verifikasi_dokumen(p_kode TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.kbm_dokumen_pengesahan;
BEGIN
  SELECT * INTO v_row
  FROM public.kbm_dokumen_pengesahan
  WHERE UPPER(kode) = UPPER(TRIM(COALESCE(p_kode, '')))
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'kode', v_row.kode,
    'jenis', v_row.jenis,
    'judul', v_row.judul,
    'periode_mulai', v_row.periode_mulai::TEXT,
    'periode_selesai', v_row.periode_selesai::TEXT,
    'periode_label', v_row.periode_label,
    'include_piket', v_row.include_piket,
    'total_guru', v_row.total_guru,
    'total_hadir', v_row.total_hadir,
    'total_jam_efektif', v_row.total_jam_efektif,
    'persentase', v_row.persentase,
    'ringkasan', v_row.ringkasan_json,
    'status', v_row.status,
    'nama_kepala', v_row.nama_kepala,
    'dibuat_oleh_nama', v_row.dibuat_oleh_nama,
    'dibuat_pada', v_row.dibuat_pada,
    'disahkan_pada', v_row.disahkan_pada,
    'catatan_kepala', v_row.catatan_kepala,
    'kadaluarsa_pada', v_row.kadaluarsa_pada
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.kbm_verifikasi_dokumen(TEXT) TO anon, authenticated;

-- Pengesahan dokumen oleh Kepala Sekolah lewat token rahasia satu kali pakai
CREATE OR REPLACE FUNCTION public.kbm_sahkan_dokumen(
  p_kode TEXT,
  p_token TEXT,
  p_aksi TEXT DEFAULT 'setujui',
  p_catatan TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.kbm_dokumen_pengesahan;
  v_next_status TEXT;
BEGIN
  SELECT * INTO v_row
  FROM public.kbm_dokumen_pengesahan
  WHERE UPPER(kode) = UPPER(TRIM(COALESCE(p_kode, '')))
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Dokumen dengan kode tersebut tidak ditemukan.';
  END IF;

  IF v_row.token_hash <> public.kbm_sha256_hex(TRIM(COALESCE(p_token, ''))) THEN
    RAISE EXCEPTION 'Tautan pengesahan tidak valid.';
  END IF;

  IF v_row.status <> 'menunggu' THEN
    RAISE EXCEPTION 'Dokumen ini sudah diproses sebelumnya (status: %).', v_row.status;
  END IF;

  IF v_row.kadaluarsa_pada < NOW() THEN
    RAISE EXCEPTION 'Tautan pengesahan sudah kedaluwarsa. Ajukan pengesahan ulang.';
  END IF;

  v_next_status := CASE WHEN LOWER(TRIM(COALESCE(p_aksi, ''))) = 'tolak' THEN 'ditolak' ELSE 'disahkan' END;

  UPDATE public.kbm_dokumen_pengesahan
  SET status = v_next_status,
      disahkan_pada = NOW(),
      catatan_kepala = LEFT(TRIM(COALESCE(p_catatan, '')), 300)
  WHERE id = v_row.id
  RETURNING * INTO v_row;

  RETURN public.kbm_verifikasi_dokumen(v_row.kode);
END;
$$;

GRANT EXECUTE ON FUNCTION public.kbm_sahkan_dokumen(TEXT, TEXT, TEXT, TEXT) TO anon, authenticated;
