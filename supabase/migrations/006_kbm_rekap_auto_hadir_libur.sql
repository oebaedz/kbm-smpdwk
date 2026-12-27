-- ============================================================================
-- MIGRATION 006:
--   RPC Rekap Hari Libur (Auto-Hadir Libur termasuk Jadwal Mengajar & Piket)
--   Aman dipanggil oleh pengunjung publik (anon) maupun user login (authenticated)
--   tanpa membuka tabel kbm_piket secara langsung.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.kbm_get_rekap_holiday_data(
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
  v_holiday_dates JSONB := '[]'::JSONB;
  v_libur_aktif_count INTEGER := 0;
  v_bonus JSONB := '[]'::JSONB;
BEGIN
  IF p_start IS NULL OR p_end IS NULL OR p_start > p_end THEN
    RETURN jsonb_build_object(
      'holiday_dates', '[]'::JSONB,
      'libur_aktif_count', 0,
      'bonus_by_guru', '[]'::JSONB
    );
  END IF;

  -- Batas pengaman rentang maksimal 400 hari agar query tetap ringan
  IF (p_end - p_start) > 400 THEN
    RETURN jsonb_build_object(
      'holiday_dates', '[]'::JSONB,
      'libur_aktif_count', 0,
      'bonus_by_guru', '[]'::JSONB
    );
  END IF;

  SELECT
    COALESCE(jsonb_agg(l.tanggal::TEXT ORDER BY l.tanggal), '[]'::JSONB),
    COUNT(*) FILTER (WHERE EXTRACT(DOW FROM l.tanggal)::INTEGER <> 5)::INTEGER
  INTO v_holiday_dates, v_libur_aktif_count
  FROM public.kbm_libur l
  WHERE l.tipe = 'libur'
    AND l.tanggal BETWEEN p_start AND p_end;

  WITH libur_aktif AS (
    SELECT l.tanggal, EXTRACT(DOW FROM l.tanggal)::SMALLINT AS hari
    FROM public.kbm_libur l
    WHERE l.tipe = 'libur'
      AND l.tanggal BETWEEN p_start AND p_end
      AND EXTRACT(DOW FROM l.tanggal)::INTEGER <> 5 -- Lewati Jumat libur tetap
  ),
  mengajar_slots AS (
    SELECT DISTINCT ON (la.tanggal, j.kelas_id, j.jam)
      la.tanggal,
      j.guru_id
    FROM libur_aktif la
    JOIN public.kbm_jadwal j
      ON j.hari IN (la.hari, -1)
     AND j.berlaku_mulai <= la.tanggal
    JOIN public.kbm_kelas k
      ON k.id = j.kelas_id
     AND k.aktif = TRUE
     AND k.jenis <> 'piket'
    JOIN public.kbm_guru g
      ON g.id = j.guru_id
     AND g.aktif = TRUE
    WHERE (p_guru_id IS NULL OR j.guru_id = p_guru_id)
    ORDER BY
      la.tanggal,
      j.kelas_id,
      j.jam,
      (CASE WHEN j.hari = la.hari THEN 1 ELSE 2 END),
      j.berlaku_mulai DESC,
      j.id DESC
  ),
  mengajar_agg AS (
    SELECT guru_id, COUNT(*)::INTEGER AS mengajar_libur
    FROM mengajar_slots
    GROUP BY guru_id
  ),
  piket_slots AS (
    SELECT DISTINCT ON (la.tanggal, pk.guru_id, gs.jam)
      la.tanggal,
      pk.guru_id
    FROM libur_aktif la
    JOIN public.kbm_piket pk
      ON pk.hari = la.hari
     AND pk.berlaku_mulai = (
       SELECT MAX(pk2.berlaku_mulai)
       FROM public.kbm_piket pk2
       WHERE pk2.guru_id = pk.guru_id
         AND pk2.hari = pk.hari
         AND pk2.berlaku_mulai <= la.tanggal
     )
    JOIN public.kbm_guru g
      ON g.id = pk.guru_id
     AND g.aktif = TRUE
    CROSS JOIN LATERAL generate_series(pk.jam_awal::INTEGER, pk.jam_akhir::INTEGER) AS gs(jam)
    WHERE (p_guru_id IS NULL OR pk.guru_id = p_guru_id)
    ORDER BY la.tanggal, pk.guru_id, gs.jam, pk.id DESC
  ),
  piket_agg AS (
    SELECT guru_id, COUNT(*)::INTEGER AS piket_libur
    FROM piket_slots
    GROUP BY guru_id
  ),
  combined AS (
    SELECT
      g.id AS guru_id,
      g.kode AS guru_kode,
      g.nama AS guru_nama,
      g.aktif,
      COALESCE(m.mengajar_libur, 0) AS mengajar_libur,
      COALESCE(p.piket_libur, 0) AS piket_libur
    FROM public.kbm_guru g
    LEFT JOIN mengajar_agg m ON m.guru_id = g.id
    LEFT JOIN piket_agg p ON p.guru_id = g.id
    WHERE (p_guru_id IS NULL OR g.id = p_guru_id)
      AND (COALESCE(m.mengajar_libur, 0) > 0 OR COALESCE(p.piket_libur, 0) > 0)
  )
  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'guru_id', guru_id,
      'guru_kode', guru_kode,
      'guru_nama', guru_nama,
      'aktif', aktif,
      'mengajar_libur', mengajar_libur,
      'piket_libur', piket_libur
    ) ORDER BY guru_kode ASC, guru_nama ASC
  ), '[]'::JSONB)
  INTO v_bonus
  FROM combined;

  RETURN jsonb_build_object(
    'holiday_dates', v_holiday_dates,
    'libur_aktif_count', v_libur_aktif_count,
    'bonus_by_guru', v_bonus
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.kbm_get_rekap_holiday_data(DATE, DATE, BIGINT) TO anon, authenticated;
