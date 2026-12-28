import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import type { AdminUserRow } from './kbmSupabaseService.ts';
import type {
  BeritaAcaraResponse,
  CutiPengalihanRow,
  DailyLoadResponse,
  Guru,
  JadwalRow,
  Kelas,
  LiburRow,
  LogEntry,
  PiketRow,
  RekapGuruSummary,
  RekapPeriodMode,
  RekapRawRow,
  SlotP2atqRow,
  WahaSettings,
} from '../types/kbm.ts';
import { getBulananCutoffKey } from './rekapUtils.ts';

export interface RekapCachePayload {
  summaries: RekapGuruSummary[];
  rawRows: RekapRawRow[];
}

export interface AdminMasterCachePayload {
  gurus: Guru[];
  kelasList: Kelas[];
  jadwalsByHari: Record<number, JadwalRow[]>;
  slotP2atqList: SlotP2atqRow[];
  pikets: PiketRow[];
  liburs: LiburRow[];
  cutiList?: CutiPengalihanRow[];
  users: AdminUserRow[];
  waha: WahaSettings;
}

export interface CacheEntry<T> {
  data: T;
  fetchedAt: number;
  dirty: boolean;
}

export type MasterTabKey =
  | 'guru'
  | 'kelas'
  | 'jadwal'
  | 'slot_p2atq'
  | 'piket'
  | 'cuti'
  | 'libur'
  | 'profil'
  | 'wa'
  | 'akun';

export type LogsTabKey = 'logs' | 'import';

export interface RememberedRekapParams {
  mode: 'all' | 'single';
  periodMode: RekapPeriodMode;
  monthKey: string;
  startDate: string;
  endDate: string;
  selectedGuruId: number;
}

export interface RememberedNavState {
  beritaTanggal: string;
  inputTanggal: string;
  rekap: RememberedRekapParams;
  masterTab: MasterTabKey;
  masterJadwalHari: number;
  logsTab: LogsTabKey;
}

const DEFAULT_TTL_MS = 60_000;

function shiftDateUtc(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

interface KbmCacheStore {
  berita: Map<string, CacheEntry<BeritaAcaraResponse>>;
  daily: Map<string, CacheEntry<DailyLoadResponse>>;
  rekap: Map<string, CacheEntry<RekapCachePayload>>;
  publicGuru: CacheEntry<Guru[]> | null;
  publicKelas: CacheEntry<Kelas[]> | null;
  wahaSettings: CacheEntry<WahaSettings> | null;
  adminLogs: CacheEntry<LogEntry[]> | null;
  adminMaster: CacheEntry<AdminMasterCachePayload> | null;
}

interface KbmCacheContextValue {
  remembered: RememberedNavState;
  setRememberedBeritaTanggal: (tanggal: string) => void;
  setRememberedInputTanggal: (tanggal: string) => void;
  setRememberedRekap: (patch: Partial<RememberedRekapParams>) => void;
  setRememberedMasterTab: (tab: MasterTabKey) => void;
  setRememberedMasterJadwalHari: (hari: number) => void;
  setRememberedLogsTab: (tab: LogsTabKey) => void;

  getBeritaCache: (tanggal: string) => CacheEntry<BeritaAcaraResponse> | undefined;
  setBeritaCache: (tanggal: string, data: BeritaAcaraResponse) => void;

  getDailyCache: (tanggal: string) => CacheEntry<DailyLoadResponse> | undefined;
  setDailyCache: (tanggal: string, data: DailyLoadResponse) => void;

  getRekapCache: (key: string) => CacheEntry<RekapCachePayload> | undefined;
  setRekapCache: (key: string, data: RekapCachePayload) => void;

  getPublicGuruCache: () => CacheEntry<Guru[]> | null;
  setPublicGuruCache: (data: Guru[]) => void;

  getPublicKelasCache: () => CacheEntry<Kelas[]> | null;
  setPublicKelasCache: (data: Kelas[]) => void;

  getWahaSettingsCache: () => CacheEntry<WahaSettings> | null;
  setWahaSettingsCache: (data: WahaSettings) => void;

  getAdminLogsCache: () => CacheEntry<LogEntry[]> | null;
  setAdminLogsCache: (data: LogEntry[]) => void;

  getAdminMasterCache: () => CacheEntry<AdminMasterCachePayload> | null;
  setAdminMasterCache: (data: AdminMasterCachePayload) => void;

  isEntryFresh: <T>(entry: CacheEntry<T> | null | undefined, ttlMs?: number) => boolean;

  invalidateAttendanceCaches: (tanggal?: string) => void;
  invalidateMasterCaches: () => void;
  clearPrivateCaches: () => void;
}

const KbmCacheContext = createContext<KbmCacheContextValue | null>(null);

export const KbmCacheProvider: React.FC<{
  todayWib: string;
  children: React.ReactNode;
}> = ({ todayWib, children }) => {
  const storeRef = useRef<KbmCacheStore>({
    berita: new Map(),
    daily: new Map(),
    rekap: new Map(),
    publicGuru: null,
    publicKelas: null,
    wahaSettings: null,
    adminLogs: null,
    adminMaster: null,
  });

  const [remembered, setRemembered] = useState<RememberedNavState>(() => ({
    beritaTanggal: todayWib,
    inputTanggal: todayWib,
    rekap: {
      mode: 'all',
      periodMode: 'custom',
      monthKey: getBulananCutoffKey(todayWib),
      startDate: shiftDateUtc(todayWib, -30),
      endDate: todayWib,
      selectedGuruId: 0,
    },
    masterTab: 'guru',
    masterJadwalHari: 6,
    logsTab: 'logs',
  }));

  const setRememberedBeritaTanggal = useCallback((tanggal: string) => {
    setRemembered((prev) =>
      prev.beritaTanggal === tanggal ? prev : { ...prev, beritaTanggal: tanggal }
    );
  }, []);

  const setRememberedInputTanggal = useCallback((tanggal: string) => {
    setRemembered((prev) =>
      prev.inputTanggal === tanggal ? prev : { ...prev, inputTanggal: tanggal }
    );
  }, []);

  const setRememberedRekap = useCallback((patch: Partial<RememberedRekapParams>) => {
    setRemembered((prev) => {
      const next = { ...prev.rekap, ...patch };
      if (
        next.mode === prev.rekap.mode &&
        next.periodMode === prev.rekap.periodMode &&
        next.monthKey === prev.rekap.monthKey &&
        next.startDate === prev.rekap.startDate &&
        next.endDate === prev.rekap.endDate &&
        next.selectedGuruId === prev.rekap.selectedGuruId
      ) {
        return prev;
      }
      return { ...prev, rekap: next };
    });
  }, []);

  const setRememberedMasterTab = useCallback((masterTab: MasterTabKey) => {
    setRemembered((prev) =>
      prev.masterTab === masterTab ? prev : { ...prev, masterTab }
    );
  }, []);

  const setRememberedMasterJadwalHari = useCallback((masterJadwalHari: number) => {
    setRemembered((prev) =>
      prev.masterJadwalHari === masterJadwalHari ? prev : { ...prev, masterJadwalHari }
    );
  }, []);

  const setRememberedLogsTab = useCallback((logsTab: LogsTabKey) => {
    setRemembered((prev) => (prev.logsTab === logsTab ? prev : { ...prev, logsTab }));
  }, []);

  const getBeritaCache = useCallback((tanggal: string) => {
    return storeRef.current.berita.get(tanggal);
  }, []);

  const setBeritaCache = useCallback((tanggal: string, data: BeritaAcaraResponse) => {
    storeRef.current.berita.set(tanggal, {
      data,
      fetchedAt: Date.now(),
      dirty: false,
    });
  }, []);

  const getDailyCache = useCallback((tanggal: string) => {
    return storeRef.current.daily.get(tanggal);
  }, []);

  const setDailyCache = useCallback((tanggal: string, data: DailyLoadResponse) => {
    storeRef.current.daily.set(tanggal, {
      data,
      fetchedAt: Date.now(),
      dirty: false,
    });
  }, []);

  const getRekapCache = useCallback((key: string) => {
    return storeRef.current.rekap.get(key);
  }, []);

  const setRekapCache = useCallback((key: string, data: RekapCachePayload) => {
    storeRef.current.rekap.set(key, {
      data,
      fetchedAt: Date.now(),
      dirty: false,
    });
  }, []);

  const getPublicGuruCache = useCallback(() => storeRef.current.publicGuru, []);
  const setPublicGuruCache = useCallback((data: Guru[]) => {
    storeRef.current.publicGuru = { data, fetchedAt: Date.now(), dirty: false };
  }, []);

  const getPublicKelasCache = useCallback(() => storeRef.current.publicKelas, []);
  const setPublicKelasCache = useCallback((data: Kelas[]) => {
    storeRef.current.publicKelas = { data, fetchedAt: Date.now(), dirty: false };
  }, []);

  const getWahaSettingsCache = useCallback(() => storeRef.current.wahaSettings, []);
  const setWahaSettingsCache = useCallback((data: WahaSettings) => {
    storeRef.current.wahaSettings = { data, fetchedAt: Date.now(), dirty: false };
  }, []);

  const getAdminLogsCache = useCallback(() => storeRef.current.adminLogs, []);
  const setAdminLogsCache = useCallback((data: LogEntry[]) => {
    storeRef.current.adminLogs = { data, fetchedAt: Date.now(), dirty: false };
  }, []);

  const getAdminMasterCache = useCallback(() => storeRef.current.adminMaster, []);
  const setAdminMasterCache = useCallback((data: AdminMasterCachePayload) => {
    storeRef.current.adminMaster = { data, fetchedAt: Date.now(), dirty: false };
  }, []);

  const isEntryFresh = useCallback(
    <T,>(entry: CacheEntry<T> | null | undefined, ttlMs = DEFAULT_TTL_MS) => {
      if (!entry || entry.dirty) return false;
      return Date.now() - entry.fetchedAt < ttlMs;
    },
    []
  );

  const invalidateAttendanceCaches = useCallback((tanggal?: string) => {
    const s = storeRef.current;
    if (tanggal) {
      const b = s.berita.get(tanggal);
      if (b) b.dirty = true;
      const d = s.daily.get(tanggal);
      if (d) d.dirty = true;
    } else {
      for (const entry of s.berita.values()) entry.dirty = true;
      for (const entry of s.daily.values()) entry.dirty = true;
    }
    for (const entry of s.rekap.values()) entry.dirty = true;
    if (s.adminLogs) s.adminLogs.dirty = true;
  }, []);

  const invalidateMasterCaches = useCallback(() => {
    const s = storeRef.current;
    if (s.adminMaster) s.adminMaster.dirty = true;
    if (s.publicGuru) s.publicGuru.dirty = true;
    if (s.publicKelas) s.publicKelas.dirty = true;
    if (s.wahaSettings) s.wahaSettings.dirty = true;
    if (s.adminLogs) s.adminLogs.dirty = true;
    for (const entry of s.berita.values()) entry.dirty = true;
    for (const entry of s.daily.values()) entry.dirty = true;
    for (const entry of s.rekap.values()) entry.dirty = true;
  }, []);

  const clearPrivateCaches = useCallback(() => {
    const s = storeRef.current;
    s.daily.clear();
    s.wahaSettings = null;
    s.adminLogs = null;
    s.adminMaster = null;
  }, []);

  const value = useMemo<KbmCacheContextValue>(
    () => ({
      remembered,
      setRememberedBeritaTanggal,
      setRememberedInputTanggal,
      setRememberedRekap,
      setRememberedMasterTab,
      setRememberedMasterJadwalHari,
      setRememberedLogsTab,
      getBeritaCache,
      setBeritaCache,
      getDailyCache,
      setDailyCache,
      getRekapCache,
      setRekapCache,
      getPublicGuruCache,
      setPublicGuruCache,
      getPublicKelasCache,
      setPublicKelasCache,
      getWahaSettingsCache,
      setWahaSettingsCache,
      getAdminLogsCache,
      setAdminLogsCache,
      getAdminMasterCache,
      setAdminMasterCache,
      isEntryFresh,
      invalidateAttendanceCaches,
      invalidateMasterCaches,
      clearPrivateCaches,
    }),
    [
      remembered,
      setRememberedBeritaTanggal,
      setRememberedInputTanggal,
      setRememberedRekap,
      setRememberedMasterTab,
      setRememberedMasterJadwalHari,
      setRememberedLogsTab,
      getBeritaCache,
      setBeritaCache,
      getDailyCache,
      setDailyCache,
      getRekapCache,
      setRekapCache,
      getPublicGuruCache,
      setPublicGuruCache,
      getPublicKelasCache,
      setPublicKelasCache,
      getWahaSettingsCache,
      setWahaSettingsCache,
      getAdminLogsCache,
      setAdminLogsCache,
      getAdminMasterCache,
      setAdminMasterCache,
      isEntryFresh,
      invalidateAttendanceCaches,
      invalidateMasterCaches,
      clearPrivateCaches,
    ]
  );

  return <KbmCacheContext.Provider value={value}>{children}</KbmCacheContext.Provider>;
};

export function useKbmCache(): KbmCacheContextValue {
  const ctx = useContext(KbmCacheContext);
  if (!ctx) {
    throw new Error('useKbmCache harus dipakai di dalam KbmCacheProvider.');
  }
  return ctx;
}
