-- ============================================================================
-- Seed Opsional Data Awal Master (Guru, Kelas, Jadwal, Piket, Grup WAHA)
-- Jalankan di Supabase SQL Editor bila ingin memulai dengan data contoh.
-- ============================================================================

INSERT INTO public.kbm_guru (kode, nama, aktif) VALUES
  ('G01', 'Ahmad Fauzi, S.Pd.', TRUE),
  ('G02', 'Siti Aminah, S.Pd.I.', TRUE),
  ('G03', 'Muhammad Ridwan, M.Pd.', TRUE),
  ('G04', 'Nurul Hidayah, S.Pd.', TRUE),
  ('G05', 'Budi Santoso, S.Si.', TRUE),
  ('G06', 'Rina Kartika, S.Pd.', TRUE),
  ('G07', 'Hendra Wijaya, S.Kom.', TRUE),
  ('G08', 'Dewi Lestari, S.Pd.', TRUE),
  ('G09', 'Abdul Rahman, Lc.', TRUE),
  ('G10', 'Fatimah Az-Zahra, S.Ag.', TRUE),
  ('G11', 'Yusuf Maulana, S.Pd.', TRUE),
  ('G12', 'Laila Rahmawati, S.Pd.', TRUE),
  ('G13', 'Fajar Nugroho, S.Or.', TRUE),
  ('G14', 'Indah Permata, S.Pd.', TRUE),
  ('G15', 'Zainal Abidin, S.Pd.I.', TRUE),
  ('G16', 'Anisa Fitriani, S.Pd.', TRUE),
  ('G17', 'Bagus Pratama, S.Pd.', TRUE),
  ('G18', 'Khadijah Mulyani, S.Ag.', TRUE),
  ('G19', 'Taufik Hidayat, S.Pd.', TRUE),
  ('G20', 'Miftahul Jannah, S.Pd.I.', TRUE)
ON CONFLICT (kode) DO NOTHING;

INSERT INTO public.kbm_kelas (nama, jenis, aktif) VALUES
  ('7A', 'reguler', TRUE),
  ('7B', 'reguler', TRUE),
  ('8A', 'reguler', TRUE),
  ('8B', 'reguler', TRUE),
  ('9A', 'reguler', TRUE),
  ('9B', 'reguler', TRUE),
  ('P2ATQ-01', 'P2ATQ', TRUE),
  ('P2ATQ-02', 'P2ATQ', TRUE),
  ('P2ATQ-03', 'P2ATQ', TRUE),
  ('P2ATQ-04', 'P2ATQ', TRUE),
  ('P2ATQ-05', 'P2ATQ', TRUE),
  ('P2ATQ-06', 'P2ATQ', TRUE),
  ('P2ATQ-07', 'P2ATQ', TRUE),
  ('P2ATQ-08', 'P2ATQ', TRUE),
  ('P2ATQ-09', 'P2ATQ', TRUE),
  ('P2ATQ-10', 'P2ATQ', TRUE),
  ('P2ATQ-11', 'P2ATQ', TRUE),
  ('P2ATQ-12', 'P2ATQ', TRUE),
  ('P2ATQ-13', 'P2ATQ', TRUE),
  ('P2ATQ-14', 'P2ATQ', TRUE),
  ('P2ATQ-15', 'P2ATQ', TRUE),
  ('P2ATQ-16', 'P2ATQ', TRUE),
  ('P2ATQ-17', 'P2ATQ', TRUE),
  ('Piket', 'piket', TRUE)
ON CONFLICT (nama) DO NOTHING;

-- Alokasi awal jam P2ATQ di kelas reguler (dapat diubah dinamis oleh Admin lewat Kelola Master -> Jam P2ATQ):
-- Rombel berakhiran 'A' (7A, 8A, 9A) = Jam 1-2, Rombel berakhiran 'B' (7B, 8B, 9B) = Jam 3-4
INSERT INTO public.kbm_slot_p2atq (kelas_id, hari, jam_awal, jam_akhir, keterangan, berlaku_mulai)
SELECT k.id, -1, 1, 2, 'Jam diisi P2ATQ', '2025-01-01'
FROM public.kbm_kelas k
WHERE k.jenis = 'reguler' AND UPPER(TRIM(k.nama)) LIKE '%A'
ON CONFLICT (kelas_id, hari, jam_awal, berlaku_mulai) DO NOTHING;

INSERT INTO public.kbm_slot_p2atq (kelas_id, hari, jam_awal, jam_akhir, keterangan, berlaku_mulai)
SELECT k.id, -1, 3, 4, 'Jam diisi P2ATQ', '2025-01-01'
FROM public.kbm_kelas k
WHERE k.jenis = 'reguler' AND UPPER(TRIM(k.nama)) LIKE '%B'
ON CONFLICT (kelas_id, hari, jam_awal, berlaku_mulai) DO NOTHING;
