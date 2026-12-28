-- ============================================================================
-- MIGRATION 007:
--   Pengalihan Jadwal Sementara untuk Guru Cuti (Master Cuti & Pengganti Tetap)
--   1. Tabel public.kbm_cuti_pengalihan (guru_cuti -> pengganti_tetap per rentang tanggal)
--   2. Kolom cuti_dari_guru_id di public.kbm_absensi
--   3. Update kbm_get_daily_schedule & kbm_save_absensi_batch:
--      - Jam mengajar guru cuti dialihkan sementara ke pengganti tetap
--      - Petugas piket tetap mengabsen kehadiran guru pengganti (H/I/S/A)
--   4. Update kbm_get_berita_acara: tampilkan label penggantian cuti
--   5. Update kbm_get_rekap (Opsi 1 - terpisah):
--      - Guru yang cuti tetap muncul di rekap dengan jumlah jam Cuti
--      - Guru pengganti memiliki kolom Ganti (ganti_hadir / ganti_total) terpisah
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.kbm_cuti_pengalihan (
  id BIGSERIAL PRIMARY KEY,
  guru_cuti_id BIGINT NOT NULL REFERENCES public.kbm_guru(id) ON DELETE CASCADE,
  pengganti_guru_id BIGINT NOT NULL REFERENCES public.kbm_guru(id) ON DELETE CASCADE,
  tanggal_mulai DATE NOT NULL,
  tanggal_selesai DATE NOT NULL,
  keterangan TEXT NOT NULL DEFAULT '',
  dibuat_oleh UUID,
  dibuat_pada TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (tanggal_selesai >= tanggal_mulai),
  CHECK (guru_cuti_id <> pengganti_guru_id)
);

CREATE INDEX IF NOT EXISTS idx_kbm_cuti_pengalihan_range
  ON public.kbm_cuti_pengalihan (tanggal_mulai, tanggal_selesai, guru_cuti_id);

ALTER TABLE public.kbm_cuti_pengalihan ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS kbm_cuti_select_all ON public.kbm_cuti_pengalihan;
CREATE POLICY kbm_cuti_select_all ON public.kbm_cuti_pengalihan
  FOR SELECT USING (TRUE);

DROP POLICY IF EXISTS kbm_cuti_admin_all ON public.kbm_cuti_pengalihan;
CREATE POLICY kbm_cuti_admin_all ON public.kbm_cuti_pengalihan
  FOR ALL USING (public.kbm_is_admin()) WITH CHECK (public.kbm_is_admin());

ALTER TABLE public.kbm_absensi
  ADD COLUMN IF NOT EXISTS mapel TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS cuti_dari_guru_id BIGINT REFERENCES public.kbm_guru(id) ON DELETE SET NULL;

-- ----------------------------------------------------------------------------
-- kbm_get_daily_schedule: dukung pengalihan sementara jam mengajar guru cuti
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kbm_get_daily_schedule(p_tanggal DATE)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hari SMALLINT := EXTRACT(DOW FROM p_tanggal)::SMALLINT;
  v_holiday RECORD;
  v_perm RECORD;
  v_piket_today JSONB;
  v_rows JSONB;
  v_total_jadwal INTEGER := 0;
  v_terisi INTEGER := 0;
  v_hadir INTEGER := 0;
BEGIN
  IF NOT public.kbm_is_active_user() THEN
    RAISE EXCEPTION 'Silakan masuk sebagai Petugas atau Admin.';
  END IF;

  SELECT * INTO v_holiday FROM public.kbm_check_holiday(p_tanggal);
  SELECT * INTO v_perm FROM public.kbm_can_user_edit(p_tanggal);

  IF v_holiday.is_holiday THEN
    RETURN jsonb_build_object(
      'tanggal', p_tanggal::TEXT,
      'hari', v_hari,
      'is_holiday', TRUE,
      'holiday_reason', v_holiday.reason,
      'can_edit', FALSE,
      'edit_block_reason', v_perm.reason,
      'piket_today', '[]'::JSONB,
      'rows', '[]'::JSONB,
      'stats', jsonb_build_object('total_jadwal', 0, 'terisi', 0, 'hadir', 0, 'persentase', 0)
    );
  END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', pk.id,
      'guru_id', pk.guru_id,
      'guru_kode', g.kode,
      'guru_nama', g.nama,
      'hari', pk.hari,
      'jam_awal', pk.jam_awal,
      'jam_akhir', pk.jam_akhir,
      'berlaku_mulai', pk.berlaku_mulai::TEXT
    ) ORDER BY pk.jam_awal, g.nama
  ), '[]'::JSONB) INTO v_piket_today
  FROM public.kbm_piket pk
  JOIN public.kbm_guru g ON g.id = pk.guru_id
  WHERE pk.hari = v_hari
    AND g.aktif = TRUE
    AND pk.berlaku_mulai = (
      SELECT MAX(pk2.berlaku_mulai)
      FROM public.kbm_piket pk2
      WHERE pk2.guru_id = pk.guru_id AND pk2.hari = pk.hari AND pk2.berlaku_mulai <= p_tanggal
    );

  WITH effective_jadwal_raw AS (
    SELECT DISTINCT ON (j.kelas_id, j.jam)
      j.kelas_id,
      k.nama AS kelas_nama,
      k.jenis AS kelas_jenis,
      j.jam,
      j.mapel,
      j.guru_id AS orig_guru_id
    FROM public.kbm_jadwal j
    JOIN public.kbm_kelas k ON k.id = j.kelas_id
    WHERE j.hari IN (v_hari, -1)
      AND k.aktif = TRUE
      AND k.jenis <> 'piket'
      AND j.berlaku_mulai <= p_tanggal
    ORDER BY j.kelas_id, j.jam, (CASE WHEN j.hari = v_hari THEN 1 ELSE 2 END), j.berlaku_mulai DESC, j.id DESC
  ),
  effective_jadwal AS (
    SELECT
      ej.kelas_id,
      ej.kelas_nama,
      ej.kelas_jenis,
      ej.jam,
      ej.mapel,
      COALESCE(cp.pengganti_guru_id, ej.orig_guru_id) AS guru_id,
      g.kode AS guru_kode,
      g.nama AS guru_nama,
      CASE WHEN cp.id IS NOT NULL THEN ej.orig_guru_id ELSE NULL END AS cuti_dari_guru_id,
      CASE WHEN cp.id IS NOT NULL THEN gc.nama ELSE NULL END AS cuti_dari_guru_nama,
      CASE WHEN cp.id IS NOT NULL THEN COALESCE(cp.keterangan, '') ELSE '' END AS cuti_keterangan
    FROM effective_jadwal_raw ej
    LEFT JOIN LATERAL (
      SELECT c.*
      FROM public.kbm_cuti_pengalihan c
      WHERE c.guru_cuti_id = ej.orig_guru_id
        AND p_tanggal BETWEEN c.tanggal_mulai AND c.tanggal_selesai
      ORDER BY c.id DESC
      LIMIT 1
    ) cp ON TRUE
    JOIN public.kbm_guru g ON g.id = COALESCE(cp.pengganti_guru_id, ej.orig_guru_id)
    LEFT JOIN public.kbm_guru gc ON gc.id = ej.orig_guru_id
  ),
  piket_kelas AS (
    SELECT id, nama FROM public.kbm_kelas WHERE jenis = 'piket' AND aktif = TRUE LIMIT 1
  ),
  piket_slots AS (
    SELECT DISTINCT ON (pk_cls.id, gs.jam, pk.guru_id)
      pk_cls.id AS kelas_id,
      pk_cls.nama AS kelas_nama,
      'piket'::TEXT AS kelas_jenis,
      gs.jam::SMALLINT AS jam,
      'Guru Piket'::TEXT AS mapel,
      pk.guru_id,
      g.kode AS guru_kode,
      g.nama AS guru_nama,
      NULL::BIGINT AS cuti_dari_guru_id,
      NULL::TEXT AS cuti_dari_guru_nama,
      ''::TEXT AS cuti_keterangan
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
  ),
  all_slots AS (
    SELECT * FROM effective_jadwal
    UNION ALL
    SELECT * FROM piket_slots
  ),
  day_absensi AS (
    SELECT *
    FROM public.kbm_absensi
    WHERE tanggal = p_tanggal
  ),
  merged AS (
    SELECT
      a.id AS id,
      p_tanggal::TEXT || '|' || COALESCE(s.kelas_id, a.kelas_id) || '|' || COALESCE(s.jam, a.jam) || '|' || COALESCE(s.guru_id, a.guru_id) AS key,
      p_tanggal::TEXT AS tanggal,
      COALESCE(s.kelas_id, a.kelas_id) AS kelas_id,
      COALESCE(s.kelas_nama, k.nama) AS kelas_nama,
      COALESCE(s.kelas_jenis, k.jenis) AS kelas_jenis,
      COALESCE(s.jam, a.jam) AS jam,
      CASE
        WHEN COALESCE(s.kelas_jenis, k.jenis) = 'piket' THEN 'Guru Piket'
        ELSE COALESCE(
          NULLIF(NULLIF(s.mapel, ''), '-'),
          NULLIF(NULLIF(a.mapel, ''), '-'),
          NULLIF(NULLIF(hist_j.mapel, ''), '-'),
          '-'
        )
      END AS mapel,
      COALESCE(s.guru_id, a.guru_id) AS guru_id,
      COALESCE(s.guru_kode, g.kode) AS guru_kode,
      COALESCE(s.guru_nama, g.nama) AS guru_nama,
      COALESCE(s.cuti_dari_guru_id, a.cuti_dari_guru_id) AS cuti_dari_guru_id,
      COALESCE(s.cuti_dari_guru_nama, cg.nama) AS cuti_dari_guru_nama,
      COALESCE(s.cuti_keterangan, '') AS cuti_keterangan,
      COALESCE(a.status, '') AS status,
      a.pengganti_guru_id,
      pg.nama AS pengganti_guru_nama,
      COALESCE(a.tugas, '') AS tugas,
      COALESCE(a.keterangan, '') AS keterangan,
      pr.nama AS diubah_oleh_nama,
      a.diubah_pada
    FROM all_slots s
    FULL OUTER JOIN day_absensi a
      ON a.kelas_id = s.kelas_id
     AND a.jam = s.jam
     AND a.guru_id = s.guru_id
    LEFT JOIN public.kbm_kelas k ON k.id = a.kelas_id
    LEFT JOIN public.kbm_guru g ON g.id = a.guru_id
    LEFT JOIN public.kbm_guru cg ON cg.id = a.cuti_dari_guru_id
    LEFT JOIN public.kbm_guru pg ON pg.id = a.pengganti_guru_id
    LEFT JOIN public.kbm_profil pr ON pr.pengguna_id = a.diubah_oleh
    LEFT JOIN LATERAL (
      SELECT j2.mapel
      FROM public.kbm_jadwal j2
      WHERE s.mapel IS NULL
        AND a.id IS NOT NULL
        AND NULLIF(NULLIF(a.mapel, ''), '-') IS NULL
        AND j2.kelas_id = a.kelas_id
        AND j2.jam = a.jam
        AND j2.hari IN (v_hari, -1)
        AND j2.berlaku_mulai <= p_tanggal
      ORDER BY
        (CASE WHEN j2.guru_id = a.guru_id THEN 0 ELSE 1 END),
        (CASE WHEN j2.hari = v_hari THEN 1 ELSE 2 END),
        j2.berlaku_mulai DESC,
        j2.id DESC
      LIMIT 1
    ) hist_j ON TRUE
  )
  SELECT
    COALESCE(jsonb_agg(
      to_jsonb(merged)
      ORDER BY CASE kelas_jenis WHEN 'reguler' THEN 1 WHEN 'P2ATQ' THEN 2 ELSE 3 END, kelas_nama, jam
    ), '[]'::JSONB),
    COUNT(*) FILTER (WHERE kelas_jenis <> 'piket')::INTEGER,
    COUNT(*) FILTER (WHERE kelas_jenis <> 'piket' AND status <> '')::INTEGER,
    COUNT(*) FILTER (WHERE kelas_jenis <> 'piket' AND status = 'Hadir')::INTEGER
  INTO v_rows, v_total_jadwal, v_terisi, v_hadir
  FROM merged;

  RETURN jsonb_build_object(
    'tanggal', p_tanggal::TEXT,
    'hari', v_hari,
    'is_holiday', FALSE,
    'holiday_reason', NULL,
    'can_edit', v_perm.can_edit,
    'edit_block_reason', v_perm.reason,
    'piket_today', v_piket_today,
    'rows', v_rows,
    'stats', jsonb_build_object(
      'total_jadwal', v_total_jadwal,
      'terisi', v_terisi,
      'hadir', v_hadir,
      'persentase', CASE WHEN v_terisi > 0 THEN ROUND((v_hadir::NUMERIC / v_terisi) * 100, 1) ELSE 0 END
    )
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- kbm_save_absensi_batch: kenali slot pengalihan cuti & simpan cuti_dari_guru_id
-- ----------------------------------------------------------------------------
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
        AND p_tanggal BETWEEN c.tanggal_mulai AND c.tanggal_selesai
      ORDER BY c.id DESC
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

-- ----------------------------------------------------------------------------
-- kbm_get_berita_acara: tampilkan guru cuti yang digantikan oleh pengganti tetap
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kbm_get_berita_acara(p_tanggal DATE)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hari SMALLINT := EXTRACT(DOW FROM p_tanggal)::SMALLINT;
  v_holiday RECORD;
  v_semua_jam JSONB := '[]'::JSONB;
  v_piket_petugas JSONB := '[]'::JSONB;
  v_tidak_hadir JSONB := '[]'::JSONB;
  v_total_terisi INTEGER := 0;
  v_total_hadir INTEGER := 0;
  v_total_jam_kosong INTEGER := 0;
  v_cnt_hadir INTEGER := 0;
  v_cnt_izin INTEGER := 0;
  v_cnt_sakit INTEGER := 0;
  v_cnt_alpha INTEGER := 0;
  v_cnt_cuti INTEGER := 0;
  v_max_reguler SMALLINT := 6;
BEGIN
  SELECT * INTO v_holiday FROM public.kbm_check_holiday(p_tanggal);

  IF v_holiday.is_holiday THEN
    RETURN jsonb_build_object(
      'tanggal', p_tanggal::TEXT,
      'is_holiday', TRUE,
      'holiday_reason', v_holiday.reason,
      'total_terisi', 0,
      'total_hadir', 0,
      'total_jam_kosong', 0,
      'persentase', 0,
      'status_counts', jsonb_build_object('Hadir', 0, 'Izin', 0, 'Sakit', 0, 'Alpha', 0, 'Cuti', 0),
      'piket_petugas', '[]'::JSONB,
      'tidak_hadir', '[]'::JSONB,
      'semua_jam', '[]'::JSONB
    );
  END IF;

  SELECT COALESCE(GREATEST(
    6,
    COALESCE((SELECT MAX(j.jam) FROM public.kbm_jadwal j JOIN public.kbm_kelas k ON k.id = j.kelas_id WHERE j.hari IN (v_hari, -1) AND k.jenis = 'reguler' AND j.berlaku_mulai <= p_tanggal), 6),
    COALESCE((SELECT MAX(sp.jam_akhir) FROM public.kbm_slot_p2atq sp JOIN public.kbm_kelas k ON k.id = sp.kelas_id WHERE k.jenis = 'reguler' AND sp.hari IN (-1, v_hari) AND sp.berlaku_mulai <= p_tanggal), 6)
  ), 6)::SMALLINT INTO v_max_reguler;

  WITH effective_piket AS (
    SELECT DISTINCT ON (pk.guru_id, gs.jam)
      pk.guru_id, g.nama AS guru_nama, gs.jam::SMALLINT AS jam
    FROM public.kbm_piket pk
    JOIN public.kbm_guru g ON g.id = pk.guru_id
    CROSS JOIN LATERAL generate_series(pk.jam_awal::INTEGER, pk.jam_akhir::INTEGER) AS gs(jam)
    WHERE pk.hari = v_hari
      AND g.aktif = TRUE
      AND pk.berlaku_mulai = (
        SELECT MAX(pk2.berlaku_mulai)
        FROM public.kbm_piket pk2
        WHERE pk2.guru_id = pk.guru_id AND pk2.hari = pk.hari AND pk2.berlaku_mulai <= p_tanggal
      )
    ORDER BY pk.guru_id, gs.jam, pk.id DESC
  )
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'guru_id', ep.guru_id,
      'guru_nama', ep.guru_nama,
      'jam', ep.jam,
      'status', COALESCE(a.status, '')
    ) ORDER BY ep.jam, ep.guru_nama
  ), '[]'::JSONB) INTO v_piket_petugas
  FROM effective_piket ep
  LEFT JOIN public.kbm_kelas pk_cls ON pk_cls.jenis = 'piket'
  LEFT JOIN public.kbm_absensi a
    ON a.tanggal = p_tanggal AND a.kelas_id = pk_cls.id AND a.jam = ep.jam AND a.guru_id = ep.guru_id;

  WITH effective_jadwal_raw AS (
    SELECT DISTINCT ON (j.kelas_id, j.jam)
      j.kelas_id,
      j.jam,
      j.mapel,
      j.guru_id AS orig_guru_id
    FROM public.kbm_jadwal j
    WHERE j.hari IN (v_hari, -1)
      AND j.berlaku_mulai <= p_tanggal
    ORDER BY j.kelas_id, j.jam, (CASE WHEN j.hari = v_hari THEN 1 ELSE 2 END), j.berlaku_mulai DESC, j.id DESC
  ),
  effective_jadwal AS (
    SELECT
      ej.kelas_id,
      ej.jam,
      ej.mapel,
      COALESCE(cp.pengganti_guru_id, ej.orig_guru_id) AS guru_id,
      g.kode AS guru_kode,
      g.nama AS guru_nama,
      CASE WHEN cp.id IS NOT NULL THEN ej.orig_guru_id ELSE NULL END AS cuti_dari_guru_id,
      CASE WHEN cp.id IS NOT NULL THEN gc.nama ELSE NULL END AS cuti_dari_guru_nama
    FROM effective_jadwal_raw ej
    LEFT JOIN LATERAL (
      SELECT c.*
      FROM public.kbm_cuti_pengalihan c
      WHERE c.guru_cuti_id = ej.orig_guru_id
        AND p_tanggal BETWEEN c.tanggal_mulai AND c.tanggal_selesai
      ORDER BY c.id DESC
      LIMIT 1
    ) cp ON TRUE
    JOIN public.kbm_guru g ON g.id = COALESCE(cp.pengganti_guru_id, ej.orig_guru_id)
    LEFT JOIN public.kbm_guru gc ON gc.id = ej.orig_guru_id
  ),
  p2atq_bounds AS (
    SELECT
      k.id AS kelas_id,
      COALESCE(k.jam_awal, MIN(ej.jam), 1)::INTEGER AS jam_start,
      COALESCE(
        k.jam_akhir,
        CASE
          WHEN MIN(ej.jam) IS NOT NULL THEN GREATEST(MAX(ej.jam), MIN(ej.jam) + 1)
          ELSE 2
        END
      )::INTEGER AS jam_end
    FROM public.kbm_kelas k
    LEFT JOIN effective_jadwal ej ON ej.kelas_id = k.id
    WHERE k.aktif = TRUE AND k.jenis = 'P2ATQ'
    GROUP BY k.id, k.jam_awal, k.jam_akhir
  ),
  reguler_grid AS (
    SELECT k.id AS kelas_id, k.nama AS kelas_nama, k.jenis AS kelas_jenis, gs.jam::SMALLINT AS jam
    FROM public.kbm_kelas k
    CROSS JOIN LATERAL generate_series(1::INTEGER, v_max_reguler::INTEGER) AS gs(jam)
    WHERE k.aktif = TRUE AND k.jenis = 'reguler'
  ),
  p2atq_grid AS (
    SELECT k.id AS kelas_id, k.nama AS kelas_nama, k.jenis AS kelas_jenis, gs.jam::SMALLINT AS jam
    FROM public.kbm_kelas k
    JOIN p2atq_bounds pb ON pb.kelas_id = k.id
    CROSS JOIN LATERAL generate_series(pb.jam_start, pb.jam_end) AS gs(jam)
    UNION
    SELECT k.id AS kelas_id, k.nama AS kelas_nama, k.jenis AS kelas_jenis, ej.jam
    FROM public.kbm_kelas k
    JOIN effective_jadwal ej ON ej.kelas_id = k.id
    WHERE k.aktif = TRUE AND k.jenis = 'P2ATQ'
  ),
  class_period_grid AS (
    SELECT kelas_id, kelas_nama, kelas_jenis, jam FROM reguler_grid
    UNION ALL
    SELECT kelas_id, kelas_nama, kelas_jenis, jam FROM p2atq_grid
  ),
  effective_slot_p2atq AS (
    SELECT DISTINCT ON (sp.kelas_id, gs.jam)
      sp.kelas_id,
      gs.jam::SMALLINT AS jam,
      sp.keterangan
    FROM public.kbm_slot_p2atq sp
    CROSS JOIN LATERAL generate_series(sp.jam_awal::INTEGER, sp.jam_akhir::INTEGER) AS gs(jam)
    WHERE (
      sp.hari = v_hari
      OR (
        sp.hari = -1
        AND NOT EXISTS (
          SELECT 1 FROM public.kbm_slot_p2atq sp_spec
          WHERE sp_spec.kelas_id = sp.kelas_id
            AND sp_spec.hari = v_hari
            AND sp_spec.berlaku_mulai <= p_tanggal
        )
      )
    )
    AND sp.berlaku_mulai = (
      SELECT MAX(sp2.berlaku_mulai)
      FROM public.kbm_slot_p2atq sp2
      WHERE sp2.kelas_id = sp.kelas_id
        AND sp2.hari = sp.hari
        AND sp2.berlaku_mulai <= p_tanggal
    )
    ORDER BY sp.kelas_id, gs.jam, sp.hari DESC, sp.id DESC
  ),
  full_rows AS (
    SELECT
      g.kelas_id,
      g.kelas_nama,
      g.kelas_jenis,
      g.jam,
      (j.guru_id IS NOT NULL OR (sp.kelas_id IS NULL AND a.id IS NOT NULL)) AS ada_guru,
      (j.guru_id IS NULL AND sp.kelas_id IS NOT NULL) AS is_p2atq_slot,
      CASE
        WHEN j.guru_id IS NOT NULL THEN COALESCE(NULLIF(NULLIF(j.mapel, ''), '-'), NULLIF(NULLIF(a.mapel, ''), '-'), '-')
        WHEN sp.kelas_id IS NOT NULL THEN 'P2ATQ'
        WHEN a.id IS NOT NULL THEN COALESCE(NULLIF(NULLIF(a.mapel, ''), '-'), '-')
        ELSE 'Tidak ada jadwal'
      END AS mapel,
      COALESCE(j.guru_id, CASE WHEN sp.kelas_id IS NULL THEN a.guru_id END) AS guru_id,
      CASE
        WHEN j.guru_id IS NOT NULL THEN COALESCE(j.guru_kode, '')
        WHEN sp.kelas_id IS NULL AND a.id IS NOT NULL THEN COALESCE(ag.kode, '')
        ELSE ''
      END AS guru_kode,
      CASE
        WHEN j.guru_id IS NOT NULL THEN j.guru_nama
        WHEN sp.kelas_id IS NOT NULL THEN 'Mengikuti P2ATQ'
        WHEN a.id IS NOT NULL THEN COALESCE(ag.nama, 'Guru')
        ELSE 'Tidak ada guru'
      END AS guru_nama,
      COALESCE(j.cuti_dari_guru_nama, cg.nama) AS cuti_dari_guru_nama,
      COALESCE(a.status, '') AS status,
      pg.nama AS pengganti_guru_nama,
      a.tugas,
      CASE
        WHEN j.guru_id IS NOT NULL THEN COALESCE(a.keterangan, '')
        WHEN sp.kelas_id IS NOT NULL THEN COALESCE(NULLIF(sp.keterangan, ''), 'Jam diisi P2ATQ')
        WHEN a.id IS NOT NULL THEN COALESCE(a.keterangan, '')
        ELSE ''
      END AS keterangan
    FROM class_period_grid g
    LEFT JOIN effective_jadwal j ON j.kelas_id = g.kelas_id AND j.jam = g.jam
    LEFT JOIN effective_slot_p2atq sp ON sp.kelas_id = g.kelas_id AND sp.jam = g.jam
    LEFT JOIN LATERAL (
      SELECT a0.*
      FROM public.kbm_absensi a0
      WHERE a0.tanggal = p_tanggal
        AND a0.kelas_id = g.kelas_id
        AND a0.jam = g.jam
        AND (j.guru_id IS NULL OR a0.guru_id = j.guru_id)
      ORDER BY a0.id DESC
      LIMIT 1
    ) a ON TRUE
    LEFT JOIN public.kbm_guru ag ON ag.id = a.guru_id
    LEFT JOIN public.kbm_guru cg ON cg.id = a.cuti_dari_guru_id
    LEFT JOIN public.kbm_guru pg ON pg.id = a.pengganti_guru_id
  )
  SELECT
    COALESCE(jsonb_agg(
      to_jsonb(full_rows)
      ORDER BY CASE kelas_jenis WHEN 'reguler' THEN 1 ELSE 2 END, kelas_nama, jam
    ), '[]'::JSONB),
    COUNT(*) FILTER (WHERE status <> '')::INTEGER,
    COUNT(*) FILTER (WHERE status = 'Hadir')::INTEGER,
    COUNT(*) FILTER (WHERE NOT ada_guru AND NOT is_p2atq_slot)::INTEGER,
    COUNT(*) FILTER (WHERE status = 'Hadir')::INTEGER,
    COUNT(*) FILTER (WHERE status = 'Izin')::INTEGER,
    COUNT(*) FILTER (WHERE status = 'Sakit')::INTEGER,
    COUNT(*) FILTER (WHERE status = 'Alpha')::INTEGER,
    COUNT(*) FILTER (WHERE status = 'Cuti')::INTEGER,
    COALESCE(jsonb_agg(
      to_jsonb(full_rows)
      ORDER BY CASE kelas_jenis WHEN 'reguler' THEN 1 ELSE 2 END, kelas_nama, jam
    ) FILTER (WHERE status <> '' AND status <> 'Hadir'), '[]'::JSONB)
  INTO
    v_semua_jam,
    v_total_terisi,
    v_total_hadir,
    v_total_jam_kosong,
    v_cnt_hadir,
    v_cnt_izin,
    v_cnt_sakit,
    v_cnt_alpha,
    v_cnt_cuti,
    v_tidak_hadir
  FROM full_rows;

  RETURN jsonb_build_object(
    'tanggal', p_tanggal::TEXT,
    'is_holiday', FALSE,
    'holiday_reason', NULL,
    'total_terisi', v_total_terisi,
    'total_hadir', v_total_hadir,
    'total_jam_kosong', v_total_jam_kosong,
    'persentase', CASE WHEN v_total_terisi > 0 THEN ROUND((v_total_hadir::NUMERIC / v_total_terisi) * 100, 1) ELSE 0 END,
    'status_counts', jsonb_build_object(
      'Hadir', v_cnt_hadir,
      'Izin', v_cnt_izin,
      'Sakit', v_cnt_sakit,
      'Alpha', v_cnt_alpha,
      'Cuti', v_cnt_cuti
    ),
    'piket_petugas', v_piket_petugas,
    'tidak_hadir', v_tidak_hadir,
    'semua_jam', v_semua_jam
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- kbm_get_rekap (Opsi 1 - terpisah):
--   - Guru cuti (cuti_dari_guru_id) tetap tercatat Cuti & total_mengajar
--   - Guru pengganti (guru_id saat cuti_dari_guru_id IS NOT NULL) tercatat di
--     kolom terpisah ganti_hadir / ganti_total
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.kbm_get_rekap(
  p_start DATE,
  p_end DATE,
  p_guru_id BIGINT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_summaries JSONB;
  v_raw JSONB;
BEGIN
  IF p_start > p_end THEN
    RAISE EXCEPTION 'Tanggal awal tidak boleh melebihi tanggal akhir.';
  END IF;

  WITH guru_list AS (
    SELECT id, kode, nama, aktif
    FROM public.kbm_guru
    WHERE p_guru_id IS NULL OR id = p_guru_id
  ),
  direct_agg AS (
    SELECT
      g.id AS guru_id,
      COUNT(*) FILTER (WHERE k.jenis <> 'piket' AND a.cuti_dari_guru_id IS NULL AND a.status = 'Hadir')::INTEGER AS hadir,
      COUNT(*) FILTER (WHERE k.jenis <> 'piket' AND a.cuti_dari_guru_id IS NULL AND a.status = 'Izin')::INTEGER AS izin,
      COUNT(*) FILTER (WHERE k.jenis <> 'piket' AND a.cuti_dari_guru_id IS NULL AND a.status = 'Sakit')::INTEGER AS sakit,
      COUNT(*) FILTER (WHERE k.jenis <> 'piket' AND a.cuti_dari_guru_id IS NULL AND a.status = 'Alpha')::INTEGER AS alpha,
      COUNT(*) FILTER (WHERE k.jenis <> 'piket' AND a.cuti_dari_guru_id IS NULL AND a.status = 'Cuti')::INTEGER AS cuti,
      COUNT(*) FILTER (WHERE k.jenis <> 'piket' AND a.cuti_dari_guru_id IS NULL)::INTEGER AS total_mengajar,
      COUNT(*) FILTER (WHERE k.jenis = 'piket' AND a.status = 'Hadir')::INTEGER AS piket_hadir,
      COUNT(*) FILTER (WHERE k.jenis = 'piket')::INTEGER AS piket_total,
      COUNT(*) FILTER (WHERE k.jenis <> 'piket' AND a.cuti_dari_guru_id IS NOT NULL AND a.status = 'Hadir')::INTEGER AS ganti_hadir,
      COUNT(*) FILTER (WHERE k.jenis <> 'piket' AND a.cuti_dari_guru_id IS NOT NULL)::INTEGER AS ganti_total
    FROM guru_list g
    LEFT JOIN public.kbm_absensi a ON a.guru_id = g.id AND a.tanggal BETWEEN p_start AND p_end
    LEFT JOIN public.kbm_kelas k ON k.id = a.kelas_id
    GROUP BY g.id
  ),
  cuti_from_sub AS (
    SELECT
      a.cuti_dari_guru_id AS guru_id,
      COUNT(*)::INTEGER AS cuti_jam
    FROM public.kbm_absensi a
    JOIN public.kbm_kelas k ON k.id = a.kelas_id
    WHERE a.tanggal BETWEEN p_start AND p_end
      AND k.jenis <> 'piket'
      AND a.cuti_dari_guru_id IS NOT NULL
      AND (p_guru_id IS NULL OR a.cuti_dari_guru_id = p_guru_id)
    GROUP BY a.cuti_dari_guru_id
  ),
  agg AS (
    SELECT
      g.id AS guru_id,
      g.kode AS guru_kode,
      g.nama AS guru_nama,
      g.aktif,
      COALESCE(d.hadir, 0) AS hadir,
      COALESCE(d.izin, 0) AS izin,
      COALESCE(d.sakit, 0) AS sakit,
      COALESCE(d.alpha, 0) AS alpha,
      COALESCE(d.cuti, 0) + COALESCE(c.cuti_jam, 0) AS cuti,
      COALESCE(d.total_mengajar, 0) + COALESCE(c.cuti_jam, 0) AS total_mengajar,
      COALESCE(d.piket_hadir, 0) AS piket_hadir,
      COALESCE(d.piket_total, 0) AS piket_total,
      COALESCE(d.ganti_hadir, 0) AS ganti_hadir,
      COALESCE(d.ganti_total, 0) AS ganti_total
    FROM guru_list g
    LEFT JOIN direct_agg d ON d.guru_id = g.id
    LEFT JOIN cuti_from_sub c ON c.guru_id = g.id
  )
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'guru_id', guru_id,
      'guru_kode', guru_kode,
      'guru_nama', guru_nama,
      'aktif', aktif,
      'hadir', hadir,
      'izin', izin,
      'sakit', sakit,
      'alpha', alpha,
      'cuti', cuti,
      'total_mengajar', total_mengajar,
      'persentase', CASE WHEN total_mengajar > 0 THEN ROUND((hadir::NUMERIC / total_mengajar) * 100, 1) ELSE 0 END,
      'piket_hadir', piket_hadir,
      'piket_total', piket_total,
      'ganti_hadir', ganti_hadir,
      'ganti_total', ganti_total
    ) ORDER BY aktif DESC, guru_nama ASC
  ), '[]'::JSONB) INTO v_summaries
  FROM agg;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', a.id,
      'tanggal', a.tanggal::TEXT,
      'kelas_nama', k.nama,
      'kelas_jenis', k.jenis,
      'jam', a.jam,
      'guru_kode', g.kode,
      'guru_nama', g.nama,
      'cuti_dari_guru_id', a.cuti_dari_guru_id,
      'cuti_dari_guru_kode', cg.kode,
      'cuti_dari_guru_nama', cg.nama,
      'status', a.status,
      'pengganti_guru_nama', pg.nama,
      'tugas', a.tugas,
      'keterangan', a.keterangan
    ) ORDER BY a.tanggal DESC, k.nama ASC, a.jam ASC
  ), '[]'::JSONB) INTO v_raw
  FROM public.kbm_absensi a
  JOIN public.kbm_kelas k ON k.id = a.kelas_id
  JOIN public.kbm_guru g ON g.id = a.guru_id
  LEFT JOIN public.kbm_guru cg ON cg.id = a.cuti_dari_guru_id
  LEFT JOIN public.kbm_guru pg ON pg.id = a.pengganti_guru_id
  WHERE a.tanggal BETWEEN p_start AND p_end
    AND (p_guru_id IS NULL OR a.guru_id = p_guru_id OR a.cuti_dari_guru_id = p_guru_id);

  RETURN jsonb_build_object('summaries', v_summaries, 'rawRows', v_raw);
END;
$$;
