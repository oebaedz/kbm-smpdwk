-- ============================================================================
-- MIGRATION 015:
--   Aturan Fleksibel Absensi:
--   1. Status 'Hadir' (Opsi A - Dinas/Titip Tugas): boleh menyimpan keterangan,
--      tugas ('Ya'/'Tidak'/NULL), dan pengganti_guru_id secara opsional.
--      Tetap terhitung 'Hadir' di Rekap & Berita Acara (tidak dianggap kosong).
--   2. Status non-Hadir (Izin/Sakit/Alpha/Cuti, selain piket):
--      - Kolom tugas ('Ya'/'Tidak') tetap wajib.
--      - Guru pengganti wajib HANYA jika tugas = 'Ya'.
--      - Jika tugas = 'Tidak', guru pengganti boleh kosong (NULL).
--
--   Mempertahankan dukungan override pengganti cuti per kelas dari migrasi 011.
--   Jalankan file ini di Supabase SQL Editor. Tidak perlu redeploy SEF.
-- ============================================================================

-- 1. Trigger validasi baris kbm_absensi
CREATE OR REPLACE FUNCTION public.kbm_validate_absensi_row()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_kelas_jenis TEXT;
BEGIN
  SELECT jenis INTO v_kelas_jenis
  FROM public.kbm_kelas
  WHERE id = NEW.kelas_id;

  IF v_kelas_jenis = 'piket' THEN
    NEW.pengganti_guru_id := NULL;
    NEW.tugas := NULL;
    RETURN NEW;
  END IF;

  -- Kasus 1 (Opsi A - Dinas/Titip Tugas): status Hadir boleh menyimpan
  -- keterangan, tugas (opsional), dan pengganti_guru_id (opsional).
  IF NEW.status = 'Hadir' THEN
    IF NEW.tugas IS NOT NULL AND NEW.tugas NOT IN ('Ya', 'Tidak') THEN
      NEW.tugas := NULL;
    END IF;
    RETURN NEW;
  END IF;

  -- Kasus 2: non-Hadir wajib isi tugas (Ya/Tidak);
  -- pengganti wajib HANYA jika tugas = 'Ya'.
  IF NEW.tugas NOT IN ('Ya', 'Tidak') THEN
    RAISE EXCEPTION 'Kolom tugas (Ya/Tidak) wajib diisi untuk status %.', NEW.status;
  END IF;

  IF NEW.tugas = 'Ya' AND NEW.pengganti_guru_id IS NULL THEN
    RAISE EXCEPTION 'Guru pengganti wajib dipilih saat tugas = Ya untuk status %.', NEW.status;
  END IF;

  RETURN NEW;
END;
$$;

-- 2. RPC simpan batch absensi harian (dengan override cuti per kelas dari migrasi 011)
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
  v_cuti_dari BIGINT;
  v_tugas TEXT;
  v_ket TEXT;
  v_mapel TEXT;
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
  WITH regular_raw AS (
    SELECT DISTINCT ON (j.kelas_id, j.jam)
      j.kelas_id, j.jam, j.guru_id AS orig_guru_id
    FROM public.kbm_jadwal j
    JOIN public.kbm_kelas k ON k.id = j.kelas_id
    WHERE j.hari IN (v_hari, -1)
      AND k.aktif = TRUE
      AND k.jenis <> 'piket'
      AND j.berlaku_mulai <= p_tanggal
    ORDER BY j.kelas_id, j.jam, (CASE WHEN j.hari = v_hari THEN 1 ELSE 2 END), j.berlaku_mulai DESC, j.id DESC
  ),
  regular_slots AS (
    SELECT
      rr.kelas_id,
      rr.jam,
      COALESCE(cp.pengganti_guru_id, rr.orig_guru_id) AS guru_id
    FROM regular_raw rr
    LEFT JOIN LATERAL (
      SELECT c.pengganti_guru_id
      FROM public.kbm_cuti_pengalihan c
      WHERE c.guru_cuti_id = rr.orig_guru_id
        AND (c.kelas_id IS NULL OR c.kelas_id = rr.kelas_id)
        AND p_tanggal BETWEEN c.tanggal_mulai AND c.tanggal_selesai
      ORDER BY (CASE WHEN c.kelas_id = rr.kelas_id THEN 1 ELSE 2 END), c.id DESC
      LIMIT 1
    ) cp ON TRUE
  ),
  piket_kelas AS (
    SELECT id FROM public.kbm_kelas WHERE jenis = 'piket' AND aktif = TRUE LIMIT 1
  ),
  piket_slots AS (
    SELECT DISTINCT ON (pk_cls.id, gs.jam, pk.guru_id)
      pk_cls.id AS kelas_id, gs.jam::SMALLINT AS jam, pk.guru_id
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
    ORDER BY pk_cls.id, gs.jam, pk.guru_id, pk.id DESC
  )
  SELECT kelas_id, jam, guru_id FROM regular_slots
  UNION
  SELECT kelas_id, jam, guru_id FROM piket_slots;

  SELECT COUNT(*) INTO v_expected_count FROM tmp_expected_slots;
  IF v_expected_count = 0 AND NOT EXISTS (SELECT 1 FROM public.kbm_absensi WHERE tanggal = p_tanggal) THEN
    RAISE EXCEPTION 'Tidak ada jadwal aktif pada tanggal ini.';
  END IF;

  CREATE TEMP TABLE tmp_incoming ON COMMIT DROP AS
  SELECT DISTINCT ON ((x->>'kelas_id')::BIGINT, (x->>'jam')::SMALLINT, (x->>'guru_id')::BIGINT)
    (x->>'kelas_id')::BIGINT AS kelas_id,
    (x->>'jam')::SMALLINT AS jam,
    (x->>'guru_id')::BIGINT AS guru_id,
    NULLIF(x->>'cuti_dari_guru_id', '')::BIGINT AS cuti_dari_guru_id,
    LEFT(TRIM(COALESCE(x->>'mapel', '')), 120) AS mapel,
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

    IF v_kelas_jenis = 'piket' THEN
      v_pengganti := NULL;
      v_tugas := NULL;
      v_ket := COALESCE(v_rec.keterangan, '');
    ELSIF v_rec.status = 'Hadir' THEN
      -- Opsi A: status Hadir tetap boleh menyimpan keterangan dinas, tugas, & pengganti opsional
      IF v_rec.pengganti_guru_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.kbm_guru WHERE id = v_rec.pengganti_guru_id AND aktif = TRUE
      ) THEN
        RAISE EXCEPTION 'Guru pengganti harus berasal dari guru aktif.';
      END IF;
      v_pengganti := v_rec.pengganti_guru_id;
      v_tugas := CASE WHEN v_rec.tugas IN ('Ya', 'Tidak') THEN v_rec.tugas ELSE NULL END;
      v_ket := COALESCE(v_rec.keterangan, '');
    ELSE
      -- Status non-Hadir: tugas wajib (Ya/Tidak); pengganti wajib HANYA jika tugas = 'Ya'
      IF v_rec.tugas NOT IN ('Ya', 'Tidak') THEN
        RAISE EXCEPTION 'Kolom tugas (Ya/Tidak) wajib diisi untuk status %.', v_rec.status;
      END IF;
      IF v_rec.tugas = 'Ya' AND (
        v_rec.pengganti_guru_id IS NULL OR NOT EXISTS (
          SELECT 1 FROM public.kbm_guru WHERE id = v_rec.pengganti_guru_id AND aktif = TRUE
        )
      ) THEN
        RAISE EXCEPTION 'Guru pengganti wajib dipilih dari guru aktif saat tugas = Ya untuk status %.', v_rec.status;
      END IF;
      IF v_rec.pengganti_guru_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.kbm_guru WHERE id = v_rec.pengganti_guru_id AND aktif = TRUE
      ) THEN
        RAISE EXCEPTION 'Guru pengganti harus berasal dari guru aktif.';
      END IF;
      v_pengganti := v_rec.pengganti_guru_id;
      v_tugas := v_rec.tugas;
      v_ket := COALESCE(v_rec.keterangan, '');
    END IF;

    v_cuti_dari := CASE WHEN v_kelas_jenis = 'piket' THEN NULL ELSE v_rec.cuti_dari_guru_id END;
    v_mapel := CASE WHEN v_rec.mapel = '-' THEN '' ELSE COALESCE(v_rec.mapel, '') END;
    v_key := p_tanggal::TEXT || '|' || v_rec.kelas_id || '|' || v_rec.jam || '|' || v_rec.guru_id;

    SELECT id, mapel, status, pengganti_guru_id, cuti_dari_guru_id, tugas, keterangan INTO v_existing
    FROM public.kbm_absensi
    WHERE tanggal = p_tanggal AND kelas_id = v_rec.kelas_id AND jam = v_rec.jam AND guru_id = v_rec.guru_id;

    v_was_existing := FOUND;

    IF v_was_existing AND v_existing.status = v_rec.status
       AND v_existing.pengganti_guru_id IS NOT DISTINCT FROM v_pengganti
       AND v_existing.cuti_dari_guru_id IS NOT DISTINCT FROM v_cuti_dari
       AND v_existing.tugas IS NOT DISTINCT FROM v_tugas
       AND COALESCE(v_existing.keterangan, '') = v_ket THEN
      v_unchanged := v_unchanged + 1;
      CONTINUE;
    END IF;

    INSERT INTO public.kbm_absensi (
      tanggal, kelas_id, jam, guru_id, cuti_dari_guru_id, mapel, status, pengganti_guru_id, tugas, keterangan, dibuat_oleh, diubah_oleh, diubah_pada
    )
    VALUES (
      p_tanggal, v_rec.kelas_id, v_rec.jam, v_rec.guru_id, v_cuti_dari, v_mapel, v_rec.status, v_pengganti, v_tugas, v_ket, v_uid, v_uid, NOW()
    )
    ON CONFLICT (tanggal, kelas_id, jam, guru_id) DO UPDATE SET
      cuti_dari_guru_id = EXCLUDED.cuti_dari_guru_id,
      mapel = CASE WHEN EXCLUDED.mapel <> '' THEN EXCLUDED.mapel ELSE public.kbm_absensi.mapel END,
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
      'cuti_dari_guru_id', v_cuti_dari,
      'mapel', CASE WHEN v_mapel <> '' THEN v_mapel ELSE COALESCE(v_existing.mapel, '') END,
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
