import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  CalendarOff,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ChevronUp,
  CopyCheck,
  FileText,
  List,
  Loader2,
  Lock,
  Save,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import { formatPersenIndo, formatTanggalIndo } from '../lib/exportUtils.ts';
import { useKbmCache } from '../lib/KbmCacheContext.tsx';
import { resolveGuruColors } from '../lib/jadwalMatrixUtils.ts';
import {
  deleteAttendanceDay,
  deleteAttendanceRow,
  fetchDailySchedule,
  fetchPublicGuru,
  saveDailyAttendanceBatch,
} from '../lib/kbmSupabaseService.ts';
import {
  DAILY_INPUT_STATUSES,
  type AbsensiScheduleRow,
  type AttendanceStatus,
  type AuthUser,
  type DailyLoadResponse,
  type Guru,
  type TugasOption,
} from '../types/kbm.ts';
import { useToast } from './ToastProvider.tsx';

interface InputHarianViewProps {
  initialDate: string;
  user: AuthUser;
  onSavedSuccess?: (tanggal: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onOpenBeritaAcara?: (tanggal: string) => void;
}

type CategoryFilter = 'all' | 'reguler' | 'P2ATQ' | 'piket' | 'empty';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function shiftDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function serializeEditableRows(items: AbsensiScheduleRow[]): string {
  return items
    .map((r) => `${r.key}|${r.status}|${r.pengganti_guru_id ?? ''}|${r.tugas}|${r.keterangan.trim()}`)
    .sort()
    .join('\n');
}

function hasDinasInfo(row: AbsensiScheduleRow): boolean {
  return (
    row.status === 'Hadir' &&
    row.kelas_jenis !== 'piket' &&
    Boolean(row.pengganti_guru_id || row.tugas || row.keterangan.trim())
  );
}

function isRowIncomplete(row: AbsensiScheduleRow): boolean {
  if (row.status === '') return true;
  if (row.status !== 'Hadir' && row.kelas_jenis !== 'piket') {
    if (row.tugas !== 'Ya' && row.tugas !== 'Tidak') return true;
    if (row.tugas === 'Ya' && !row.pengganti_guru_id) return true;
  }
  return false;
}

function getRowMissingReason(row: AbsensiScheduleRow): string | null {
  if (row.status === '') return 'Status wajib diisi';
  if (row.status !== 'Hadir' && row.kelas_jenis !== 'piket') {
    const missingTask = row.tugas !== 'Ya' && row.tugas !== 'Tidak';
    const missingSub = row.tugas === 'Ya' && !row.pengganti_guru_id;
    if (missingTask) return 'Status tugas wajib diisi';
    if (missingSub) return 'Guru pengganti wajib dipilih (ada tugas)';
  }
  return null;
}

function dedupeScheduleRows(items: AbsensiScheduleRow[]): AbsensiScheduleRow[] {
  const seen = new Map<string, AbsensiScheduleRow>();
  for (const item of items) {
    const existing = seen.get(item.key);
    if (!existing || (existing.id === null && item.id !== null)) {
      seen.set(item.key, item);
    }
  }
  return Array.from(seen.values());
}

export const InputHarianView: React.FC<InputHarianViewProps> = ({
  initialDate,
  user,
  onSavedSuccess,
  onDirtyChange,
  onOpenBeritaAcara,
}) => {
  const { toastSuccess, toastError, toastInfo } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    remembered,
    setRememberedInputTanggal,
    getDailyCache,
    setDailyCache,
    getPublicGuruCache,
    setPublicGuruCache,
    isEntryFresh,
    invalidateAttendanceCaches,
  } = useKbmCache();

  const urlTanggal = searchParams.get('tanggal');
  const tanggal =
    urlTanggal && DATE_RE.test(urlTanggal)
      ? urlTanggal
      : remembered.inputTanggal || initialDate;

  const initialCachedDaily = getDailyCache(tanggal);
  const initialCachedGuru = getPublicGuruCache();

  const [daily, setDaily] = useState<DailyLoadResponse | null>(
    () => initialCachedDaily?.data ?? null
  );
  const [rows, setRows] = useState<AbsensiScheduleRow[]>(
    () => dedupeScheduleRows(initialCachedDaily?.data.rows || [])
  );
  const [savedSnapshot, setSavedSnapshot] = useState<string>(() =>
    serializeEditableRows(dedupeScheduleRows(initialCachedDaily?.data.rows || []))
  );
  const [activeTeachers, setActiveTeachers] = useState<Guru[]>(
    () => initialCachedGuru?.data.filter((g) => g.aktif) || []
  );
  const [loading, setLoading] = useState(() => !initialCachedDaily);
  const [saving, setSaving] = useState(false);

  const [filter, setFilter] = useState<CategoryFilter>('all');
  const [groupMode, setGroupMode] = useState<'flat' | 'guru'>(() => {
    try {
      return window.localStorage.getItem('kbm_input_group_mode') === 'guru' ? 'guru' : 'flat';
    } catch {
      return 'flat';
    }
  });
  const [collapsedGuruIds, setCollapsedGuruIds] = useState<Set<number>>(new Set());

  useEffect(() => {
    try {
      window.localStorage.setItem('kbm_input_group_mode', groupMode);
    } catch {
      // Abaikan jika storage tidak tersedia
    }
  }, [groupMode]);
  const [search, setSearch] = useState('');
  const [issueHighlightKeys, setIssueHighlightKeys] = useState<Set<string>>(new Set());
  const [pinnedEmptyKeys, setPinnedEmptyKeys] = useState<Set<string>>(new Set());
  const [expandedDinasKeys, setExpandedDinasKeys] = useState<Set<string>>(new Set());
  const [confirmDeleteDay, setConfirmDeleteDay] = useState(false);
  const [rowToDelete, setRowToDelete] = useState<AbsensiScheduleRow | null>(null);
  const [deletingRow, setDeletingRow] = useState(false);
  const [pendingDateChange, setPendingDateChange] = useState<string | null>(null);
  const [lastSavedDate, setLastSavedDate] = useState<string | null>(null);

  const requestSeqRef = useRef(0);

  const currentSnapshot = useMemo(() => serializeEditableRows(rows), [rows]);
  const isDirty = Boolean(daily?.can_edit && !daily.is_holiday && rows.length > 0 && currentSnapshot !== savedSnapshot);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  useEffect(() => {
    if (isDirty && lastSavedDate) {
      setLastSavedDate(null);
    }
  }, [isDirty, lastSavedDate]);

  useEffect(() => {
    setRememberedInputTanggal(tanggal);
    if (urlTanggal !== tanggal) {
      setSearchParams({ tanggal }, { replace: true });
    }
  }, [tanggal, urlTanggal, setRememberedInputTanggal, setSearchParams]);

  const applyDateChange = (nextDate: string) => {
    setLastSavedDate(null);
    setRememberedInputTanggal(nextDate);
    setSearchParams({ tanggal: nextDate }, { replace: true });
  };

  const handleDateChange = (nextDate: string) => {
    if (!nextDate || !DATE_RE.test(nextDate) || nextDate === tanggal) return;
    if (isDirty) {
      setPendingDateChange(nextDate);
      return;
    }
    applyDateChange(nextDate);
  };

  const handleSelectFilter = (nextFilter: CategoryFilter) => {
    setFilter(nextFilter);
    setPinnedEmptyKeys(new Set());
  };

  const loadData = useCallback(
    async (targetDate: string, opts?: { force?: boolean }) => {
      const reqId = ++requestSeqRef.current;
      const cachedDaily = getDailyCache(targetDate);
      const cachedGuru = getPublicGuruCache();

      setIssueHighlightKeys(new Set());
      setPinnedEmptyKeys(new Set());
      setExpandedDinasKeys(new Set());
      setConfirmDeleteDay(false);

      if (cachedDaily && !opts?.force) {
        const dedupedCached = dedupeScheduleRows(cachedDaily.data.rows || []);
        setDaily(cachedDaily.data);
        setRows(dedupedCached);
        setSavedSnapshot(serializeEditableRows(dedupedCached));
        setLoading(false);
      } else {
        if (!cachedDaily) {
          setDaily(null);
          setRows([]);
          setSavedSnapshot('');
          setCollapsedGuruIds(new Set());
        }
        setLoading(true);
      }

      if (cachedGuru) {
        setActiveTeachers(cachedGuru.data.filter((g) => g.aktif));
      }

      const needDaily = opts?.force || !isEntryFresh(cachedDaily);
      const needGuru = opts?.force || !isEntryFresh(cachedGuru);

      if (!needDaily && !needGuru) {
        return;
      }

      try {
        const [dailyRes, guruRes] = await Promise.all([
          needDaily ? fetchDailySchedule(targetDate) : Promise.resolve(cachedDaily!.data),
          needGuru ? fetchPublicGuru() : Promise.resolve(cachedGuru!.data),
        ]);

        if (needDaily) {
          const dedupedRows = dedupeScheduleRows(dailyRes.rows || []);
          const normalizedDaily: DailyLoadResponse = {
            ...dailyRes,
            rows: dedupedRows,
          };
          setDailyCache(targetDate, normalizedDaily);
          if (requestSeqRef.current === reqId) {
            setDaily(normalizedDaily);
            setRows(dedupedRows);
            setSavedSnapshot(serializeEditableRows(dedupedRows));
          }
        }
        if (needGuru) {
          setPublicGuruCache(guruRes);
          if (requestSeqRef.current === reqId) {
            setActiveTeachers(guruRes.filter((g) => g.aktif));
          }
        }
      } catch (err) {
        if (requestSeqRef.current === reqId) {
          toastError(err, 'Gagal memuat jadwal harian.');
        }
      } finally {
        if (requestSeqRef.current === reqId) {
          setLoading(false);
        }
      }
    },
    [
      getDailyCache,
      getPublicGuruCache,
      isEntryFresh,
      setDailyCache,
      setPublicGuruCache,
      toastError,
    ]
  );

  useEffect(() => {
    loadData(tanggal);
  }, [tanggal, loadData]);

  const applyRowPatch = (row: AbsensiScheduleRow, patch: Partial<AbsensiScheduleRow>): AbsensiScheduleRow => {
    const updated = { ...row, ...patch };
    if (updated.kelas_jenis === 'piket') {
      updated.pengganti_guru_id = null;
      updated.pengganti_guru_nama = null;
      updated.tugas = '';
    }
    return updated;
  };

  const updateRow = (key: string, patch: Partial<AbsensiScheduleRow>) => {
    let becameComplete = false;
    setRows((prev) =>
      prev.map((r) => {
        if (r.key !== key) return r;
        const updated = applyRowPatch(r, patch);
        becameComplete = !isRowIncomplete(updated);
        return updated;
      })
    );
    if (filter === 'empty') {
      setPinnedEmptyKeys((prev) => {
        if (prev.has(key)) return prev;
        const next = new Set(prev);
        next.add(key);
        return next;
      });
    }
    if (becameComplete) {
      setIssueHighlightKeys((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  const handleFillAllHadir = () => {
    const emptyCount = rows.filter((r) => r.status === '').length;
    if (emptyCount === 0) return;

    const changedKeys = rows.filter((r) => r.status === '').map((r) => r.key);
    setRows((prev) =>
      prev.map((r) => (r.status === '' ? applyRowPatch(r, { status: 'Hadir' }) : r))
    );
    if (filter === 'empty' && changedKeys.length > 0) {
      setPinnedEmptyKeys((prev) => {
        const next = new Set(prev);
        changedKeys.forEach((k) => next.add(k));
        return next;
      });
    }
    setIssueHighlightKeys((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set(prev);
      changedKeys.forEach((k) => next.delete(k));
      return next;
    });
    toastInfo(
      `${emptyCount} baris kosong diisi Hadir. Klik Simpan Absensi untuk menyimpan.`
    );
  };

  const handleFillGuruHadir = (
    guruId: number,
    guruNama: string,
    visibleKeys: Set<string>
  ) => {
    const targetKeys = rows
      .filter((r) => r.guru_id === guruId && visibleKeys.has(r.key) && r.status === '')
      .map((r) => r.key);
    if (targetKeys.length === 0) return;

    const targetKeySet = new Set(targetKeys);
    setRows((prev) =>
      prev.map((r) =>
        targetKeySet.has(r.key) ? applyRowPatch(r, { status: 'Hadir' }) : r
      )
    );
    if (filter === 'empty') {
      setPinnedEmptyKeys((prev) => {
        const next = new Set(prev);
        targetKeys.forEach((k) => next.add(k));
        return next;
      });
    }
    setIssueHighlightKeys((prev) => {
      const next = new Set(prev);
      targetKeys.forEach((k) => next.delete(k));
      return next;
    });
    toastInfo(`${targetKeys.length} jam kosong ${guruNama} diisi Hadir.`);
  };

  const handleApplyStatusToAllGuruSlots = (
    sourceRow: AbsensiScheduleRow,
    visibleKeys: Set<string>
  ) => {
    if (!sourceRow.status) return;
    const sameGuruRows = rows.filter(
      (r) => r.guru_id === sourceRow.guru_id && visibleKeys.has(r.key)
    );
    if (sameGuruRows.length <= 1) return;

    const targetKeySet = new Set(sameGuruRows.map((r) => r.key));
    const completedKeys: string[] = [];

    setRows((prev) =>
      prev.map((r) => {
        if (!targetKeySet.has(r.key)) return r;

        let nextRow: AbsensiScheduleRow;
        if (r.kelas_jenis === 'piket') {
          nextRow = {
            ...r,
            status: sourceRow.status,
            pengganti_guru_id: null,
            pengganti_guru_nama: null,
            tugas: '',
            keterangan: sourceRow.keterangan,
          };
        } else if (sourceRow.kelas_jenis === 'piket') {
          // Jangan hapus pengganti/tugas jam mengajar yang sudah diisi jika disamakan dari baris piket
          nextRow = {
            ...r,
            status: sourceRow.status,
            keterangan: sourceRow.keterangan || r.keterangan,
          };
        } else {
          // Salin status beserta keterangan/tugas/pengganti (termasuk jika Hadir + Dinas/Titip atau Hadir biasa)
          nextRow = {
            ...r,
            status: sourceRow.status,
            pengganti_guru_id: sourceRow.pengganti_guru_id,
            pengganti_guru_nama: sourceRow.pengganti_guru_nama,
            tugas: sourceRow.tugas,
            keterangan: sourceRow.keterangan,
          };
        }

        if (!isRowIncomplete(nextRow)) {
          completedKeys.push(nextRow.key);
        }
        return nextRow;
      })
    );

    if (filter === 'empty') {
      setPinnedEmptyKeys((prev) => {
        const next = new Set(prev);
        sameGuruRows.forEach((r) => next.add(r.key));
        return next;
      });
    }
    setIssueHighlightKeys((prev) => {
      const next = new Set(prev);
      completedKeys.forEach((k) => next.delete(k));
      return next;
    });
    toastInfo(
      `Status "${sourceRow.status}" diterapkan ke ${sameGuruRows.length} jam ${sourceRow.guru_nama}.`
    );
  };

  const toggleGuruCollapse = (guruId: number) => {
    setCollapsedGuruIds((prev) => {
      const next = new Set(prev);
      if (next.has(guruId)) next.delete(guruId);
      else next.add(guruId);
      return next;
    });
  };

  const handleSave = async () => {
    if (!daily || !daily.can_edit || loading || saving || rows.length === 0) return;

    const incompleteRows = rows.filter(isRowIncomplete);
    if (incompleteRows.length > 0) {
      setIssueHighlightKeys(new Set(incompleteRows.map((r) => r.key)));
      setPinnedEmptyKeys(new Set());
      setSearch('');
      setFilter('empty');
      setCollapsedGuruIds((prev) => {
        if (prev.size === 0) return prev;
        const next = new Set(prev);
        for (const r of incompleteRows) next.delete(r.guru_id);
        return next;
      });

      const emptyStatusCount = incompleteRows.filter((r) => r.status === '').length;
      const firstDetailMissing = incompleteRows.find((r) => r.status !== '');
      if (emptyStatusCount > 0 && !firstDetailMissing) {
        toastError(
          `Simpan ditolak: masih ada ${emptyStatusCount} baris yang status kehadirannya kosong. Baris tersebut telah ditandai.`
        );
      } else if (emptyStatusCount === 0 && firstDetailMissing) {
        const reason = getRowMissingReason(firstDetailMissing) || 'Guru Pengganti & Tugas wajib diisi';
        toastError(
          `Baris ${firstDetailMissing.kelas_nama} Jam ${firstDetailMissing.jam} (${firstDetailMissing.guru_nama}): ${reason}.`
        );
      } else {
        toastError(
          `Simpan ditolak: ${incompleteRows.length} baris belum lengkap (status kosong atau pengganti/tugas belum diisi).`
        );
      }
      return;
    }

    setSaving(true);
    try {
      const items = rows.map((r) => {
        const skipSubAndTask = r.kelas_jenis === 'piket';
        return {
          kelas_id: r.kelas_id,
          jam: r.jam,
          guru_id: r.guru_id,
          cuti_dari_guru_id: r.kelas_jenis === 'piket' ? null : (r.cuti_dari_guru_id ?? null),
          mapel: r.mapel && r.mapel !== '-' && r.kelas_jenis !== 'piket' ? r.mapel : '',
          status: r.status,
          pengganti_guru_id: skipSubAndTask ? null : (r.pengganti_guru_id || null),
          tugas: skipSubAndTask ? null : (r.tugas || null),
          keterangan: r.keterangan,
        };
      });

      const res = await saveDailyAttendanceBatch(tanggal, items);
      invalidateAttendanceCaches(tanggal);
      await loadData(tanggal, { force: true });
      setLastSavedDate(tanggal);
      toastSuccess(
        `Data tersimpan aman (${res.savedCount} baru, ${res.updatedCount} diperbarui, ${res.unchangedCount} tetap).`,
        'Tersimpan',
        onOpenBeritaAcara
          ? {
              label: 'Lihat Berita Acara',
              onClick: () => onOpenBeritaAcara(tanggal),
            }
          : undefined
      );
      if (onSavedSuccess) {
        onSavedSuccess(tanggal);
      }
    } catch (err) {
      toastError(err, 'Gagal menyimpan data absensi.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRow = async (row: AbsensiScheduleRow) => {
    if (!row.id || user.peran !== 'admin' || loading || deletingRow) return;
    setDeletingRow(true);
    try {
      await deleteAttendanceRow(row.id);
      invalidateAttendanceCaches(tanggal);
      const nextRows = rows.map((r) =>
        r.key === row.key
          ? {
              ...r,
              id: null,
              status: '' as const,
              pengganti_guru_id: null,
              pengganti_guru_nama: null,
              tugas: '' as const,
              keterangan: '',
              diubah_oleh_nama: null,
              diubah_pada: null,
            }
          : r
      );
      const wasClean = serializeEditableRows(rows) === savedSnapshot;
      setRows(nextRows);
      if (wasClean) {
        setSavedSnapshot(serializeEditableRows(nextRows));
      }
      setRowToDelete(null);
      toastSuccess(`Baris ${row.kelas_nama} Jam ${row.jam} dihapus dan dicatat di Riwayat.`);
    } catch (err) {
      toastError(err, 'Gagal menghapus baris.');
    } finally {
      setDeletingRow(false);
    }
  };

  const handleDeleteDay = async () => {
    if (user.peran !== 'admin' || loading) return;
    setConfirmDeleteDay(false);
    try {
      const deleted = await deleteAttendanceDay(tanggal);
      invalidateAttendanceCaches(tanggal);
      await loadData(tanggal, { force: true });
      toastSuccess(`${deleted} baris pada tanggal ${tanggal} telah dihapus dan tercatat di log.`);
    } catch (err) {
      toastError(err, 'Gagal menghapus data harian.');
    }
  };

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter === 'reguler' && r.kelas_jenis !== 'reguler') return false;
      if (filter === 'P2ATQ' && r.kelas_jenis !== 'P2ATQ') return false;
      if (filter === 'piket' && r.kelas_jenis !== 'piket') return false;
      if (filter === 'empty' && !isRowIncomplete(r) && !pinnedEmptyKeys.has(r.key)) {
        return false;
      }
      if (!q) return true;
      return (
        r.kelas_nama.toLowerCase().includes(q) ||
        r.guru_nama.toLowerCase().includes(q) ||
        r.guru_kode.toLowerCase().includes(q) ||
        r.mapel.toLowerCase().includes(q)
      );
    });
  }, [rows, filter, search, pinnedEmptyKeys]);

  const groupedByGuru = useMemo(() => {
    const map = new Map<
      number,
      {
        guru_id: number;
        guru_kode: string;
        guru_nama: string;
        items: AbsensiScheduleRow[];
      }
    >();

    for (const row of filteredRows) {
      let group = map.get(row.guru_id);
      if (!group) {
        group = {
          guru_id: row.guru_id,
          guru_kode: row.guru_kode,
          guru_nama: row.guru_nama,
          items: [],
        };
        map.set(row.guru_id, group);
      }
      group.items.push(row);
    }

    return Array.from(map.values())
      .map((g) => ({
        ...g,
        items: [...g.items].sort(
          (a, b) =>
            a.jam - b.jam ||
            a.kelas_nama.localeCompare(b.kelas_nama, 'id', { numeric: true })
        ),
      }))
      .sort((a, b) => a.guru_nama.localeCompare(b.guru_nama, 'id'));
  }, [filteredRows]);

  const allGuruCollapsed = useMemo(
    () =>
      groupedByGuru.length > 0 &&
      groupedByGuru.every((g) => collapsedGuruIds.has(g.guru_id)),
    [groupedByGuru, collapsedGuruIds]
  );

  const handleToggleAllGuruCollapse = () => {
    if (groupedByGuru.length === 0) return;
    if (allGuruCollapsed) {
      setCollapsedGuruIds(new Set());
    } else {
      setCollapsedGuruIds(new Set(groupedByGuru.map((g) => g.guru_id)));
    }
  };

  const counts = useMemo(() => {
    const nonPiket = rows.filter((r) => r.kelas_jenis !== 'piket');
    const filled = nonPiket.filter((r) => r.status !== '');
    const hadir = filled.filter((r) => r.status === 'Hadir');
    const emptyAll = rows.filter((r) => r.status === '').length;
    const incompleteAll = rows.filter(isRowIncomplete).length;
    const pct = filled.length > 0 ? (hadir.length / filled.length) * 100 : 0;
    return {
      totalNonPiket: nonPiket.length,
      filledNonPiket: filled.length,
      hadirNonPiket: hadir.length,
      emptyAll,
      incompleteAll,
      pct,
    };
  }, [rows]);

  const piketTeachersToday = useMemo(() => {
    const byId = new Map<
      number,
      { id: number; kode: string; nama: string; ranges: Array<{ awal: number; akhir: number }> }
    >();
    for (const pk of daily?.piket_today || []) {
      const existing = byId.get(pk.guru_id);
      if (!existing) {
        byId.set(pk.guru_id, {
          id: pk.guru_id,
          kode: pk.guru_kode || '',
          nama: pk.guru_nama || '',
          ranges: [{ awal: pk.jam_awal, akhir: pk.jam_akhir }],
        });
      } else {
        existing.ranges.push({ awal: pk.jam_awal, akhir: pk.jam_akhir });
      }
    }
    return Array.from(byId.values())
      .map((item) => {
        const jamLabel = item.ranges
          .sort((a, b) => a.awal - b.awal)
          .map((r) => (r.awal === r.akhir ? `Jam ${r.awal}` : `Jam ${r.awal}–${r.akhir}`))
          .join(', ');
        return {
          id: item.id,
          kode: item.kode,
          nama: item.nama,
          jamLabel,
        };
      })
      .sort(
        (a, b) =>
          a.kode.localeCompare(b.kode, 'id', { numeric: true }) ||
          a.nama.localeCompare(b.nama, 'id')
      );
  }, [daily]);

  const renderAttendanceRowCard = (
    row: AbsensiScheduleRow,
    options?: {
      insideGuruGroup?: boolean;
      guruSlotCount?: number;
      groupVisibleKeys?: Set<string>;
    }
  ) => {
    const insideGuruGroup = options?.insideGuruGroup ?? false;
    const guruSlotCount = options?.guruSlotCount ?? 1;
    const groupVisibleKeys = options?.groupVisibleKeys;
    const missingReason = getRowMissingReason(row);
    const isHighlighted = issueHighlightKeys.has(row.key) && missingReason !== null;
    const missingPengganti =
      isHighlighted &&
      row.status !== '' &&
      row.status !== 'Hadir' &&
      row.kelas_jenis !== 'piket' &&
      row.tugas === 'Ya' &&
      !row.pengganti_guru_id;
    const missingTugas =
      isHighlighted &&
      row.status !== '' &&
      row.status !== 'Hadir' &&
      row.kelas_jenis !== 'piket' &&
      row.tugas !== 'Ya' &&
      row.tugas !== 'Tidak';
    const isHadirNonPiket = row.status === 'Hadir' && row.kelas_jenis !== 'piket';
    const rowHasDinas = hasDinasInfo(row);
    const isDinasOpen = isHadirNonPiket && (expandedDinasKeys.has(row.key) || rowHasDinas);
    const showExtra = (row.status !== '' && row.status !== 'Hadir') || isDinasOpen;
    const subRequired = row.status !== 'Hadir' && row.tugas === 'Ya';
    const piketCandidates = piketTeachersToday.filter((g) => g.id !== row.guru_id);
    const hasPiketCandidates = piketCandidates.length > 0;
    const fallbackCandidates = hasPiketCandidates
      ? []
      : activeTeachers.filter((g) => g.id !== row.guru_id);
    const savedLegacySub =
      row.pengganti_guru_id &&
      !piketCandidates.some((g) => g.id === row.pengganti_guru_id) &&
      !fallbackCandidates.some((g) => g.id === row.pengganti_guru_id)
        ? activeTeachers.find((g) => g.id === row.pengganti_guru_id) ||
          (row.pengganti_guru_nama
            ? { id: row.pengganti_guru_id, kode: '', nama: row.pengganti_guru_nama }
            : null)
        : null;

    return (
      <div
        key={row.key}
        className={`transition-colors ${
          insideGuruGroup
            ? `p-2.5 sm:p-3.5 ${isHighlighted ? 'bg-rose-50/40' : 'bg-white'}`
            : `rounded-xl sm:rounded-2xl border bg-white p-2.5 sm:p-4 ${
                isHighlighted
                  ? 'border-rose-400 bg-rose-50/30 ring-2 ring-rose-200'
                  : 'border-slate-200'
              }`
        }`}
      >
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] sm:text-xs text-slate-500">
                <span className="font-mono font-semibold text-slate-900">
                  {row.kelas_nama}
                </span>
                <span>·</span>
                <span className="font-mono tabular-nums">Jam {row.jam}</span>
                <span>·</span>
                <span className="truncate max-w-[160px] sm:max-w-none">{row.mapel}</span>
                {isHighlighted && missingReason && (
                  <>
                    <span>·</span>
                    <span className="font-semibold text-rose-700">{missingReason}</span>
                  </>
                )}
              </div>
              {!insideGuruGroup && (
                <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span
                    aria-hidden="true"
                    className="h-2.5 w-2.5 rounded-full border border-black/15 shrink-0"
                    style={{
                      backgroundColor: resolveGuruColors(
                        activeTeachers.find((t) => t.id === row.guru_id) ?? {
                          id: row.guru_id,
                          kode: row.guru_kode,
                        }
                      ).bg,
                    }}
                  />
                  <span className="text-[13px] sm:text-base font-semibold text-slate-900 truncate">
                    {row.guru_nama}
                  </span>
                </div>
              )}
              {(row.cuti_dari_guru_nama || row.status === 'Cuti') && (
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] sm:text-[11px]">
                  {row.cuti_dari_guru_nama && (
                    <span
                      title={row.cuti_keterangan || undefined}
                      className="inline-flex items-center rounded-md border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 font-medium text-indigo-800"
                    >
                      Ganti: {row.cuti_dari_guru_nama} (Cuti)
                    </span>
                  )}
                  {row.cuti_dari_guru_nama && row.cuti_keterangan && (
                    <span className="text-slate-500 truncate max-w-[200px] sm:max-w-xs">
                      {row.cuti_keterangan}
                    </span>
                  )}
                  {row.status === 'Cuti' && (
                    <span className="inline-flex items-center rounded-md border border-indigo-300 bg-indigo-100 px-1.5 py-0.5 font-semibold text-indigo-900">
                      Riwayat: Cuti
                    </span>
                  )}
                </div>
              )}
            </div>

            {user.peran === 'admin' && row.id !== null && (
              <button
                type="button"
                onClick={() => setRowToDelete(row)}
                className="lg:hidden flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                title="Hapus baris tersimpan (Admin)"
                aria-label={`Hapus baris ${row.kelas_nama} Jam ${row.jam}`}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <div className="grid grid-cols-4 gap-1 sm:flex sm:flex-wrap sm:items-center sm:gap-1.5 flex-1 sm:flex-initial">
              {DAILY_INPUT_STATUSES.map((st: AttendanceStatus) => {
                const active = row.status === st;
                const shortLabel = st.charAt(0);
                let activeCls = 'bg-teal-700 text-white border-teal-700';
                if (active) {
                  if (st === 'Hadir') activeCls = 'bg-emerald-700 text-white border-emerald-700';
                  else if (st === 'Izin') activeCls = 'bg-sky-700 text-white border-sky-700';
                  else if (st === 'Sakit') activeCls = 'bg-amber-600 text-white border-amber-600';
                  else if (st === 'Alpha') activeCls = 'bg-rose-700 text-white border-rose-700';
                }

                return (
                  <button
                    key={st}
                    type="button"
                    disabled={!daily?.can_edit}
                    onClick={() => updateRow(row.key, { status: st })}
                    title={st}
                    aria-label={`${st} untuk ${row.kelas_nama} Jam ${row.jam}`}
                    className={`rounded-lg sm:rounded-xl border px-1.5 sm:px-3 py-1.5 sm:py-2 text-xs font-semibold transition-colors min-h-[36px] sm:min-h-[40px] sm:min-w-[60px] whitespace-nowrap ${
                      active
                        ? activeCls
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 disabled:opacity-50'
                    }`}
                  >
                    <span className="sm:hidden">{shortLabel}</span>
                    <span className="hidden sm:inline">{st}</span>
                  </button>
                );
              })}
            </div>

            {user.peran === 'admin' && row.id !== null && (
              <button
                type="button"
                onClick={() => setRowToDelete(row)}
                className="hidden lg:flex ml-1 h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
                title="Hapus baris tersimpan (Admin)"
                aria-label={`Hapus baris ${row.kelas_nama} Jam ${row.jam}`}
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {isHadirNonPiket && !isDinasOpen && daily?.can_edit && (
          <div className="mt-1.5 flex items-center justify-start">
            <button
              type="button"
              onClick={() =>
                setExpandedDinasKeys((prev) => {
                  const next = new Set(prev);
                  next.add(row.key);
                  return next;
                })
              }
              className="inline-flex items-center gap-1 rounded-lg border border-dashed border-sky-300 bg-sky-50/60 px-2 py-1 text-[11px] font-medium text-sky-800 hover:bg-sky-50 transition-colors"
            >
              + Dinas / Pengganti
            </button>
          </div>
        )}

        {showExtra && (
          <div className={`mt-2.5 pt-2.5 border-t space-y-2 ${isHadirNonPiket ? 'border-sky-100' : 'border-slate-100'}`}>
            {isHadirNonPiket && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sky-200/80 bg-sky-50/70 px-2.5 py-1.5 text-[11px]">
                <span className="font-medium text-sky-900">
                  Dinas / Titip Tugas · tetap terhitung Hadir
                </span>
                {daily?.can_edit && (
                  <button
                    type="button"
                    onClick={() => {
                      updateRow(row.key, {
                        pengganti_guru_id: null,
                        pengganti_guru_nama: null,
                        tugas: '',
                        keterangan: '',
                      });
                      setExpandedDinasKeys((prev) => {
                        const next = new Set(prev);
                        next.delete(row.key);
                        return next;
                      });
                    }}
                    className="font-semibold text-sky-800 hover:text-sky-950 underline underline-offset-2"
                  >
                    {rowHasDinas ? 'Bersihkan' : 'Tutup'}
                  </button>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 sm:gap-3">
              {row.kelas_jenis !== 'piket' && (
                <>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] sm:text-xs font-medium text-slate-700 mb-1">
                      Ada Tugas?{' '}
                      {isHadirNonPiket ? (
                        <span className="font-normal text-slate-400">(Opsional)</span>
                      ) : (
                        <span className="text-rose-600">*</span>
                      )}
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(['Ya', 'Tidak'] as TugasOption[]).map((opt) => (
                        <button
                          key={opt}
                          type="button"
                          disabled={!daily?.can_edit}
                          onClick={() =>
                            updateRow(row.key, {
                              tugas: isHadirNonPiket && row.tugas === opt ? '' : opt,
                            })
                          }
                          className={`rounded-xl border py-2 text-xs font-semibold min-h-[40px] sm:min-h-[44px] ${
                            row.tugas === opt
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : missingTugas
                              ? 'border-rose-400 bg-rose-50/40 text-rose-800 hover:bg-rose-50'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {opt}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="sm:col-span-5">
                    <label className="block text-[11px] sm:text-xs font-medium text-slate-700 mb-1">
                      Guru Pengganti{' '}
                      {subRequired ? (
                        <span className="text-rose-600">*</span>
                      ) : (
                        <span className="font-normal text-slate-400">
                          {isHadirNonPiket
                            ? '(Opsional)'
                            : row.tugas === 'Tidak'
                            ? '(Opsional — tanpa tugas)'
                            : '(Opsional jika tidak ada tugas)'}
                        </span>
                      )}
                    </label>
                    <select
                      disabled={!daily?.can_edit}
                      value={row.pengganti_guru_id || ''}
                      onChange={(e) => {
                        const id = e.target.value ? Number(e.target.value) : null;
                        const found =
                          piketTeachersToday.find((g) => g.id === id) ||
                          activeTeachers.find((g) => g.id === id);
                        updateRow(row.key, {
                          pengganti_guru_id: id,
                          pengganti_guru_nama: found ? found.nama : null,
                        });
                      }}
                      className={`w-full rounded-xl border bg-white px-2.5 sm:px-3 py-2 text-xs sm:text-sm text-slate-900 min-h-[40px] sm:min-h-[44px] ${
                        missingPengganti
                          ? 'border-rose-500 ring-2 ring-rose-100'
                          : 'border-slate-300'
                      }`}
                    >
                      <option value="">
                        {subRequired
                          ? hasPiketCandidates
                            ? '-- Pilih Guru Piket Pengganti --'
                            : '-- Pilih Guru Pengganti (Belum ada jadwal piket) --'
                          : '— Tanpa pengganti —'}
                      </option>
                      {piketCandidates.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.nama} ({g.jamLabel})
                        </option>
                      ))}
                      {fallbackCandidates.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.nama}
                        </option>
                      ))}
                      {savedLegacySub && (
                        <option value={savedLegacySub.id}>
                          {savedLegacySub.nama} (Tersimpan sebelumnya)
                        </option>
                      )}
                    </select>
                    {!hasPiketCandidates && (
                      <p className="mt-1 text-[11px] text-amber-700 leading-snug">
                        Belum ada guru piket terjadwal hari ini — menampilkan semua guru aktif.
                      </p>
                    )}
                  </div>
                </>
              )}

              <div className={row.kelas_jenis === 'piket' ? 'sm:col-span-12' : 'sm:col-span-4'}>
                <label className="block text-[11px] sm:text-xs font-medium text-slate-700 mb-1">
                  {row.kelas_jenis === 'piket'
                    ? 'Alasan / Keterangan Piket Tidak Hadir (Opsional)'
                    : isHadirNonPiket
                    ? 'Keterangan Dinas / Catatan (Tampil di Berita Acara)'
                    : 'Alasan Tidak Masuk (Tampil di Berita Acara)'}
                </label>
                <input
                  type="text"
                  disabled={!daily?.can_edit}
                  value={row.keterangan}
                  onChange={(e) => updateRow(row.key, { keterangan: e.target.value })}
                  placeholder={
                    isHadirNonPiket
                      ? 'Contoh: Dinas luar / MGMP / Rapat dinas'
                      : 'Contoh: Tugas luar / Sakit demam'
                  }
                  className="w-full rounded-xl border border-slate-300 bg-white px-2.5 sm:px-3 py-2 text-xs sm:text-sm text-slate-900 min-h-[40px] sm:min-h-[44px]"
                />
              </div>
            </div>

            {insideGuruGroup && daily?.can_edit && guruSlotCount > 1 && groupVisibleKeys && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => handleApplyStatusToAllGuruSlots(row, groupVisibleKeys)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  <CopyCheck className="w-3.5 h-3.5 text-teal-700" />
                  Samakan ke {guruSlotCount} jam di tampilan ini
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4 sm:space-y-5 pb-36 md:pb-24">
      {/* Header + Date Picker */}
      <div className="flex flex-col gap-2.5 sm:gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-lg sm:text-2xl font-bold tracking-tight text-slate-900">
              Input Absensi Harian
            </h1>
            {loading && (
              <span className="inline-flex items-center gap-1 text-[11px] sm:text-xs font-medium text-teal-700">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Memuat...
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span className="whitespace-nowrap">{formatTanggalIndo(tanggal)}</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">
              {user.peran === 'admin'
                ? 'Akses Admin'
                : 'Petugas Piket (Batas H+3)'}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <div className="flex items-center gap-1.5 flex-1 sm:flex-initial min-w-0">
            <button
              type="button"
              onClick={() => handleDateChange(shiftDate(tanggal, -1))}
              className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              aria-label="Hari sebelumnya"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="relative flex-1 min-w-0 sm:flex-initial">
              <Calendar className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                type="date"
                aria-label="Pilih tanggal absensi"
                value={tanggal}
                onChange={(e) => e.target.value && handleDateChange(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white pl-9 pr-2.5 py-2 text-xs sm:text-sm font-medium text-slate-900 tabular-nums focus:border-teal-600 focus:outline-none min-h-[40px] sm:min-h-[44px]"
              />
            </div>
            <button
              type="button"
              onClick={() => handleDateChange(shiftDate(tanggal, 1))}
              className="flex h-10 w-10 sm:h-11 sm:w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              aria-label="Hari berikutnya"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {tanggal !== initialDate && (
            <button
              type="button"
              onClick={() => handleDateChange(initialDate)}
              className="inline-flex items-center rounded-xl border border-teal-200 bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-100 min-h-[40px] sm:min-h-[44px] whitespace-nowrap"
            >
              Hari Ini
            </button>
          )}

          {user.peran === 'admin' && !loading && rows.some((r) => r.id !== null) && (
            <button
              type="button"
              onClick={() => setConfirmDeleteDay(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50 min-h-[40px] sm:min-h-[44px] whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              Hapus 1 Hari
            </button>
          )}
        </div>
      </div>

      {/* Post-save Shortcut Banner */}
      {lastSavedDate === tanggal && onOpenBeritaAcara && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-xs sm:text-sm text-emerald-900">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>
              Absensi <strong>{formatTanggalIndo(tanggal)}</strong> sudah tersimpan.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onOpenBeritaAcara(tanggal)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 min-h-[40px] whitespace-nowrap"
          >
            <FileText className="w-3.5 h-3.5" />
            Lihat Berita Acara
          </button>
        </div>
      )}

      {/* Permission Notice */}
      {daily && !daily.can_edit && !daily.is_holiday && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 p-3.5 sm:p-4 text-xs sm:text-sm text-amber-900">
          <Lock className="w-4 h-4 sm:w-5 sm:h-5 text-amber-700 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Mode Baca Saja</p>
            <p className="text-[11px] sm:text-xs mt-0.5 text-amber-800">{daily.edit_block_reason}</p>
          </div>
        </div>
      )}

      {/* Holiday Card */}
      {!loading && daily && daily.is_holiday && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-6 sm:p-8 text-center space-y-2">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-100 text-amber-700">
            <CalendarOff className="w-5 h-5" />
          </div>
          <h2 className="text-sm sm:text-base font-semibold text-amber-950">
            Hari Libur KBM
          </h2>
          <p className="text-xs sm:text-sm text-amber-800">
            {daily.holiday_reason || 'Tidak ada kegiatan belajar mengajar pada tanggal ini.'}
          </p>
        </div>
      )}

      {/* Summary & Filter Toolbar */}
      {daily && !daily.is_holiday && (
        <div className="rounded-xl sm:rounded-2xl border border-slate-200 bg-white p-2.5 sm:p-4 space-y-2 sm:space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] sm:text-sm text-slate-600 tabular-nums">
              <span>
                Terisi:{' '}
                <strong className="text-slate-900 font-mono">
                  {counts.filledNonPiket}/{counts.totalNonPiket}
                </strong>{' '}
                jam
              </span>
              <span className="text-slate-300">·</span>
              <span>
                Belum lengkap:{' '}
                <strong
                  className={`font-mono ${
                    counts.incompleteAll > 0 ? 'text-amber-700' : 'text-emerald-700'
                  }`}
                >
                  {counts.incompleteAll}
                </strong>
              </span>
              <span className="text-slate-300">·</span>
              <span>
                Hadir:{' '}
                <strong className="text-teal-700 font-mono">
                  {counts.filledNonPiket > 0 ? formatPersenIndo(counts.pct) : '—'}
                </strong>
              </span>
            </div>

            {daily.can_edit && rows.length > 0 && (
              <button
                type="button"
                onClick={handleFillAllHadir}
                disabled={counts.emptyAll === 0 || loading}
                className="inline-flex items-center gap-1.5 rounded-xl border border-teal-700 bg-teal-50 px-3 sm:px-4 py-1.5 sm:py-2 text-[11px] sm:text-sm font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-40 min-h-[38px] sm:min-h-[44px] whitespace-nowrap"
              >
                <CheckCheck className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                Semua Hadir ({counts.emptyAll})
              </button>
            )}
          </div>

          <div className="flex flex-col lg:flex-row gap-2 pt-0.5">
            <div className="relative min-w-0">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto pr-6 sm:pr-1">
                {(
                  [
                    { id: 'all', label: 'Semua' },
                    { id: 'reguler', label: 'Reguler' },
                    { id: 'P2ATQ', label: 'P2ATQ' },
                    { id: 'piket', label: 'Piket' },
                    { id: 'empty', label: `Lengkapi (${counts.incompleteAll})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => handleSelectFilter(tab.id)}
                    className={`px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 min-h-[36px] ${
                      filter === tab.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              <div className="pointer-events-none sm:hidden absolute inset-y-0 right-0 w-6 rounded-r-xl bg-gradient-to-l from-slate-100 to-transparent" />
            </div>

            <div className="flex items-center gap-2 flex-1">
              <div className="relative flex-1 min-w-0">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari kelas, guru, mapel..."
                  className="w-full rounded-xl border border-slate-200 bg-white pl-8 sm:pl-9 pr-2.5 py-2 text-xs sm:text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[40px] sm:min-h-[44px]"
                />
              </div>

              <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-xl shrink-0">
                <button
                  type="button"
                  onClick={() => setGroupMode('flat')}
                  title="Urutkan per Jadwal"
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] sm:text-xs font-medium rounded-lg transition-colors whitespace-nowrap min-h-[32px] sm:min-h-[36px] ${
                    groupMode === 'flat'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                  <span>Jadwal</span>
                </button>
                <button
                  type="button"
                  onClick={() => setGroupMode('guru')}
                  title="Kelompokkan per Guru"
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] sm:text-xs font-medium rounded-lg transition-colors whitespace-nowrap min-h-[32px] sm:min-h-[36px] ${
                    groupMode === 'guru'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Per Guru</span>
                </button>
              </div>

              {groupMode === 'guru' && groupedByGuru.length > 0 && (
                <button
                  type="button"
                  onClick={handleToggleAllGuruCollapse}
                  aria-pressed={allGuruCollapsed}
                  title={allGuruCollapsed ? 'Buka semua daftar guru' : 'Lipat semua daftar guru'}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-[11px] sm:text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 min-h-[40px] sm:min-h-[44px]"
                >
                  {allGuruCollapsed ? (
                    <ChevronsUpDown className="w-3.5 h-3.5 text-teal-700" />
                  ) : (
                    <ChevronsDownUp className="w-3.5 h-3.5 text-slate-500" />
                  )}
                  <span className="hidden sm:inline">
                    {allGuruCollapsed ? 'Buka Semua' : 'Lipat Semua'}
                  </span>
                </button>
              )}
            </div>
          </div>

          <p className="sm:hidden text-[10px] text-slate-500 leading-none pt-0.5">
            Keterangan tombol: <strong className="text-emerald-700">H</strong> Hadir ·{' '}
            <strong className="text-sky-700">I</strong> Izin ·{' '}
            <strong className="text-amber-700">S</strong> Sakit ·{' '}
            <strong className="text-rose-700">A</strong> Alpha
          </p>
        </div>
      )}

      {/* Attendance Rows */}
      {!loading && daily && !daily.is_holiday && (
        <div className="space-y-1.5 sm:space-y-2.5">
          {rows.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs sm:text-sm text-slate-500">
              Belum ada jadwal mengajar atau piket yang tersimpan untuk tanggal ini.
            </div>
          ) : filteredRows.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs sm:text-sm text-slate-500">
              Tidak ada baris jadwal yang sesuai dengan filter saat ini.
            </div>
          ) : groupMode === 'flat' ? (
            filteredRows.map((row) => renderAttendanceRowCard(row))
          ) : (
            groupedByGuru.map((group) => {
              const isCollapsed = collapsedGuruIds.has(group.guru_id);
              const groupVisibleKeys = new Set(group.items.map((i) => i.key));
              const emptyCount = group.items.filter((i) => i.status === '').length;
              const hadirCount = group.items.filter((i) => i.status === 'Hadir').length;
              const absentCount = group.items.filter(
                (i) => i.status !== '' && i.status !== 'Hadir'
              ).length;
              const hasIssueHighlight = group.items.some(
                (i) => issueHighlightKeys.has(i.key) && isRowIncomplete(i)
              );

              return (
                <div
                  key={group.guru_id}
                  className={`rounded-2xl border bg-white overflow-hidden transition-colors ${
                    hasIssueHighlight ? 'border-rose-400 ring-2 ring-rose-200' : 'border-slate-200'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border-b border-slate-200 px-3 sm:px-4 py-2.5">
                    <button
                      type="button"
                      onClick={() => toggleGuruCollapse(group.guru_id)}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left"
                    >
                      {isCollapsed ? (
                        <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                      ) : (
                        <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            aria-hidden="true"
                            className="h-2.5 w-2.5 rounded-full border border-black/15 shrink-0"
                            style={{
                              backgroundColor: resolveGuruColors(
                                activeTeachers.find((t) => t.id === group.guru_id) ?? {
                                  id: group.guru_id,
                                  kode: group.guru_kode,
                                }
                              ).bg,
                            }}
                          />
                          <span className="text-[13px] sm:text-base font-semibold text-slate-900 truncate">
                            {group.guru_nama}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                          {group.items.length} jam
                          {hadirCount > 0 ? ` · ${hadirCount} Hadir` : ''}
                          {absentCount > 0 ? ` · ${absentCount} Tidak Hadir` : ''}
                          {emptyCount > 0 ? ` · ${emptyCount} Kosong` : ''}
                        </div>
                      </div>
                    </button>

                    {daily.can_edit && emptyCount > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          handleFillGuruHadir(group.guru_id, group.guru_nama, groupVisibleKeys)
                        }
                        className="inline-flex items-center gap-1 rounded-xl border border-teal-700 bg-teal-50 px-2.5 py-1.5 text-[11px] sm:text-xs font-semibold text-teal-800 hover:bg-teal-100 min-h-[34px] whitespace-nowrap shrink-0"
                      >
                        <CheckCheck className="w-3.5 h-3.5" />
                        Hadir ({emptyCount})
                      </button>
                    )}
                  </div>

                  {!isCollapsed && (
                    <div className="divide-y divide-slate-100">
                      {group.items.map((row) =>
                        renderAttendanceRowCard(row, {
                          insideGuruGroup: true,
                          guruSlotCount: group.items.length,
                          groupVisibleKeys,
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* Sticky Bottom Save Bar */}
      {daily && !daily.is_holiday && daily.can_edit && rows.length > 0 && (
        <div className="fixed bottom-[calc(4rem+env(safe-area-inset-bottom))] md:bottom-0 left-0 right-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur-md px-3 sm:px-4 py-2.5 sm:py-3">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 sm:gap-4">
            <div className="text-xs sm:text-sm text-slate-600 tabular-nums min-w-0">
              <span className="font-semibold text-slate-900 font-mono">
                {rows.length - counts.incompleteAll}/{rows.length}
              </span>{' '}
              siap
              {isDirty && (
                <span className="ml-2 font-medium text-amber-700">
                  · Belum disimpan
                </span>
              )}
              {!isDirty && counts.incompleteAll > 0 && (
                <span className="hidden sm:inline text-amber-700 ml-2">
                  ({counts.incompleteAll} belum lengkap)
                </span>
              )}
            </div>
            <button
              type="button"
              disabled={saving || loading}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 sm:gap-2 rounded-xl bg-teal-700 px-4 sm:px-6 py-2 sm:py-2.5 text-xs sm:text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 min-h-[42px] sm:min-h-[44px] whitespace-nowrap shadow-sm shrink-0"
            >
              <Save className="w-4 h-4" />
              {saving ? 'Menyimpan...' : 'Simpan Absensi'}
            </button>
          </div>
        </div>
      )}

      {/* Confirm Delete Day Modal */}
      {confirmDeleteDay && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">
              Hapus Seluruh Data Tanggal {tanggal}?
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              Semua baris absensi pada tanggal ini akan dihapus dari Supabase dan dicatat di Riwayat perubahan.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteDay(false)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleDeleteDay}
                className="rounded-xl bg-rose-700 px-4 py-2 text-sm font-medium text-white hover:bg-rose-800 min-h-[44px]"
              >
                Ya, Hapus 1 Hari
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Single Row Modal */}
      {rowToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">
              Hapus Baris Absensi?
            </h3>
            <p className="mt-2 text-sm text-slate-600">
              Baris <strong>{rowToDelete.kelas_nama}</strong> · Jam{' '}
              <strong>{rowToDelete.jam}</strong> ({rowToDelete.guru_nama}) akan dihapus dan dicatat di Riwayat.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={deletingRow}
                onClick={() => setRowToDelete(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 min-h-[44px] disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deletingRow}
                onClick={() => handleDeleteRow(rowToDelete)}
                className="rounded-xl bg-rose-700 px-4 py-2 text-sm font-medium text-white hover:bg-rose-800 min-h-[44px] disabled:opacity-50"
              >
                {deletingRow ? 'Menghapus...' : 'Ya, Hapus'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Unsaved Changes Before Switching Date */}
      {pendingDateChange && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">
              Perubahan Belum Disimpan
            </h3>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              Ada isian absensi tanggal <strong>{tanggal}</strong> yang belum disimpan. Pindah ke{' '}
              <strong>{pendingDateChange}</strong> akan membuang perubahan tersebut.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDateChange(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
              >
                Tetap di Sini
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = pendingDateChange;
                  setPendingDateChange(null);
                  applyDateChange(target);
                }}
                className="rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 min-h-[44px]"
              >
                Buang &amp; Pindah
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
