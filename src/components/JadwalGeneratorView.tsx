import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Ban,
  CheckCircle2,
  ClipboardPaste,
  Download,
  Plus,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  generateJadwalDraft,
  loadSavedBlockedSlots,
  loadSavedMappings,
  saveBlockedSlots,
  saveMappings,
  type BlockPref,
  type DraftSlot,
  type GenerateDraftResult,
  type LoadMappingItem,
} from '../lib/jadwalGenerator.ts';
import {
  indexToAlphaCode,
  resolveGuruColors,
  SCHOOL_DAYS,
} from '../lib/jadwalMatrixUtils.ts';
import {
  fetchAdminAllJadwal,
  upsertAdminJadwalBatch,
} from '../lib/kbmSupabaseService.ts';
import {
  HARI_NAMES,
  type AuthUser,
  type Guru,
  type Kelas,
  type SlotP2atqRow,
} from '../types/kbm.ts';
import { useToast } from './ToastProvider.tsx';

interface JadwalGeneratorViewProps {
  user: AuthUser;
  todayDate: string;
  guruList: Guru[];
  kelasList: Kelas[];
  slotP2atqList: SlotP2atqRow[];
  onSaved?: () => void;
}

function makeId(): string {
  return `m_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export const JadwalGeneratorView: React.FC<JadwalGeneratorViewProps> = ({
  user,
  todayDate,
  guruList,
  kelasList,
  slotP2atqList,
  onSaved,
}) => {
  const { toastSuccess, toastError, toastInfo } = useToast();

  const regulerClasses = useMemo(
    () =>
      kelasList
        .filter((k) => k.aktif && k.jenis === 'reguler')
        .sort((a, b) => a.nama.localeCompare(b.nama, 'id', { numeric: true })),
    [kelasList]
  );

  const p2atqClasses = useMemo(
    () => kelasList.filter((k) => k.aktif && k.jenis === 'P2ATQ'),
    [kelasList]
  );

  const guruAktif = useMemo(
    () =>
      guruList
        .filter((g) => g.aktif)
        .sort((a, b) => a.nama.localeCompare(b.nama, 'id')),
    [guruList]
  );

  const guruById = useMemo(() => new Map(guruList.map((g) => [g.id, g])), [guruList]);
  const kelasById = useMemo(() => new Map(kelasList.map((k) => [k.id, k])), [kelasList]);

  // Config
  const [activeDays, setActiveDays] = useState<number[]>([...SCHOOL_DAYS]);
  const [maxJam, setMaxJam] = useState<number>(8);
  const [lockP2atq, setLockP2atq] = useState(true);
  const [avoidSameDayRepeat, setAvoidSameDayRepeat] = useState(true);
  const [targetBerlaku, setTargetBerlaku] = useState(todayDate);

  // Mappings & blocked rules
  const [mappings, setMappings] = useState<LoadMappingItem[]>(() => loadSavedMappings());
  const [blockedSlotsByGuru, setBlockedSlotsByGuru] = useState<Record<number, string[]>>(() =>
    loadSavedBlockedSlots()
  );
  const [selectedBlockedGuruId, setSelectedBlockedGuruId] = useState<number>(0);
  const [showTsvImport, setShowTsvImport] = useState(false);
  const [tsvText, setTsvText] = useState('');

  // Draft result & swap state
  const [draft, setDraft] = useState<GenerateDraftResult | null>(null);
  const [draftSlots, setDraftSlots] = useState<DraftSlot[]>([]);
  const [seedCounter, setSeedCounter] = useState(1);
  const [swapKey, setSwapKey] = useState<string | null>(null);
  const [loadingFromActive, setLoadingFromActive] = useState(false);
  const [confirmSave, setConfirmSave] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);

  useEffect(() => {
    saveMappings(mappings);
  }, [mappings]);

  useEffect(() => {
    saveBlockedSlots(blockedSlotsByGuru);
  }, [blockedSlotsByGuru]);

  useEffect(() => {
    if (selectedBlockedGuruId === 0 && guruAktif.length > 0) {
      setSelectedBlockedGuruId(guruAktif[0].id);
    }
  }, [guruAktif, selectedBlockedGuruId]);

  // Locked P2ATQ slots for reguler classes
  const lockedClassSlots = useMemo(() => {
    const set = new Set<string>();
    if (!lockP2atq) return set;
    for (const k of regulerClasses) {
      for (const hari of activeDays) {
        const matching = slotP2atqList.filter(
          (sp) =>
            sp.kelas_id === k.id &&
            (sp.hari === hari || sp.hari === -1) &&
            sp.berlaku_mulai <= targetBerlaku
        );
        if (matching.length === 0) continue;
        const hasSpecific = matching.some((sp) => sp.hari === hari);
        const filtered = hasSpecific
          ? matching.filter((sp) => sp.hari === hari)
          : matching.filter((sp) => sp.hari === -1);
        const latest = filtered.reduce(
          (mx, sp) => (sp.berlaku_mulai > mx ? sp.berlaku_mulai : mx),
          ''
        );
        for (const sp of filtered.filter((r) => r.berlaku_mulai === latest)) {
          for (let j = sp.jam_awal; j <= sp.jam_akhir; j++) {
            set.add(`${hari}|${j}|${k.id}`);
          }
        }
      }
    }
    return set;
  }, [lockP2atq, regulerClasses, activeDays, slotP2atqList, targetBerlaku]);

  // Capacity check per class
  const classCapacityStats = useMemo(() => {
    const totalPerClass = new Map<number, number>();
    for (const m of mappings) {
      if (m.kelas_id > 0 && m.jp > 0) {
        totalPerClass.set(m.kelas_id, (totalPerClass.get(m.kelas_id) || 0) + Math.floor(m.jp));
      }
    }
    return regulerClasses.map((k) => {
      let locked = 0;
      for (const h of activeDays) {
        for (let j = 1; j <= maxJam; j++) {
          if (lockedClassSlots.has(`${h}|${j}|${k.id}`)) locked += 1;
        }
      }
      const available = activeDays.length * maxJam - locked;
      const requested = totalPerClass.get(k.id) || 0;
      return {
        kelas: k,
        locked,
        available,
        requested,
        overload: requested > available,
      };
    });
  }, [mappings, regulerClasses, activeDays, maxJam, lockedClassSlots]);

  const handleLoadFromActiveSchedule = async () => {
    setLoadingFromActive(true);
    try {
      const allRows = await fetchAdminAllJadwal();
      const map = new Map<string, LoadMappingItem>();
      // Resolve effective row per (kelas, hari, jam) for reguler classes
      for (const k of regulerClasses) {
        for (const h of activeDays) {
          for (let j = 1; j <= maxJam; j++) {
            const cands = allRows.filter(
              (r) =>
                r.kelas_id === k.id &&
                r.jam === j &&
                (r.hari === h || r.hari === -1) &&
                r.berlaku_mulai <= todayDate
            );
            if (cands.length === 0) continue;
            cands.sort((a, b) => {
              const as = a.hari === h ? 1 : 0;
              const bs = b.hari === h ? 1 : 0;
              if (as !== bs) return bs - as;
              if (a.berlaku_mulai !== b.berlaku_mulai) {
                return b.berlaku_mulai.localeCompare(a.berlaku_mulai);
              }
              return b.id - a.id;
            });
            const eff = cands[0];
            const key = `${eff.kelas_id}|${eff.mapel.trim().toLowerCase()}|${eff.guru_id}`;
            const cur = map.get(key);
            if (cur) {
              cur.jp += 1;
            } else {
              map.set(key, {
                id: makeId(),
                kelas_id: eff.kelas_id,
                mapel: eff.mapel.trim() || '-',
                guru_id: eff.guru_id,
                jp: 1,
                blockPref: 'auto',
              });
            }
          }
        }
      }
      const next = Array.from(map.values()).sort((a, b) => {
        const ka = kelasById.get(a.kelas_id)?.nama || '';
        const kb = kelasById.get(b.kelas_id)?.nama || '';
        if (ka !== kb) return ka.localeCompare(kb, 'id', { numeric: true });
        return a.mapel.localeCompare(b.mapel, 'id');
      });
      if (next.length === 0) {
        toastInfo('Belum ada jadwal reguler aktif untuk dimuat.');
      } else {
        setMappings(next);
        toastSuccess(`${next.length} baris pemetaan guru–mapel dimuat dari jadwal aktif.`);
      }
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Gagal memuat pemetaan dari jadwal aktif.');
    } finally {
      setLoadingFromActive(false);
    }
  };

  const handleImportTsv = () => {
    const lines = tsvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return;

    const added: LoadMappingItem[] = [];
    let skipped = 0;
    for (const line of lines) {
      const cols = line.split(/\t|;/).map((c) => c.trim());
      if (cols.length < 4) {
        skipped += 1;
        continue;
      }
      // skip header
      if (/^kelas$/i.test(cols[0])) continue;
      const kelas = regulerClasses.find(
        (k) => k.nama.toLowerCase() === cols[0].toLowerCase()
      );
      const mapel = cols[1];
      const guruNorm = cols[2].toLowerCase();
      const guru = guruAktif.find(
        (g) => g.kode.toLowerCase() === guruNorm || g.nama.toLowerCase() === guruNorm
      );
      const jp = Number(cols[3]);
      const prefRaw = (cols[4] || '').toLowerCase();
      const blockPref: BlockPref = prefRaw.includes('1')
        ? '1jp'
        : prefRaw.includes('2')
          ? '2jp'
          : 'auto';

      if (!kelas || !guru || !mapel || !Number.isFinite(jp) || jp <= 0) {
        skipped += 1;
        continue;
      }
      added.push({
        id: makeId(),
        kelas_id: kelas.id,
        mapel,
        guru_id: guru.id,
        jp: Math.floor(jp),
        blockPref,
      });
    }

    if (added.length > 0) {
      setMappings((prev) => [...prev, ...added]);
      setTsvText('');
      setShowTsvImport(false);
      toastSuccess(
        `${added.length} pemetaan ditambahkan${skipped > 0 ? ` (${skipped} baris dilewati)` : ''}.`
      );
    } else {
      toastError('Tidak ada baris valid. Pastikan nama Kelas, Guru (kode/nama), dan JP benar.');
    }
  };

  const handleGenerate = async (newSeed?: number) => {
    if (mappings.length === 0) {
      toastError('Tambahkan minimal 1 baris pemetaan Guru–Mapel–JP terlebih dahulu.');
      return;
    }
    if (activeDays.length === 0) {
      toastError('Pilih minimal 1 hari aktif.');
      return;
    }
    const seedVal = newSeed ?? seedCounter;
    setSeedCounter(seedVal + 1);

    // Also reserve P2ATQ group teachers so generator doesn't double-book them during P2ATQ hours!
    const preoccupiedGuruSlots = new Set<string>();
    if (p2atqClasses.length > 0 && lockP2atq) {
      try {
        const allRows = await fetchAdminAllJadwal();
        for (const pk of p2atqClasses) {
          for (const h of activeDays) {
            for (let j = 1; j <= maxJam; j++) {
              const cands = allRows.filter(
                (r) =>
                  r.kelas_id === pk.id &&
                  r.jam === j &&
                  (r.hari === h || r.hari === -1) &&
                  r.berlaku_mulai <= targetBerlaku
              );
              if (cands.length === 0) continue;
              cands.sort((a, b) => {
                const as = a.hari === h ? 1 : 0;
                const bs = b.hari === h ? 1 : 0;
                if (as !== bs) return bs - as;
                return b.berlaku_mulai.localeCompare(a.berlaku_mulai);
              });
              preoccupiedGuruSlots.add(`${h}|${j}|${cands[0].guru_id}`);
            }
          }
        }
      } catch {
        // Ignore if P2ATQ lookup fails, continue solving with lockedClassSlots
      }
    }

    const res = generateJadwalDraft({
      mappings,
      config: {
        activeDays,
        maxJam,
        lockP2atq,
        avoidSameDayRepeat,
        blockedSlotsByGuru,
      },
      lockedClassSlots,
      preoccupiedGuruSlots,
      seed: 1000 + seedVal * 37,
    });

    setDraft(res);
    setDraftSlots(res.placed);
    setSwapKey(null);
    setConfirmSave(false);

    if (res.unplaced.length === 0) {
      toastSuccess(`Draft selesai: seluruh ${res.totalPlacedJp} JP terpasang tanpa bentrok!`);
    } else {
      toastInfo(
        `${res.totalPlacedJp}/${res.totalRequestedJp} JP terpasang; ${res.unplaced.length} blok belum mendapat slot.`
      );
    }
  };

  // Draft grid helpers & live conflict detection
  const draftByKey = useMemo(() => {
    const m = new Map<string, DraftSlot>();
    for (const s of draftSlots) m.set(`${s.hari}|${s.jam}|${s.kelas_id}`, s);
    return m;
  }, [draftSlots]);

  const draftConflicts = useMemo(() => {
    const byGuruSlot = new Map<string, string[]>();
    for (const s of draftSlots) {
      const k = `${s.hari}|${s.jam}|${s.guru_id}`;
      const list = byGuruSlot.get(k) || [];
      list.push(kelasById.get(s.kelas_id)?.nama || `K#${s.kelas_id}`);
      byGuruSlot.set(k, list);
    }
    const c = new Set<string>();
    const details: string[] = [];
    for (const [k, names] of byGuruSlot.entries()) {
      if (names.length > 1) {
        c.add(k);
        const [h, j, gid] = k.split('|');
        details.push(
          `${HARI_NAMES[Number(h)]} Jam ${j}: ${guruById.get(Number(gid))?.nama || gid} (${names.join(' & ')})`
        );
      }
    }
    return { set: c, details };
  }, [draftSlots, kelasById, guruById]);

  const draftGuruCodes = useMemo(() => {
    const ids = Array.from(new Set(draftSlots.map((s) => s.guru_id))).sort((a, b) =>
      (guruById.get(a)?.nama || '').localeCompare(guruById.get(b)?.nama || '', 'id')
    );
    const map = new Map<number, { kg: string; bg: string; text: string }>();
    ids.forEach((gid, idx) => {
      const color = resolveGuruColors(guruById.get(gid), idx);
      map.set(gid, { kg: indexToAlphaCode(idx), bg: color.bg, text: color.text });
    });
    return map;
  }, [draftSlots, guruById]);

  const handleSwapDraftCell = (hari: number, jam: number, kelasId: number) => {
    const key = `${hari}|${jam}|${kelasId}`;
    if (lockedClassSlots.has(key)) {
      toastError('Slot P2ATQ terkunci, tidak bisa ditukar.');
      return;
    }
    if (!swapKey) {
      if (!draftByKey.has(key)) return;
      setSwapKey(key);
      return;
    }
    if (swapKey === key) {
      setSwapKey(null);
      return;
    }
    const slotA = draftByKey.get(swapKey);
    const slotB = draftByKey.get(key);
    if (!slotA) {
      setSwapKey(null);
      return;
    }
    setDraftSlots((prev) => {
      const rest = prev.filter(
        (s) =>
          `${s.hari}|${s.jam}|${s.kelas_id}` !== swapKey &&
          `${s.hari}|${s.jam}|${s.kelas_id}` !== key
      );
      rest.push({ ...slotA, hari, jam, kelas_id: kelasId });
      if (slotB) {
        rest.push({ ...slotB, hari: slotA.hari, jam: slotA.jam, kelas_id: slotA.kelas_id });
      }
      return rest;
    });
    setSwapKey(null);
  };

  const handleApplyDraftToDb = async () => {
    if (draftSlots.length === 0) return;
    if (!targetBerlaku) {
      toastError('Tentukan tanggal Berlaku Mulai terlebih dahulu.');
      return;
    }
    setSavingDraft(true);
    try {
      const items = draftSlots.map((s) => ({
        kelas_id: s.kelas_id,
        hari: s.hari,
        jam: s.jam,
        mapel: s.mapel,
        guru_id: s.guru_id,
        berlaku_mulai: targetBerlaku,
      }));
      const count = await upsertAdminJadwalBatch(user, items);
      toastSuccess(
        `${count} slot draft berhasil disimpan ke jadwal aktif (berlaku mulai ${targetBerlaku}).`
      );
      setConfirmSave(false);
      onSaved?.();
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Gagal menyimpan draft jadwal.');
    } finally {
      setSavingDraft(false);
    }
  };

  const toggleBlockedSlot = (guruId: number, hari: number, jam: number) => {
    if (!guruId) return;
    const key = `${hari}|${jam}`;
    setBlockedSlotsByGuru((prev) => {
      const cur = new Set(prev[guruId] || []);
      if (cur.has(key)) cur.delete(key);
      else cur.add(key);
      return { ...prev, [guruId]: Array.from(cur) };
    });
  };

  const selectedBlockedSet = useMemo(
    () => new Set(blockedSlotsByGuru[selectedBlockedGuruId] || []),
    [blockedSlotsByGuru, selectedBlockedGuruId]
  );

  return (
    <div className="space-y-4">
      {/* Step 1: Config */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">1. Pengaturan Hari, Jam &amp; Kunci P2ATQ</h3>
            <p className="text-[11px] text-slate-500">
              Generator otomatis menyusun jadwal reguler bebas bentrok sambil mengunci jam P2ATQ &amp; guru P2ATQ yang sudah terjadwal.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                Max Jam/Hari
              </label>
              <select
                value={maxJam}
                onChange={(e) => setMaxJam(Number(e.target.value))}
                className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs min-h-[36px]"
              >
                {[6, 7, 8, 9, 10].map((j) => (
                  <option key={j} value={j}>
                    {j} Jam
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                Berlaku Mulai (saat simpan)
              </label>
              <input
                type="date"
                value={targetBerlaku}
                onChange={(e) => setTargetBerlaku(e.target.value)}
                className="rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs tabular-nums min-h-[36px]"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold text-slate-600 mr-1">Hari Aktif:</span>
          {SCHOOL_DAYS.map((h) => {
            const on = activeDays.includes(h);
            return (
              <button
                key={h}
                type="button"
                onClick={() =>
                  setActiveDays((prev) =>
                    prev.includes(h)
                      ? prev.filter((x) => x !== h)
                      : SCHOOL_DAYS.filter((d) => d === h || prev.includes(d))
                  )
                }
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  on
                    ? 'border-teal-700 bg-teal-50 text-teal-900'
                    : 'border-slate-200 bg-white text-slate-400 hover:text-slate-700'
                }`}
              >
                {HARI_NAMES[h]}
              </button>
            );
          })}
          <label className="inline-flex items-center gap-1.5 ml-2 text-[11px] font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={lockP2atq}
              onChange={(e) => setLockP2atq(e.target.checked)}
              className="rounded border-slate-300 text-teal-700"
            />
            Kunci slot P2ATQ ({lockedClassSlots.size} slot)
          </label>
          <label className="inline-flex items-center gap-1.5 ml-2 text-[11px] font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={avoidSameDayRepeat}
              onChange={(e) => setAvoidSameDayRepeat(e.target.checked)}
              className="rounded border-slate-300 text-teal-700"
            />
            Sebar mapel ke hari berbeda
          </label>
        </div>
      </div>

      {/* Step 2: Mapping Guru - Mapel - JP */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              2. Pemetaan Guru – Mapel – JP ({mappings.length} baris)
            </h3>
            <p className="text-[11px] text-slate-500">
              Tentukan beban mengajar mingguan per kelas. Pola <strong>Blok 2 JP</strong> otomatis mencari 2 jam berurutan.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleLoadFromActiveSchedule}
              disabled={loadingFromActive}
              className="inline-flex items-center gap-1.5 rounded-xl border border-teal-200 bg-teal-50 px-3 py-1.5 text-[11px] font-semibold text-teal-800 hover:bg-teal-100 min-h-[36px]"
            >
              <Download className="w-3.5 h-3.5" />
              {loadingFromActive ? 'Memuat...' : 'Muat dari Jadwal Aktif'}
            </button>
            <button
              type="button"
              onClick={() => setShowTsvImport((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 min-h-[36px]"
            >
              <ClipboardPaste className="w-3.5 h-3.5" /> Tempel TSV
            </button>
            <button
              type="button"
              onClick={() =>
                setMappings((prev) => [
                  ...prev,
                  {
                    id: makeId(),
                    kelas_id: regulerClasses[0]?.id || 0,
                    mapel: '',
                    guru_id: guruAktif[0]?.id || 0,
                    jp: 2,
                    blockPref: '2jp',
                  },
                ])
              }
              className="inline-flex items-center gap-1 rounded-xl bg-teal-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-teal-800 min-h-[36px]"
            >
              <Plus className="w-3.5 h-3.5" /> Tambah Baris
            </button>
          </div>
        </div>

        {/* Capacity Summary per Class */}
        {classCapacityStats.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            {classCapacityStats.map((st) => (
              <div
                key={st.kelas.id}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-mono tabular-nums ${
                  st.overload
                    ? 'border-rose-300 bg-rose-50 text-rose-800'
                    : st.requested === st.available
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-slate-200 bg-slate-50 text-slate-700'
                }`}
              >
                <strong>{st.kelas.nama}</strong>: {st.requested}/{st.available} JP
                {st.overload ? ' (KELEBIHAN!)' : ''}
              </div>
            ))}
          </div>
        )}

        {showTsvImport && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
            <div className="text-[11px] text-slate-600">
              Format (pisahkan dengan Tab atau titik koma):{' '}
              <code>kelas[Tab]mapel[Tab]guru(kode/nama)[Tab]jp[Tab]pola(2jp/1jp/auto)</code>
            </div>
            <textarea
              rows={4}
              value={tsvText}
              onChange={(e) => setTsvText(e.target.value)}
              placeholder={'VII A\tMatematika\tUst. Ahmad\t4\t2jp\nVII A\tIPA\tG03\t4\t2jp'}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-mono"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowTsvImport(false)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-medium"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleImportTsv}
                className="rounded-lg bg-teal-700 px-3 py-1.5 text-[11px] font-semibold text-white"
              >
                Tambahkan ke Tabel
              </button>
            </div>
          </div>
        )}

        {/* Mapping Table */}
        <div className="overflow-x-auto border border-slate-200 rounded-xl">
          <table className="w-full border-collapse text-xs min-w-[620px]">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                <th className="py-2 px-2 text-left w-28">Kelas</th>
                <th className="py-2 px-2 text-left">Mata Pelajaran</th>
                <th className="py-2 px-2 text-left w-56">Guru</th>
                <th className="py-2 px-2 text-center w-20">JP/Mgg</th>
                <th className="py-2 px-2 text-center w-32">Pola Blok</th>
                <th className="py-2 px-2 text-center w-12" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {mappings.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-400">
                    Belum ada pemetaan. Klik <strong>Muat dari Jadwal Aktif</strong> atau{' '}
                    <strong>Tambah Baris</strong>.
                  </td>
                </tr>
              ) : (
                mappings.map((item, idx) => (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="py-1.5 px-2">
                      <select
                        value={item.kelas_id}
                        onChange={(e) => {
                          const next = [...mappings];
                          next[idx] = { ...item, kelas_id: Number(e.target.value) };
                          setMappings(next);
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                      >
                        {regulerClasses.map((k) => (
                          <option key={k.id} value={k.id}>
                            {k.nama}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="text"
                        value={item.mapel}
                        onChange={(e) => {
                          const next = [...mappings];
                          next[idx] = { ...item, mapel: e.target.value };
                          setMappings(next);
                        }}
                        placeholder="Nama mapel"
                        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                      />
                    </td>
                    <td className="py-1.5 px-2">
                      <select
                        value={item.guru_id}
                        onChange={(e) => {
                          const next = [...mappings];
                          next[idx] = { ...item, guru_id: Number(e.target.value) };
                          setMappings(next);
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                      >
                        {guruAktif.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.nama} ({g.kode})
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-1.5 px-2 text-center">
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={item.jp}
                        onChange={(e) => {
                          const next = [...mappings];
                          next[idx] = { ...item, jp: Math.max(1, Number(e.target.value) || 1) };
                          setMappings(next);
                        }}
                        className="w-16 rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-center font-mono text-xs"
                      />
                    </td>
                    <td className="py-1.5 px-2">
                      <select
                        value={item.blockPref}
                        onChange={(e) => {
                          const next = [...mappings];
                          next[idx] = { ...item, blockPref: e.target.value as BlockPref };
                          setMappings(next);
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs"
                      >
                        <option value="auto">Otomatis</option>
                        <option value="2jp">Blok 2 JP</option>
                        <option value="1jp">Satuan 1 JP</option>
                      </select>
                    </td>
                    <td className="py-1.5 px-2 text-center">
                      <button
                        type="button"
                        onClick={() => setMappings((prev) => prev.filter((m) => m.id !== item.id))}
                        className="p-1 text-slate-400 hover:text-rose-600 rounded-lg"
                        aria-label="Hapus baris"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Step 3: Teacher Unavailability */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Ban className="w-4 h-4 text-rose-600" />
              3. Guru Berhalangan (Opsional)
            </h3>
            <p className="text-[11px] text-slate-500">
              Tandai hari &amp; jam tertentu saat guru tidak dapat mengajar (mis. mengajar di lembaga lain).
            </p>
          </div>
          <select
            value={selectedBlockedGuruId}
            onChange={(e) => setSelectedBlockedGuruId(Number(e.target.value))}
            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs min-h-[36px]"
          >
            {guruAktif.map((g) => {
              const cnt = blockedSlotsByGuru[g.id]?.length || 0;
              return (
                <option key={g.id} value={g.id}>
                  {g.nama} ({g.kode}){cnt > 0 ? ` — ${cnt} blok` : ''}
                </option>
              );
            })}
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="border-collapse text-[11px] min-w-[460px]">
            <thead>
              <tr className="bg-slate-50">
                <th className="border border-slate-200 px-2 py-1 text-left w-20">Hari</th>
                {Array.from({ length: maxJam }, (_, i) => i + 1).map((j) => (
                  <th key={j} className="border border-slate-200 px-2 py-1 text-center w-11">
                    J{j}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {activeDays.map((h) => (
                <tr key={h}>
                  <td className="border border-slate-200 px-2 py-1 font-semibold bg-slate-50 text-slate-700">
                    {HARI_NAMES[h]}
                  </td>
                  {Array.from({ length: maxJam }, (_, i) => i + 1).map((j) => {
                    const blocked = selectedBlockedSet.has(`${h}|${j}`);
                    return (
                      <td key={j} className="border border-slate-200 p-0.5 text-center">
                        <button
                          type="button"
                          onClick={() => toggleBlockedSlot(selectedBlockedGuruId, h, j)}
                          className={`w-full h-7 rounded text-[10px] font-bold transition-colors ${
                            blocked
                              ? 'bg-rose-500 text-white'
                              : 'bg-slate-100 text-slate-400 hover:bg-slate-200'
                          }`}
                        >
                          {blocked ? 'X' : '·'}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Step 4: Generate Button & Preview */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-teal-200 bg-teal-50/50 p-4">
        <div className="text-xs text-teal-900">
          Klik <strong>Generate Draft Jadwal</strong> untuk menyusun jadwal bebas bentrok secara otomatis. Data jadwal aktif <strong>belum berubah</strong> sebelum Anda menekan tombol <strong>Terapkan</strong>.
        </div>
        <div className="flex items-center gap-2">
          {draft && (
            <button
              type="button"
              onClick={() => handleGenerate(seedCounter + 1)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-teal-700 bg-white px-3.5 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-50 min-h-[40px]"
            >
              <Sparkles className="w-3.5 h-3.5" /> Acak Ulang
            </button>
          )}
          <button
            type="button"
            onClick={() => handleGenerate()}
            className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2 text-xs sm:text-sm font-bold text-white hover:bg-teal-800 min-h-[40px]"
          >
            <Sparkles className="w-4 h-4" /> Generate Draft Jadwal
          </button>
        </div>
      </div>

      {draft && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {draft.unplaced.length === 0 && draftConflicts.set.size === 0 ? (
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1 font-semibold text-emerald-800">
                  <CheckCircle2 className="w-4 h-4" />
                  {draft.totalPlacedJp}/{draft.totalRequestedJp} JP Terpasang · 0 Bentrok
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1 font-semibold text-amber-900">
                  <AlertTriangle className="w-4 h-4" />
                  {draft.totalPlacedJp}/{draft.totalRequestedJp} JP · {draft.unplaced.length} belum terpasang · {draftConflicts.set.size} bentrok
                </span>
              )}
              <span className="text-[11px] text-slate-500">
                (Klik 2 sel untuk menukar posisi manual)
              </span>
            </div>

            {!confirmSave ? (
              <button
                type="button"
                disabled={draftSlots.length === 0 || draftConflicts.set.size > 0}
                onClick={() => setConfirmSave(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 min-h-[38px]"
              >
                <Save className="w-3.5 h-3.5" /> Terapkan ke Jadwal Aktif
              </button>
            ) : (
              <div className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs">
                <span className="font-medium text-amber-900">
                  Simpan {draftSlots.length} slot mulai {targetBerlaku}?
                </span>
                <button
                  type="button"
                  onClick={handleApplyDraftToDb}
                  disabled={savingDraft}
                  className="rounded-lg bg-teal-700 px-3 py-1 font-semibold text-white hover:bg-teal-800"
                >
                  {savingDraft ? 'Menyimpan...' : 'Ya, Simpan'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmSave(false)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-slate-700"
                >
                  Batal
                </button>
              </div>
            )}
          </div>

          {draftConflicts.details.length > 0 && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-[11px] text-rose-800">
              <strong>Bentrok akibat tukar manual:</strong> {draftConflicts.details.join(' · ')}
            </div>
          )}

          {draft.unplaced.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-1 text-[11px] text-amber-900">
              <div className="font-bold">Blok yang belum mendapatkan slot:</div>
              <ul className="list-disc pl-4 space-y-0.5">
                {draft.unplaced.map((u, idx) => (
                  <li key={idx}>
                    <strong>{kelasById.get(u.kelas_id)?.nama}</strong> — {u.mapel} (
                    {guruById.get(u.guru_id)?.nama}, {u.size} JP): {u.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {swapKey && (
            <div className="flex items-center gap-1.5 rounded-lg bg-indigo-50 border border-indigo-200 px-3 py-1.5 text-[11px] text-indigo-900">
              <ArrowLeftRight className="w-3.5 h-3.5" />
              Pilih sel tujuan untuk menukar posisi. Klik sel yang sama untuk batal.
            </div>
          )}

          {/* Draft Matrix */}
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full border-collapse text-[11px] min-w-[600px]">
              <thead>
                <tr className="bg-teal-800 text-white">
                  <th className="py-1.5 px-1.5 border border-teal-700 w-16">Hari</th>
                  <th className="py-1.5 px-1 border border-teal-700 w-8">Jam</th>
                  {regulerClasses.map((k) => (
                    <th key={k.id} className="py-1.5 px-1.5 border border-teal-700 text-center">
                      {k.nama}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {activeDays.map((h) =>
                  Array.from({ length: maxJam }, (_, i) => i + 1).map((j) => (
                    <tr
                      key={`${h}-${j}`}
                      className={j === 1 ? 'border-t-2 border-slate-700' : 'border-t border-slate-200'}
                    >
                      {j === 1 && (
                        <td
                          rowSpan={maxJam}
                          className="bg-slate-100 font-bold text-slate-800 text-center border-r border-slate-300 uppercase text-[10px]"
                        >
                          {HARI_NAMES[h]}
                        </td>
                      )}
                      <td className="bg-slate-50 font-bold text-slate-600 text-center border-r border-slate-300 py-1">
                        {j}
                      </td>
                      {regulerClasses.map((k) => {
                        const key = `${h}|${j}|${k.id}`;
                        const locked = lockedClassSlots.has(key);
                        const slot = draftByKey.get(key);
                        if (locked) {
                          return (
                            <td
                              key={key}
                              className="bg-teal-50 text-teal-800 text-center font-semibold border-r border-slate-200 py-1 text-[10px]"
                            >
                              P2ATQ
                            </td>
                          );
                        }
                        const gInfo = slot ? draftGuruCodes.get(slot.guru_id) : undefined;
                        const hasClash = slot
                          ? draftConflicts.set.has(`${h}|${j}|${slot.guru_id}`)
                          : false;
                        const isSwap = swapKey === key;
                        return (
                          <td
                            key={key}
                            onClick={() => handleSwapDraftCell(h, j, k.id)}
                            style={
                              slot && !hasClash && gInfo
                                ? { backgroundColor: gInfo.bg, color: gInfo.text }
                                : undefined
                            }
                            title={
                              slot
                                ? `${slot.mapel} — ${guruById.get(slot.guru_id)?.nama || ''}`
                                : 'Kosong'
                            }
                            className={`cursor-pointer border-r border-slate-200 px-1.5 py-1 text-center transition-opacity hover:opacity-80 ${
                              hasClash ? 'bg-rose-200 text-rose-900 ring-2 ring-inset ring-rose-600' : ''
                            } ${isSwap ? 'ring-2 ring-inset ring-indigo-600' : ''} ${
                              !slot ? 'bg-white text-slate-300' : ''
                            }`}
                          >
                            {slot ? (
                              <div className="leading-tight truncate max-w-[120px] mx-auto">
                                <span className="font-bold">{slot.mapel}</span>
                                <div className="text-[9.5px] opacity-85 truncate">
                                  {guruById.get(slot.guru_id)?.nama || ''}
                                </div>
                              </div>
                            ) : (
                              '—'
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
