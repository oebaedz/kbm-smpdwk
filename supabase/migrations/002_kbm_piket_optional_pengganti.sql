-- ============================================================================
-- Migrasi 002: Guru Piket Tidak Hadir Tanpa Guru Pengganti & Tugas
-- Jalankan file pendek ini di Supabase SQL Editor.
-- ============================================================================

ALTER TABLE public.kbm_absensi
  DROP CONSTRAINT IF EXISTS chk_non_hadir_wajib;

CREATE OR REPLACE FUNCTION public.kbm_validate_absensi_row()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_kelas_jenis TEXT;
BEGIN
  IF NEW.status = 'Hadir' THEN
    NEW.pengganti_guru_id := NULL;
    NEW.tugas := NULL;
    RETURN NEW;
  END IF;

  SELECT jenis INTO v_kelas_jenis
  FROM public.kbm_kelas
  WHERE id = NEW.kelas_id;

  IF v_kelas_jenis = 'piket' THEN
    NEW.pengganti_guru_id := NULL;
    NEW.tugas := NULL;
    RETURN NEW;
  END IF;

  IF NEW.pengganti_guru_id IS NULL THEN
    RAISE EXCEPTION 'Guru pengganti wajib dipilih untuk status %.', NEW.status;
  END IF;

  IF NEW.tugas NOT IN ('Ya', 'Tidak') THEN
    RAISE EXCEPTION 'Kolom tugas (Ya/Tidak) wajib diisi untuk status %.', NEW.status;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_kbm_absensi_validate ON public.kbm_absensi;
CREATE TRIGGER trg_kbm_absensi_validate
  BEFORE INSERT OR UPDATE ON public.kbm_absensi
  FOR EACH ROW
  EXECUTE FUNCTION public.kbm_validate_absensi_row();

CREATE OR REPLACE FUNCTION public.kbm_save_absensi_batch(p_tanggal DATE, p_items JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_perm RECORD;
  v_hari SMALLINT := EXTRACT(DOW FROM p_tanggal)::SMALLINT;
  v_uid UUID := auth.uid();
  v_uname TEXT := public.kbm_current_user_name();
  v_expected_count INTEGER := 0;
  v_missing_keys TEXT[];
  v_rec RECORD;
  v_existing RECORD;
  v_kelas_jenis TEXT;
  v_saved INTEGER := 0;
  v_updated INTEGER := 0;
  v_unchanged INTEGER := 0;
  v_pengganti BIGINT;
  v_tugas TEXT;
  v_ket TEXT;
  v_key TEXT;
  v_next JSONB;
  v_was_existing BOOLEAN;
BEGIN
  SELECT * INTO v_perm FROM public.kbm_can_user_edit(p_tanggal);
  IF NOT v_perm.can_edit THEN
    RAISE EXCEPTION '%', COALESCE(v_perm.reason, 'Anda tidak memiliki izin mengubah tanggal ini.');
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Data absensi tidak boleh kosong.';
  END IF;

  CREATE TEMP TABLE tmp_expected_slots ON COMMIT DROP AS
  WITH regular_slots AS (
    SELECT DISTINCT ON (j.kelas_id, j.jam)
      j.kelas_id, j.jam, j.guru_id
    FROM public.kbm_jadwal j
    JOIN public.kbm_kelas k ON k.id = j.kelas_id
    WHERE j.hari IN (v_hari, -1)
      AND k.aktif = TRUE
      AND k.jenis <> 'piket'
      AND j.berlaku_mulai <= p_tanggal
    ORDER BY j.kelas_id, j.jam, (CASE WHEN j.hari = v_hari THEN 1 ELSE 2 END), j.berlaku_mulai DESC, j.id DESC
  ),
  piket_kelas AS (
    SELECT id FROM public.kbm_kelas WHERE jenis = 'piket' AND aktif = TRUE LIMIT 1
  ),
  piket_slots AS (
    SELECT pk_cls.id AS kelas_id, gs.jam::SMALLINT AS jam, pk.guru_id
    FROM public.kbm_piket pk
    JOIN public.kbm_guru g ON g.id = pk.guru_id
    CROSS JOIN piket_kelas pk_cls
    CROSS JOIN LATERAL generate_series(pk.jam_awal::INTEGER, pk.jam_akhir::INTEGER) AS gs(jam)
    WHERE pk.hari = v_hari
      AND g.aktif = TRUE
      AND pk.berlaku_mulai = (
        SELECT MAX(pk2.berlaku_mulai)
        FROM public.kbm_piket pk2
        WHERE pk2.guru_id = pk.guru_id AND pk2.hari = pk.hari AND pk2.berlaku_mulai <= p_tanggal
      )
  )
  SELECT kelas_id, jam, guru_id FROM regular_slots
  UNION
  SELECT kelas_id, jam, guru_id FROM piket_slots;

  SELECT COUNT(*) INTO v_expected_count FROM tmp_expected_slots;
  IF v_expected_count = 0 THEN
    RAISE EXCEPTION 'Tidak ada jadwal aktif pada tanggal ini.';
  END IF;

  CREATE TEMP TABLE tmp_incoming ON COMMIT DROP AS
  SELECT DISTINCT ON ((x->>'kelas_id')::BIGINT, (x->>'jam')::SMALLINT, (x->>'guru_id')::BIGINT)
    (x->>'kelas_id')::BIGINT AS kelas_id,
    (x->>'jam')::SMALLINT AS jam,
    (x->>'guru_id')::BIGINT AS guru_id,
    NULLIF(TRIM(COALESCE(x->>'status', '')), '') AS status,
    NULLIF(x->>'pengganti_guru_id', '')::BIGINT AS pengganti_guru_id,
    NULLIF(TRIM(COALESCE(x->>'tugas', '')), '') AS tugas,
    LEFT(TRIM(COALESCE(x->>'keterangan', '')), 500) AS keterangan
  FROM jsonb_array_elements(p_items) AS x;

  SELECT ARRAY_AGG(p_tanggal::TEXT || '|' || e.kelas_id || '|' || e.jam || '|' || e.guru_id)
  INTO v_missing_keys
  FROM tmp_expected_slots e
  LEFT JOIN tmp_incoming i
    ON i.kelas_id = e.kelas_id AND i.jam = e.jam AND i.guru_id = e.guru_id
  WHERE i.status IS NULL;

  IF v_missing_keys IS NOT NULL AND ARRAY_LENGTH(v_missing_keys, 1) > 0 THEN
    RAISE EXCEPTION 'Simpan ditolak: masih ada % baris jadwal yang status kehadirannya kosong.', ARRAY_LENGTH(v_missing_keys, 1);
  END IF;

  FOR v_rec IN SELECT * FROM tmp_incoming WHERE status IS NOT NULL LOOP
    IF v_rec.status NOT IN ('Hadir', 'Izin', 'Sakit', 'Alpha', 'Cuti') THEN
      RAISE EXCEPTION 'Status kehadiran tidak valid: %', v_rec.status;
    END IF;

    SELECT jenis INTO v_kelas_jenis FROM public.kbm_kelas WHERE id = v_rec.kelas_id;

    IF v_rec.status = 'Hadir' THEN
      v_pengganti := NULL;
      v_tugas := NULL;
      v_ket := '';
    ELSIF v_kelas_jenis = 'piket' THEN
      v_pengganti := NULL;
      v_tugas := NULL;
      v_ket := COALESCE(v_rec.keterangan, '');
    ELSE
      IF v_rec.pengganti_guru_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.kbm_guru WHERE id = v_rec.pengganti_guru_id AND aktif = TRUE
      ) THEN
        RAISE EXCEPTION 'Guru pengganti wajib dipilih dari guru aktif untuk status %.', v_rec.status;
      END IF;
      IF v_rec.tugas NOT IN ('Ya', 'Tidak') THEN
        RAISE EXCEPTION 'Kolom tugas (Ya/Tidak) wajib diisi untuk status %.', v_rec.status;
      END IF;
      v_pengganti := v_rec.pengganti_guru_id;
      v_tugas := v_rec.tugas;
      v_ket := COALESCE(v_rec.keterangan, '');
    END IF;

    v_key := p_tanggal::TEXT || '|' || v_rec.kelas_id || '|' || v_rec.jam || '|' || v_rec.guru_id;

    SELECT id, status, pengganti_guru_id, tugas, keterangan INTO v_existing
    FROM public.kbm_absensi
    WHERE tanggal = p_tanggal AND kelas_id = v_rec.kelas_id AND jam = v_rec.jam AND guru_id = v_rec.guru_id;

    v_was_existing := FOUND;

    IF v_was_existing AND v_existing.status = v_rec.status
       AND v_existing.pengganti_guru_id IS NOT DISTINCT FROM v_pengganti
       AND v_existing.tugas IS NOT DISTINCT FROM v_tugas
       AND COALESCE(v_existing.keterangan, '') = v_ket THEN
      v_unchanged := v_unchanged + 1;
      CONTINUE;
    END IF;

    INSERT INTO public.kbm_absensi (
      tanggal, kelas_id, jam, guru_id, status, pengganti_guru_id, tugas, keterangan, dibuat_oleh, diubah_oleh, diubah_pada
    )
    VALUES (
      p_tanggal, v_rec.kelas_id, v_rec.jam, v_rec.guru_id, v_rec.status, v_pengganti, v_tugas, v_ket, v_uid, v_uid, NOW()
    )
    ON CONFLICT (tanggal, kelas_id, jam, guru_id) DO UPDATE SET
      status = EXCLUDED.status,
      pengganti_guru_id = EXCLUDED.pengganti_guru_id,
      tugas = EXCLUDED.tugas,
      keterangan = EXCLUDED.keterangan,
      diubah_oleh = EXCLUDED.diubah_oleh,
      diubah_pada = NOW();

    v_next := jsonb_build_object(
      'tanggal', p_tanggal::TEXT,
      'kelas_id', v_rec.kelas_id,
      'jam', v_rec.jam,
      'guru_id', v_rec.guru_id,
      'status', v_rec.status,
      'pengganti_guru_id', v_pengganti,
      'tugas', v_tugas,
      'keterangan', v_ket
    );

    IF NOT v_was_existing THEN
      v_saved := v_saved + 1;
      INSERT INTO public.kbm_log (pengguna_id, pengguna_nama, aksi, tabel, kunci, sebelum, sesudah)
      VALUES (v_uid, v_uname, 'simpan', 'kbm_absensi', v_key, NULL, v_next);
    ELSE
      v_updated := v_updated + 1;
      INSERT INTO public.kbm_log (pengguna_id, pengguna_nama, aksi, tabel, kunci, sebelum, sesudah)
      VALUES (v_uid, v_uname, 'ubah', 'kbm_absensi', v_key, to_jsonb(v_existing), v_next);
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'savedCount', v_saved,
    'updatedCount', v_updated,
    'unchangedCount', v_unchanged
  );
END;
$$;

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

  CREATE TEMP TABLE tmp_imp (
    tanggal DATE,
    kelas_id BIGINT,
    jam SMALLINT,
    guru_id BIGINT,
    status TEXT,
    pengganti_guru_id BIGINT,
    tugas TEXT,
    keterangan TEXT
  ) ON COMMIT DROP;

  FOR v_row IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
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

    SELECT id, jenis INTO v_kelas_id, v_kelas_jenis
    FROM public.kbm_kelas
    WHERE LOWER(nama) = LOWER(TRIM(v_row->>'kelas'))
    LIMIT 1;

    SELECT id INTO v_guru_id
    FROM public.kbm_guru
    WHERE LOWER(kode) = LOWER(TRIM(v_row->>'guru')) OR LOWER(nama) = LOWER(TRIM(v_row->>'guru'))
    LIMIT 1;

    IF v_kelas_id IS NULL OR v_guru_id IS NULL OR v_jam < 1 OR v_jam > 12 OR v_status NOT IN ('Hadir', 'Izin', 'Sakit', 'Alpha', 'Cuti') THEN
      v_skipped := v_skipped + 1;
      IF ARRAY_LENGTH(v_errors, 1) IS NULL OR ARRAY_LENGTH(v_errors, 1) < 15 THEN
        v_errors := ARRAY_APPEND(v_errors, 'Baris ' || v_idx || ': kelas/guru/jam/status tidak cocok');
      END IF;
      CONTINUE;
    END IF;

    IF v_status = 'Hadir' OR v_kelas_jenis = 'piket' THEN
      v_pengganti_id := NULL;
      v_tugas := NULL;
    ELSE
      SELECT id INTO v_pengganti_id FROM public.kbm_guru
      WHERE LOWER(kode) = LOWER(TRIM(COALESCE(v_row->>'pengganti', '')))
         OR LOWER(nama) = LOWER(TRIM(COALESCE(v_row->>'pengganti', '')))
      LIMIT 1;
      IF v_pengganti_id IS NULL THEN
        v_skipped := v_skipped + 1;
        IF ARRAY_LENGTH(v_errors, 1) IS NULL OR ARRAY_LENGTH(v_errors, 1) < 15 THEN
          v_errors := ARRAY_APPEND(v_errors, 'Baris ' || v_idx || ': guru pengganti tidak ditemukan');
        END IF;
        CONTINUE;
      END IF;
      v_tugas := CASE WHEN TRIM(COALESCE(v_row->>'tugas', '')) = 'Tidak' THEN 'Tidak' ELSE 'Ya' END;
    END IF;

    v_ket := LEFT(TRIM(COALESCE(v_row->>'keterangan', '')), 500);
    INSERT INTO tmp_imp VALUES (v_tgl, v_kelas_id, v_jam, v_guru_id, v_status, v_pengganti_id, v_tugas, v_ket);
  END LOOP;

  WITH deduped AS (
    SELECT DISTINCT ON (tanggal, kelas_id, jam, guru_id)
      tanggal, kelas_id, jam, guru_id, status, pengganti_guru_id, tugas, keterangan
    FROM tmp_imp
  )
  INSERT INTO public.kbm_absensi (
    tanggal, kelas_id, jam, guru_id, status, pengganti_guru_id, tugas, keterangan, dibuat_oleh, diubah_oleh, diubah_pada
  )
  SELECT tanggal, kelas_id, jam, guru_id, status, pengganti_guru_id, tugas, keterangan, v_uid, v_uid, NOW()
  FROM deduped
  ON CONFLICT (tanggal, kelas_id, jam, guru_id) DO UPDATE SET
    status = EXCLUDED.status,
    pengganti_guru_id = EXCLUDED.pengganti_guru_id,
    tugas = EXCLUDED.tugas,
    keterangan = EXCLUDED.keterangan,
    diubah_oleh = EXCLUDED.diubah_oleh,
    diubah_pada = NOW();

  GET DIAGNOSTICS v_imported = ROW_COUNT;
  v_dups := GREATEST(0, (v_total - v_skipped) - v_imported);

  INSERT INTO public.kbm_log (pengguna_id, pengguna_nama, aksi, tabel, kunci, sebelum, sesudah)
  VALUES (
    v_uid,
    v_uname,
    'impor',
    'kbm_absensi',
    'BATCH_' || v_total,
    NULL,
    jsonb_build_object('total_input', v_total, 'imported', v_imported, 'skipped', v_skipped, 'duplicates_removed', v_dups)
  );

  RETURN jsonb_build_object(
    'totalInput', v_total,
    'imported', v_imported,
    'skipped', v_skipped,
    'duplicatesRemoved', v_dups,
    'errors', to_jsonb(v_errors)
  );
END;
$$;
