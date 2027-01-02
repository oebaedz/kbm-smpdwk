import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Building2,
  Check,
  ClipboardPaste,
  Copy,
  Eye,
  EyeOff,
  Grid3x3,
  ImagePlus,
  KeyRound,
  List,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import {
  formatAccountIdentifier,
  generateTemporaryPassword,
  USERNAME_EMAIL_DOMAIN,
} from '../lib/authUtils.ts';
import { useKbmCache, type MasterTabKey } from '../lib/KbmCacheContext.tsx';
import { JadwalGeneratorView } from './JadwalGeneratorView.tsx';
import { JadwalMatrixView } from './JadwalMatrixView.tsx';
import { JadwalReminderView } from './JadwalReminderView.tsx';
import {
  createAdminCutiPengalihan,
  createAdminGuru,
  createAdminKelas,
  createAdminUser,
  deleteAdminCutiPengalihan,
  deleteAdminGuru,
  deleteAdminJadwal,
  deleteAdminJadwalByHari,
  deleteAdminKelas,
  deleteAdminLibur,
  deleteAdminPiket,
  deleteAdminSlotP2atq,
  deleteAdminUser,
  fetchAdminCutiPengalihan,
  fetchAdminGuru,
  fetchAdminJadwal,
  fetchAdminLibur,
  fetchAdminPiket,
  fetchAdminSlotP2atq,
  fetchAdminUsers,
  fetchPublicKelas,
  fetchWahaSettings,
  resetAdminUserPassword,
  saveAdminSchoolProfile,
  saveAdminWahaSettings,
  toggleAdminKelas,
  toggleAdminUser,
  updateAdminCutiPengalihan,
  updateAdminGuru,
  updateAdminJadwalById,
  updateAdminKelasJam,
  updateAdminLiburById,
  updateAdminPiketById,
  updateAdminSlotP2atqById,
  upsertAdminGuruBatch,
  upsertAdminJadwal,
  upsertAdminJadwalBatch,
  upsertAdminKelasBatch,
  upsertAdminLibur,
  upsertAdminLiburBatch,
  upsertAdminPiket,
  upsertAdminPiketBatch,
  upsertAdminSlotP2atq,
  upsertAdminSlotP2atqBatch,
  type AdminUserRow,
} from '../lib/kbmSupabaseService.ts';
import { resolveGuruColors } from '../lib/jadwalMatrixUtils.ts';
import { enumerateDateRange, formatShortDateIndo } from '../lib/rekapUtils.ts';
import {
  parseAkunTsv,
  parseGuruTsv,
  parseJadwalTsv,
  parseKelasTsv,
  parseLiburTsv,
  parsePiketTsv,
  parseSlotP2atqTsv,
  parseWahaGroupTsv,
} from '../lib/tsvUtils.ts';
import {
  HARI_NAMES,
  type AuthUser,
  type CutiPengalihanRow,
  type Guru,
  type JadwalRow,
  type Kelas,
  type LiburRow,
  type PiketRow,
  type SchoolProfile,
  type SlotP2atqRow,
  type WahaSettings,
} from '../types/kbm.ts';
import { useToast } from './ToastProvider.tsx';

const ModeToggle: React.FC<{
  mode: 'single' | 'tsv';
  onChange: (next: 'single' | 'tsv') => void;
}> = ({ mode, onChange }) => (
  <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl self-start shrink-0">
    <button
      type="button"
      onClick={() => onChange('single')}
      className={`px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium rounded-lg whitespace-nowrap min-h-[34px] sm:min-h-[36px] ${
        mode === 'single'
          ? 'bg-white text-slate-900 shadow-xs'
          : 'text-slate-600 hover:text-slate-900'
      }`}
    >
      Input Satuan
    </button>
    <button
      type="button"
      onClick={() => onChange('tsv')}
      className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium rounded-lg whitespace-nowrap min-h-[34px] sm:min-h-[36px] ${
        mode === 'tsv'
          ? 'bg-white text-slate-900 shadow-xs'
          : 'text-slate-600 hover:text-slate-900'
      }`}
    >
      <ClipboardPaste className="w-3.5 h-3.5" />
      Paste TSV
    </button>
  </div>
);

const SearchBar: React.FC<{
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  count: number;
  total: number;
}> = ({ value, onChange, placeholder, count, total }) => (
  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
    <div className="relative flex-1 sm:max-w-xs">
      <Search className="w-4 h-4 text-slate-400 pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="w-full rounded-xl border border-slate-200 bg-white pl-9 pr-8 py-2 text-xs sm:text-sm text-slate-800 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none min-h-[40px]"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Hapus pencarian"
          className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-600 rounded-lg"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
    <span className="text-[11px] sm:text-xs text-slate-500 tabular-nums shrink-0">
      Menampilkan <strong className="text-slate-700">{count}</strong> dari {total} data
    </span>
  </div>
);

const EditRowButton: React.FC<{
  onClick: () => void;
  active?: boolean;
  ariaLabel: string;
}> = ({ onClick, active, ariaLabel }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={ariaLabel}
    className={`p-2 rounded-lg transition-colors min-h-[36px] min-w-[36px] inline-flex items-center justify-center ${
      active
        ? 'bg-teal-100 text-teal-800'
        : 'text-slate-400 hover:text-teal-700 hover:bg-teal-50'
    }`}
  >
    <Pencil className="w-4 h-4" />
  </button>
);

interface AdminMasterViewProps {
  todayDate: string;
  user: AuthUser;
  schoolProfile: SchoolProfile;
  onSchoolProfileUpdated: (next: SchoolProfile) => void;
}

const ConfirmDeleteButton: React.FC<{
  confirmKey: string;
  activeKey: string | null;
  setActiveKey: (next: string | null) => void;
  onConfirm: () => void;
  disabled?: boolean;
  ariaLabel?: string;
}> = ({ confirmKey, activeKey, setActiveKey, onConfirm, disabled, ariaLabel }) => {
  if (activeKey === confirmKey) {
    return (
      <div className="inline-flex items-center gap-1">
        <button
          type="button"
          onClick={() => {
            setActiveKey(null);
            onConfirm();
          }}
          className="rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-700 whitespace-nowrap min-h-[32px]"
        >
          Hapus?
        </button>
        <button
          type="button"
          onClick={() => setActiveKey(null)}
          className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap min-h-[32px]"
        >
          Batal
        </button>
      </div>
    );
  }
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => setActiveKey(confirmKey)}
      className="p-2 text-slate-400 hover:text-rose-700 rounded-lg disabled:opacity-30 disabled:cursor-not-allowed"
      aria-label={ariaLabel || 'Hapus data'}
    >
      <Trash2 className="w-4 h-4" />
    </button>
  );
};

const VALID_MASTER_TABS: MasterTabKey[] = [
  'guru',
  'kelas',
  'jadwal',
  'slot_p2atq',
  'piket',
  'cuti',
  'libur',
  'profil',
  'wa',
  'akun',
];

export const AdminMasterView: React.FC<AdminMasterViewProps> = ({
  todayDate,
  user,
  schoolProfile,
  onSchoolProfileUpdated,
}) => {
  const { toastSuccess, toastError } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    remembered,
    setRememberedMasterTab,
    setRememberedMasterJadwalHari,
    getAdminMasterCache,
    setAdminMasterCache,
    setPublicGuruCache,
    setPublicKelasCache,
    setWahaSettingsCache,
    isEntryFresh,
    invalidateMasterCaches,
  } = useKbmCache();

  const urlTab = searchParams.get('tab') as MasterTabKey | null;
  const tab: MasterTabKey =
    urlTab && VALID_MASTER_TABS.includes(urlTab) ? urlTab : remembered.masterTab;

  const initialCachedMaster = getAdminMasterCache()?.data;

  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [profileForm, setProfileForm] = useState<SchoolProfile>(schoolProfile);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileLogoErr, setProfileLogoErr] = useState(false);

  const [gurus, setGurus] = useState<Guru[]>(() => initialCachedMaster?.gurus ?? []);
  const [kelasList, setKelasList] = useState<Kelas[]>(() => initialCachedMaster?.kelasList ?? []);
  const [jadwalHariFilter, setJadwalHariFilterState] = useState<number>(
    remembered.masterJadwalHari
  );
  const [jadwalSubView, setJadwalSubView] = useState<
    'list' | 'matrix' | 'generator' | 'reminder'
  >('list');
  const [jadwals, setJadwals] = useState<JadwalRow[]>(
    () => initialCachedMaster?.jadwalsByHari[remembered.masterJadwalHari] ?? []
  );
  const [slotP2atqList, setSlotP2atqList] = useState<SlotP2atqRow[]>(
    () => initialCachedMaster?.slotP2atqList ?? []
  );
  const [pikets, setPikets] = useState<PiketRow[]>(() => initialCachedMaster?.pikets ?? []);
  const [cutiList, setCutiList] = useState<CutiPengalihanRow[]>(
    () => initialCachedMaster?.cutiList ?? []
  );
  const [liburs, setLiburs] = useState<LiburRow[]>(() => initialCachedMaster?.liburs ?? []);
  const [users, setUsers] = useState<AdminUserRow[]>(() => initialCachedMaster?.users ?? []);
  const [waha, setWaha] = useState<WahaSettings>(
    () =>
      initialCachedMaster?.waha ?? {
        session_name: 'default',
        groups: [],
        edge_function_name: 'send-waha',
      }
  );

  const setTab = (nextTab: MasterTabKey) => {
    setRememberedMasterTab(nextTab);
    setSearchParams({ tab: nextTab }, { replace: true });
  };

  const setJadwalHariFilter = (nextHari: number) => {
    setRememberedMasterJadwalHari(nextHari);
    setJadwalHariFilterState(nextHari);
  };

  useEffect(() => {
    setRememberedMasterTab(tab);
    if (urlTab !== tab) {
      setSearchParams({ tab }, { replace: true });
    }
  }, [tab, urlTab, setRememberedMasterTab, setSearchParams]);

  const [guruInputMode, setGuruInputMode] = useState<'single' | 'tsv'>('single');
  const [guruTsvText, setGuruTsvText] = useState('');
  const [savingGuruTsv, setSavingGuruTsv] = useState(false);
  const [newGuru, setNewGuru] = useState({
    kode: '',
    nama: '',
    nomor_hp: '',
    warna: '',
    warna_teks: '',
  });
  const [guruHpDrafts, setGuruHpDrafts] = useState<Record<number, string>>({});
  const [guruWarnaDrafts, setGuruWarnaDrafts] = useState<Record<number, string>>({});
  const [guruWarnaTeksDrafts, setGuruWarnaTeksDrafts] = useState<Record<number, string>>({});
  const [savingWarnaIds, setSavingWarnaIds] = useState<Set<number>>(new Set());

  const [guruSearch, setGuruSearch] = useState('');
  const [kelasSearch, setKelasSearch] = useState('');
  const [jadwalSearch, setJadwalSearch] = useState('');
  const [slotSearch, setSlotSearch] = useState('');
  const [piketSearch, setPiketSearch] = useState('');
  const [cutiSearch, setCutiSearch] = useState('');
  const [liburSearch, setLiburSearch] = useState('');
  const [akunSearch, setAkunSearch] = useState('');

  const [editingJadwalId, setEditingJadwalId] = useState<number | null>(null);
  const [editingSlotId, setEditingSlotId] = useState<number | null>(null);
  const [editingPiketId, setEditingPiketId] = useState<number | null>(null);
  const [editingCutiId, setEditingCutiId] = useState<number | null>(null);
  const [editingLiburId, setEditingLiburId] = useState<number | null>(null);

  const [resetPwdTarget, setResetPwdTarget] = useState<AdminUserRow | null>(null);
  const [resetPwdValue, setResetPwdValue] = useState('');
  const [resetPwdSaving, setResetPwdSaving] = useState(false);
  const [resetPwdCopied, setResetPwdCopied] = useState(false);

  const scrollToForm = (elementId: string) => {
    requestAnimationFrame(() => {
      document.getElementById(elementId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const [kelasInputMode, setKelasInputMode] = useState<'single' | 'tsv'>('single');
  const [kelasTsvText, setKelasTsvText] = useState('');
  const [kelasTsvDefaultJenis, setKelasTsvDefaultJenis] = useState<'reguler' | 'P2ATQ' | 'piket'>('reguler');
  const [savingKelasTsv, setSavingKelasTsv] = useState(false);
  const [newKelas, setNewKelas] = useState<{
    nama: string;
    jenis: 'reguler' | 'P2ATQ' | 'piket';
    jam_awal: string;
    jam_akhir: string;
  }>({
    nama: '',
    jenis: 'reguler',
    jam_awal: '',
    jam_akhir: '',
  });
  const [kelasJamDrafts, setKelasJamDrafts] = useState<
    Record<number, { jam_awal: string; jam_akhir: string }>
  >({});

  const [jadwalInputMode, setJadwalInputMode] = useState<'single' | 'tsv'>('single');
  const [jadwalTsvText, setJadwalTsvText] = useState('');
  const [jadwalTsvBerlakuMulai, setJadwalTsvBerlakuMulai] = useState(todayDate);
  const [savingJadwalTsv, setSavingJadwalTsv] = useState(false);
  const [newJadwal, setNewJadwal] = useState({
    kelas_id: 0,
    hari: 6,
    jam: 1,
    mapel: '',
    guru_id: 0,
    berlaku_mulai: todayDate,
  });

  const [slotInputMode, setSlotInputMode] = useState<'single' | 'tsv'>('single');
  const [slotTsvText, setSlotTsvText] = useState('');
  const [slotTsvBerlakuMulai, setSlotTsvBerlakuMulai] = useState(todayDate);
  const [savingSlotTsv, setSavingSlotTsv] = useState(false);
  const [newSlot, setNewSlot] = useState({
    kelas_id: 0,
    hari: -1,
    jam_awal: 1,
    jam_akhir: 2,
    keterangan: 'Jam diisi P2ATQ',
    berlaku_mulai: todayDate,
  });

  const [piketInputMode, setPiketInputMode] = useState<'single' | 'tsv'>('single');
  const [piketTsvText, setPiketTsvText] = useState('');
  const [piketTsvBerlakuMulai, setPiketTsvBerlakuMulai] = useState(todayDate);
  const [savingPiketTsv, setSavingPiketTsv] = useState(false);
  const [newPiket, setNewPiket] = useState({
    guru_id: 0,
    hari: 6,
    jam_awal: 1,
    jam_akhir: 8,
    berlaku_mulai: todayDate,
  });

  const [liburInputMode, setLiburInputMode] = useState<'single' | 'tsv'>('single');
  const [liburTsvText, setLiburTsvText] = useState('');
  const [liburTsvDefaultTipe, setLiburTsvDefaultTipe] = useState<'libur' | 'buka_khusus'>('libur');
  const [savingLiburTsv, setSavingLiburTsv] = useState(false);
  const [newLibur, setNewLibur] = useState<{
    tanggal: string;
    tanggal_akhir: string;
    tipe: 'libur' | 'buka_khusus';
    keterangan: string;
  }>({
    tanggal: todayDate,
    tanggal_akhir: '',
    tipe: 'libur',
    keterangan: '',
  });

  const [newCuti, setNewCuti] = useState({
    guru_cuti_id: 0,
    kelas_id: 0,
    pengganti_guru_id: 0,
    tanggal_mulai: todayDate,
    tanggal_selesai: todayDate,
    keterangan: '',
  });
  const [savingCuti, setSavingCuti] = useState(false);

  const [akunInputMode, setAkunInputMode] = useState<'single' | 'tsv'>('single');
  const [akunTsvText, setAkunTsvText] = useState('');
  const [savingAkunTsv, setSavingAkunTsv] = useState(false);
  const [showNewUserPassword, setShowNewUserPassword] = useState(false);
  const [newUser, setNewUser] = useState({
    email: '',
    nama: '',
    peran: 'petugas' as 'admin' | 'petugas',
    guru_id: 0,
    password: '',
  });

  const [wahaInputMode, setWahaInputMode] = useState<'single' | 'tsv'>('single');
  const [wahaTsvText, setWahaTsvText] = useState('');
  const [newGroup, setNewGroup] = useState({ name: '', chatId: '' });

  const applyMasterData = useCallback(
    (
      gRes: Guru[],
      kRes: Kelas[],
      jRes: JadwalRow[],
      sRes: SlotP2atqRow[],
      pRes: PiketRow[],
      cRes: CutiPengalihanRow[],
      lRes: LiburRow[],
      uRes: AdminUserRow[],
      wRes: WahaSettings
    ) => {
      setGurus(gRes);
      const nextHpDrafts: Record<number, string> = {};
      for (const g of gRes) {
        nextHpDrafts[g.id] = g.nomor_hp || '';
      }
      setGuruHpDrafts(nextHpDrafts);
      setKelasList(kRes);
      const nextJamDrafts: Record<number, { jam_awal: string; jam_akhir: string }> = {};
      for (const k of kRes) {
        if (k.jenis === 'P2ATQ') {
          nextJamDrafts[k.id] = {
            jam_awal: k.jam_awal ? String(k.jam_awal) : '',
            jam_akhir: k.jam_akhir ? String(k.jam_akhir) : '',
          };
        }
      }
      setKelasJamDrafts(nextJamDrafts);
      setJadwals(jRes);
      setSlotP2atqList(sRes);
      setPikets(pRes);
      setCutiList(cRes);
      setLiburs(lRes);
      setUsers(uRes);
      setWaha(wRes);

      if (gRes.length > 0) {
        setNewJadwal((prev) => ({ ...prev, guru_id: prev.guru_id || gRes[0].id }));
        setNewPiket((prev) => ({ ...prev, guru_id: prev.guru_id || gRes[0].id }));
        setNewUser((prev) => ({ ...prev, guru_id: prev.guru_id || gRes[0].id }));
        setNewCuti((prev) => ({
          ...prev,
          guru_cuti_id: prev.guru_cuti_id || gRes[0].id,
          pengganti_guru_id: prev.pengganti_guru_id || (gRes[1]?.id ?? gRes[0].id),
        }));
      }
      if (kRes.length > 0) {
        const firstClass = kRes.find((k) => k.jenis !== 'piket') || kRes[0];
        const firstReguler = kRes.find((k) => k.jenis === 'reguler') || firstClass;
        setNewJadwal((prev) => {
          if (prev.kelas_id) return prev;
          return {
            ...prev,
            kelas_id: firstClass.id,
            hari: firstClass.jenis === 'P2ATQ' ? -1 : prev.hari,
            jam: firstClass.jenis === 'P2ATQ' && firstClass.jam_awal ? firstClass.jam_awal : prev.jam,
          };
        });
        setNewSlot((prev) => ({ ...prev, kelas_id: prev.kelas_id || firstReguler.id }));
      }
    },
    []
  );

  const loadAll = useCallback(
    async (useCacheIfFresh = false) => {
      const cached = getAdminMasterCache();
      const cachedJadwalForHari = cached?.data.jadwalsByHari[jadwalHariFilter];

      if (useCacheIfFresh && cached && cachedJadwalForHari) {
        applyMasterData(
          cached.data.gurus,
          cached.data.kelasList,
          cachedJadwalForHari,
          cached.data.slotP2atqList,
          cached.data.pikets,
          cached.data.cutiList ?? [],
          cached.data.liburs,
          cached.data.users,
          cached.data.waha
        );
        if (isEntryFresh(cached)) {
          return;
        }
      } else if (!useCacheIfFresh) {
        invalidateMasterCaches();
      }

      try {
        const [gRes, kRes, jRes, sRes, pRes, cRes, lRes, uRes, wRes] = await Promise.all([
          fetchAdminGuru(),
          fetchPublicKelas(),
          fetchAdminJadwal(jadwalHariFilter),
          fetchAdminSlotP2atq(),
          fetchAdminPiket(),
          fetchAdminCutiPengalihan(),
          fetchAdminLibur(),
          fetchAdminUsers(),
          fetchWahaSettings(),
        ]);

        const prevByHari =
          useCacheIfFresh && cached ? { ...cached.data.jadwalsByHari } : {};
        prevByHari[jadwalHariFilter] = jRes;

        setAdminMasterCache({
          gurus: gRes,
          kelasList: kRes,
          jadwalsByHari: prevByHari,
          slotP2atqList: sRes,
          pikets: pRes,
          cutiList: cRes,
          liburs: lRes,
          users: uRes,
          waha: wRes,
        });
        setPublicGuruCache(gRes);
        setPublicKelasCache(kRes);
        setWahaSettingsCache(wRes);

        applyMasterData(gRes, kRes, jRes, sRes, pRes, cRes, lRes, uRes, wRes);
      } catch (err) {
        toastError(err, 'Gagal memuat data master.');
      }
    },
    [
      applyMasterData,
      getAdminMasterCache,
      invalidateMasterCaches,
      isEntryFresh,
      jadwalHariFilter,
      setAdminMasterCache,
      setPublicGuruCache,
      setPublicKelasCache,
      setWahaSettingsCache,
      toastError,
    ]
  );

  useEffect(() => {
    loadAll(true);
  }, [loadAll]);

  useEffect(() => {
    setProfileForm(schoolProfile);
    setProfileLogoErr(false);
  }, [schoolProfile]);

  const notifyOk = useCallback((text: string) => toastSuccess(text), [toastSuccess]);
  const notifyErr = useCallback((err: unknown) => toastError(err, 'Operasi gagal.'), [toastError]);

  const parsedGuruTsv = useMemo(() => parseGuruTsv(guruTsvText), [guruTsvText]);
  const parsedKelasTsv = useMemo(
    () => parseKelasTsv(kelasTsvText, kelasTsvDefaultJenis),
    [kelasTsvText, kelasTsvDefaultJenis]
  );
  const parsedJadwalTsv = useMemo(
    () => parseJadwalTsv(jadwalTsvText, jadwalTsvBerlakuMulai, kelasList, gurus),
    [jadwalTsvText, jadwalTsvBerlakuMulai, kelasList, gurus]
  );
  const parsedSlotP2atqTsv = useMemo(
    () => parseSlotP2atqTsv(slotTsvText, slotTsvBerlakuMulai, kelasList),
    [slotTsvText, slotTsvBerlakuMulai, kelasList]
  );
  const parsedPiketTsv = useMemo(
    () => parsePiketTsv(piketTsvText, piketTsvBerlakuMulai, gurus),
    [piketTsvText, piketTsvBerlakuMulai, gurus]
  );
  const parsedLiburTsv = useMemo(
    () => parseLiburTsv(liburTsvText, liburTsvDefaultTipe),
    [liburTsvText, liburTsvDefaultTipe]
  );
  const parsedAkunTsv = useMemo(() => parseAkunTsv(akunTsvText, gurus), [akunTsvText, gurus]);
  const parsedWahaTsv = useMemo(() => parseWahaGroupTsv(wahaTsvText), [wahaTsvText]);

  const filteredGurus = useMemo(() => {
    const q = guruSearch.trim().toLowerCase();
    if (!q) return gurus;
    return gurus.filter(
      (g) =>
        g.kode.toLowerCase().includes(q) ||
        g.nama.toLowerCase().includes(q) ||
        (g.nomor_hp || '').toLowerCase().includes(q)
    );
  }, [gurus, guruSearch]);

  const filteredKelas = useMemo(() => {
    const q = kelasSearch.trim().toLowerCase();
    if (!q) return kelasList;
    return kelasList.filter(
      (k) => k.nama.toLowerCase().includes(q) || k.jenis.toLowerCase().includes(q)
    );
  }, [kelasList, kelasSearch]);

  const filteredJadwals = useMemo(() => {
    const q = jadwalSearch.trim().toLowerCase();
    if (!q) return jadwals;
    return jadwals.filter(
      (j) =>
        (j.kelas_nama || '').toLowerCase().includes(q) ||
        j.mapel.toLowerCase().includes(q) ||
        (j.guru_nama || '').toLowerCase().includes(q) ||
        (j.guru_kode || '').toLowerCase().includes(q) ||
        String(j.jam).includes(q) ||
        j.berlaku_mulai.includes(q)
    );
  }, [jadwals, jadwalSearch]);

  const filteredSlotP2atq = useMemo(() => {
    const q = slotSearch.trim().toLowerCase();
    if (!q) return slotP2atqList;
    return slotP2atqList.filter((s) => {
      const hariLabel = s.hari === -1 ? 'semua hari' : (HARI_NAMES[s.hari] || '').toLowerCase();
      return (
        (s.kelas_nama || '').toLowerCase().includes(q) ||
        s.keterangan.toLowerCase().includes(q) ||
        hariLabel.includes(q) ||
        s.berlaku_mulai.includes(q)
      );
    });
  }, [slotP2atqList, slotSearch]);

  const filteredPikets = useMemo(() => {
    const q = piketSearch.trim().toLowerCase();
    if (!q) return pikets;
    return pikets.filter((p) => {
      const hariLabel = (HARI_NAMES[p.hari] || '').toLowerCase();
      return (
        (p.guru_nama || '').toLowerCase().includes(q) ||
        (p.guru_kode || '').toLowerCase().includes(q) ||
        hariLabel.includes(q) ||
        p.berlaku_mulai.includes(q)
      );
    });
  }, [pikets, piketSearch]);

  const filteredCuti = useMemo(() => {
    const q = cutiSearch.trim().toLowerCase();
    if (!q) return cutiList;
    return cutiList.filter(
      (c) =>
        (c.guru_cuti_nama || '').toLowerCase().includes(q) ||
        (c.guru_cuti_kode || '').toLowerCase().includes(q) ||
        (c.kelas_nama || '').toLowerCase().includes(q) ||
        (c.pengganti_guru_nama || '').toLowerCase().includes(q) ||
        (c.pengganti_guru_kode || '').toLowerCase().includes(q) ||
        c.tanggal_mulai.includes(q) ||
        c.tanggal_selesai.includes(q) ||
        c.keterangan.toLowerCase().includes(q)
    );
  }, [cutiList, cutiSearch]);

  const filteredLiburs = useMemo(() => {
    const q = liburSearch.trim().toLowerCase();
    if (!q) return liburs;
    return liburs.filter(
      (l) =>
        l.tanggal.includes(q) ||
        l.keterangan.toLowerCase().includes(q) ||
        l.tipe.toLowerCase().includes(q)
    );
  }, [liburs, liburSearch]);

  const filteredUsers = useMemo(() => {
    const q = akunSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.nama.toLowerCase().includes(q) ||
        formatAccountIdentifier(u.email).toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.peran.toLowerCase().includes(q) ||
        (u.guru_nama || '').toLowerCase().includes(q)
    );
  }, [users, akunSearch]);

  const kelasNonPiket = useMemo(() => kelasList.filter((k) => k.jenis !== 'piket'), [kelasList]);
  const kelasReguler = useMemo(() => kelasList.filter((k) => k.jenis === 'reguler'), [kelasList]);
  const guruAktif = useMemo(() => gurus.filter((g) => g.aktif), [gurus]);

  const normalizeHexColorInput = (raw: string): string | null => {
    const cleaned = raw.trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
      const expanded = cleaned
        .split('')
        .map((c) => c + c)
        .join('');
      return `#${expanded.toLowerCase()}`;
    }
    if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
      return `#${cleaned.toLowerCase()}`;
    }
    return null;
  };

  const normalizeWarnaTeksChoice = (raw?: string): '' | '#000000' | '#ffffff' => {
    const clean = (raw || '').trim().toLowerCase();
    if (clean === '#000000' || clean === '#0f172a' || clean === 'hitam' || clean === 'black') {
      return '#000000';
    }
    if (clean === '#ffffff' || clean === '#fff' || clean === 'putih' || clean === 'white') {
      return '#ffffff';
    }
    return '';
  };

  const handleAddGuru = async (e: React.FormEvent) => {
    e.preventDefault();
    let warnaToSave = '';
    if (newGuru.warna.trim()) {
      const norm = normalizeHexColorInput(newGuru.warna);
      if (!norm) {
        notifyErr(new Error('Format warna hex tidak valid. Gunakan contoh: #bbf7d0'));
        return;
      }
      warnaToSave = norm;
    }
    const warnaTeksToSave = normalizeWarnaTeksChoice(newGuru.warna_teks);
    try {
      await createAdminGuru(user, {
        ...newGuru,
        warna: warnaToSave,
        warna_teks: warnaTeksToSave,
      });
      setNewGuru({ kode: '', nama: '', nomor_hp: '', warna: '', warna_teks: '' });
      await loadAll();
      notifyOk('Guru baru berhasil ditambahkan.');
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleUpdateGuruWarna = async (
    g: Guru,
    rawWarna: string,
    rawWarnaTeks: string
  ) => {
    const trimmed = rawWarna.trim();
    let normalizedWarna = '';
    if (trimmed !== '') {
      const parsed = normalizeHexColorInput(trimmed);
      if (!parsed) {
        notifyErr(new Error('Format warna hex tidak valid. Gunakan contoh: #bbf7d0'));
        return;
      }
      normalizedWarna = parsed;
    }
    const normalizedTeks = normalizeWarnaTeksChoice(rawWarnaTeks);
    const savedWarna = (g.warna || '').trim().toLowerCase();
    const savedTeks = normalizeWarnaTeksChoice(g.warna_teks);

    const patch: { warna?: string; warna_teks?: string } = {};
    if (normalizedWarna !== savedWarna) patch.warna = normalizedWarna;
    if (normalizedTeks !== savedTeks) patch.warna_teks = normalizedTeks;
    if (Object.keys(patch).length === 0) return;

    setSavingWarnaIds((prev) => new Set(prev).add(g.id));
    try {
      await updateAdminGuru(user, g.id, patch);
      setGuruWarnaDrafts((prev) => {
        const next = { ...prev };
        delete next[g.id];
        return next;
      });
      setGuruWarnaTeksDrafts((prev) => {
        const next = { ...prev };
        delete next[g.id];
        return next;
      });
      await loadAll();
      if (!normalizedWarna && !normalizedTeks) {
        notifyOk(`Warna ${g.nama} dikembalikan ke otomatis.`);
      } else {
        const teksLabel =
          normalizedTeks === '#000000'
            ? 'teks hitam'
            : normalizedTeks === '#ffffff'
              ? 'teks putih'
              : 'teks otomatis';
        notifyOk(
          `Warna ${g.nama} diperbarui (${normalizedWarna || 'latar otomatis'}, ${teksLabel}).`
        );
      }
    } catch (err) {
      notifyErr(err);
    } finally {
      setSavingWarnaIds((prev) => {
        const next = new Set(prev);
        next.delete(g.id);
        return next;
      });
    }
  };

  const clearGuruWarnaDraft = (guruId: number) => {
    setGuruWarnaDrafts((prev) => {
      const next = { ...prev };
      delete next[guruId];
      return next;
    });
    setGuruWarnaTeksDrafts((prev) => {
      const next = { ...prev };
      delete next[guruId];
      return next;
    });
  };

  const handleSaveGuruTsv = async () => {
    if (parsedGuruTsv.validRows.length === 0) return;
    setSavingGuruTsv(true);
    try {
      const count = await upsertAdminGuruBatch(user, parsedGuruTsv.validRows);
      setGuruTsvText('');
      await loadAll();
      notifyOk(`${count} data guru berhasil disimpan lewat Paste TSV.`);
    } catch (err) {
      notifyErr(err);
    } finally {
      setSavingGuruTsv(false);
    }
  };

  const handleToggleGuruAktif = async (g: Guru) => {
    try {
      await updateAdminGuru(user, g.id, { aktif: !g.aktif });
      await loadAll();
      notifyOk(`Status guru ${g.nama} diperbarui.`);
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleUpdateGuruHp = async (g: Guru, hp: string) => {
    try {
      await updateAdminGuru(user, g.id, { nomor_hp: hp });
      await loadAll();
      notifyOk(`Nomor HP ${g.nama} disimpan secara privat.`);
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleDeleteGuru = async (g: Guru) => {
    try {
      await deleteAdminGuru(user, g.id);
      await loadAll();
      notifyOk(`Data guru ${g.nama} berhasil dihapus.`);
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleAddKelas = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      let jamAwal: number | null = null;
      let jamAkhir: number | null = null;
      if (newKelas.jenis === 'P2ATQ' && (newKelas.jam_awal.trim() || newKelas.jam_akhir.trim())) {
        if (!newKelas.jam_awal.trim() || !newKelas.jam_akhir.trim()) {
          notifyErr(
            new Error('Isi kedua batas Jam Awal & Jam Akhir, atau kosongkan keduanya untuk otomatis.')
          );
          return;
        }
        jamAwal = Number(newKelas.jam_awal);
        jamAkhir = Number(newKelas.jam_akhir);
        if (
          Number.isNaN(jamAwal) ||
          Number.isNaN(jamAkhir) ||
          jamAwal < 1 ||
          jamAkhir > 12 ||
          jamAkhir < jamAwal
        ) {
          notifyErr(new Error('Rentang jam P2ATQ harus antara 1–12 dan Jam Akhir >= Jam Awal.'));
          return;
        }
      }
      await createAdminKelas(user, {
        nama: newKelas.nama,
        jenis: newKelas.jenis,
        jam_awal: jamAwal,
        jam_akhir: jamAkhir,
      });
      setNewKelas({ nama: '', jenis: 'reguler', jam_awal: '', jam_akhir: '' });
      await loadAll();
      notifyOk('Kelas berhasil ditambahkan.');
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleUpdateKelasJam = async (k: Kelas) => {
    const draft = kelasJamDrafts[k.id] || { jam_awal: '', jam_akhir: '' };
    const awalTrim = draft.jam_awal.trim();
    const akhirTrim = draft.jam_akhir.trim();
    try {
      const jamAwal = awalTrim === '' ? null : Number(awalTrim);
      const jamAkhir = akhirTrim === '' ? null : Number(akhirTrim);
      await updateAdminKelasJam(user, k.id, jamAwal, jamAkhir);
      await loadAll();
      notifyOk(`Rentang jam P2ATQ untuk ${k.nama} diperbarui.`);
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleSaveKelasTsv = async () => {
    if (parsedKelasTsv.validRows.length === 0) return;
    setSavingKelasTsv(true);
    try {
      const count = await upsertAdminKelasBatch(user, parsedKelasTsv.validRows);
      setKelasTsvText('');
      await loadAll();
      notifyOk(`${count} data kelas berhasil disimpan lewat Paste TSV.`);
    } catch (err) {
      notifyErr(err);
    } finally {
      setSavingKelasTsv(false);
    }
  };

  const handleToggleKelas = async (k: Kelas) => {
    try {
      await toggleAdminKelas(k.id, !k.aktif);
      await loadAll();
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleDeleteKelas = async (k: Kelas) => {
    try {
      await deleteAdminKelas(user, k.id);
      await loadAll();
      notifyOk(`Kelas ${k.nama} berhasil dihapus.`);
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleAddJadwal = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingJadwalId !== null) {
        await updateAdminJadwalById(user, editingJadwalId, newJadwal);
        setEditingJadwalId(null);
      } else {
        await upsertAdminJadwal(user, newJadwal);
      }
      if (newJadwal.hari !== jadwalHariFilter) {
        setJadwalHariFilter(newJadwal.hari);
      } else {
        await loadAll();
      }
      const hariLabel =
        newJadwal.hari === -1 ? 'Semua Hari (P2ATQ)' : HARI_NAMES[newJadwal.hari];
      notifyOk(
        editingJadwalId !== null
          ? `Baris jadwal (${hariLabel}) berhasil diperbarui.`
          : `Versi jadwal (${hariLabel}) berlaku mulai ${newJadwal.berlaku_mulai} tersimpan.`
      );
    } catch (err) {
      notifyErr(err);
    }
  };

  const startEditJadwal = (j: JadwalRow) => {
    setJadwalInputMode('single');
    setEditingJadwalId(j.id);
    setNewJadwal({
      kelas_id: j.kelas_id,
      hari: j.hari,
      jam: j.jam,
      mapel: j.mapel,
      guru_id: j.guru_id,
      berlaku_mulai: j.berlaku_mulai,
    });
    scrollToForm('master-form-jadwal');
  };

  const handleSaveJadwalTsv = async () => {
    if (parsedJadwalTsv.validRows.length === 0) return;
    setSavingJadwalTsv(true);
    try {
      const uniqueHari = new Set(parsedJadwalTsv.validRows.map((r) => r.hari));
      const count = await upsertAdminJadwalBatch(user, parsedJadwalTsv.validRows);
      setJadwalTsvText('');
      if (uniqueHari.size === 1) {
        const targetHari = parsedJadwalTsv.validRows[0].hari;
        if (targetHari !== jadwalHariFilter) {
          setJadwalHariFilter(targetHari);
        } else {
          await loadAll();
        }
      } else {
        await loadAll();
      }
      notifyOk(`${count} baris jadwal berhasil disimpan lewat Paste TSV.`);
    } catch (err) {
      notifyErr(err);
    } finally {
      setSavingJadwalTsv(false);
    }
  };

  const handleDeleteJadwal = async (id: number) => {
    try {
      await deleteAdminJadwal(user, id);
      if (editingJadwalId === id) setEditingJadwalId(null);
      await loadAll();
      notifyOk('Baris jadwal berhasil dihapus.');
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleDeleteJadwalByHari = async (hari: number) => {
    try {
      await deleteAdminJadwalByHari(user, hari);
      await loadAll();
      const hariLabel = hari === -1 ? 'Semua Hari (P2ATQ)' : `hari ${HARI_NAMES[hari]}`;
      notifyOk(`Seluruh jadwal ${hariLabel} berhasil dihapus.`);
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleAddSlotP2atq = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const wasEditing = editingSlotId !== null;
      if (editingSlotId !== null) {
        await updateAdminSlotP2atqById(user, editingSlotId, newSlot);
        setEditingSlotId(null);
      } else {
        await upsertAdminSlotP2atq(user, newSlot);
      }
      await loadAll();
      notifyOk(
        wasEditing
          ? 'Aturan alokasi jam P2ATQ berhasil diperbarui.'
          : 'Aturan alokasi jam P2ATQ kelas reguler berhasil disimpan.'
      );
    } catch (err) {
      notifyErr(err);
    }
  };

  const startEditSlot = (s: SlotP2atqRow) => {
    setSlotInputMode('single');
    setEditingSlotId(s.id);
    setNewSlot({
      kelas_id: s.kelas_id,
      hari: s.hari,
      jam_awal: s.jam_awal,
      jam_akhir: s.jam_akhir,
      keterangan: s.keterangan,
      berlaku_mulai: s.berlaku_mulai,
    });
    scrollToForm('master-form-slot');
  };

  const handleSaveSlotP2atqTsv = async () => {
    if (parsedSlotP2atqTsv.validRows.length === 0) return;
    setSavingSlotTsv(true);
    try {
      const count = await upsertAdminSlotP2atqBatch(user, parsedSlotP2atqTsv.validRows);
      setSlotTsvText('');
      await loadAll();
      notifyOk(`${count} aturan jam P2ATQ berhasil disimpan lewat Paste TSV.`);
    } catch (err) {
      notifyErr(err);
    } finally {
      setSavingSlotTsv(false);
    }
  };

  const handleDeleteSlotP2atq = async (id: number) => {
    try {
      await deleteAdminSlotP2atq(user, id);
      if (editingSlotId === id) setEditingSlotId(null);
      await loadAll();
      notifyOk('Aturan alokasi jam P2ATQ dihapus.');
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleAddPiket = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const wasEditing = editingPiketId !== null;
      if (editingPiketId !== null) {
        await updateAdminPiketById(user, editingPiketId, newPiket);
        setEditingPiketId(null);
      } else {
        await upsertAdminPiket(user, newPiket);
      }
      await loadAll();
      notifyOk(wasEditing ? 'Jadwal piket berhasil diperbarui.' : 'Jadwal piket berhasil disimpan.');
    } catch (err) {
      notifyErr(err);
    }
  };

  const startEditPiket = (p: PiketRow) => {
    setPiketInputMode('single');
    setEditingPiketId(p.id);
    setNewPiket({
      guru_id: p.guru_id,
      hari: p.hari,
      jam_awal: p.jam_awal,
      jam_akhir: p.jam_akhir,
      berlaku_mulai: p.berlaku_mulai,
    });
    scrollToForm('master-form-piket');
  };

  const handleSavePiketTsv = async () => {
    if (parsedPiketTsv.validRows.length === 0) return;
    setSavingPiketTsv(true);
    try {
      const payload = parsedPiketTsv.validRows.map((r) => ({
        guru_id: r.guru_id,
        hari: r.hari,
        jam_awal: r.jam_awal,
        jam_akhir: r.jam_akhir,
        berlaku_mulai: r.berlaku_mulai,
      }));
      const count = await upsertAdminPiketBatch(user, payload);
      setPiketTsvText('');
      await loadAll();
      notifyOk(`${count} jadwal piket berhasil disimpan lewat Paste TSV.`);
    } catch (err) {
      notifyErr(err);
    } finally {
      setSavingPiketTsv(false);
    }
  };

  const handleDeletePiket = async (id: number) => {
    try {
      await deleteAdminPiket(user, id);
      if (editingPiketId === id) setEditingPiketId(null);
      await loadAll();
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleAddLibur = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const wasEditing = editingLiburId !== null;
      if (editingLiburId !== null) {
        await updateAdminLiburById(user, editingLiburId, {
          tanggal: newLibur.tanggal,
          tipe: newLibur.tipe,
          keterangan: newLibur.keterangan,
        });
        setEditingLiburId(null);
        setNewLibur({ ...newLibur, tanggal_akhir: '', keterangan: '' });
        await loadAll();
        notifyOk('Entri kalender berhasil diperbarui.');
        return;
      }

      const endStr = newLibur.tanggal_akhir.trim();
      if (endStr && endStr < newLibur.tanggal) {
        notifyErr(new Error('Tanggal Akhir tidak boleh lebih awal dari Tanggal Mulai.'));
        return;
      }

      if (endStr && endStr > newLibur.tanggal) {
        const dates = enumerateDateRange(newLibur.tanggal, endStr);
        if (dates.length === 0) {
          notifyErr(new Error('Rentang tanggal tidak valid.'));
          return;
        }
        const items = dates.map((d) => ({
          tanggal: d,
          tipe: newLibur.tipe,
          keterangan: newLibur.keterangan,
        }));
        const count = await upsertAdminLiburBatch(user, items);
        setNewLibur({ ...newLibur, tanggal_akhir: '', keterangan: '' });
        await loadAll();
        notifyOk(
          `${count} hari (${formatShortDateIndo(newLibur.tanggal)} s.d. ${formatShortDateIndo(
            endStr
          )}) berhasil disimpan ke kalender.`
        );
      } else {
        await upsertAdminLibur(user, {
          tanggal: newLibur.tanggal,
          tipe: newLibur.tipe,
          keterangan: newLibur.keterangan,
        });
        setNewLibur({ ...newLibur, tanggal_akhir: '', keterangan: '' });
        await loadAll();
        notifyOk('Kalender sekolah diperbarui.');
      }
      if (wasEditing) setEditingLiburId(null);
    } catch (err) {
      notifyErr(err);
    }
  };

  const startEditLibur = (l: LiburRow) => {
    setLiburInputMode('single');
    setEditingLiburId(l.id);
    setNewLibur({
      tanggal: l.tanggal,
      tanggal_akhir: '',
      tipe: l.tipe,
      keterangan: l.keterangan,
    });
    scrollToForm('master-form-libur');
  };

  const handleSaveLiburTsv = async () => {
    if (parsedLiburTsv.validRows.length === 0) return;
    setSavingLiburTsv(true);
    try {
      const count = await upsertAdminLiburBatch(user, parsedLiburTsv.validRows);
      setLiburTsvText('');
      await loadAll();
      notifyOk(`${count} entri kalender berhasil disimpan lewat Paste TSV.`);
    } catch (err) {
      notifyErr(err);
    } finally {
      setSavingLiburTsv(false);
    }
  };

  const handleDeleteLibur = async (id: number) => {
    try {
      await deleteAdminLibur(user, id);
      if (editingLiburId === id) setEditingLiburId(null);
      await loadAll();
      notifyOk('Entri kalender berhasil dihapus.');
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleSaveCuti = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCuti.guru_cuti_id || !newCuti.pengganti_guru_id) {
      notifyErr('Pilih guru yang cuti dan guru pengganti tetap.');
      return;
    }
    if (newCuti.guru_cuti_id === newCuti.pengganti_guru_id) {
      notifyErr('Guru pengganti harus berbeda dari guru yang cuti.');
      return;
    }
    if (newCuti.tanggal_selesai < newCuti.tanggal_mulai) {
      notifyErr('Tanggal selesai tidak boleh lebih awal dari tanggal mulai.');
      return;
    }
    setSavingCuti(true);
    try {
      const payload = {
        ...newCuti,
        kelas_id: newCuti.kelas_id > 0 ? newCuti.kelas_id : null,
      };
      if (editingCutiId !== null) {
        await updateAdminCutiPengalihan(user, editingCutiId, payload);
        setEditingCutiId(null);
        notifyOk('Pengalihan jadwal cuti berhasil diperbarui.');
      } else {
        await createAdminCutiPengalihan(user, payload);
        notifyOk('Pengalihan jadwal cuti berhasil ditambahkan.');
      }
      setNewCuti((prev) => ({
        ...prev,
        kelas_id: 0,
        tanggal_mulai: todayDate,
        tanggal_selesai: todayDate,
        keterangan: '',
      }));
      await loadAll();
    } catch (err) {
      notifyErr(err);
    } finally {
      setSavingCuti(false);
    }
  };

  const startEditCuti = (c: CutiPengalihanRow) => {
    setEditingCutiId(c.id);
    setNewCuti({
      guru_cuti_id: c.guru_cuti_id,
      kelas_id: c.kelas_id && c.kelas_id > 0 ? c.kelas_id : 0,
      pengganti_guru_id: c.pengganti_guru_id,
      tanggal_mulai: c.tanggal_mulai,
      tanggal_selesai: c.tanggal_selesai,
      keterangan: c.keterangan,
    });
    scrollToForm('master-form-cuti');
  };

  const handleDeleteCuti = async (id: number) => {
    try {
      await deleteAdminCutiPengalihan(user, id);
      if (editingCutiId === id) setEditingCutiId(null);
      await loadAll();
      notifyOk('Data pengalihan cuti berhasil dihapus.');
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const submittedIdentifier = newUser.email.trim().toLowerCase();
      const created = await createAdminUser({
        ...newUser,
        guru_id: newUser.peran === 'petugas' ? newUser.guru_id : null,
      });
      setNewUser({ ...newUser, email: '', nama: '', password: '' });
      await loadAll();
      const expectedSuffix = `@${USERNAME_EMAIL_DOMAIN}`;
      if (
        !submittedIdentifier.includes('@') &&
        created.email &&
        !created.email.toLowerCase().endsWith(expectedSuffix)
      ) {
        notifyOk(
          `Akun dibuat dengan email "${created.email}". Perhatian: domain Edge Function berbeda dengan "${USERNAME_EMAIL_DOMAIN}" — samakan AUTH_USERNAME_DOMAIN & VITE_AUTH_USERNAME_DOMAIN agar login username berhasil.`
        );
      } else {
        notifyOk('Akun baru berhasil dibuat & langsung aktif.');
      }
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleSaveAkunTsv = async () => {
    if (parsedAkunTsv.validRows.length === 0) return;
    setSavingAkunTsv(true);
    let okCount = 0;
    const failed: string[] = [];

    for (const row of parsedAkunTsv.validRows) {
      try {
        await createAdminUser({
          email: row.email,
          nama: row.nama,
          peran: row.peran,
          guru_id: row.peran === 'petugas' ? row.guru_id : null,
          password: row.password,
        });
        okCount += 1;
      } catch (err) {
        failed.push(`${row.email}: ${err instanceof Error ? err.message : 'Gagal'}`);
      }
    }

    setSavingAkunTsv(false);
    await loadAll();

    if (failed.length === 0) {
      setAkunTsvText('');
      notifyOk(`${okCount} akun baru berhasil dibuat & langsung aktif.`);
    } else if (okCount > 0) {
      notifyErr(new Error(`${okCount} akun berhasil, ${failed.length} gagal (${failed[0]})`));
    } else {
      notifyErr(new Error(`Gagal membuat akun (${failed[0]})`));
    }
  };

  const openResetPasswordModal = (u: AdminUserRow) => {
    setResetPwdTarget(u);
    setResetPwdValue(generateTemporaryPassword(10));
    setResetPwdCopied(false);
  };

  const handleConfirmResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetPwdTarget) return;
    setResetPwdSaving(true);
    try {
      await resetAdminUserPassword(resetPwdTarget.pengguna_id, resetPwdValue);
      notifyOk(
        `Kata sandi ${resetPwdTarget.nama} berhasil direset. Sampaikan sandi sementara tersebut kepada pengguna.`
      );
      setResetPwdTarget(null);
      setResetPwdValue('');
      setResetPwdCopied(false);
    } catch (err) {
      notifyErr(err);
    } finally {
      setResetPwdSaving(false);
    }
  };

  const handleCopyResetPassword = async () => {
    if (!resetPwdValue) return;
    try {
      await navigator.clipboard.writeText(resetPwdValue);
      setResetPwdCopied(true);
      notifyOk('Kata sandi sementara disalin.');
      setTimeout(() => setResetPwdCopied(false), 2000);
    } catch {
      notifyErr(new Error('Gagal menyalin otomatis. Silakan salin manual.'));
    }
  };

  const handleToggleUser = async (u: AdminUserRow) => {
    try {
      await toggleAdminUser(user, u.pengguna_id, !u.aktif);
      await loadAll();
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleDeleteUser = async (u: AdminUserRow) => {
    try {
      await deleteAdminUser(user, u.pengguna_id);
      await loadAll();
      notifyOk(`Akun ${u.nama} berhasil dihapus permanen.`);
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleSaveWaha = async (nextWaha: WahaSettings) => {
    try {
      await saveAdminWahaSettings(user, nextWaha.session_name, nextWaha.groups);
      setWaha(nextWaha);
      setWahaSettingsCache(nextWaha);
      const cached = getAdminMasterCache();
      if (cached) {
        setAdminMasterCache({ ...cached.data, waha: nextWaha });
      }
      notifyOk('Pengaturan WAHA tersimpan di Supabase.');
    } catch (err) {
      notifyErr(err);
    }
  };

  const handleSaveWahaTsv = async () => {
    if (parsedWahaTsv.validRows.length === 0) return;
    const byChatId = new Map(waha.groups.map((g) => [g.chatId, g]));
    parsedWahaTsv.validRows.forEach((row, idx) => {
      const existing = byChatId.get(row.chatId);
      byChatId.set(row.chatId, {
        id: existing ? existing.id : `grp-${Date.now()}-${idx}`,
        name: row.name,
        chatId: row.chatId,
      });
    });
    const updated: WahaSettings = {
      ...waha,
      groups: Array.from(byChatId.values()),
    };
    await handleSaveWaha(updated);
    setWahaTsvText('');
  };

  const handleLogoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      notifyErr(new Error('Pilih file gambar (PNG, JPG, WebP, atau SVG).'));
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawDataUrl) {
        notifyErr(new Error('Gagal membaca file gambar.'));
        return;
      }
      const img = new Image();
      img.onload = () => {
        const maxSide = 256;
        const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round((img.width || maxSide) * scale));
        const height = Math.max(1, Math.round((img.height || maxSide) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setProfileForm((prev) => ({ ...prev, logo_url: rawDataUrl }));
          setProfileLogoErr(false);
          return;
        }
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const compressedPng = canvas.toDataURL('image/png');
        setProfileForm((prev) => ({ ...prev, logo_url: compressedPng }));
        setProfileLogoErr(false);
        notifyOk('Logo berhasil dimuat. Klik "Simpan Profil Sekolah" untuk menerapkan.');
      };
      img.onerror = () => {
        notifyErr(new Error('File gambar tidak dapat diproses.'));
      };
      img.src = rawDataUrl;
    };
    reader.onerror = () => {
      notifyErr(new Error('Gagal membaca file gambar.'));
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSaveSchoolProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const saved = await saveAdminSchoolProfile(user, profileForm);
      onSchoolProfileUpdated(saved);
      notifyOk('Profil sekolah tersimpan dan tampil di Navbar serta Header Berita Acara.');
    } catch (err) {
      notifyErr(err);
    } finally {
      setSavingProfile(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg sm:text-2xl font-bold tracking-tight text-slate-900">
          Kelola Master Data
        </h1>
        <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
          Pengelolaan guru, kelas, jadwal versi tanggal, piket, kalender libur, profil sekolah, akun Supabase, dan grup WAHA.
        </p>
      </div>

      {/* Sub-Tabs */}
      <div className="relative">
        <div className="flex items-center gap-1 p-1 pr-8 sm:pr-1 bg-slate-200/70 rounded-xl overflow-x-auto">
          {(
            [
              { id: 'guru', label: 'Guru & HP' },
              { id: 'kelas', label: 'Kelas' },
              { id: 'jadwal', label: 'Jadwal' },
              { id: 'slot_p2atq', label: 'Jam P2ATQ' },
              { id: 'piket', label: 'Piket' },
              { id: 'cuti', label: 'Cuti' },
              { id: 'libur', label: 'Libur' },
              { id: 'profil', label: 'Profil' },
              { id: 'wa', label: 'WhatsApp' },
              { id: 'akun', label: 'Akun' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id);
                setConfirmDeleteKey(null);
                setEditingJadwalId(null);
                setEditingSlotId(null);
                setEditingPiketId(null);
                setEditingCutiId(null);
                setEditingLiburId(null);
              }}
              className={`px-2.5 sm:px-3.5 py-1.5 sm:py-2 text-[11px] sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 min-h-[36px] sm:min-h-[38px] ${
                tab === t.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 w-8 rounded-r-xl bg-gradient-to-l from-slate-200 via-slate-200/70 to-transparent sm:hidden"
        />
      </div>

      {/* TAB: GURU */}
      {tab === 'guru' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <p className="text-xs text-slate-500">
                Tambah data guru satu per satu atau tempel banyak baris langsung dari Google Sheet / Excel. Nomor HP bersifat privat untuk Admin.
              </p>
              <ModeToggle mode={guruInputMode} onChange={setGuruInputMode} />
            </div>

            {guruInputMode === 'single' ? (
              <form
                onSubmit={handleAddGuru}
                className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
              >
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Kode</label>
                  <input
                    type="text"
                    required
                    placeholder="G25"
                    value={newGuru.kode}
                    onChange={(e) => setNewGuru({ ...newGuru, kode: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Nama Lengkap</label>
                  <input
                    type="text"
                    required
                    placeholder="Nama Guru & Gelar"
                    value={newGuru.nama}
                    onChange={(e) => setNewGuru({ ...newGuru, nama: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Nomor HP (Privat)
                  </label>
                  <input
                    type="text"
                    placeholder="08..."
                    value={newGuru.nomor_hp}
                    onChange={(e) => setNewGuru({ ...newGuru, nomor_hp: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                  />
                </div>
                <div className="sm:col-span-3">
                  <button
                    type="submit"
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 min-h-[44px] whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4" />
                    Tambah
                  </button>
                </div>
                <div className="sm:col-span-12 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2">
                  {(() => {
                    const previewBg = normalizeHexColorInput(newGuru.warna) || '';
                    const previewColors = resolveGuruColors({
                      id: 0,
                      kode: newGuru.kode.trim().toUpperCase() || 'G25',
                      warna: previewBg,
                      warna_teks: newGuru.warna_teks,
                    });
                    return (
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-medium text-slate-500">Pratinjau:</span>
                        <span
                          className="font-mono text-[11px] font-bold rounded-md px-2 py-0.5 border border-black/10"
                          style={{ backgroundColor: previewColors.bg, color: previewColors.text }}
                        >
                          {newGuru.kode.trim().toUpperCase() || 'G25'}
                        </span>
                      </div>
                    );
                  })()}
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-medium text-slate-600">Latar:</span>
                    <input
                      type="color"
                      aria-label="Pilih warna guru baru"
                      value={normalizeHexColorInput(newGuru.warna) || '#bbf7d0'}
                      onChange={(e) => setNewGuru({ ...newGuru, warna: e.target.value })}
                      className="h-8 w-8 cursor-pointer rounded-lg border border-slate-300 bg-white p-0.5 shrink-0"
                    />
                    <input
                      type="text"
                      aria-label="Kode hex warna guru baru"
                      placeholder="Auto"
                      value={newGuru.warna}
                      onChange={(e) => setNewGuru({ ...newGuru, warna: e.target.value })}
                      maxLength={7}
                      className={`w-[86px] rounded-lg border px-2 py-1 font-mono text-xs min-h-[32px] ${
                        newGuru.warna.trim() && !normalizeHexColorInput(newGuru.warna)
                          ? 'border-rose-400 bg-rose-50/40 text-rose-800'
                          : 'border-slate-300 bg-white text-slate-800'
                      }`}
                    />
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-medium text-slate-600">Font:</span>
                    <button
                      type="button"
                      aria-label="Warna font hitam"
                      aria-pressed={newGuru.warna_teks === '#000000'}
                      title="Teks hitam (klik lagi untuk otomatis)"
                      onClick={() =>
                        setNewGuru({
                          ...newGuru,
                          warna_teks: newGuru.warna_teks === '#000000' ? '' : '#000000',
                        })
                      }
                      className={`h-8 w-8 rounded-lg border bg-white text-xs font-bold text-black transition ${
                        newGuru.warna_teks === '#000000'
                          ? 'border-slate-900 ring-2 ring-slate-900/20'
                          : 'border-slate-300 hover:border-slate-500'
                      }`}
                    >
                      A
                    </button>
                    <button
                      type="button"
                      aria-label="Warna font putih"
                      aria-pressed={newGuru.warna_teks === '#ffffff'}
                      title="Teks putih (klik lagi untuk otomatis)"
                      onClick={() =>
                        setNewGuru({
                          ...newGuru,
                          warna_teks: newGuru.warna_teks === '#ffffff' ? '' : '#ffffff',
                        })
                      }
                      className={`h-8 w-8 rounded-lg border bg-slate-900 text-xs font-bold text-white transition ${
                        newGuru.warna_teks === '#ffffff'
                          ? 'border-teal-600 ring-2 ring-teal-500/30'
                          : 'border-slate-700 hover:border-slate-500'
                      }`}
                    >
                      A
                    </button>
                    <span className="text-[11px] text-slate-500">
                      {newGuru.warna_teks === '#000000'
                        ? 'Hitam'
                        : newGuru.warna_teks === '#ffffff'
                          ? 'Putih'
                          : 'Auto'}
                    </span>
                  </div>
                  {(newGuru.warna || newGuru.warna_teks) && (
                    <button
                      type="button"
                      onClick={() => setNewGuru({ ...newGuru, warna: '', warna_teks: '' })}
                      className="text-[11px] font-medium text-slate-500 hover:text-rose-700 whitespace-nowrap ml-auto"
                      title="Kembalikan latar dan font ke otomatis"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </form>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-slate-600">
                  Urutan kolom (dipisah Tab): <code>kode</code>, <code>nama</code>, dan opsional{' '}
                  <code>nomor_hp</code>. Baris header opsional. Kode yang sudah ada akan diperbarui otomatis.
                </p>
                <textarea
                  rows={6}
                  value={guruTsvText}
                  onChange={(e) => setGuruTsvText(e.target.value)}
                  placeholder={'kode\tnama\tnomor_hp\nG01\tAhmad Fauzi, S.Pd.\t081234567890\nG02\tSiti Aminah, S.Ag.\t081298765432'}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-xs font-mono text-slate-800 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
                />
                {guruTsvText.trim().length > 0 && (
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-slate-700 tabular-nums">
                        Valid: <strong className="text-emerald-700">{parsedGuruTsv.validRows.length}</strong> guru
                        {parsedGuruTsv.errors.length > 0 && (
                          <>
                            {' · '}Bermasalah:{' '}
                            <strong className="text-rose-700">{parsedGuruTsv.errors.length}</strong> baris
                          </>
                        )}
                      </span>
                      <button
                        type="button"
                        disabled={savingGuruTsv || parsedGuruTsv.validRows.length === 0}
                        onClick={handleSaveGuruTsv}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 min-h-[44px] whitespace-nowrap"
                      >
                        <Save className="w-4 h-4" />
                        {savingGuruTsv ? 'Menyimpan...' : `Simpan ${parsedGuruTsv.validRows.length} Guru`}
                      </button>
                    </div>
                    {parsedGuruTsv.errors.length > 0 && (
                      <ul className="list-disc pl-5 text-rose-700 space-y-0.5">
                        {parsedGuruTsv.errors.slice(0, 6).map((err, idx) => (
                          <li key={idx}>{err}</li>
                        ))}
                      </ul>
                    )}
                    {parsedGuruTsv.validRows.length > 0 && (
                      <div className="max-h-72 overflow-auto rounded-lg border border-slate-200 bg-white">
                        <table className="w-full text-left border-collapse text-[11px]">
                          <thead className="sticky top-0 z-10 bg-slate-50 shadow-[0_1px_0_0_rgba(226,232,240,1)]">
                            <tr className="text-slate-500">
                              <th className="py-1.5 px-2.5 w-8">#</th>
                              <th className="py-1.5 px-2.5">Kode</th>
                              <th className="py-1.5 px-2.5">Nama Guru</th>
                              <th className="py-1.5 px-2.5">Nomor HP</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/60">
                            {parsedGuruTsv.validRows.map((r, idx) => (
                              <tr key={idx}>
                                <td className="py-1 px-2.5 font-mono text-slate-400 tabular-nums">{idx + 1}</td>
                                <td className="py-1 px-2.5 font-mono font-medium">{r.kode}</td>
                                <td className="py-1 px-2.5">{r.nama}</td>
                                <td className="py-1 px-2.5 font-mono tabular-nums">{r.nomor_hp || '—'}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <SearchBar
            value={guruSearch}
            onChange={setGuruSearch}
            placeholder="Cari kode, nama guru, atau nomor HP..."
            count={filteredGurus.length}
            total={gurus.length}
          />

          {/* Mobile cards */}
          <div className="md:hidden space-y-2.5">
            {filteredGurus.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white px-4 py-6 text-center text-xs text-slate-500">
                {gurus.length === 0 ? 'Belum ada data guru.' : 'Tidak ada guru yang cocok dengan pencarian.'}
              </div>
            ) : (
              filteredGurus.map((g, gIdx) => {
                const draftHp = guruHpDrafts[g.id] ?? (g.nomor_hp || '');
                const isHpDirty = draftHp !== (g.nomor_hp || '');
                const hasWarnaDraft = Object.prototype.hasOwnProperty.call(guruWarnaDrafts, g.id);
                const hasTeksDraft = Object.prototype.hasOwnProperty.call(guruWarnaTeksDrafts, g.id);
                const draftWarna = hasWarnaDraft ? guruWarnaDrafts[g.id] : (g.warna || '');
                const savedWarna = (g.warna || '').trim().toLowerCase();
                const savedWarnaTeks = normalizeWarnaTeksChoice(g.warna_teks);
                const draftWarnaTeks = hasTeksDraft
                  ? normalizeWarnaTeksChoice(guruWarnaTeksDrafts[g.id])
                  : savedWarnaTeks;
                const parsedDraftWarna =
                  draftWarna.trim() === '' ? '' : normalizeHexColorInput(draftWarna);
                const isDraftWarnaInvalid = draftWarna.trim() !== '' && parsedDraftWarna === null;
                const isBgDirty =
                  hasWarnaDraft &&
                  (draftWarna.trim() === ''
                    ? savedWarna !== ''
                    : parsedDraftWarna !== savedWarna);
                const isTeksDirty = hasTeksDraft && draftWarnaTeks !== savedWarnaTeks;
                const isWarnaDirty = isBgDirty || isTeksDirty;
                const isSavingWarna = savingWarnaIds.has(g.id);
                const previewWarna =
                  hasWarnaDraft && parsedDraftWarna !== null ? parsedDraftWarna : (g.warna || '');
                const guruColor = resolveGuruColors(
                  { ...g, warna: previewWarna, warna_teks: draftWarnaTeks },
                  gIdx
                );
                return (
                  <div
                    key={g.id}
                    className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className="font-mono text-[11px] font-bold rounded-md px-1.5 py-0.5 border border-black/10"
                            style={{ backgroundColor: guruColor.bg, color: guruColor.text }}
                          >
                            {g.kode}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleToggleGuruAktif(g)}
                            className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                              g.aktif
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                : 'border-slate-200 bg-slate-100 text-slate-600'
                            }`}
                          >
                            {g.aktif ? 'Aktif' : 'Nonaktif'}
                          </button>
                        </div>
                        <p className="mt-1 text-sm font-semibold text-slate-900 leading-snug">
                          {g.nama}
                        </p>
                      </div>
                      <ConfirmDeleteButton
                        confirmKey={`guru-${g.id}`}
                        activeKey={confirmDeleteKey}
                        setActiveKey={setConfirmDeleteKey}
                        onConfirm={() => handleDeleteGuru(g)}
                        ariaLabel={`Hapus guru ${g.nama}`}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="color"
                        aria-label={`Pilih warna ${g.nama}`}
                        value={parsedDraftWarna || guruColor.bg}
                        onChange={(e) =>
                          setGuruWarnaDrafts((prev) => ({ ...prev, [g.id]: e.target.value }))
                        }
                        className="h-9 w-9 cursor-pointer rounded-lg border border-slate-200 bg-white p-0.5 shrink-0"
                      />
                      <input
                        type="text"
                        aria-label={`Kode hex warna ${g.nama}`}
                        value={draftWarna}
                        placeholder="Auto"
                        maxLength={7}
                        onChange={(e) =>
                          setGuruWarnaDrafts((prev) => ({ ...prev, [g.id]: e.target.value }))
                        }
                        className={`w-[84px] rounded-lg border px-2 py-1.5 font-mono text-xs min-h-[36px] ${
                          isDraftWarnaInvalid
                            ? 'border-rose-400 bg-rose-50/40 text-rose-800'
                            : 'border-slate-200 bg-white text-slate-800'
                        }`}
                      />
                      <div className="inline-flex items-center gap-1" role="group" aria-label={`Warna font ${g.nama}`}>
                        <button
                          type="button"
                          aria-label={`Font hitam ${g.nama}`}
                          aria-pressed={draftWarnaTeks === '#000000'}
                          title="Teks hitam (klik lagi untuk otomatis)"
                          onClick={() =>
                            setGuruWarnaTeksDrafts((prev) => ({
                              ...prev,
                              [g.id]: draftWarnaTeks === '#000000' ? '' : '#000000',
                            }))
                          }
                          className={`h-9 w-8 rounded-lg border bg-white text-xs font-bold text-black transition ${
                            draftWarnaTeks === '#000000'
                              ? 'border-slate-900 ring-2 ring-slate-900/20'
                              : 'border-slate-200 hover:border-slate-400'
                          }`}
                        >
                          A
                        </button>
                        <button
                          type="button"
                          aria-label={`Font putih ${g.nama}`}
                          aria-pressed={draftWarnaTeks === '#ffffff'}
                          title="Teks putih (klik lagi untuk otomatis)"
                          onClick={() =>
                            setGuruWarnaTeksDrafts((prev) => ({
                              ...prev,
                              [g.id]: draftWarnaTeks === '#ffffff' ? '' : '#ffffff',
                            }))
                          }
                          className={`h-9 w-8 rounded-lg border bg-slate-900 text-xs font-bold text-white transition ${
                            draftWarnaTeks === '#ffffff'
                              ? 'border-teal-600 ring-2 ring-teal-500/30'
                              : 'border-slate-700 hover:border-slate-500'
                          }`}
                        >
                          A
                        </button>
                      </div>
                      {isWarnaDirty ? (
                        <>
                          <button
                            type="button"
                            disabled={isDraftWarnaInvalid || isSavingWarna}
                            onClick={() => handleUpdateGuruWarna(g, draftWarna, draftWarnaTeks)}
                            className="rounded-lg bg-teal-700 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-teal-800 disabled:opacity-50 min-h-[36px] whitespace-nowrap"
                          >
                            {isSavingWarna ? 'Menyimpan...' : 'Simpan'}
                          </button>
                          <button
                            type="button"
                            disabled={isSavingWarna}
                            onClick={() => clearGuruWarnaDraft(g.id)}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50 min-h-[36px] whitespace-nowrap"
                          >
                            Batal
                          </button>
                        </>
                      ) : savedWarna || savedWarnaTeks ? (
                        <button
                          type="button"
                          disabled={isSavingWarna}
                          onClick={() => handleUpdateGuruWarna(g, '', '')}
                          className="text-[11px] font-medium text-slate-400 hover:text-rose-600 px-1"
                          title="Kembalikan latar dan font ke otomatis"
                        >
                          Reset
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-400">Auto</span>
                      )}
                    </div>
                    {isDraftWarnaInvalid && (
                      <p className="text-[11px] text-rose-600">
                        Format hex belum valid (contoh: #bbf7d0).
                      </p>
                    )}
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={draftHp}
                        placeholder="Nomor HP (Privat)"
                        aria-label={`Nomor HP ${g.nama}`}
                        onChange={(e) =>
                          setGuruHpDrafts((prev) => ({ ...prev, [g.id]: e.target.value }))
                        }
                        className="flex-1 min-w-0 rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono tabular-nums min-h-[40px]"
                      />
                      {isHpDirty && (
                        <button
                          type="button"
                          onClick={() => handleUpdateGuruHp(g, draftHp)}
                          className="rounded-xl bg-teal-700 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-800 min-h-[40px] whitespace-nowrap shrink-0"
                        >
                          Simpan
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Desktop table */}
          <div className="hidden md:block rounded-2xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] sm:text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-3">Kode</th>
                  <th className="py-2.5 px-3">Warna</th>
                  <th className="py-2.5 px-3">Nama Guru</th>
                  <th className="py-2.5 px-3">Nomor HP (Privat)</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredGurus.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-xs text-slate-500">
                      {gurus.length === 0 ? 'Belum ada data guru.' : 'Tidak ada guru yang cocok dengan pencarian.'}
                    </td>
                  </tr>
                ) : (
                  filteredGurus.map((g, gIdx) => {
                    const draftHp = guruHpDrafts[g.id] ?? (g.nomor_hp || '');
                    const isHpDirty = draftHp !== (g.nomor_hp || '');
                    const hasWarnaDraft = Object.prototype.hasOwnProperty.call(guruWarnaDrafts, g.id);
                    const hasTeksDraft = Object.prototype.hasOwnProperty.call(guruWarnaTeksDrafts, g.id);
                    const draftWarna = hasWarnaDraft ? guruWarnaDrafts[g.id] : (g.warna || '');
                    const savedWarna = (g.warna || '').trim().toLowerCase();
                    const savedWarnaTeks = normalizeWarnaTeksChoice(g.warna_teks);
                    const draftWarnaTeks = hasTeksDraft
                      ? normalizeWarnaTeksChoice(guruWarnaTeksDrafts[g.id])
                      : savedWarnaTeks;
                    const parsedDraftWarna =
                      draftWarna.trim() === '' ? '' : normalizeHexColorInput(draftWarna);
                    const isDraftWarnaInvalid =
                      draftWarna.trim() !== '' && parsedDraftWarna === null;
                    const isBgDirty =
                      hasWarnaDraft &&
                      (draftWarna.trim() === ''
                        ? savedWarna !== ''
                        : parsedDraftWarna !== savedWarna);
                    const isTeksDirty = hasTeksDraft && draftWarnaTeks !== savedWarnaTeks;
                    const isWarnaDirty = isBgDirty || isTeksDirty;
                    const isSavingWarna = savingWarnaIds.has(g.id);
                    const previewWarna =
                      hasWarnaDraft && parsedDraftWarna !== null ? parsedDraftWarna : (g.warna || '');
                    const guruColor = resolveGuruColors(
                      { ...g, warna: previewWarna, warna_teks: draftWarnaTeks },
                      gIdx
                    );
                    return (
                      <tr key={g.id}>
                        <td className="py-2 px-3">
                          <span
                            className="inline-block font-mono text-xs font-bold rounded-md px-1.5 py-0.5 border border-black/10"
                            style={{ backgroundColor: guruColor.bg, color: guruColor.text }}
                          >
                            {g.kode}
                          </span>
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <input
                              type="color"
                              aria-label={`Warna global ${g.nama}`}
                              value={parsedDraftWarna || guruColor.bg}
                              onChange={(e) =>
                                setGuruWarnaDrafts((prev) => ({
                                  ...prev,
                                  [g.id]: e.target.value,
                                }))
                              }
                              className="h-7 w-8 cursor-pointer rounded-md border border-slate-200 bg-white p-0.5 shrink-0"
                            />
                            <input
                              type="text"
                              aria-label={`Kode hex warna ${g.nama}`}
                              value={draftWarna}
                              placeholder="Auto"
                              maxLength={7}
                              onChange={(e) =>
                                setGuruWarnaDrafts((prev) => ({
                                  ...prev,
                                  [g.id]: e.target.value,
                                }))
                              }
                              title="Masukkan kode hex (contoh: #bbf7d0) lalu klik Simpan"
                              className={`w-[74px] rounded-md border px-1.5 py-1 font-mono text-[11px] ${
                                isDraftWarnaInvalid
                                  ? 'border-rose-400 bg-rose-50/40 text-rose-800'
                                  : 'border-slate-200 bg-white text-slate-800'
                              }`}
                            />
                            <div
                              className="inline-flex items-center gap-1"
                              role="group"
                              aria-label={`Warna font ${g.nama}`}
                            >
                              <button
                                type="button"
                                aria-label={`Font hitam ${g.nama}`}
                                aria-pressed={draftWarnaTeks === '#000000'}
                                title="Teks hitam (klik lagi untuk otomatis)"
                                onClick={() =>
                                  setGuruWarnaTeksDrafts((prev) => ({
                                    ...prev,
                                    [g.id]: draftWarnaTeks === '#000000' ? '' : '#000000',
                                  }))
                                }
                                className={`h-7 w-6 rounded-md border bg-white text-[11px] font-bold text-black transition ${
                                  draftWarnaTeks === '#000000'
                                    ? 'border-slate-900 ring-2 ring-slate-900/20'
                                    : 'border-slate-200 hover:border-slate-400'
                                }`}
                              >
                                A
                              </button>
                              <button
                                type="button"
                                aria-label={`Font putih ${g.nama}`}
                                aria-pressed={draftWarnaTeks === '#ffffff'}
                                title="Teks putih (klik lagi untuk otomatis)"
                                onClick={() =>
                                  setGuruWarnaTeksDrafts((prev) => ({
                                    ...prev,
                                    [g.id]: draftWarnaTeks === '#ffffff' ? '' : '#ffffff',
                                  }))
                                }
                                className={`h-7 w-6 rounded-md border bg-slate-900 text-[11px] font-bold text-white transition ${
                                  draftWarnaTeks === '#ffffff'
                                    ? 'border-teal-600 ring-2 ring-teal-500/30'
                                    : 'border-slate-700 hover:border-slate-500'
                                }`}
                              >
                                A
                              </button>
                            </div>
                            {isWarnaDirty ? (
                              <>
                                <button
                                  type="button"
                                  disabled={isDraftWarnaInvalid || isSavingWarna}
                                  onClick={() =>
                                    handleUpdateGuruWarna(g, draftWarna, draftWarnaTeks)
                                  }
                                  className="rounded-md bg-teal-700 px-2 py-1 text-[11px] font-semibold text-white hover:bg-teal-800 disabled:opacity-50 whitespace-nowrap"
                                >
                                  {isSavingWarna ? '...' : 'Simpan'}
                                </button>
                                <button
                                  type="button"
                                  disabled={isSavingWarna}
                                  onClick={() => clearGuruWarnaDraft(g.id)}
                                  className="text-[11px] text-slate-400 hover:text-slate-700"
                                  title="Batalkan perubahan warna"
                                >
                                  Batal
                                </button>
                              </>
                            ) : savedWarna || savedWarnaTeks ? (
                              <button
                                type="button"
                                disabled={isSavingWarna}
                                onClick={() => handleUpdateGuruWarna(g, '', '')}
                                className="text-[11px] text-slate-400 hover:text-rose-600"
                                title="Kembalikan latar dan font ke otomatis"
                              >
                                Reset
                              </button>
                            ) : null}
                          </div>
                        </td>
                        <td className="py-2 px-3 font-medium text-slate-900">{g.nama}</td>
                        <td className="py-2 px-3">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              value={draftHp}
                              aria-label={`Nomor HP ${g.nama}`}
                              onChange={(e) =>
                                setGuruHpDrafts((prev) => ({ ...prev, [g.id]: e.target.value }))
                              }
                              className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-mono tabular-nums w-36"
                            />
                            {isHpDirty && (
                              <button
                                type="button"
                                onClick={() => handleUpdateGuruHp(g, draftHp)}
                                className="rounded-lg bg-teal-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-teal-800 whitespace-nowrap"
                              >
                                Simpan
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="py-2 px-3">
                          <button
                            type="button"
                            onClick={() => handleToggleGuruAktif(g)}
                            className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                              g.aktif
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                : 'border-slate-200 bg-slate-100 text-slate-600'
                            }`}
                          >
                            {g.aktif ? 'Aktif' : 'Nonaktif'}
                          </button>
                        </td>
                        <td className="py-2 px-3 text-right">
                          <ConfirmDeleteButton
                            confirmKey={`guru-${g.id}`}
                            activeKey={confirmDeleteKey}
                            setActiveKey={setConfirmDeleteKey}
                            onConfirm={() => handleDeleteGuru(g)}
                            ariaLabel={`Hapus guru ${g.nama}`}
                          />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: KELAS */}
      {tab === 'kelas' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <p className="text-xs text-slate-500">
                Kelola kelas Reguler, kelompok P2ATQ, atau entri Piket (dikecualikan dari kalkulasi persentase kehadiran).
              </p>
              <ModeToggle mode={kelasInputMode} onChange={setKelasInputMode} />
            </div>

            {kelasInputMode === 'single' ? (
              <form
                onSubmit={handleAddKelas}
                className="space-y-3"
              >
                <div className="grid grid-cols-2 sm:grid-cols-12 gap-3 items-end">
                  <div className={newKelas.jenis === 'P2ATQ' ? 'col-span-2 sm:col-span-6 lg:col-span-3' : 'col-span-2 sm:col-span-5'}>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Nama Kelas</label>
                    <input
                      type="text"
                      required
                      placeholder="Contoh: 7C atau P2ATQ-18"
                      value={newKelas.nama}
                      onChange={(e) => setNewKelas({ ...newKelas, nama: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                    />
                  </div>
                  <div className={newKelas.jenis === 'P2ATQ' ? 'col-span-2 sm:col-span-6 lg:col-span-3' : 'col-span-2 sm:col-span-4'}>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Jenis</label>
                    <select
                      value={newKelas.jenis}
                      onChange={(e) =>
                        setNewKelas({
                          ...newKelas,
                          jenis: e.target.value as 'reguler' | 'P2ATQ' | 'piket',
                        })
                      }
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                    >
                      <option value="reguler">Reguler</option>
                      <option value="P2ATQ">P2ATQ</option>
                      <option value="piket">Piket (Dikecualikan dari %)</option>
                    </select>
                  </div>
                  {newKelas.jenis === 'P2ATQ' && (
                    <>
                      <div className="col-span-1 sm:col-span-3 lg:col-span-2">
                        <label className="block text-xs font-medium text-slate-600 mb-1">Jam Awal</label>
                        <input
                          type="number"
                          min={1}
                          max={12}
                          placeholder="Oto"
                          value={newKelas.jam_awal}
                          onChange={(e) => setNewKelas({ ...newKelas, jam_awal: e.target.value })}
                          className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px] tabular-nums"
                        />
                      </div>
                      <div className="col-span-1 sm:col-span-3 lg:col-span-2">
                        <label className="block text-xs font-medium text-slate-600 mb-1">Jam Akhir</label>
                        <input
                          type="number"
                          min={1}
                          max={12}
                          placeholder="Oto"
                          value={newKelas.jam_akhir}
                          onChange={(e) => setNewKelas({ ...newKelas, jam_akhir: e.target.value })}
                          className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px] tabular-nums"
                        />
                      </div>
                    </>
                  )}
                  <div className={newKelas.jenis === 'P2ATQ' ? 'col-span-2 sm:col-span-6 lg:col-span-2' : 'col-span-2 sm:col-span-3'}>
                    <button
                      type="submit"
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 min-h-[44px] whitespace-nowrap"
                    >
                      <Plus className="w-4 h-4" />
                      Tambah Kelas
                    </button>
                  </div>
                </div>
                {newKelas.jenis === 'P2ATQ' && (
                  <p className="text-[11px] text-slate-500">
                    Opsional: isi rentang jam sesi P2ATQ (mis. Putra jam <strong>1–2</strong>, Putri jam{' '}
                    <strong>3–4</strong>), atau kosongkan agar otomatis mengikuti jam pada Jadwal KBM.
                  </p>
                )}
              </form>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                  <div className="sm:col-span-4">
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Jenis Default (jika kolom jenis tidak diisi)
                    </label>
                    <select
                      value={kelasTsvDefaultJenis}
                      onChange={(e) =>
                        setKelasTsvDefaultJenis(e.target.value as 'reguler' | 'P2ATQ' | 'piket')
                      }
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                    >
                      <option value="reguler">Reguler</option>
                      <option value="P2ATQ">P2ATQ</option>
                      <option value="piket">Piket</option>
                    </select>
                  </div>
                  <div className="sm:col-span-8 text-xs text-slate-600">
                    Urutan kolom (dipisah Tab): <code>nama</code>, opsional <code>jenis</code> (
                    <code>reguler</code>, <code>P2ATQ</code>, atau <code>piket</code>), serta khusus P2ATQ
                    opsional <code>jam_awal</code> &amp; <code>jam_akhir</code> (mis. <code>1-2</code> atau{' '}
                    <code>3-4</code>). Header opsional.
                  </div>
                </div>
                <textarea
                  rows={6}
                  value={kelasTsvText}
                  onChange={(e) => setKelasTsvText(e.target.value)}
                  placeholder={'nama\tjenis\tjam_awal\tjam_akhir\n7A\treguler\n7B\treguler\nP2ATQ-01\tP2ATQ\t1\t2\nP2ATQ-09\tP2ATQ\t3\t4'}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-xs font-mono text-slate-800 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
                />
                {kelasTsvText.trim().length > 0 && (
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-slate-700 tabular-nums">
                        Valid: <strong className="text-emerald-700">{parsedKelasTsv.validRows.length}</strong> kelas
                        {parsedKelasTsv.errors.length > 0 && (
                          <>
                            {' · '}Bermasalah:{' '}
                            <strong className="text-rose-700">{parsedKelasTsv.errors.length}</strong> baris
                          </>
                        )}
                      </span>
                      <button
                        type="button"
                        disabled={savingKelasTsv || parsedKelasTsv.validRows.length === 0}
                        onClick={handleSaveKelasTsv}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 min-h-[44px] whitespace-nowrap"
                      >
                        <Save className="w-4 h-4" />
                        {savingKelasTsv ? 'Menyimpan...' : `Simpan ${parsedKelasTsv.validRows.length} Kelas`}
                      </button>
                    </div>
                    {parsedKelasTsv.errors.length > 0 && (
                      <ul className="list-disc pl-5 text-rose-700 space-y-0.5">
                        {parsedKelasTsv.errors.slice(0, 6).map((err, idx) => (
                          <li key={idx}>{err}</li>
                        ))}
                      </ul>
                    )}
                    {parsedKelasTsv.validRows.length > 0 && (
                      <div className="max-h-72 overflow-auto rounded-lg border border-slate-200 bg-white">
                        <table className="w-full text-left border-collapse text-[11px]">
                          <thead className="sticky top-0 z-10 bg-slate-50 shadow-[0_1px_0_0_rgba(226,232,240,1)]">
                            <tr className="text-slate-500">
                              <th className="py-1.5 px-2.5 w-8">#</th>
                              <th className="py-1.5 px-2.5">Nama Kelas</th>
                              <th className="py-1.5 px-2.5">Jenis</th>
                              <th className="py-1.5 px-2.5">Sesi Jam (P2ATQ)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/60">
                            {parsedKelasTsv.validRows.map((r, idx) => (
                              <tr key={idx}>
                                <td className="py-1 px-2.5 font-mono text-slate-400 tabular-nums">{idx + 1}</td>
                                <td className="py-1 px-2.5 font-mono font-medium">{r.nama}</td>
                                <td className="py-1 px-2.5">{r.jenis}</td>
                                <td className="py-1 px-2.5 font-mono tabular-nums text-slate-600">
                                  {r.jenis === 'P2ATQ'
                                    ? r.jam_awal
                                      ? `Jam ${r.jam_awal}–${r.jam_akhir}`
                                      : 'Otomatis'
                                    : '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <SearchBar
            value={kelasSearch}
            onChange={setKelasSearch}
            placeholder="Cari nama kelas atau jenis..."
            count={filteredKelas.length}
            total={kelasList.length}
          />

          {/* Mobile cards */}
          <div className="md:hidden space-y-2.5">
            {filteredKelas.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white px-4 py-6 text-center text-xs text-slate-500">
                {kelasList.length === 0 ? 'Belum ada data kelas.' : 'Tidak ada kelas yang cocok dengan pencarian.'}
              </div>
            ) : (
              filteredKelas.map((k) => {
                const draft = kelasJamDrafts[k.id] || {
                  jam_awal: k.jam_awal ? String(k.jam_awal) : '',
                  jam_akhir: k.jam_akhir ? String(k.jam_akhir) : '',
                };
                const savedAwal = k.jam_awal ? String(k.jam_awal) : '';
                const savedAkhir = k.jam_akhir ? String(k.jam_akhir) : '';
                const isJamDirty =
                  draft.jam_awal.trim() !== savedAwal || draft.jam_akhir.trim() !== savedAkhir;
                return (
                  <div
                    key={k.id}
                    className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-mono text-sm font-bold text-slate-900">{k.nama}</p>
                        <div className="mt-1 flex items-center gap-1.5">
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700">
                            {k.jenis}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleToggleKelas(k)}
                            className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                              k.aktif
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                : 'border-slate-200 bg-slate-100 text-slate-600'
                            }`}
                          >
                            {k.aktif ? 'Aktif' : 'Nonaktif'}
                          </button>
                        </div>
                      </div>
                      <ConfirmDeleteButton
                        confirmKey={`kelas-${k.id}`}
                        activeKey={confirmDeleteKey}
                        setActiveKey={setConfirmDeleteKey}
                        onConfirm={() => handleDeleteKelas(k)}
                        ariaLabel={`Hapus kelas ${k.nama}`}
                      />
                    </div>
                    {k.jenis === 'P2ATQ' && (
                      <div className="flex items-center gap-2 pt-1 border-t border-slate-100">
                        <span className="text-[11px] text-slate-500 shrink-0">Sesi Jam:</span>
                        <input
                          type="number"
                          min={1}
                          max={12}
                          placeholder="Oto"
                          value={draft.jam_awal}
                          onChange={(e) =>
                            setKelasJamDrafts((prev) => ({
                              ...prev,
                              [k.id]: { ...draft, jam_awal: e.target.value },
                            }))
                          }
                          aria-label={`Jam awal ${k.nama}`}
                          className="w-16 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-mono tabular-nums min-h-[38px]"
                        />
                        <span className="text-slate-400 text-xs">–</span>
                        <input
                          type="number"
                          min={1}
                          max={12}
                          placeholder="Oto"
                          value={draft.jam_akhir}
                          onChange={(e) =>
                            setKelasJamDrafts((prev) => ({
                              ...prev,
                              [k.id]: { ...draft, jam_akhir: e.target.value },
                            }))
                          }
                          aria-label={`Jam akhir ${k.nama}`}
                          className="w-16 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-mono tabular-nums min-h-[38px]"
                        />
                        {isJamDirty && (
                          <button
                            type="button"
                            onClick={() => handleUpdateKelasJam(k)}
                            className="ml-auto rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-800 whitespace-nowrap min-h-[38px]"
                          >
                            Simpan
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Desktop table */}
          <div className="hidden md:block rounded-2xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] sm:text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-3">Nama Kelas</th>
                  <th className="py-2.5 px-3">Jenis</th>
                  <th className="py-2.5 px-3">Sesi Jam (P2ATQ)</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredKelas.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-xs text-slate-500">
                      {kelasList.length === 0 ? 'Belum ada data kelas.' : 'Tidak ada kelas yang cocok dengan pencarian.'}
                    </td>
                  </tr>
                ) : (
                  filteredKelas.map((k) => {
                    const draft = kelasJamDrafts[k.id] || {
                      jam_awal: k.jam_awal ? String(k.jam_awal) : '',
                      jam_akhir: k.jam_akhir ? String(k.jam_akhir) : '',
                    };
                    const savedAwal = k.jam_awal ? String(k.jam_awal) : '';
                    const savedAkhir = k.jam_akhir ? String(k.jam_akhir) : '';
                    const isJamDirty =
                      draft.jam_awal.trim() !== savedAwal || draft.jam_akhir.trim() !== savedAkhir;
                    return (
                      <tr key={k.id}>
                        <td className="py-2 px-3 font-mono font-medium text-slate-900">{k.nama}</td>
                        <td className="py-2 px-3 text-slate-600">{k.jenis}</td>
                        <td className="py-2 px-3">
                          {k.jenis === 'P2ATQ' ? (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                min={1}
                                max={12}
                                placeholder="Oto"
                                value={draft.jam_awal}
                                onChange={(e) =>
                                  setKelasJamDrafts((prev) => ({
                                    ...prev,
                                    [k.id]: { ...draft, jam_awal: e.target.value },
                                  }))
                                }
                                aria-label={`Jam awal ${k.nama}`}
                                className="w-14 rounded-lg border border-slate-200 px-2 py-1 text-xs font-mono tabular-nums"
                              />
                              <span className="text-slate-400 text-xs">–</span>
                              <input
                                type="number"
                                min={1}
                                max={12}
                                placeholder="Oto"
                                value={draft.jam_akhir}
                                onChange={(e) =>
                                  setKelasJamDrafts((prev) => ({
                                    ...prev,
                                    [k.id]: { ...draft, jam_akhir: e.target.value },
                                  }))
                                }
                                aria-label={`Jam akhir ${k.nama}`}
                                className="w-14 rounded-lg border border-slate-200 px-2 py-1 text-xs font-mono tabular-nums"
                              />
                              {isJamDirty && (
                                <button
                                  type="button"
                                  onClick={() => handleUpdateKelasJam(k)}
                                  className="rounded-lg bg-teal-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-teal-800 whitespace-nowrap"
                                >
                                  Simpan
                                </button>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-2 px-3">
                          <button
                            type="button"
                            onClick={() => handleToggleKelas(k)}
                            className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                              k.aktif
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                : 'border-slate-200 bg-slate-100 text-slate-600'
                            }`}
                          >
                            {k.aktif ? 'Aktif' : 'Nonaktif'}
                          </button>
                        </td>
                        <td className="py-2 px-3 text-right">
                          <ConfirmDeleteButton
                            confirmKey={`kelas-${k.id}`}
                            activeKey={confirmDeleteKey}
                            setActiveKey={setConfirmDeleteKey}
                            onConfirm={() => handleDeleteKelas(k)}
                            ariaLabel={`Hapus kelas ${k.nama}`}
                          />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: JADWAL */}
      {tab === 'jadwal' && (
        <div className="space-y-4">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200/80">
            <button
              type="button"
              onClick={() => setJadwalSubView('list')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors min-h-[34px] ${
                jadwalSubView === 'list'
                  ? 'bg-white text-teal-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              Input &amp; Daftar
            </button>
            <button
              type="button"
              onClick={() => setJadwalSubView('matrix')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors min-h-[34px] ${
                jadwalSubView === 'matrix'
                  ? 'bg-white text-teal-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Grid3x3 className="w-3.5 h-3.5" />
              Matriks &amp; Ekspor
            </button>
            <button
              type="button"
              onClick={() => setJadwalSubView('generator')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors min-h-[34px] ${
                jadwalSubView === 'generator'
                  ? 'bg-white text-teal-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Generator Draft
            </button>
            <button
              type="button"
              onClick={() => setJadwalSubView('reminder')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors min-h-[34px] ${
                jadwalSubView === 'reminder'
                  ? 'bg-white text-teal-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Bell className="w-3.5 h-3.5" />
              Reminder &amp; Harian
            </button>
          </div>

          {jadwalSubView === 'matrix' && (
            <JadwalMatrixView
              user={user}
              todayDate={todayDate}
              guruList={gurus}
              kelasList={kelasList}
              slotP2atqList={slotP2atqList}
              piketList={pikets}
              schoolProfile={schoolProfile}
              onScheduleChanged={() => loadAll(true)}
            />
          )}

          {jadwalSubView === 'generator' && (
            <JadwalGeneratorView
              user={user}
              todayDate={todayDate}
              guruList={gurus}
              kelasList={kelasList}
              slotP2atqList={slotP2atqList}
              onSaved={() => {
                loadAll(true);
                setJadwalSubView('matrix');
              }}
            />
          )}

          {jadwalSubView === 'reminder' && (
            <JadwalReminderView
              user={user}
              todayDate={todayDate}
              guruList={gurus}
              kelasList={kelasList}
              slotP2atqList={slotP2atqList}
              piketList={pikets}
              cutiList={cutiList}
              wahaSettings={waha}
              schoolProfile={schoolProfile}
            />
          )}

          {jadwalSubView === 'list' && (
          <>
          <div id="master-form-jadwal" className="rounded-2xl border border-slate-200 bg-white p-4 space-y-4 scroll-mt-20">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <p className="text-xs text-slate-500">
                Perubahan jadwal membuat versi baru mulai tanggal <strong>Berlaku Mulai</strong>; tanggal lampau tetap menggunakan jadwal lamanya.
              </p>
              <ModeToggle
                mode={jadwalInputMode}
                onChange={(next) => {
                  setJadwalInputMode(next);
                  if (next === 'tsv') setEditingJadwalId(null);
                }}
              />
            </div>

            {editingJadwalId !== null && jadwalInputMode === 'single' && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-900">
                <span>
                  Sedang mengedit baris jadwal terpilih. Perubahan akan langsung memperbarui baris ini.
                </span>
                <button
                  type="button"
                  onClick={() => setEditingJadwalId(null)}
                  className="rounded-lg border border-teal-300 bg-white px-2.5 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100"
                >
                  Batal Edit
                </button>
              </div>
            )}

            {jadwalInputMode === 'single' ? (
              kelasNonPiket.length === 0 || guruAktif.length === 0 ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-2">
                  <p>
                    {kelasNonPiket.length === 0 && guruAktif.length === 0
                      ? 'Belum ada data Kelas dan Guru aktif. Lengkapi keduanya terlebih dahulu sebelum menambah jadwal.'
                      : kelasNonPiket.length === 0
                        ? 'Belum ada data Kelas (Reguler / P2ATQ). Tambahkan kelas terlebih dahulu sebelum menambah jadwal.'
                        : 'Belum ada data Guru aktif. Tambahkan guru terlebih dahulu sebelum menambah jadwal.'}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {kelasNonPiket.length === 0 && (
                      <button
                        type="button"
                        onClick={() => setTab('kelas')}
                        className="rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800"
                      >
                        Buka Tab Kelas
                      </button>
                    )}
                    {guruAktif.length === 0 && (
                      <button
                        type="button"
                        onClick={() => setTab('guru')}
                        className="rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800"
                      >
                        Buka Tab Guru &amp; HP
                      </button>
                    )}
                  </div>
                </div>
              ) : (
              <form onSubmit={handleAddJadwal} className="space-y-3">
                <div className="grid grid-cols-2 sm:grid-cols-12 gap-3 items-end">
                  <div className="col-span-2 sm:col-span-4 lg:col-span-2">
                    <label className="block text-xs font-medium text-slate-600 mb-1">Kelas</label>
                    <select
                      value={newJadwal.kelas_id}
                      onChange={(e) => {
                        const nextId = Number(e.target.value);
                        const nextKelas = kelasList.find((k) => k.id === nextId);
                        setNewJadwal((prev) => {
                          if (nextKelas?.jenis === 'P2ATQ') {
                            return {
                              ...prev,
                              kelas_id: nextId,
                              hari: -1,
                              jam: nextKelas.jam_awal ?? prev.jam,
                            };
                          }
                          return {
                            ...prev,
                            kelas_id: nextId,
                            hari:
                              prev.hari === -1
                                ? jadwalHariFilter >= 0
                                  ? jadwalHariFilter
                                  : 6
                                : prev.hari,
                          };
                        });
                      }}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                    >
                      {kelasNonPiket.map((k) => (
                        <option key={k.id} value={k.id}>
                          {k.nama}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-1 sm:col-span-4 lg:col-span-2">
                    <label className="block text-xs font-medium text-slate-600 mb-1">Hari</label>
                    <select
                      value={newJadwal.hari}
                      onChange={(e) => setNewJadwal({ ...newJadwal, hari: Number(e.target.value) })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                    >
                      <option value={-1}>Semua Hari (P2ATQ)</option>
                      {HARI_NAMES.map((name, idx) => (
                        <option key={idx} value={idx}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-1 sm:col-span-4 lg:col-span-2">
                    <label className="block text-xs font-medium text-slate-600 mb-1">Jam</label>
                    <input
                      type="number"
                      min={1}
                      max={12}
                      value={newJadwal.jam}
                      onChange={(e) => setNewJadwal({ ...newJadwal, jam: Number(e.target.value) })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px] tabular-nums"
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-4 lg:col-span-2">
                    <label className="block text-xs font-medium text-slate-600 mb-1">Mapel</label>
                    <input
                      type="text"
                      required
                      placeholder="Matematika"
                      value={newJadwal.mapel}
                      onChange={(e) => setNewJadwal({ ...newJadwal, mapel: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-4 lg:col-span-2">
                    <label className="block text-xs font-medium text-slate-600 mb-1">Guru</label>
                    <select
                      value={newJadwal.guru_id}
                      onChange={(e) =>
                        setNewJadwal({ ...newJadwal, guru_id: Number(e.target.value) })
                      }
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                    >
                      {guruAktif.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.kode} — {g.nama}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="col-span-2 sm:col-span-4 lg:col-span-2">
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Berlaku Mulai
                    </label>
                    <input
                      type="date"
                      required
                      value={newJadwal.berlaku_mulai}
                      onChange={(e) =>
                        setNewJadwal({ ...newJadwal, berlaku_mulai: e.target.value })
                      }
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                    />
                  </div>
                </div>
                {kelasList.find((k) => k.id === newJadwal.kelas_id)?.jenis === 'P2ATQ' && (
                  <p className="text-[11px] text-teal-800 bg-teal-50 border border-teal-200 rounded-lg px-3 py-2">
                    Kelas P2ATQ cukup diinput sekali menggunakan <strong>Semua Hari</strong> sesuai sesi
                    Putra/Putri masing-masing (mis. jam 1–2 untuk Putra, jam 3–4 untuk Putri).
                  </p>
                )}
                <div className="flex flex-wrap justify-end gap-2">
                  {editingJadwalId !== null && (
                    <button
                      type="button"
                      onClick={() => setEditingJadwalId(null)}
                      className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
                    >
                      Batal
                    </button>
                  )}
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-5 py-2 text-sm font-medium text-white hover:bg-teal-800 min-h-[44px] whitespace-nowrap"
                  >
                    <Save className="w-4 h-4" />
                    {editingJadwalId !== null ? 'Simpan Perubahan' : 'Simpan Versi Jadwal'}
                  </button>
                </div>
              </form>
              )
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                  <div className="sm:col-span-4">
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Berlaku Mulai Default (jika kolom tanggal tidak diisi)
                    </label>
                    <input
                      type="date"
                      value={jadwalTsvBerlakuMulai}
                      onChange={(e) => setJadwalTsvBerlakuMulai(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                    />
                  </div>
                  <div className="sm:col-span-8 text-xs text-slate-600">
                    Salin &amp; tempel langsung dari Google Sheet / Excel (dipisah Tab) dengan urutan kolom:{' '}
                    <code>kelas</code>, <code>hari</code> (<code>Semua</code> / kosong untuk P2ATQ, atau{' '}
                    <code>0–6</code> / <code>Senin–Ahad</code>), <code>jam</code> (angka <code>1–12</code> atau
                    rentang mis. <code>1-2</code> / <code>3-4</code>), <code>mapel</code>, <code>guru</code> (kode
                    atau nama), dan opsional <code>berlaku_mulai</code> (<code>YYYY-MM-DD</code>). Header opsional.
                  </div>
                </div>

                <textarea
                  rows={7}
                  value={jadwalTsvText}
                  onChange={(e) => setJadwalTsvText(e.target.value)}
                  placeholder={`kelas\thari\tjam\tmapel\tguru\tberlaku_mulai\n7A\tSabtu\t1\tMatematika\tG01\t${todayDate}\nP2ATQ-01\tSemua\t1-2\tTahfizh Pa\tG09\t${todayDate}\nP2ATQ-09\tSemua\t3-4\tTahfizh Pi\tG10\t${todayDate}`}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-xs font-mono text-slate-800 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
                />

                {jadwalTsvText.trim().length > 0 && (
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-slate-700 tabular-nums">
                        Valid: <strong className="text-emerald-700">{parsedJadwalTsv.validRows.length}</strong> baris
                        {parsedJadwalTsv.errors.length > 0 && (
                          <>
                            {' · '}Bermasalah:{' '}
                            <strong className="text-rose-700">{parsedJadwalTsv.errors.length}</strong> baris
                          </>
                        )}
                      </span>
                      <button
                        type="button"
                        disabled={savingJadwalTsv || parsedJadwalTsv.validRows.length === 0}
                        onClick={handleSaveJadwalTsv}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 min-h-[44px] whitespace-nowrap"
                      >
                        <Save className="w-4 h-4" />
                        {savingJadwalTsv
                          ? 'Menyimpan...'
                          : `Simpan ${parsedJadwalTsv.validRows.length} Baris Jadwal`}
                      </button>
                    </div>

                    {parsedJadwalTsv.errors.length > 0 && (
                      <ul className="list-disc pl-5 text-rose-700 space-y-0.5">
                        {parsedJadwalTsv.errors.slice(0, 8).map((err, idx) => (
                          <li key={idx}>{err}</li>
                        ))}
                        {parsedJadwalTsv.errors.length > 8 && (
                          <li>...dan {parsedJadwalTsv.errors.length - 8} baris lainnya.</li>
                        )}
                      </ul>
                    )}

                    {parsedJadwalTsv.validRows.length > 0 && (
                      <div className="max-h-72 overflow-auto rounded-lg border border-slate-200 bg-white">
                        <table className="w-full text-left border-collapse text-[11px]">
                          <thead className="sticky top-0 z-10 bg-slate-50 shadow-[0_1px_0_0_rgba(226,232,240,1)]">
                            <tr className="text-slate-500">
                              <th className="py-1.5 px-2.5 w-8">#</th>
                              <th className="py-1.5 px-2.5">Kelas</th>
                              <th className="py-1.5 px-2.5">Hari</th>
                              <th className="py-1.5 px-2.5">Jam</th>
                              <th className="py-1.5 px-2.5">Mapel</th>
                              <th className="py-1.5 px-2.5">Guru</th>
                              <th className="py-1.5 px-2.5">Berlaku Mulai</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/60">
                            {parsedJadwalTsv.validRows.map((r, idx) => (
                              <tr key={idx}>
                                <td className="py-1 px-2.5 font-mono text-slate-400 tabular-nums">{idx + 1}</td>
                                <td className="py-1 px-2.5 font-mono font-medium">{r.kelas_nama}</td>
                                <td className="py-1 px-2.5">
                                  {r.hari === -1 ? 'Semua Hari' : HARI_NAMES[r.hari]}
                                </td>
                                <td className="py-1 px-2.5 font-mono tabular-nums">{r.jam}</td>
                                <td className="py-1 px-2.5">{r.mapel}</td>
                                <td className="py-1 px-2.5">{r.guru_nama}</td>
                                <td className="py-1 px-2.5 font-mono tabular-nums">{r.berlaku_mulai}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2">
              <span className="text-[11px] sm:text-xs font-medium text-slate-600 shrink-0">Hari:</span>
              <div className="flex flex-wrap gap-1">
                {[
                  { value: -1, label: 'Semua (P2ATQ)' },
                  ...HARI_NAMES.map((name, idx) => ({ value: idx, label: name })),
                ].map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      setJadwalHariFilter(opt.value);
                      setConfirmDeleteKey(null);
                    }}
                    className={`rounded-lg px-2.5 sm:px-3 py-1 sm:py-1.5 text-[11px] sm:text-xs font-medium min-h-[32px] sm:min-h-[36px] whitespace-nowrap ${
                      jadwalHariFilter === opt.value
                        ? 'bg-slate-900 text-white'
                        : 'border border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {jadwals.length > 0 && (
              <div className="self-start sm:self-auto">
                {confirmDeleteKey === `jadwal-hari-${jadwalHariFilter}` ? (
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeleteKey(null);
                        handleDeleteJadwalByHari(jadwalHariFilter);
                      }}
                      className="rounded-xl bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700 min-h-[36px] whitespace-nowrap"
                    >
                      Konfirmasi Hapus Semua ({jadwals.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteKey(null)}
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[36px]"
                    >
                      Batal
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteKey(`jadwal-hari-${jadwalHariFilter}`)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-100 min-h-[36px] whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {jadwalHariFilter === -1
                      ? 'Hapus Semua (Semua Hari / P2ATQ)'
                      : `Hapus Semua di Hari ${HARI_NAMES[jadwalHariFilter]}`}
                  </button>
                )}
              </div>
            )}
          </div>

          <SearchBar
            value={jadwalSearch}
            onChange={setJadwalSearch}
            placeholder="Cari kelas, mapel, guru, atau jam..."
            count={filteredJadwals.length}
            total={jadwals.length}
          />

          {/* Mobile cards */}
          <div className="md:hidden space-y-2.5">
            {filteredJadwals.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white px-4 py-6 text-center text-xs text-slate-500">
                {jadwals.length === 0
                  ? jadwalHariFilter === -1
                    ? 'Belum ada jadwal untuk Semua Hari (P2ATQ).'
                    : `Belum ada jadwal pada hari ${HARI_NAMES[jadwalHariFilter]}.`
                  : 'Tidak ada jadwal yang cocok dengan pencarian.'}
              </div>
            ) : (
              filteredJadwals.map((j) => (
                <div
                  key={j.id}
                  className={`rounded-2xl border bg-white p-3.5 space-y-2 ${
                    editingJadwalId === j.id ? 'border-teal-400 ring-1 ring-teal-200' : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-bold text-slate-900 bg-slate-100 rounded-md px-1.5 py-0.5">
                          {j.kelas_nama}
                        </span>
                        <span className="font-mono text-xs font-semibold text-teal-800 bg-teal-50 rounded-md px-1.5 py-0.5 tabular-nums">
                          Jam {j.jam}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          {j.hari === -1 ? 'Semua Hari' : HARI_NAMES[j.hari]}
                        </span>
                      </div>
                      <p className="mt-1 text-sm font-semibold text-slate-900">{j.mapel}</p>
                      <p className="text-xs text-slate-600">
                        {j.guru_kode} · {j.guru_nama}
                      </p>
                    </div>
                    <div className="inline-flex items-center gap-0.5 shrink-0">
                      <EditRowButton
                        onClick={() => startEditJadwal(j)}
                        active={editingJadwalId === j.id}
                        ariaLabel={`Edit jadwal ${j.kelas_nama} jam ${j.jam}`}
                      />
                      <ConfirmDeleteButton
                        confirmKey={`jadwal-${j.id}`}
                        activeKey={confirmDeleteKey}
                        setActiveKey={setConfirmDeleteKey}
                        onConfirm={() => handleDeleteJadwal(j.id)}
                        ariaLabel={`Hapus jadwal ${j.kelas_nama} jam ${j.jam}`}
                      />
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500 font-mono tabular-nums pt-1 border-t border-slate-100">
                    Berlaku mulai {j.berlaku_mulai}
                  </p>
                </div>
              ))
            )}
          </div>

          {/* Desktop table */}
          <div className="hidden md:block rounded-2xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] sm:text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-3">Berlaku Mulai</th>
                  <th className="py-2.5 px-3">Hari</th>
                  <th className="py-2.5 px-3">Kelas</th>
                  <th className="py-2.5 px-3">Jam</th>
                  <th className="py-2.5 px-3">Mapel</th>
                  <th className="py-2.5 px-3">Guru</th>
                  <th className="py-2.5 px-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredJadwals.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-6 text-center text-xs text-slate-500">
                      {jadwals.length === 0
                        ? jadwalHariFilter === -1
                          ? 'Belum ada jadwal untuk Semua Hari (P2ATQ).'
                          : `Belum ada jadwal pada hari ${HARI_NAMES[jadwalHariFilter]}.`
                        : 'Tidak ada jadwal yang cocok dengan pencarian.'}
                    </td>
                  </tr>
                ) : (
                  filteredJadwals.map((j) => (
                    <tr
                      key={j.id}
                      className={editingJadwalId === j.id ? 'bg-teal-50/50' : undefined}
                    >
                      <td className="py-2 px-3 font-mono text-xs tabular-nums">{j.berlaku_mulai}</td>
                      <td className="py-2 px-3 text-xs text-slate-600 whitespace-nowrap">
                        {j.hari === -1 ? 'Semua Hari' : HARI_NAMES[j.hari]}
                      </td>
                      <td className="py-2 px-3 font-mono font-medium">{j.kelas_nama}</td>
                      <td className="py-2 px-3 font-mono tabular-nums">{j.jam}</td>
                      <td className="py-2 px-3">{j.mapel}</td>
                      <td className="py-2 px-3 font-medium">
                        {j.guru_kode} · {j.guru_nama}
                      </td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-0.5">
                          <EditRowButton
                            onClick={() => startEditJadwal(j)}
                            active={editingJadwalId === j.id}
                            ariaLabel={`Edit jadwal ${j.kelas_nama} jam ${j.jam}`}
                          />
                          <ConfirmDeleteButton
                            confirmKey={`jadwal-${j.id}`}
                            activeKey={confirmDeleteKey}
                            setActiveKey={setConfirmDeleteKey}
                            onConfirm={() => handleDeleteJadwal(j.id)}
                            ariaLabel={`Hapus jadwal ${j.kelas_nama} jam ${j.jam}`}
                          />
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          </>
          )}
        </div>
      )}

      {/* TAB: JAM P2ATQ PADA KELAS REGULER */}
      {tab === 'slot_p2atq' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600">
            Atur jam pelajaran pada <strong>kelas reguler</strong> yang diisi oleh program <strong>P2ATQ</strong> (misalnya Rombel A di jam 1–2 dan Rombel B di jam 3–4). Jam tersebut tetap tampil di Berita Acara sebagai sesi P2ATQ, tidak ditandai sebagai Jam Kosong, dan mendukung perubahan di masa depan melalui tanggal <strong>Berlaku Mulai</strong>.
          </div>

          <div id="master-form-slot" className="rounded-2xl border border-slate-200 bg-white p-4 space-y-4 scroll-mt-20">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <p className="text-xs text-slate-500">
                Tambah alokasi jam P2ATQ per kelas secara satuan atau lewat Paste TSV dari Excel / Google Sheet.
              </p>
              <ModeToggle
                mode={slotInputMode}
                onChange={(next) => {
                  setSlotInputMode(next);
                  if (next === 'tsv') setEditingSlotId(null);
                }}
              />
            </div>

            {editingSlotId !== null && slotInputMode === 'single' && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-900">
                <span>Sedang mengedit aturan jam P2ATQ terpilih.</span>
                <button
                  type="button"
                  onClick={() => setEditingSlotId(null)}
                  className="rounded-lg border border-teal-300 bg-white px-2.5 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100"
                >
                  Batal Edit
                </button>
              </div>
            )}

            {slotInputMode === 'single' ? (
              kelasReguler.length === 0 ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-2">
                  <p>
                    Belum ada data Kelas Reguler. Tambahkan kelas reguler terlebih dahulu sebelum mengatur slot jam P2ATQ.
                  </p>
                  <button
                    type="button"
                    onClick={() => setTab('kelas')}
                    className="rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800"
                  >
                    Buka Tab Kelas
                  </button>
                </div>
              ) : (
              <form
                onSubmit={handleAddSlotP2atq}
                className="grid grid-cols-2 sm:grid-cols-12 gap-3 items-end"
              >
                <div className="col-span-2 sm:col-span-6 lg:col-span-3">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Kelas Reguler</label>
                  <select
                    value={newSlot.kelas_id}
                    onChange={(e) => setNewSlot({ ...newSlot, kelas_id: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                  >
                    {kelasReguler.map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.nama}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-span-2 sm:col-span-6 lg:col-span-3">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Hari</label>
                  <select
                    value={newSlot.hari}
                    onChange={(e) => setNewSlot({ ...newSlot, hari: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                  >
                    <option value={-1}>Semua Hari</option>
                    {HARI_NAMES.map((name, idx) => (
                      <option key={idx} value={idx}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-span-1 sm:col-span-6 lg:col-span-3">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Jam Awal</label>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={newSlot.jam_awal}
                    onChange={(e) => setNewSlot({ ...newSlot, jam_awal: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px] tabular-nums"
                  />
                </div>
                <div className="col-span-1 sm:col-span-6 lg:col-span-3">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Jam Akhir</label>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={newSlot.jam_akhir}
                    onChange={(e) => setNewSlot({ ...newSlot, jam_akhir: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px] tabular-nums"
                  />
                </div>
                <div className="col-span-2 sm:col-span-5 lg:col-span-5">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Keterangan</label>
                  <input
                    type="text"
                    required
                    value={newSlot.keterangan}
                    onChange={(e) => setNewSlot({ ...newSlot, keterangan: e.target.value })}
                    placeholder="Jam diisi P2ATQ"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                  />
                </div>
                <div className="col-span-2 sm:col-span-4 lg:col-span-4">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Berlaku Mulai</label>
                  <input
                    type="date"
                    required
                    value={newSlot.berlaku_mulai}
                    onChange={(e) => setNewSlot({ ...newSlot, berlaku_mulai: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                  />
                </div>
                <div className="col-span-2 sm:col-span-3 lg:col-span-3 flex gap-2">
                  {editingSlotId !== null && (
                    <button
                      type="button"
                      onClick={() => setEditingSlotId(null)}
                      className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
                    >
                      Batal
                    </button>
                  )}
                  <button
                    type="submit"
                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 min-h-[44px] whitespace-nowrap"
                  >
                    <Save className="w-4 h-4" />
                    {editingSlotId !== null ? 'Perbarui' : 'Simpan'}
                  </button>
                </div>
              </form>
              )
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                  <div className="sm:col-span-4">
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Berlaku Mulai Default (jika kolom tanggal kosong)
                    </label>
                    <input
                      type="date"
                      value={slotTsvBerlakuMulai}
                      onChange={(e) => setSlotTsvBerlakuMulai(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                    />
                  </div>
                  <div className="sm:col-span-8 text-xs text-slate-600">
                    Urutan kolom (dipisah Tab): <code>kelas</code>, <code>hari</code> (<code>Semua</code> atau{' '}
                    <code>Senin–Ahad</code>), <code>jam_awal</code>, <code>jam_akhir</code>, dan opsional{' '}
                    <code>keterangan</code>, <code>berlaku_mulai</code>.
                  </div>
                </div>
                <textarea
                  rows={6}
                  value={slotTsvText}
                  onChange={(e) => setSlotTsvText(e.target.value)}
                  placeholder={`kelas\thari\tjam_awal\tjam_akhir\tketerangan\tberlaku_mulai\n7A\tSemua\t1\t2\tJam diisi P2ATQ\t${todayDate}\n7B\tSemua\t3\t4\tJam diisi P2ATQ\t${todayDate}`}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-xs font-mono text-slate-800 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
                />
                {slotTsvText.trim().length > 0 && (
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-slate-700 tabular-nums">
                        Valid: <strong className="text-emerald-700">{parsedSlotP2atqTsv.validRows.length}</strong> aturan
                        {parsedSlotP2atqTsv.errors.length > 0 && (
                          <>
                            {' · '}Bermasalah:{' '}
                            <strong className="text-rose-700">{parsedSlotP2atqTsv.errors.length}</strong> baris
                          </>
                        )}
                      </span>
                      <button
                        type="button"
                        disabled={savingSlotTsv || parsedSlotP2atqTsv.validRows.length === 0}
                        onClick={handleSaveSlotP2atqTsv}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 min-h-[44px] whitespace-nowrap"
                      >
                        <Save className="w-4 h-4" />
                        {savingSlotTsv
                          ? 'Menyimpan...'
                          : `Simpan ${parsedSlotP2atqTsv.validRows.length} Aturan`}
                      </button>
                    </div>
                    {parsedSlotP2atqTsv.errors.length > 0 && (
                      <ul className="list-disc pl-5 text-rose-700 space-y-0.5">
                        {parsedSlotP2atqTsv.errors.slice(0, 8).map((err, idx) => (
                          <li key={idx}>{err}</li>
                        ))}
                      </ul>
                    )}
                    {parsedSlotP2atqTsv.validRows.length > 0 && (
                      <div className="max-h-72 overflow-auto rounded-lg border border-slate-200 bg-white">
                        <table className="w-full text-left border-collapse text-[11px]">
                          <thead className="sticky top-0 z-10 bg-slate-50 shadow-[0_1px_0_0_rgba(226,232,240,1)]">
                            <tr className="text-slate-500">
                              <th className="py-1.5 px-2.5 w-8">#</th>
                              <th className="py-1.5 px-2.5">Kelas</th>
                              <th className="py-1.5 px-2.5">Hari</th>
                              <th className="py-1.5 px-2.5">Rentang Jam</th>
                              <th className="py-1.5 px-2.5">Keterangan</th>
                              <th className="py-1.5 px-2.5">Berlaku Mulai</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/60">
                            {parsedSlotP2atqTsv.validRows.map((r, idx) => (
                              <tr key={idx}>
                                <td className="py-1 px-2.5 font-mono text-slate-400 tabular-nums">{idx + 1}</td>
                                <td className="py-1 px-2.5 font-mono font-medium">{r.kelas_nama}</td>
                                <td className="py-1 px-2.5">{r.hari === -1 ? 'Semua Hari' : HARI_NAMES[r.hari]}</td>
                                <td className="py-1 px-2.5 font-mono tabular-nums">
                                  Jam {r.jam_awal}–{r.jam_akhir}
                                </td>
                                <td className="py-1 px-2.5">{r.keterangan}</td>
                                <td className="py-1 px-2.5 font-mono tabular-nums">{r.berlaku_mulai}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <SearchBar
            value={slotSearch}
            onChange={setSlotSearch}
            placeholder="Cari kelas, hari, atau keterangan..."
            count={filteredSlotP2atq.length}
            total={slotP2atqList.length}
          />

          {/* Mobile cards */}
          <div className="md:hidden space-y-2.5">
            {filteredSlotP2atq.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white px-4 py-6 text-center text-xs text-slate-500">
                {slotP2atqList.length === 0
                  ? 'Belum ada aturan jam P2ATQ reguler tersimpan.'
                  : 'Tidak ada aturan jam P2ATQ yang cocok dengan pencarian.'}
              </div>
            ) : (
              filteredSlotP2atq.map((s) => (
                <div
                  key={s.id}
                  className={`rounded-2xl border bg-white p-3.5 space-y-2 ${
                    editingSlotId === s.id ? 'border-teal-400 ring-1 ring-teal-200' : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-bold text-slate-900 bg-slate-100 rounded-md px-1.5 py-0.5">
                          {s.kelas_nama}
                        </span>
                        <span className="font-mono text-xs font-semibold text-teal-800 bg-teal-50 rounded-md px-1.5 py-0.5 tabular-nums">
                          Jam {s.jam_awal}–{s.jam_akhir}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          {s.hari === -1 ? 'Semua Hari' : HARI_NAMES[s.hari]}
                        </span>
                      </div>
                      <p className="mt-1 text-sm text-slate-800">{s.keterangan}</p>
                    </div>
                    <div className="inline-flex items-center gap-0.5 shrink-0">
                      <EditRowButton
                        onClick={() => startEditSlot(s)}
                        active={editingSlotId === s.id}
                        ariaLabel={`Edit aturan P2ATQ kelas ${s.kelas_nama}`}
                      />
                      <ConfirmDeleteButton
                        confirmKey={`slot-${s.id}`}
                        activeKey={confirmDeleteKey}
                        setActiveKey={setConfirmDeleteKey}
                        onConfirm={() => handleDeleteSlotP2atq(s.id)}
                        ariaLabel={`Hapus aturan P2ATQ kelas ${s.kelas_nama}`}
                      />
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500 font-mono tabular-nums pt-1 border-t border-slate-100">
                    Berlaku mulai {s.berlaku_mulai}
                  </p>
                </div>
              ))
            )}
          </div>

          {/* Desktop table */}
          <div className="hidden md:block rounded-2xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] sm:text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-3">Kelas</th>
                  <th className="py-2.5 px-3">Hari</th>
                  <th className="py-2.5 px-3">Rentang Jam</th>
                  <th className="py-2.5 px-3">Keterangan</th>
                  <th className="py-2.5 px-3">Berlaku Mulai</th>
                  <th className="py-2.5 px-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSlotP2atq.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-xs text-slate-500">
                      {slotP2atqList.length === 0
                        ? 'Belum ada aturan jam P2ATQ reguler tersimpan.'
                        : 'Tidak ada aturan jam P2ATQ yang cocok dengan pencarian.'}
                    </td>
                  </tr>
                ) : (
                  filteredSlotP2atq.map((s) => (
                    <tr
                      key={s.id}
                      className={editingSlotId === s.id ? 'bg-teal-50/50' : undefined}
                    >
                      <td className="py-2 px-3 font-mono font-medium text-slate-900">{s.kelas_nama}</td>
                      <td className="py-2 px-3 text-slate-700">
                        {s.hari === -1 ? 'Semua Hari' : HARI_NAMES[s.hari]}
                      </td>
                      <td className="py-2 px-3 font-mono tabular-nums">
                        Jam {s.jam_awal}–{s.jam_akhir}
                      </td>
                      <td className="py-2 px-3 text-slate-700">{s.keterangan}</td>
                      <td className="py-2 px-3 font-mono text-xs tabular-nums">{s.berlaku_mulai}</td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-0.5">
                          <EditRowButton
                            onClick={() => startEditSlot(s)}
                            active={editingSlotId === s.id}
                            ariaLabel={`Edit aturan P2ATQ kelas ${s.kelas_nama}`}
                          />
                          <ConfirmDeleteButton
                            confirmKey={`slot-${s.id}`}
                            activeKey={confirmDeleteKey}
                            setActiveKey={setConfirmDeleteKey}
                            onConfirm={() => handleDeleteSlotP2atq(s.id)}
                            ariaLabel={`Hapus aturan P2ATQ kelas ${s.kelas_nama}`}
                          />
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: PIKET */}
      {tab === 'piket' && (
        <div className="space-y-4">
          <div id="master-form-piket" className="rounded-2xl border border-slate-200 bg-white p-4 space-y-4 scroll-mt-20">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <p className="text-xs text-slate-500">
                Tentukan guru piket per hari &amp; rentang jam agar memiliki izin isi absensi pada tanggal piketnya. Satu guru dapat memiliki lebih dari 1 sesi jam di hari yang sama (mis. 1–2 dan 5–8) setelah menjalankan migrasi 005.
              </p>
              <ModeToggle
                mode={piketInputMode}
                onChange={(next) => {
                  setPiketInputMode(next);
                  if (next === 'tsv') setEditingPiketId(null);
                }}
              />
            </div>

            {editingPiketId !== null && piketInputMode === 'single' && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-900">
                <span>Sedang mengedit jadwal piket terpilih.</span>
                <button
                  type="button"
                  onClick={() => setEditingPiketId(null)}
                  className="rounded-lg border border-teal-300 bg-white px-2.5 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100"
                >
                  Batal Edit
                </button>
              </div>
            )}

            {piketInputMode === 'single' ? (
              guruAktif.length === 0 ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-2">
                  <p>
                    Belum ada data Guru aktif. Tambahkan guru terlebih dahulu sebelum menetapkan jadwal piket.
                  </p>
                  <button
                    type="button"
                    onClick={() => setTab('guru')}
                    className="rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800"
                  >
                    Buka Tab Guru &amp; HP
                  </button>
                </div>
              ) : (
              <form
                onSubmit={handleAddPiket}
                className="grid grid-cols-2 sm:grid-cols-12 gap-3 items-end"
              >
                <div className="col-span-2 sm:col-span-6 lg:col-span-4">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Guru Piket</label>
                  <select
                    value={newPiket.guru_id}
                    onChange={(e) => setNewPiket({ ...newPiket, guru_id: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                  >
                    {guruAktif.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.kode} — {g.nama}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-span-2 sm:col-span-6 lg:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Hari</label>
                  <select
                    value={newPiket.hari}
                    onChange={(e) => setNewPiket({ ...newPiket, hari: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                  >
                    {HARI_NAMES.map((name, idx) => (
                      <option key={idx} value={idx}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-span-1 sm:col-span-3 lg:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Jam Awal</label>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={newPiket.jam_awal}
                    onChange={(e) => setNewPiket({ ...newPiket, jam_awal: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px] tabular-nums"
                  />
                </div>
                <div className="col-span-1 sm:col-span-3 lg:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Jam Akhir</label>
                  <input
                    type="number"
                    min={1}
                    max={12}
                    value={newPiket.jam_akhir}
                    onChange={(e) => setNewPiket({ ...newPiket, jam_akhir: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px] tabular-nums"
                  />
                </div>
                <div className="col-span-2 sm:col-span-6 lg:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Berlaku Mulai</label>
                  <input
                    type="date"
                    value={newPiket.berlaku_mulai}
                    onChange={(e) => setNewPiket({ ...newPiket, berlaku_mulai: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                  />
                </div>
                <div className="col-span-2 sm:col-span-12 flex flex-wrap justify-end gap-2">
                  {editingPiketId !== null && (
                    <button
                      type="button"
                      onClick={() => setEditingPiketId(null)}
                      className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
                    >
                      Batal
                    </button>
                  )}
                  <button
                    type="submit"
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-5 py-2 text-sm font-medium text-white hover:bg-teal-800 min-h-[44px] whitespace-nowrap"
                  >
                    {editingPiketId !== null ? <Save className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                    {editingPiketId !== null ? 'Simpan Perubahan' : 'Simpan Piket'}
                  </button>
                </div>
              </form>
              )
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                  <div className="sm:col-span-4">
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Berlaku Mulai Default (jika kolom tanggal kosong)
                    </label>
                    <input
                      type="date"
                      value={piketTsvBerlakuMulai}
                      onChange={(e) => setPiketTsvBerlakuMulai(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                    />
                  </div>
                  <div className="sm:col-span-8 text-xs text-slate-600">
                    Urutan kolom (dipisah Tab): <code>guru</code> (kode atau nama, tahan spasi/tanda baca), <code>hari</code> (
                    <code>0–6</code> / <code>Senin–Ahad</code>), <code>jam_awal</code> (boleh isi multi-sesi seperti <code>1-2, 5-8</code> jika <code>jam_akhir</code> dikosongkan),{' '}
                    <code>jam_akhir</code>, dan opsional <code>berlaku_mulai</code> (<code>YYYY-MM-DD</code>).
                  </div>
                </div>
                <textarea
                  rows={6}
                  value={piketTsvText}
                  onChange={(e) => setPiketTsvText(e.target.value)}
                  placeholder={`guru\thari\tjam_awal\tjam_akhir\tberlaku_mulai\nG01\tSabtu\t1-2, 5-8\t\t${todayDate}\nBudi Santoso, S.Pd.\tAhad\t1\t4\t${todayDate}`}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-xs font-mono text-slate-800 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
                />
                {piketTsvText.trim().length > 0 && (
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-slate-700 tabular-nums">
                        Valid: <strong className="text-emerald-700">{parsedPiketTsv.validRows.length}</strong> piket
                        {parsedPiketTsv.errors.length > 0 && (
                          <>
                            {' · '}Bermasalah:{' '}
                            <strong className="text-rose-700">{parsedPiketTsv.errors.length}</strong> baris
                          </>
                        )}
                      </span>
                      <button
                        type="button"
                        disabled={savingPiketTsv || parsedPiketTsv.validRows.length === 0}
                        onClick={handleSavePiketTsv}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 min-h-[44px] whitespace-nowrap"
                      >
                        <Save className="w-4 h-4" />
                        {savingPiketTsv ? 'Menyimpan...' : `Simpan ${parsedPiketTsv.validRows.length} Jadwal Piket`}
                      </button>
                    </div>
                    {parsedPiketTsv.errors.length > 0 && (
                      <ul className="list-disc pl-5 text-rose-700 space-y-0.5">
                        {parsedPiketTsv.errors.slice(0, 6).map((err, idx) => (
                          <li key={idx}>{err}</li>
                        ))}
                      </ul>
                    )}
                    {parsedPiketTsv.validRows.length > 0 && (
                      <div className="max-h-72 overflow-auto rounded-lg border border-slate-200 bg-white">
                        <table className="w-full text-left border-collapse text-[11px]">
                          <thead className="sticky top-0 z-10 bg-slate-50 shadow-[0_1px_0_0_rgba(226,232,240,1)]">
                            <tr className="text-slate-500">
                              <th className="py-1.5 px-2.5 w-8">#</th>
                              <th className="py-1.5 px-2.5">Guru Piket</th>
                              <th className="py-1.5 px-2.5">Hari</th>
                              <th className="py-1.5 px-2.5">Jam</th>
                              <th className="py-1.5 px-2.5">Berlaku Mulai</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/60">
                            {parsedPiketTsv.validRows.map((r, idx) => (
                              <tr key={idx}>
                                <td className="py-1 px-2.5 font-mono text-slate-400 tabular-nums">{idx + 1}</td>
                                <td className="py-1 px-2.5 font-medium">{r.guru_nama}</td>
                                <td className="py-1 px-2.5">{HARI_NAMES[r.hari]}</td>
                                <td className="py-1 px-2.5 font-mono tabular-nums">
                                  {r.jam_awal}–{r.jam_akhir}
                                </td>
                                <td className="py-1 px-2.5 font-mono tabular-nums">{r.berlaku_mulai}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <SearchBar
            value={piketSearch}
            onChange={setPiketSearch}
            placeholder="Cari guru piket atau hari..."
            count={filteredPikets.length}
            total={pikets.length}
          />

          {/* Mobile cards */}
          <div className="md:hidden space-y-2.5">
            {filteredPikets.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white px-4 py-6 text-center text-xs text-slate-500">
                {pikets.length === 0
                  ? 'Belum ada jadwal piket tersimpan.'
                  : 'Tidak ada jadwal piket yang cocok dengan pencarian.'}
              </div>
            ) : (
              filteredPikets.map((p) => (
                <div
                  key={p.id}
                  className={`rounded-2xl border bg-white p-3.5 space-y-2 ${
                    editingPiketId === p.id ? 'border-teal-400 ring-1 ring-teal-200' : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold text-slate-900 bg-slate-100 rounded-md px-1.5 py-0.5">
                          {HARI_NAMES[p.hari]}
                        </span>
                        <span className="font-mono text-xs font-semibold text-teal-800 bg-teal-50 rounded-md px-1.5 py-0.5 tabular-nums">
                          Jam {p.jam_awal}–{p.jam_akhir}
                        </span>
                      </div>
                      <p className="mt-1 text-sm font-semibold text-slate-900">
                        {p.guru_kode} · {p.guru_nama}
                      </p>
                    </div>
                    <div className="inline-flex items-center gap-0.5 shrink-0">
                      <EditRowButton
                        onClick={() => startEditPiket(p)}
                        active={editingPiketId === p.id}
                        ariaLabel={`Edit jadwal piket ${p.guru_nama}`}
                      />
                      <ConfirmDeleteButton
                        confirmKey={`piket-${p.id}`}
                        activeKey={confirmDeleteKey}
                        setActiveKey={setConfirmDeleteKey}
                        onConfirm={() => handleDeletePiket(p.id)}
                        ariaLabel="Hapus jadwal piket"
                      />
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500 font-mono tabular-nums pt-1 border-t border-slate-100">
                    Berlaku mulai {p.berlaku_mulai}
                  </p>
                </div>
              ))
            )}
          </div>

          {/* Desktop table */}
          <div className="hidden md:block rounded-2xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] sm:text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-3">Hari</th>
                  <th className="py-2.5 px-3">Rentang Jam</th>
                  <th className="py-2.5 px-3">Guru Piket</th>
                  <th className="py-2.5 px-3">Berlaku Mulai</th>
                  <th className="py-2.5 px-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredPikets.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-xs text-slate-500">
                      {pikets.length === 0
                        ? 'Belum ada jadwal piket tersimpan.'
                        : 'Tidak ada jadwal piket yang cocok dengan pencarian.'}
                    </td>
                  </tr>
                ) : (
                  filteredPikets.map((p) => (
                    <tr
                      key={p.id}
                      className={editingPiketId === p.id ? 'bg-teal-50/50' : undefined}
                    >
                      <td className="py-2 px-3 font-medium">{HARI_NAMES[p.hari]}</td>
                      <td className="py-2 px-3 font-mono tabular-nums">
                        Jam {p.jam_awal}–{p.jam_akhir}
                      </td>
                      <td className="py-2 px-3 font-medium text-slate-900">
                        {p.guru_kode} · {p.guru_nama}
                      </td>
                      <td className="py-2 px-3 font-mono text-xs tabular-nums">{p.berlaku_mulai}</td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-0.5">
                          <EditRowButton
                            onClick={() => startEditPiket(p)}
                            active={editingPiketId === p.id}
                            ariaLabel={`Edit jadwal piket ${p.guru_nama}`}
                          />
                          <ConfirmDeleteButton
                            confirmKey={`piket-${p.id}`}
                            activeKey={confirmDeleteKey}
                            setActiveKey={setConfirmDeleteKey}
                            onConfirm={() => handleDeletePiket(p.id)}
                            ariaLabel="Hapus jadwal piket"
                          />
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: CUTI & PENGGANTI TETAP */}
      {tab === 'cuti' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-3.5 sm:p-4 text-xs text-indigo-900 space-y-1">
            <p className="font-semibold">Pengalihan Jadwal Sementara untuk Guru Cuti</p>
            <p className="text-indigo-800/90 leading-relaxed">
              Selama rentang tanggal cuti, jam mengajar guru yang cuti otomatis dialihkan ke <strong>guru pengganti tetap</strong> di Input Harian &amp; Berita Acara agar petugas piket dapat memantau kehadiran pengganti (H/I/S/A). Di Rekap Guru, guru yang cuti tetap muncul dengan hitungan <strong>Cuti</strong>, sedangkan guru pengganti dicatat terpisah pada kolom <strong>Ganti</strong>.
            </p>
          </div>

          <div
            id="master-form-cuti"
            className="rounded-2xl border border-slate-200 bg-white p-4 space-y-4 scroll-mt-20"
          >
            {editingCutiId !== null && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-900">
                <span>Mode edit pengalihan cuti aktif.</span>
                <button
                  type="button"
                  onClick={() => {
                    setEditingCutiId(null);
                    setNewCuti((prev) => ({
                      ...prev,
                      kelas_id: 0,
                      tanggal_mulai: todayDate,
                      tanggal_selesai: todayDate,
                      keterangan: '',
                    }));
                  }}
                  className="font-semibold text-teal-800 hover:underline"
                >
                  Batal Edit
                </button>
              </div>
            )}

            <form
              onSubmit={handleSaveCuti}
              className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
            >
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Guru Cuti
                </label>
                <select
                  required
                  value={newCuti.guru_cuti_id}
                  onChange={(e) =>
                    setNewCuti({ ...newCuti, guru_cuti_id: Number(e.target.value) })
                  }
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                >
                  {gurus
                    .filter((g) => g.aktif)
                    .map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.kode} — {g.nama}
                      </option>
                    ))}
                </select>
              </div>

              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Pengganti Tetap
                </label>
                <select
                  required
                  value={newCuti.pengganti_guru_id}
                  onChange={(e) =>
                    setNewCuti({ ...newCuti, pengganti_guru_id: Number(e.target.value) })
                  }
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                >
                  {gurus
                    .filter((g) => g.aktif)
                    .map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.kode} — {g.nama}
                      </option>
                    ))}
                </select>
              </div>

              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Tanggal Mulai
                </label>
                <input
                  type="date"
                  required
                  value={newCuti.tanggal_mulai}
                  onChange={(e) => {
                    const v = e.target.value;
                    setNewCuti((prev) => ({
                      ...prev,
                      tanggal_mulai: v,
                      tanggal_selesai: prev.tanggal_selesai < v ? v : prev.tanggal_selesai,
                    }));
                  }}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm tabular-nums min-h-[40px] sm:min-h-[44px]"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Tanggal Selesai
                </label>
                <input
                  type="date"
                  required
                  min={newCuti.tanggal_mulai}
                  value={newCuti.tanggal_selesai}
                  onChange={(e) =>
                    setNewCuti({ ...newCuti, tanggal_selesai: e.target.value })
                  }
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm tabular-nums min-h-[40px] sm:min-h-[44px]"
                />
              </div>

              <div className="sm:col-span-4">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Cakupan Kelas
                </label>
                <select
                  value={newCuti.kelas_id}
                  onChange={(e) =>
                    setNewCuti({ ...newCuti, kelas_id: Number(e.target.value) })
                  }
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                >
                  <option value={0}>Semua Kelas (Pengganti Default)</option>
                  {kelasList
                    .filter((k) => k.aktif && k.jenis !== 'piket')
                    .map((k) => (
                      <option key={k.id} value={k.id}>
                        Khusus {k.nama} (Override)
                      </option>
                    ))}
                </select>
                <p className="mt-1 text-[10px] text-slate-500">
                  Pilih kelas tertentu jika penggantinya berbeda dari pengganti default.
                </p>
              </div>

              <div className="sm:col-span-5">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Keterangan (Opsional)
                </label>
                <input
                  type="text"
                  value={newCuti.keterangan}
                  onChange={(e) => setNewCuti({ ...newCuti, keterangan: e.target.value })}
                  placeholder="Contoh: Cuti melahirkan / Cuti umrah"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                />
              </div>

              <div className="sm:col-span-3 flex justify-end">
                <button
                  type="submit"
                  disabled={savingCuti}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-5 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-50 min-h-[40px] sm:min-h-[44px] whitespace-nowrap"
                >
                  {editingCutiId !== null ? (
                    <>
                      <Save className="w-4 h-4" />
                      {savingCuti ? 'Menyimpan...' : 'Simpan Perubahan'}
                    </>
                  ) : (
                    <>
                      <Plus className="w-4 h-4" />
                      {savingCuti ? 'Menyimpan...' : 'Simpan Cuti'}
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>

          <SearchBar
            value={cutiSearch}
            onChange={setCutiSearch}
            placeholder="Cari guru cuti, pengganti, tanggal, atau keterangan..."
            count={filteredCuti.length}
            total={cutiList.length}
          />

          {/* Mobile cards */}
          <div className="md:hidden space-y-2.5">
            {filteredCuti.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white px-4 py-6 text-center text-xs text-slate-500">
                {cutiList.length === 0
                  ? 'Belum ada data pengalihan guru cuti.'
                  : 'Tidak ada data cuti yang cocok dengan pencarian.'}
              </div>
            ) : (
              filteredCuti.map((c) => {
                const isActiveToday =
                  todayDate >= c.tanggal_mulai && todayDate <= c.tanggal_selesai;
                return (
                  <div
                    key={c.id}
                    className={`rounded-2xl border bg-white p-3.5 flex items-start justify-between gap-2 ${
                      editingCutiId === c.id
                        ? 'border-teal-400 ring-1 ring-teal-200'
                        : 'border-slate-200'
                    }`}
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold text-slate-900">
                          {c.guru_cuti_nama || c.guru_cuti_kode}
                        </span>
                        <span className="text-[11px] text-slate-400">→</span>
                        <span className="text-xs font-semibold text-indigo-800">
                          {c.pengganti_guru_nama || c.pengganti_guru_kode}
                        </span>
                        {c.kelas_id && c.kelas_nama ? (
                          <span className="rounded-md border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-800">
                            Khusus {c.kelas_nama}
                          </span>
                        ) : (
                          <span className="rounded-md border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                            Semua Kelas
                          </span>
                        )}
                        {isActiveToday && (
                          <span className="rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                            Aktif
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[11px] text-slate-600 tabular-nums">
                        {formatShortDateIndo(c.tanggal_mulai)} s.d.{' '}
                        {formatShortDateIndo(c.tanggal_selesai)}
                      </div>
                      {c.keterangan && (
                        <p className="text-xs text-slate-500">{c.keterangan}</p>
                      )}
                    </div>
                    <div className="inline-flex items-center gap-0.5 shrink-0">
                      <EditRowButton
                        onClick={() => startEditCuti(c)}
                        active={editingCutiId === c.id}
                        ariaLabel={`Edit cuti ${c.guru_cuti_nama || c.id}`}
                      />
                      <ConfirmDeleteButton
                        confirmKey={`cuti-${c.id}`}
                        activeKey={confirmDeleteKey}
                        setActiveKey={setConfirmDeleteKey}
                        onConfirm={() => handleDeleteCuti(c.id)}
                        ariaLabel={`Hapus cuti ${c.guru_cuti_nama || c.id}`}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Desktop table */}
          <div className="hidden md:block rounded-2xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] sm:text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-3">Guru Cuti</th>
                  <th className="py-2.5 px-3">Cakupan Kelas</th>
                  <th className="py-2.5 px-3">Pengganti Tetap</th>
                  <th className="py-2.5 px-3">Rentang Tanggal</th>
                  <th className="py-2.5 px-3">Keterangan</th>
                  <th className="py-2.5 px-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredCuti.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-500 text-xs">
                      {cutiList.length === 0
                        ? 'Belum ada data pengalihan guru cuti.'
                        : 'Tidak ada data cuti yang cocok dengan pencarian.'}
                    </td>
                  </tr>
                ) : (
                  filteredCuti.map((c) => {
                    const isActiveToday =
                      todayDate >= c.tanggal_mulai && todayDate <= c.tanggal_selesai;
                    return (
                      <tr
                        key={c.id}
                        className={editingCutiId === c.id ? 'bg-teal-50/50' : undefined}
                      >
                        <td className="py-2 px-3">
                          <span className="font-mono text-xs text-slate-400 mr-1.5">
                            {c.guru_cuti_kode}
                          </span>
                          <span className="font-medium text-slate-900">
                            {c.guru_cuti_nama}
                          </span>
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          {c.kelas_id && c.kelas_nama ? (
                            <span className="inline-flex items-center rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-800">
                              Khusus {c.kelas_nama}
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                              Semua Kelas
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3">
                          <span className="font-mono text-xs text-indigo-400 mr-1.5">
                            {c.pengganti_guru_kode}
                          </span>
                          <span className="font-medium text-indigo-900">
                            {c.pengganti_guru_nama}
                          </span>
                        </td>
                        <td className="py-2 px-3 font-mono text-xs tabular-nums whitespace-nowrap">
                          {formatShortDateIndo(c.tanggal_mulai)} s.d.{' '}
                          {formatShortDateIndo(c.tanggal_selesai)}
                          {isActiveToday && (
                            <span className="ml-2 rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-sans font-medium text-emerald-800">
                              Aktif
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-slate-600">{c.keterangan || '—'}</td>
                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-0.5">
                            <EditRowButton
                              onClick={() => startEditCuti(c)}
                              active={editingCutiId === c.id}
                              ariaLabel={`Edit cuti ${c.guru_cuti_nama || c.id}`}
                            />
                            <ConfirmDeleteButton
                              confirmKey={`cuti-${c.id}`}
                              activeKey={confirmDeleteKey}
                              setActiveKey={setConfirmDeleteKey}
                              onConfirm={() => handleDeleteCuti(c.id)}
                              ariaLabel={`Hapus cuti ${c.guru_cuti_nama || c.id}`}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: LIBUR */}
      {tab === 'libur' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600">
            Aturan kalender: <strong>Setiap hari Jumat adalah libur tetap</strong> dan tidak menghasilkan baris jadwal, kecuali Admin menambahkan entri bertipe <strong>Buka Khusus</strong> pada tanggal Jumat tersebut.
          </div>

          <div id="master-form-libur" className="rounded-2xl border border-slate-200 bg-white p-4 space-y-4 scroll-mt-20">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <p className="text-xs text-slate-500">
                Tambah hari libur nasional/sekolah atau pengecualian masuk di hari Jumat secara satuan maupun Paste TSV.
              </p>
              <ModeToggle
                mode={liburInputMode}
                onChange={(next) => {
                  setLiburInputMode(next);
                  if (next === 'tsv') setEditingLiburId(null);
                }}
              />
            </div>

            {editingLiburId !== null && liburInputMode === 'single' && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-900">
                <span>Sedang mengedit entri kalender terpilih.</span>
                <button
                  type="button"
                  onClick={() => setEditingLiburId(null)}
                  className="rounded-lg border border-teal-300 bg-white px-2.5 py-1 text-xs font-medium text-teal-800 hover:bg-teal-100"
                >
                  Batal Edit
                </button>
              </div>
            )}

            {liburInputMode === 'single' ? (
              <form onSubmit={handleAddLibur} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                  <div className={editingLiburId !== null ? 'sm:col-span-3' : 'sm:col-span-2'}>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      {editingLiburId !== null ? 'Tanggal' : 'Tanggal Mulai'}
                    </label>
                    <input
                      type="date"
                      required
                      value={newLibur.tanggal}
                      onChange={(e) => setNewLibur({ ...newLibur, tanggal: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                    />
                  </div>
                  {editingLiburId === null && (
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Tanggal Akhir <span className="text-slate-400">(opsional)</span>
                      </label>
                      <input
                        type="date"
                        min={newLibur.tanggal}
                        value={newLibur.tanggal_akhir}
                        onChange={(e) =>
                          setNewLibur({ ...newLibur, tanggal_akhir: e.target.value })
                        }
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                      />
                    </div>
                  )}
                  <div className="sm:col-span-3">
                    <label className="block text-xs font-medium text-slate-600 mb-1">Tipe</label>
                    <select
                      value={newLibur.tipe}
                      onChange={(e) =>
                        setNewLibur({ ...newLibur, tipe: e.target.value as 'libur' | 'buka_khusus' })
                      }
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                    >
                      <option value="libur">Tandai Hari Libur</option>
                      <option value="buka_khusus">Buka Tanggal Khusus (Jumat Masuk)</option>
                    </select>
                  </div>
                  <div className={editingLiburId !== null ? 'sm:col-span-4' : 'sm:col-span-3'}>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Keterangan</label>
                    <input
                      type="text"
                      required
                      placeholder="Contoh: Libur Semester / Libur Nasional"
                      value={newLibur.keterangan}
                      onChange={(e) => setNewLibur({ ...newLibur, keterangan: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                    />
                  </div>
                  <div className="sm:col-span-2 flex gap-2">
                    {editingLiburId !== null && (
                      <button
                        type="button"
                        onClick={() => setEditingLiburId(null)}
                        className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
                      >
                        Batal
                      </button>
                    )}
                    <button
                      type="submit"
                      className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 min-h-[44px] whitespace-nowrap"
                    >
                      {editingLiburId !== null ? <Save className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                      {editingLiburId !== null ? 'Perbarui' : 'Simpan'}
                    </button>
                  </div>
                </div>
                {editingLiburId === null &&
                  newLibur.tanggal_akhir &&
                  newLibur.tanggal_akhir >= newLibur.tanggal && (() => {
                    const rangeDates = enumerateDateRange(newLibur.tanggal, newLibur.tanggal_akhir);
                    const nonFridayCount = rangeDates.filter((d) => {
                      const [y, m, day] = d.split('-').map(Number);
                      return new Date(Date.UTC(y, m - 1, day)).getUTCDay() !== 5;
                    }).length;
                    return (
                      <p className="text-[11px] text-teal-800 bg-teal-50 border border-teal-200 rounded-xl px-3 py-1.5">
                        Rentang dipilih: <strong>{rangeDates.length} hari kalender</strong> (
                        {formatShortDateIndo(newLibur.tanggal)} s.d.{' '}
                        {formatShortDateIndo(newLibur.tanggal_akhir)} · {nonFridayCount} hari non-Jumat).
                      </p>
                    );
                  })()}
              </form>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                  <div className="sm:col-span-4">
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Tipe Default (jika hanya 2 kolom: tanggal &amp; keterangan)
                    </label>
                    <select
                      value={liburTsvDefaultTipe}
                      onChange={(e) =>
                        setLiburTsvDefaultTipe(e.target.value as 'libur' | 'buka_khusus')
                      }
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                    >
                      <option value="libur">Libur</option>
                      <option value="buka_khusus">Buka Khusus</option>
                    </select>
                  </div>
                  <div className="sm:col-span-8 text-xs text-slate-600">
                    Urutan kolom: <code>tanggal</code> (<code>YYYY-MM-DD</code> / <code>DD/MM/YYYY</code>), opsional{' '}
                    <code>tipe</code> (<code>libur</code> / <code>buka_khusus</code>), dan <code>keterangan</code>.
                  </div>
                </div>
                <textarea
                  rows={6}
                  value={liburTsvText}
                  onChange={(e) => setLiburTsvText(e.target.value)}
                  placeholder={`tanggal\ttipe\tketerangan\n${todayDate}\tlibur\tLibur Hari Raya\n2026-08-21\tbuka_khusus\tJumat Masuk Pengganti`}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-xs font-mono text-slate-800 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
                />
                {liburTsvText.trim().length > 0 && (
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-slate-700 tabular-nums">
                        Valid: <strong className="text-emerald-700">{parsedLiburTsv.validRows.length}</strong> tanggal
                        {parsedLiburTsv.errors.length > 0 && (
                          <>
                            {' · '}Bermasalah:{' '}
                            <strong className="text-rose-700">{parsedLiburTsv.errors.length}</strong> baris
                          </>
                        )}
                      </span>
                      <button
                        type="button"
                        disabled={savingLiburTsv || parsedLiburTsv.validRows.length === 0}
                        onClick={handleSaveLiburTsv}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 min-h-[44px] whitespace-nowrap"
                      >
                        <Save className="w-4 h-4" />
                        {savingLiburTsv ? 'Menyimpan...' : `Simpan ${parsedLiburTsv.validRows.length} Kalender`}
                      </button>
                    </div>
                    {parsedLiburTsv.errors.length > 0 && (
                      <ul className="list-disc pl-5 text-rose-700 space-y-0.5">
                        {parsedLiburTsv.errors.slice(0, 6).map((err, idx) => (
                          <li key={idx}>{err}</li>
                        ))}
                      </ul>
                    )}
                    {parsedLiburTsv.validRows.length > 0 && (
                      <div className="max-h-72 overflow-auto rounded-lg border border-slate-200 bg-white">
                        <table className="w-full text-left border-collapse text-[11px]">
                          <thead className="sticky top-0 z-10 bg-slate-50 shadow-[0_1px_0_0_rgba(226,232,240,1)]">
                            <tr className="text-slate-500">
                              <th className="py-1.5 px-2.5 w-8">#</th>
                              <th className="py-1.5 px-2.5">Tanggal</th>
                              <th className="py-1.5 px-2.5">Tipe</th>
                              <th className="py-1.5 px-2.5">Keterangan</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/60">
                            {parsedLiburTsv.validRows.map((r, idx) => (
                              <tr key={idx}>
                                <td className="py-1 px-2.5 font-mono text-slate-400 tabular-nums">{idx + 1}</td>
                                <td className="py-1 px-2.5 font-mono tabular-nums">{r.tanggal}</td>
                                <td className="py-1 px-2.5">{r.tipe}</td>
                                <td className="py-1 px-2.5">{r.keterangan}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <SearchBar
            value={liburSearch}
            onChange={setLiburSearch}
            placeholder="Cari tanggal, tipe, atau keterangan..."
            count={filteredLiburs.length}
            total={liburs.length}
          />

          {/* Mobile cards */}
          <div className="md:hidden space-y-2.5">
            {filteredLiburs.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white px-4 py-6 text-center text-xs text-slate-500">
                {liburs.length === 0
                  ? 'Belum ada pengecualian kalender khusus.'
                  : 'Tidak ada entri kalender yang cocok dengan pencarian.'}
              </div>
            ) : (
              filteredLiburs.map((l) => (
                <div
                  key={l.id}
                  className={`rounded-2xl border bg-white p-3.5 flex items-start justify-between gap-2 ${
                    editingLiburId === l.id ? 'border-teal-400 ring-1 ring-teal-200' : 'border-slate-200'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-xs font-bold text-slate-900 tabular-nums">
                        {l.tanggal}
                      </span>
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                          l.tipe === 'libur'
                            ? 'border-rose-200 bg-rose-50 text-rose-800'
                            : 'border-teal-200 bg-teal-50 text-teal-800'
                        }`}
                      >
                        {l.tipe === 'libur' ? 'Libur' : 'Buka Khusus'}
                      </span>
                    </div>
                    <p className="mt-1 text-sm text-slate-700">{l.keterangan}</p>
                  </div>
                  <div className="inline-flex items-center gap-0.5 shrink-0">
                    <EditRowButton
                      onClick={() => startEditLibur(l)}
                      active={editingLiburId === l.id}
                      ariaLabel={`Edit kalender ${l.tanggal}`}
                    />
                    <ConfirmDeleteButton
                      confirmKey={`libur-${l.id}`}
                      activeKey={confirmDeleteKey}
                      setActiveKey={setConfirmDeleteKey}
                      onConfirm={() => handleDeleteLibur(l.id)}
                      ariaLabel={`Hapus kalender ${l.tanggal}`}
                    />
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Desktop table */}
          <div className="hidden md:block rounded-2xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] sm:text-xs font-semibold text-slate-600">
                  <th className="py-2.5 px-3">Tanggal</th>
                  <th className="py-2.5 px-3">Tipe</th>
                  <th className="py-2.5 px-3">Keterangan</th>
                  <th className="py-2.5 px-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredLiburs.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-slate-500 text-xs">
                      {liburs.length === 0
                        ? 'Belum ada pengecualian kalender khusus.'
                        : 'Tidak ada entri kalender yang cocok dengan pencarian.'}
                    </td>
                  </tr>
                ) : (
                  filteredLiburs.map((l) => (
                    <tr
                      key={l.id}
                      className={editingLiburId === l.id ? 'bg-teal-50/50' : undefined}
                    >
                      <td className="py-2 px-3 font-mono tabular-nums">{l.tanggal}</td>
                      <td className="py-2 px-3">
                        <span
                          className={`rounded-md border px-2 py-0.5 text-xs font-medium ${
                            l.tipe === 'libur'
                              ? 'border-rose-200 bg-rose-50 text-rose-800'
                              : 'border-teal-200 bg-teal-50 text-teal-800'
                          }`}
                        >
                          {l.tipe === 'libur' ? 'Libur' : 'Buka Khusus'}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-slate-700">{l.keterangan}</td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-0.5">
                          <EditRowButton
                            onClick={() => startEditLibur(l)}
                            active={editingLiburId === l.id}
                            ariaLabel={`Edit kalender ${l.tanggal}`}
                          />
                          <ConfirmDeleteButton
                            confirmKey={`libur-${l.id}`}
                            activeKey={confirmDeleteKey}
                            setActiveKey={setConfirmDeleteKey}
                            onConfirm={() => handleDeleteLibur(l.id)}
                            ariaLabel={`Hapus kalender ${l.tanggal}`}
                          />
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB: AKUN & WAHA */}
      {tab === 'akun' && (
        <div className="space-y-6">
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Akun Petugas &amp; Admin (Supabase Auth)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Pembuatan akun, reset kata sandi, dan hapus permanen dijalankan aman lewat Supabase Edge Function <code>admin-users</code>.
                </p>
              </div>
              <ModeToggle mode={akunInputMode} onChange={setAkunInputMode} />
            </div>

            {akunInputMode === 'single' ? (
              <form
                onSubmit={handleAddUser}
                className="rounded-2xl border border-slate-200 bg-white p-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
              >
                <div className="sm:col-span-3">
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Username (atau Email)
                  </label>
                  <input
                    type="text"
                    required
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={newUser.email}
                    onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
                    placeholder="piket01 atau g01"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Nama</label>
                  <input
                    type="text"
                    required
                    value={newUser.nama}
                    onChange={(e) => setNewUser({ ...newUser, nama: e.target.value })}
                    placeholder="Nama Petugas"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Peran</label>
                  <select
                    value={newUser.peran}
                    onChange={(e) =>
                      setNewUser({ ...newUser, peran: e.target.value as 'admin' | 'petugas' })
                    }
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                  >
                    <option value="petugas">Petugas Piket</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Tautkan ke Guru (Piket)
                  </label>
                  <select
                    disabled={newUser.peran === 'admin'}
                    value={newUser.guru_id}
                    onChange={(e) => setNewUser({ ...newUser, guru_id: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px] disabled:opacity-40"
                  >
                    {gurus
                      .filter((g) => g.aktif)
                      .map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.kode} — {g.nama}
                        </option>
                      ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Kata Sandi</label>
                  <div className="relative">
                    <input
                      type={showNewUserPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={newUser.password}
                      onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                      placeholder="Min. 6 karakter"
                      className="w-full rounded-xl border border-slate-300 pl-3 pr-10 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewUserPassword((v) => !v)}
                      aria-label={showNewUserPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                      title={showNewUserPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                      className="absolute right-1 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    >
                      {showNewUserPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
                <div className="sm:col-span-12 flex justify-end">
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-5 py-2 text-sm font-medium text-white hover:bg-teal-800 min-h-[44px] whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4" />
                    Buat Akun
                  </button>
                </div>
              </form>
            ) : (
              <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
                <p className="text-xs text-slate-600">
                  Urutan kolom (dipisah Tab): <code>username</code> (atau email lama), <code>nama</code>, <code>peran</code> (
                  <code>petugas</code>/<code>admin</code>), <code>guru</code> (kode/nama, kosongkan untuk admin), dan{' '}
                  <code>password</code> (min. 6 karakter).
                </p>
                <textarea
                  rows={6}
                  value={akunTsvText}
                  onChange={(e) => setAkunTsvText(e.target.value)}
                  placeholder={'username\tnama\tperan\tguru\tpassword\ng01\tAhmad Fauzi\tpetugas\tG01\tSandiAman123'}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-xs font-mono text-slate-800 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
                />
                {akunTsvText.trim().length > 0 && (
                  <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-slate-700 tabular-nums">
                        Valid: <strong className="text-emerald-700">{parsedAkunTsv.validRows.length}</strong> akun
                        {parsedAkunTsv.errors.length > 0 && (
                          <>
                            {' · '}Bermasalah:{' '}
                            <strong className="text-rose-700">{parsedAkunTsv.errors.length}</strong> baris
                          </>
                        )}
                      </span>
                      <button
                        type="button"
                        disabled={savingAkunTsv || parsedAkunTsv.validRows.length === 0}
                        onClick={handleSaveAkunTsv}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 min-h-[44px] whitespace-nowrap"
                      >
                        <Plus className="w-4 h-4" />
                        {savingAkunTsv ? 'Membuat...' : `Buat ${parsedAkunTsv.validRows.length} Akun`}
                      </button>
                    </div>
                    {parsedAkunTsv.errors.length > 0 && (
                      <ul className="list-disc pl-5 text-rose-700 space-y-0.5">
                        {parsedAkunTsv.errors.slice(0, 6).map((err, idx) => (
                          <li key={idx}>{err}</li>
                        ))}
                      </ul>
                    )}
                    {parsedAkunTsv.validRows.length > 0 && (
                      <div className="max-h-72 overflow-auto rounded-lg border border-slate-200 bg-white">
                        <table className="w-full text-left border-collapse text-[11px]">
                          <thead className="sticky top-0 z-10 bg-slate-50 shadow-[0_1px_0_0_rgba(226,232,240,1)]">
                            <tr className="text-slate-500">
                              <th className="py-1.5 px-2.5 w-8">#</th>
                              <th className="py-1.5 px-2.5">Username</th>
                              <th className="py-1.5 px-2.5">Nama</th>
                              <th className="py-1.5 px-2.5">Peran</th>
                              <th className="py-1.5 px-2.5">Guru Tertaut</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/60">
                            {parsedAkunTsv.validRows.map((r, idx) => (
                              <tr key={idx}>
                                <td className="py-1 px-2.5 font-mono text-slate-400 tabular-nums">{idx + 1}</td>
                                <td className="py-1 px-2.5 font-mono">{r.email}</td>
                                <td className="py-1 px-2.5">{r.nama}</td>
                                <td className="py-1 px-2.5 capitalize">{r.peran}</td>
                                <td className="py-1 px-2.5">{r.guru_label}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <SearchBar
              value={akunSearch}
              onChange={setAkunSearch}
              placeholder="Cari nama, username, peran, atau guru..."
              count={filteredUsers.length}
              total={users.length}
            />

            {/* Mobile cards */}
            <div className="md:hidden space-y-2.5">
              {filteredUsers.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-white px-4 py-6 text-center text-xs text-slate-500">
                  {users.length === 0
                    ? 'Belum ada akun terdaftar.'
                    : 'Tidak ada akun yang cocok dengan pencarian.'}
                </div>
              ) : (
                filteredUsers.map((u) => (
                  <div
                    key={u.pengguna_id}
                    className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 truncate">{u.nama}</p>
                        <p className="font-mono text-xs text-slate-600 break-all">
                          {formatAccountIdentifier(u.email)}
                        </p>
                      </div>
                      <div className="inline-flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => openResetPasswordModal(u)}
                          title={`Reset sandi ${u.nama}`}
                          aria-label={`Reset sandi ${u.nama}`}
                          className="p-2 text-slate-400 hover:text-teal-700 hover:bg-teal-50 rounded-lg min-h-[36px] min-w-[36px] inline-flex items-center justify-center"
                        >
                          <KeyRound className="w-4 h-4" />
                        </button>
                        <ConfirmDeleteButton
                          confirmKey={`user-${u.pengguna_id}`}
                          activeKey={confirmDeleteKey}
                          setActiveKey={setConfirmDeleteKey}
                          onConfirm={() => handleDeleteUser(u)}
                          disabled={u.pengguna_id === user.id}
                          ariaLabel={`Hapus akun ${u.nama}`}
                        />
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 font-medium text-slate-700 capitalize">
                          {u.peran}
                        </span>
                        <span className="text-slate-600">{u.guru_nama || 'Tanpa tautan guru'}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleToggleUser(u)}
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                          u.aktif
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            : 'border-slate-200 bg-slate-100 text-slate-600'
                        }`}
                      >
                        {u.aktif ? 'Aktif' : 'Nonaktif'}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Desktop table */}
            <div className="hidden md:block rounded-2xl border border-slate-200 bg-white overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Nama</th>
                    <th className="py-2.5 px-3">Username</th>
                    <th className="py-2.5 px-3">Peran</th>
                    <th className="py-2.5 px-3">Guru Tertaut</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-xs text-slate-500">
                        {users.length === 0
                          ? 'Belum ada akun terdaftar.'
                          : 'Tidak ada akun yang cocok dengan pencarian.'}
                      </td>
                    </tr>
                  ) : (
                    filteredUsers.map((u) => (
                      <tr key={u.pengguna_id}>
                        <td className="py-2 px-3 font-medium text-slate-900">{u.nama}</td>
                        <td className="py-2 px-3 font-mono text-xs text-slate-600">
                          {formatAccountIdentifier(u.email)}
                        </td>
                        <td className="py-2 px-3 capitalize">{u.peran}</td>
                        <td className="py-2 px-3 text-slate-700">{u.guru_nama || '—'}</td>
                        <td className="py-2 px-3">
                          <button
                            type="button"
                            onClick={() => handleToggleUser(u)}
                            className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                              u.aktif
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                : 'border-slate-200 bg-slate-100 text-slate-600'
                            }`}
                          >
                            {u.aktif ? 'Aktif' : 'Nonaktif'}
                          </button>
                        </td>
                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() => openResetPasswordModal(u)}
                              title={`Reset sandi ${u.nama}`}
                              aria-label={`Reset sandi ${u.nama}`}
                              className="p-2 text-slate-400 hover:text-teal-700 hover:bg-teal-50 rounded-lg min-h-[36px] min-w-[36px] inline-flex items-center justify-center"
                            >
                              <KeyRound className="w-4 h-4" />
                            </button>
                            <ConfirmDeleteButton
                              confirmKey={`user-${u.pengguna_id}`}
                              activeKey={confirmDeleteKey}
                              setActiveKey={setConfirmDeleteKey}
                              onConfirm={() => handleDeleteUser(u)}
                              disabled={u.pengguna_id === user.id}
                              ariaLabel={`Hapus akun ${u.nama}`}
                            />
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB: WHATSAPP / WAHA */}
      {tab === 'wa' && (
        <div className="space-y-4">
          <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Pengaturan Grup WhatsApp (WAHA)
                </h2>
                <p className="text-xs text-slate-500">
                  Pemanggilan WAHA dijalankan lewat Supabase Edge Function{' '}
                  <code>{waha.edge_function_name}</code>. Kunci API WAHA disimpan sebagai Secret di Supabase Edge Function.
                </p>
              </div>
              <ModeToggle mode={wahaInputMode} onChange={setWahaInputMode} />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Nama Sesi WAHA
              </label>
              <input
                type="text"
                value={waha.session_name}
                onChange={(e) => setWaha({ ...waha, session_name: e.target.value })}
                onBlur={() => handleSaveWaha(waha)}
                className="w-full sm:w-72 rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
              />
            </div>

            {wahaInputMode === 'single' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Tambah Nama Grup
                  </label>
                  <input
                    type="text"
                    placeholder="Grup Guru SMP"
                    value={newGroup.name}
                    onChange={(e) => setNewGroup({ ...newGroup, name: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                  />
                </div>
                <div className="flex flex-col sm:flex-row gap-2 sm:items-end">
                  <div className="flex-1 min-w-0">
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      Chat ID WAHA
                    </label>
                    <input
                      type="text"
                      placeholder="120363...@g.us"
                      value={newGroup.chatId}
                      onChange={(e) => setNewGroup({ ...newGroup, chatId: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono min-h-[44px]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (!newGroup.name || !newGroup.chatId) return;
                      const updated: WahaSettings = {
                        ...waha,
                        groups: [
                          ...waha.groups,
                          {
                            id: `grp-${Date.now()}`,
                            name: newGroup.name.trim(),
                            chatId: newGroup.chatId.trim(),
                          },
                        ],
                      };
                      setNewGroup({ name: '', chatId: '' });
                      handleSaveWaha(updated);
                    }}
                    className="w-full sm:w-auto rounded-xl bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 min-h-[44px] whitespace-nowrap shrink-0"
                  >
                    Tambah
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-slate-600">
                  Urutan kolom (dipisah Tab): <code>nama_grup</code>, <code>chat_id</code> (mis.{' '}
                  <code>120363...@g.us</code>).
                </p>
                <textarea
                  rows={4}
                  value={wahaTsvText}
                  onChange={(e) => setWahaTsvText(e.target.value)}
                  placeholder={'nama\tchat_id\nGrup Guru SMP\t1203630011223344@g.us\nPimpinan Sekolah\t1203630099887766@g.us'}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-xs font-mono text-slate-800 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none"
                />
                {wahaTsvText.trim().length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs">
                    <span className="text-slate-700 tabular-nums">
                      Valid: <strong className="text-emerald-700">{parsedWahaTsv.validRows.length}</strong> grup
                      {parsedWahaTsv.errors.length > 0 && (
                        <>
                          {' · '}Bermasalah:{' '}
                          <strong className="text-rose-700">{parsedWahaTsv.errors.length}</strong> baris
                        </>
                      )}
                    </span>
                    <button
                      type="button"
                      disabled={parsedWahaTsv.validRows.length === 0}
                      onClick={handleSaveWahaTsv}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 min-h-[44px] whitespace-nowrap"
                    >
                      <Save className="w-4 h-4" />
                      Simpan {parsedWahaTsv.validRows.length} Grup
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
              {waha.groups.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-slate-500">
                  Belum ada grup WhatsApp yang ditambahkan.
                </div>
              ) : (
                waha.groups.map((g) => (
                  <div
                    key={g.id}
                    className="flex items-start sm:items-center justify-between gap-2 px-3.5 py-2.5 text-sm"
                  >
                    <div className="min-w-0 flex flex-col sm:flex-row sm:items-center sm:gap-2">
                      <span className="font-medium text-slate-900">{g.name}</span>
                      <span className="font-mono text-xs text-slate-500 break-all">{g.chatId}</span>
                    </div>
                    <ConfirmDeleteButton
                      confirmKey={`waha-${g.id}`}
                      activeKey={confirmDeleteKey}
                      setActiveKey={setConfirmDeleteKey}
                      onConfirm={() =>
                        handleSaveWaha({
                          ...waha,
                          groups: waha.groups.filter((x) => x.id !== g.id),
                        })
                      }
                      ariaLabel={`Hapus grup WAHA ${g.name}`}
                    />
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB: PROFIL SEKOLAH */}
      {tab === 'profil' && (
        <div className="space-y-4">
          <form
            onSubmit={handleSaveSchoolProfile}
            className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4 sm:space-y-5"
          >
            <div>
              <h2 className="text-sm sm:text-base font-semibold text-slate-900">
                Identitas &amp; Profil Sekolah
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Nama sekolah, logo, dan profil lainnya akan tampil otomatis di bilah navigasi (Navbar) dan header Berita Acara (termasuk saat unduh JPEG atau kirim ke WhatsApp).
              </p>
            </div>

            {/* Logo Sekolah Upload & URL */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center gap-3.5 sm:gap-4">
              <div className="h-16 w-16 sm:h-20 sm:w-20 rounded-xl border border-slate-200 bg-white p-2 flex items-center justify-center shrink-0">
                {profileForm.logo_url && !profileLogoErr ? (
                  <img
                    src={profileForm.logo_url}
                    alt={profileForm.nama_sekolah || 'Preview Logo'}
                    referrerPolicy="no-referrer"
                    onError={() => setProfileLogoErr(true)}
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <Building2 className="w-7 h-7 sm:w-8 sm:h-8 text-slate-300" />
                )}
              </div>

              <div className="flex-1 space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3 sm:px-3.5 py-2 text-[11px] sm:text-xs font-medium text-white hover:bg-teal-800 cursor-pointer min-h-[38px] sm:min-h-[40px] whitespace-nowrap">
                    <ImagePlus className="w-4 h-4" />
                    Unggah Logo Sekolah
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      onChange={handleLogoFileChange}
                      className="sr-only"
                    />
                  </label>
                  {profileForm.logo_url && (
                    <button
                      type="button"
                      onClick={() => {
                        setProfileForm((prev) => ({ ...prev, logo_url: '' }));
                        setProfileLogoErr(false);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-[11px] sm:text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[38px] sm:min-h-[40px]"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Hapus Logo
                    </button>
                  )}
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Atau masukkan URL Logo langsung (opsional — unggah file lebih disarankan agar ekspor gambar bebas CORS)
                  </label>
                  <input
                    type="text"
                    value={profileForm.logo_url}
                    onChange={(e) => {
                      setProfileForm({ ...profileForm, logo_url: e.target.value });
                      setProfileLogoErr(false);
                    }}
                    placeholder="https://.../logo-sekolah.png atau hasil unggah otomatis"
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-800 min-h-[40px]"
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
              <div className="sm:col-span-6">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Nama Sekolah / Madrasah
                </label>
                <input
                  type="text"
                  value={profileForm.nama_sekolah}
                  onChange={(e) => setProfileForm({ ...profileForm, nama_sekolah: e.target.value })}
                  placeholder="Contoh: SMP Islam Terpadu Al-Falah"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                />
              </div>
              <div className="sm:col-span-6">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Yayasan / Instansi Induk (Opsional)
                </label>
                <input
                  type="text"
                  value={profileForm.yayasan}
                  onChange={(e) => setProfileForm({ ...profileForm, yayasan: e.target.value })}
                  placeholder="Contoh: Yayasan Pendidikan Islam Al-Falah"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  NPSN (Opsional)
                </label>
                <input
                  type="text"
                  value={profileForm.npsn}
                  onChange={(e) => setProfileForm({ ...profileForm, npsn: e.target.value })}
                  placeholder="2010..."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums min-h-[44px]"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Kota / Tempat TTD (Opsional)
                </label>
                <input
                  type="text"
                  value={profileForm.kota}
                  onChange={(e) => setProfileForm({ ...profileForm, kota: e.target.value })}
                  placeholder="Contoh: Kraksaan"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Tahun Ajaran / Semester (Opsional)
                </label>
                <input
                  type="text"
                  value={profileForm.tahun_ajaran}
                  onChange={(e) => setProfileForm({ ...profileForm, tahun_ajaran: e.target.value })}
                  placeholder="TA 2026/2027"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                />
              </div>
              <div className="sm:col-span-3">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Nama Kepala Sekolah (Opsional)
                </label>
                <input
                  type="text"
                  value={profileForm.kepala_sekolah}
                  onChange={(e) => setProfileForm({ ...profileForm, kepala_sekolah: e.target.value })}
                  placeholder="Nama & Gelar"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                />
              </div>

              <div className="sm:col-span-12">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Alamat Lengkap Sekolah (Opsional)
                </label>
                <input
                  type="text"
                  value={profileForm.alamat}
                  onChange={(e) => setProfileForm({ ...profileForm, alamat: e.target.value })}
                  placeholder="Jl. Pendidikan No. 10, Kec. ..., Kota ..."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                />
              </div>

              <div className="sm:col-span-4">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Telepon (Opsional)
                </label>
                <input
                  type="text"
                  value={profileForm.telepon}
                  onChange={(e) => setProfileForm({ ...profileForm, telepon: e.target.value })}
                  placeholder="(021) 555-0192"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                />
              </div>
              <div className="sm:col-span-4">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Email Sekolah (Opsional)
                </label>
                <input
                  type="email"
                  value={profileForm.email}
                  onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })}
                  placeholder="info@sekolah.sch.id"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                />
              </div>
              <div className="sm:col-span-4">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Website (Opsional)
                </label>
                <input
                  type="text"
                  value={profileForm.website}
                  onChange={(e) => setProfileForm({ ...profileForm, website: e.target.value })}
                  placeholder="www.sekolah.sch.id"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs sm:text-sm min-h-[40px] sm:min-h-[44px]"
                />
              </div>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={savingProfile}
                className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 min-h-[44px] whitespace-nowrap"
              >
                <Save className="w-4 h-4" />
                {savingProfile ? 'Menyimpan...' : 'Simpan Profil Sekolah'}
              </button>
            </div>
          </form>

          {/* Pratinjau Header Berita Acara (Dark Teal) */}
          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
              Pratinjau Header Berita Acara (Dark Teal)
            </div>
            <div className="bg-teal-900 px-4 sm:px-6 py-4 sm:py-5 text-white">
              {(profileForm.nama_sekolah.trim() ||
                profileForm.yayasan.trim() ||
                profileForm.logo_url.trim() ||
                profileForm.alamat.trim() ||
                profileForm.npsn.trim() ||
                profileForm.telepon.trim() ||
                profileForm.email.trim() ||
                profileForm.website.trim()) && (
                <div className="mb-3.5 sm:mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-teal-800/80 pb-3.5 sm:pb-4">
                  <div className="flex items-center gap-3 min-w-0">
                    {profileForm.logo_url && !profileLogoErr && (
                      <div className="flex h-10 w-10 sm:h-12 sm:w-12 shrink-0 items-center justify-center rounded-xl border border-teal-700/60 bg-white p-1.5">
                        <img
                          src={profileForm.logo_url}
                          alt={profileForm.nama_sekolah || 'Logo Sekolah'}
                          className="h-full w-full object-contain"
                        />
                      </div>
                    )}
                    <div className="min-w-0">
                      {profileForm.yayasan.trim() && (
                        <p className="text-[10px] sm:text-[11px] font-medium text-teal-200">
                          {profileForm.yayasan.trim()}
                        </p>
                      )}
                      <p className="text-base sm:text-lg font-bold text-white leading-snug">
                        {profileForm.nama_sekolah.trim() || 'Laporan KBM'}
                      </p>
                      {[
                        profileForm.npsn.trim() ? `NPSN ${profileForm.npsn.trim()}` : '',
                        profileForm.alamat.trim(),
                        profileForm.telepon.trim() ? `Telp. ${profileForm.telepon.trim()}` : '',
                        profileForm.email.trim(),
                        profileForm.website.trim(),
                      ]
                        .filter(Boolean)
                        .join(' · ') && (
                        <p className="mt-0.5 text-[11px] sm:text-xs text-teal-100/85">
                          {[
                            profileForm.npsn.trim() ? `NPSN ${profileForm.npsn.trim()}` : '',
                            profileForm.alamat.trim(),
                            profileForm.telepon.trim() ? `Telp. ${profileForm.telepon.trim()}` : '',
                            profileForm.email.trim(),
                            profileForm.website.trim(),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      )}
                    </div>
                  </div>
                  {profileForm.tahun_ajaran.trim() && (
                    <span className="text-[11px] sm:text-xs font-medium text-teal-200 whitespace-nowrap shrink-0">
                      {profileForm.tahun_ajaran.trim()}
                    </span>
                  )}
                </div>
              )}

              <div className="flex items-end justify-between gap-4">
                <div>
                  <p className="text-[11px] sm:text-xs font-medium tracking-wide text-teal-200">
                    Laporan KBM · Berita Acara Harian
                  </p>
                  <p className="mt-1 text-base sm:text-xl font-bold text-white">Pratinjau Tanggal Hari Ini</p>
                </div>
                <div className="text-right">
                  <div className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-white">98,5%</div>
                  <div className="text-[11px] sm:text-xs text-teal-200">Contoh Persentase Kehadiran</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Modal Reset Kata Sandi (Admin) */}
      {resetPwdTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700 border border-teal-200">
                  <KeyRound className="w-4 h-4 sm:w-5 sm:h-5" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-900">Reset Kata Sandi</h2>
                  <p className="text-xs text-slate-500 truncate">
                    {resetPwdTarget.nama} ·{' '}
                    <span className="font-mono">{formatAccountIdentifier(resetPwdTarget.email)}</span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setResetPwdTarget(null)}
                aria-label="Tutup dialog reset sandi"
                className="p-2 text-slate-400 hover:text-slate-700 rounded-lg min-h-[40px] min-w-[40px] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmResetPassword} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Kata Sandi Baru / Sementara
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    required
                    minLength={6}
                    value={resetPwdValue}
                    onChange={(e) => setResetPwdValue(e.target.value)}
                    placeholder="Minimal 6 karakter"
                    className="flex-1 min-w-0 rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-mono text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setResetPwdValue(generateTemporaryPassword(10));
                      setResetPwdCopied(false);
                    }}
                    title="Buat sandi acak"
                    aria-label="Buat sandi acak"
                    className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white p-2.5 text-slate-600 hover:bg-slate-50 min-h-[44px] min-w-[44px] shrink-0"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyResetPassword}
                    title="Salin kata sandi"
                    aria-label="Salin kata sandi"
                    className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white p-2.5 text-slate-600 hover:bg-slate-50 min-h-[44px] min-w-[44px] shrink-0"
                  >
                    {resetPwdCopied ? (
                      <Check className="w-4 h-4 text-emerald-600" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                  </button>
                </div>
                <p className="mt-1.5 text-[11px] text-slate-500">
                  Salin sandi sementara ini untuk diberikan ke pengguna. Setelah masuk, pengguna dapat menggantinya sendiri lewat ikon kunci di bilah atas.
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setResetPwdTarget(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={resetPwdSaving || resetPwdValue.length < 6}
                  className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-50 min-h-[44px]"
                >
                  <KeyRound className="w-4 h-4" />
                  {resetPwdSaving ? 'Menyimpan...' : 'Reset Sandi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
