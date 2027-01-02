export type UserRole = 'admin' | 'petugas';

export type AttendanceStatus = 'Hadir' | 'Izin' | 'Sakit' | 'Alpha' | 'Cuti';

export type TugasOption = 'Ya' | 'Tidak';

export type KelasJenis = 'reguler' | 'P2ATQ' | 'piket';

export type LiburTipe = 'libur' | 'buka_khusus';

export type LogAksi = 'simpan' | 'ubah' | 'hapus' | 'impor';

export const ATTENDANCE_STATUSES: AttendanceStatus[] = [
  'Hadir',
  'Izin',
  'Sakit',
  'Alpha',
  'Cuti',
];

/** Opsi status harian (Cuti dikelola lewat Master Cuti & Pengganti). */
export const DAILY_INPUT_STATUSES: AttendanceStatus[] = [
  'Hadir',
  'Izin',
  'Sakit',
  'Alpha',
];

export const HARI_NAMES = [
  'Ahad',
  'Senin',
  'Selasa',
  'Rabu',
  'Kamis',
  'Jumat',
  'Sabtu',
] as const;

export interface AuthUser {
  id: string; // Supabase auth.users UUID
  email: string;
  nama: string;
  peran: UserRole;
  guru_id: number | null;
  aktif: boolean;
}

export interface Guru {
  id: number;
  kode: string;
  nama: string;
  aktif: boolean;
  warna?: string;
  warna_teks?: string;
  nomor_hp?: string | null; // Populated only for Admin
}

export interface Kelas {
  id: number;
  nama: string;
  jenis: KelasJenis;
  aktif: boolean;
  jam_awal?: number | null;
  jam_akhir?: number | null;
}

export interface JadwalRow {
  id: number;
  kelas_id: number;
  kelas_nama?: string;
  kelas_jenis?: KelasJenis;
  hari: number; // -1=Semua Hari (P2ATQ), 0=Ahad .. 6=Sabtu
  jam: number;
  mapel: string;
  guru_id: number;
  guru_kode?: string;
  guru_nama?: string;
  berlaku_mulai: string; // YYYY-MM-DD
}

export interface PiketRow {
  id: number;
  guru_id: number;
  guru_kode?: string;
  guru_nama?: string;
  hari: number;
  jam_awal: number;
  jam_akhir: number;
  berlaku_mulai: string;
}

export interface SlotP2atqRow {
  id: number;
  kelas_id: number;
  kelas_nama?: string;
  hari: number; // -1=Semua Hari, 0=Ahad .. 6=Sabtu
  jam_awal: number;
  jam_akhir: number;
  keterangan: string;
  berlaku_mulai: string;
}

export interface LiburRow {
  id: number;
  tanggal: string;
  tipe: LiburTipe;
  keterangan: string;
}

export interface CutiPengalihanRow {
  id: number;
  guru_cuti_id: number;
  guru_cuti_kode?: string;
  guru_cuti_nama?: string;
  kelas_id?: number | null;
  kelas_nama?: string;
  pengganti_guru_id: number;
  pengganti_guru_kode?: string;
  pengganti_guru_nama?: string;
  tanggal_mulai: string;
  tanggal_selesai: string;
  keterangan: string;
}

export interface AbsensiScheduleRow {
  key: string; // `${tanggal}|${kelas_id}|${jam}|${guru_id}`
  id: number | null;
  tanggal: string;
  kelas_id: number;
  kelas_nama: string;
  kelas_jenis: KelasJenis;
  jam: number;
  mapel: string;
  guru_id: number;
  guru_kode: string;
  guru_nama: string;
  cuti_dari_guru_id?: number | null;
  cuti_dari_guru_nama?: string | null;
  cuti_keterangan?: string;
  status: AttendanceStatus | '';
  pengganti_guru_id: number | null;
  pengganti_guru_nama: string | null;
  tugas: TugasOption | '';
  keterangan: string;
  diubah_oleh_nama?: string | null;
  diubah_pada?: string | null;
}

export interface DailyLoadResponse {
  tanggal: string;
  hari: number;
  is_holiday: boolean;
  holiday_reason: string | null;
  can_edit: boolean;
  edit_block_reason: string | null;
  piket_today: PiketRow[];
  rows: AbsensiScheduleRow[];
  stats: {
    total_jadwal: number; // excluding Piket
    terisi: number; // excluding Piket
    hadir: number; // excluding Piket
    persentase: number; // 0-100
  };
}

export interface BeritaAcaraSlotRow {
  kelas_id: number;
  kelas_nama: string;
  kelas_jenis: KelasJenis;
  jam: number;
  ada_guru: boolean;
  is_p2atq_slot?: boolean;
  mapel: string;
  guru_id: number | null;
  guru_kode: string;
  guru_nama: string;
  cuti_dari_guru_nama?: string | null;
  status: AttendanceStatus | '';
  pengganti_guru_nama: string | null;
  tugas: TugasOption | null;
  keterangan: string;
}

export interface BeritaAcaraResponse {
  tanggal: string;
  is_holiday: boolean;
  holiday_reason: string | null;
  total_terisi: number;
  total_hadir: number;
  total_jam_kosong: number;
  persentase: number;
  status_counts: Record<AttendanceStatus, number>;
  piket_petugas: Array<{
    guru_id: number;
    guru_nama: string;
    jam: number;
    status: AttendanceStatus | '';
  }>;
  tidak_hadir: BeritaAcaraSlotRow[];
  semua_jam: BeritaAcaraSlotRow[];
}

export type RekapPeriodMode = 'custom' | 'mingguan' | 'bulanan';

export interface RekapGuruSummary {
  guru_id: number;
  guru_kode: string;
  guru_nama: string;
  aktif: boolean;
  hadir: number;
  izin: number;
  sakit: number;
  alpha: number;
  cuti: number;
  total_mengajar: number;
  persentase: number;
  piket_hadir: number;
  piket_total: number;
  ganti_hadir?: number;
  ganti_total?: number;
}

export interface RekapHolidayBonusItem {
  guru_id: number;
  guru_kode: string;
  guru_nama: string;
  aktif: boolean;
  mengajar_libur: number;
  piket_libur: number;
}

export interface RekapHolidayDataResponse {
  holiday_dates: string[];
  libur_aktif_count: number;
  bonus_by_guru: RekapHolidayBonusItem[];
  rpcAvailable?: boolean;
}

export type PengesahanStatus = 'menunggu' | 'disahkan' | 'ditolak';

export interface DokumenPengesahanRingkasanItem {
  kode: string;
  nama: string;
  jam_efektif: number;
  hadir: number;
  izin: number;
  sakit: number;
  alpha: number;
  cuti: number;
  piket_hadir: number;
  piket_total: number;
  persentase: number;
}

export interface DokumenPengesahan {
  kode: string;
  jenis: string;
  judul: string;
  periode_mulai: string;
  periode_selesai: string;
  periode_label: string;
  include_piket: boolean;
  total_guru: number;
  total_hadir: number;
  total_jam_efektif: number;
  persentase: number;
  ringkasan: DokumenPengesahanRingkasanItem[];
  status: PengesahanStatus;
  nama_kepala: string;
  dibuat_oleh_nama: string;
  dibuat_pada: string;
  disahkan_pada: string | null;
  catatan_kepala: string;
  kadaluarsa_pada: string;
}

export interface RekapRawRow {
  id: number;
  tanggal: string;
  kelas_nama: string;
  kelas_jenis: KelasJenis;
  jam: number;
  guru_kode: string;
  guru_nama: string;
  cuti_dari_guru_id?: number | null;
  cuti_dari_guru_kode?: string | null;
  cuti_dari_guru_nama?: string | null;
  status: AttendanceStatus;
  pengganti_guru_nama: string | null;
  tugas: TugasOption | null;
  keterangan: string;
}

export interface LogEntry {
  id: number;
  waktu: string;
  pengguna_id: string | null;
  pengguna_nama: string;
  aksi: LogAksi;
  tabel: string;
  kunci: string;
  sebelum: Record<string, unknown> | null;
  sesudah: Record<string, unknown> | null;
}

export interface WahaGroup {
  id: string;
  name: string;
  chatId: string;
}

export interface WahaSettings {
  session_name: string;
  groups: WahaGroup[];
  edge_function_name: string;
}

export interface SchoolProfile {
  nama_sekolah: string;
  yayasan: string;
  npsn: string;
  alamat: string;
  kota: string;
  telepon: string;
  email: string;
  website: string;
  tahun_ajaran: string;
  kepala_sekolah: string;
  logo_url: string;
}

export const DEFAULT_SCHOOL_PROFILE: SchoolProfile = {
  nama_sekolah: '',
  yayasan: '',
  npsn: '',
  alamat: '',
  kota: '',
  telepon: '',
  email: '',
  website: '',
  tahun_ajaran: '',
  kepala_sekolah: '',
  logo_url: '',
};

export interface JamPelajaranRow {
  jam: string;
  seninSabtu: string;
  ahad: string;
}

export interface JadwalSettingsDb {
  judul: string;
  catatan: string;
  jamList: JamPelajaranRow[];
  updated_at?: string;
  tableAvailable?: boolean;
}

export interface JamMusimanRow {
  id: number;
  nama: string;
  tanggal_mulai: string;
  tanggal_selesai: string;
  jam_list: JamPelajaranRow[];
  keterangan: string;
  aktif: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface KalenderAbsensiDay {
  tanggal: string;
  hari: number;
  is_holiday: boolean;
  holiday_reason: string | null;
  total_jadwal: number;
  terisi: number;
}


