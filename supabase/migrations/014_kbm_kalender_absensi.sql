-- ============================================================================
-- Migrasi 014: RPC Kalender Absensi Harian (ringkasan terisi vs jadwal per hari)
-- Aman dipanggil oleh pengunjung publik (anon) maupun user login (authenticated).
-- Jalankan file ini di Supabase SQL Editor.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.kbm_get_kalender_absensi(
  p_start DATE,
  p_end DATE
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result JSONB := '[]'::JSONB;
BEGIN
  IF p_start IS NULL OR p_end IS NULL OR p_start > p_end THEN
    RETURN '[]'::JSONB;
  END IF;

  -- Batas pengaman rentang maksimal 120 hari agar query tetap ringan
  IF (p_end - p_start) > 120 THEN
    RETURN '[]'::JSONB;
  END IF;

  WITH days AS (
    SELECT
      gs::DATE AS tanggal,
      EXTRACT(DOW FROM gs)::SMALLINT AS hari
    FROM generate_series(p_start, p_end, INTERVAL '1 day') AS gs
  ),
  day_status AS (
    SELECT
      d.tanggal,
      d.hari,
      l.tipe AS libur_tipe,
      l.keterangan AS libur_ket,
      CASE
        WHEN l.tipe = 'libur' THEN TRUE
        WHEN d.hari = 5 AND COALESCE(l.tipe, '') <> 'buka_khusus' THEN TRUE
        ELSE FALSE
      END AS is_holiday,
      CASE
        WHEN l.tipe = 'libur' THEN COALESCE(NULLIF(BTRIM(l.keterangan), ''), 'Hari Libur')
        WHEN d.hari = 5 AND COALESCE(l.tipe, '') <> 'buka_khusus' THEN 'Libur Jumat'
        ELSE NULL
      END AS holiday_reason
    FROM days d
    LEFT JOIN public.kbm_libur l ON l.tanggal = d.tanggal
  ),
  scheduled_slots AS (
    SELECT DISTINCT ON (ds.tanggal, j.kelas_id, j.jam)
      ds.tanggal,
      j.kelas_id,
      j.jam
    FROM day_status ds
    JOIN public.kbm_jadwal j
      ON j.hari IN (ds.hari, -1)
     AND j.berlaku_mulai <= ds.tanggal
    JOIN public.kbm_kelas k
      ON k.id = j.kelas_id
     AND k.aktif = TRUE
     AND LOWER(k.jenis) <> 'piket'
    JOIN public.kbm_guru g
      ON g.id = j.guru_id
     AND g.aktif = TRUE
    WHERE ds.is_holiday = FALSE
    ORDER BY
      ds.tanggal,
      j.kelas_id,
      j.jam,
      (CASE WHEN j.hari = ds.hari THEN 1 ELSE 2 END),
      j.berlaku_mulai DESC,
      j.id DESC
  ),
  jadwal_agg AS (
    SELECT tanggal, COUNT(*)::INTEGER AS total_jadwal
    FROM scheduled_slots
    GROUP BY tanggal
  ),
  absensi_agg AS (
    SELECT
      a.tanggal,
      COUNT(DISTINCT (a.kelas_id, a.jam))::INTEGER AS terisi
    FROM public.kbm_absensi a
    JOIN public.kbm_kelas k
      ON k.id = a.kelas_id
     AND LOWER(k.jenis) <> 'piket'
    WHERE a.tanggal BETWEEN p_start AND p_end
    GROUP BY a.tanggal
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'tanggal', ds.tanggal::TEXT,
        'hari', ds.hari,
        'is_holiday', ds.is_holiday,
        'holiday_reason', ds.holiday_reason,
        'total_jadwal', CASE WHEN ds.is_holiday THEN 0 ELSE COALESCE(ja.total_jadwal, 0) END,
        'terisi', COALESCE(aa.terisi, 0)
      )
      ORDER BY ds.tanggal
    ),
    '[]'::JSONB
  )
  INTO v_result
  FROM day_status ds
  LEFT JOIN jadwal_agg ja ON ja.tanggal = ds.tanggal
  LEFT JOIN absensi_agg aa ON aa.tanggal = ds.tanggal;

  RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.kbm_get_kalender_absensi(DATE, DATE) TO anon, authenticated;
