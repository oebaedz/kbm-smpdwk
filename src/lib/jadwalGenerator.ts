export type BlockPref = '2jp' | '1jp' | 'auto';

export interface LoadMappingItem {
  id: string;
  kelas_id: number;
  mapel: string;
  guru_id: number;
  jp: number;
  blockPref: BlockPref;
}

export interface GeneratorConfig {
  activeDays: number[]; // e.g. [6, 0, 1, 2, 3, 4]
  maxJam: number; // e.g. 8
  lockP2atq: boolean;
  avoidSameDayRepeat: boolean;
  /** guru_id -> array of `${hari}|${jam}` */
  blockedSlotsByGuru: Record<number, string[]>;
}

export interface DraftSlot {
  kelas_id: number;
  hari: number;
  jam: number;
  mapel: string;
  guru_id: number;
  mappingId?: string;
}

export interface UnplacedChunk {
  mappingId: string;
  kelas_id: number;
  mapel: string;
  guru_id: number;
  size: number;
  reason: string;
}

export interface GenerateDraftResult {
  placed: DraftSlot[];
  unplaced: UnplacedChunk[];
  totalRequestedJp: number;
  totalPlacedJp: number;
  attemptsRun: number;
}

const MAPPING_STORAGE_KEY = 'kbm_jadwal_gen_mappings_v1';
const BLOCKED_STORAGE_KEY = 'kbm_jadwal_gen_blocked_v1';

export function loadSavedMappings(): LoadMappingItem[] {
  try {
    const raw = window.localStorage.getItem(MAPPING_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveMappings(items: LoadMappingItem[]): void {
  try {
    window.localStorage.setItem(MAPPING_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // ignore storage errors
  }
}

export function loadSavedBlockedSlots(): Record<number, string[]> {
  try {
    const raw = window.localStorage.getItem(BLOCKED_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveBlockedSlots(map: Record<number, string[]>): void {
  try {
    window.localStorage.setItem(BLOCKED_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

interface Chunk {
  mappingId: string;
  kelas_id: number;
  mapel: string;
  guru_id: number;
  size: number;
}

function expandMappingToChunks(items: LoadMappingItem[]): Chunk[] {
  const chunks: Chunk[] = [];
  for (const item of items) {
    const jp = Math.max(0, Math.floor(item.jp));
    if (jp <= 0) continue;
    let rem = jp;
    if (item.blockPref === '1jp') {
      while (rem > 0) {
        chunks.push({
          mappingId: item.id,
          kelas_id: item.kelas_id,
          mapel: item.mapel.trim(),
          guru_id: item.guru_id,
          size: 1,
        });
        rem -= 1;
      }
    } else if (item.blockPref === '2jp') {
      while (rem >= 2) {
        chunks.push({
          mappingId: item.id,
          kelas_id: item.kelas_id,
          mapel: item.mapel.trim(),
          guru_id: item.guru_id,
          size: 2,
        });
        rem -= 2;
      }
      if (rem === 1) {
        chunks.push({
          mappingId: item.id,
          kelas_id: item.kelas_id,
          mapel: item.mapel.trim(),
          guru_id: item.guru_id,
          size: 1,
        });
      }
    } else {
      // 'auto': prefer 2-JP blocks when >= 2, remaining 1
      while (rem >= 2) {
        chunks.push({
          mappingId: item.id,
          kelas_id: item.kelas_id,
          mapel: item.mapel.trim(),
          guru_id: item.guru_id,
          size: 2,
        });
        rem -= 2;
      }
      if (rem === 1) {
        chunks.push({
          mappingId: item.id,
          kelas_id: item.kelas_id,
          mapel: item.mapel.trim(),
          guru_id: item.guru_id,
          size: 1,
        });
      }
    }
  }
  return chunks;
}

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Generator Jadwal Semi-Otomatis (multi-restart constraint-based greedy + swap-repair).
 * - Mengunci slot P2ATQ & guru yang sudah terpakai di luar kelas reguler (mis. jadwal P2ATQ kelompok).
 * - Menghormati aturan guru berhalangan per (hari, jam).
 * - Tidak pernah menghasilkan bentrok guru atau kelas.
 */
export function generateJadwalDraft(params: {
  mappings: LoadMappingItem[];
  config: GeneratorConfig;
  /** Slot kelas reguler yang terkunci (mis. dari kbm_slot_p2atq): `${hari}|${jam}|${kelas_id}` */
  lockedClassSlots: Set<string>;
  /** Guru yang sudah terjadwal tetap di luar generator (mis. P2ATQ kelompok): `${hari}|${jam}|${guru_id}` */
  preoccupiedGuruSlots: Set<string>;
  seed?: number;
  maxAttempts?: number;
}): GenerateDraftResult {
  const {
    mappings,
    config,
    lockedClassSlots,
    preoccupiedGuruSlots,
    seed = Date.now(),
    maxAttempts = 45,
  } = params;

  const validMappings = mappings.filter(
    (m) => m.kelas_id > 0 && m.guru_id > 0 && m.mapel.trim() !== '' && m.jp > 0
  );
  const baseChunks = expandMappingToChunks(validMappings);
  const totalRequestedJp = baseChunks.reduce((acc, c) => acc + c.size, 0);

  if (baseChunks.length === 0 || config.activeDays.length === 0 || config.maxJam < 1) {
    return {
      placed: [],
      unplaced: [],
      totalRequestedJp,
      totalPlacedJp: 0,
      attemptsRun: 0,
    };
  }

  // Hitung beban per guru & per kelas untuk heuristik most-constrained-first
  const guruLoad = new Map<number, number>();
  const kelasLoad = new Map<number, number>();
  for (const c of baseChunks) {
    guruLoad.set(c.guru_id, (guruLoad.get(c.guru_id) || 0) + c.size);
    kelasLoad.set(c.kelas_id, (kelasLoad.get(c.kelas_id) || 0) + c.size);
  }

  const blockedSetByGuru = new Map<number, Set<string>>();
  for (const [gidStr, slots] of Object.entries(config.blockedSlotsByGuru)) {
    blockedSetByGuru.set(Number(gidStr), new Set(slots));
  }

  const isGuruBlocked = (guruId: number, hari: number, jam: number): boolean => {
    const s = blockedSetByGuru.get(guruId);
    if (s && s.has(`${hari}|${jam}`)) return true;
    return preoccupiedGuruSlots.has(`${hari}|${jam}|${guruId}`);
  };

  let bestPlaced: DraftSlot[] = [];
  let bestUnplaced: UnplacedChunk[] = [];
  let bestScore = -Infinity;
  let attemptsRun = 0;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    attemptsRun = attempt + 1;
    const rng = createRng(seed + attempt * 7919);

    // Track state
    const classOcc = new Map<string, DraftSlot>(); // `${hari}|${jam}|${kelas_id}`
    const guruOcc = new Set<string>(); // `${hari}|${jam}|${guru_id}`
    const mapelPerDayCount = new Map<string, number>(); // `${kelas_id}|${hari}|${mapel}`
    const guruPerDayCount = new Map<string, number>(); // `${guru_id}|${hari}`
    const kelasPerDayCount = new Map<string, number>(); // `${kelas_id}|${hari}`

    const canPlace = (c: Chunk, hari: number, startJam: number): boolean => {
      if (startJam + c.size - 1 > config.maxJam) return false;
      for (let off = 0; off < c.size; off++) {
        const jam = startJam + off;
        const ck = `${hari}|${jam}|${c.kelas_id}`;
        if (lockedClassSlots.has(ck) || classOcc.has(ck)) return false;
        const gk = `${hari}|${jam}|${c.guru_id}`;
        if (guruOcc.has(gk) || isGuruBlocked(c.guru_id, hari, jam)) return false;
      }
      return true;
    };

    const placeChunk = (c: Chunk, hari: number, startJam: number): DraftSlot[] => {
      const created: DraftSlot[] = [];
      for (let off = 0; off < c.size; off++) {
        const jam = startJam + off;
        const slot: DraftSlot = {
          kelas_id: c.kelas_id,
          hari,
          jam,
          mapel: c.mapel,
          guru_id: c.guru_id,
          mappingId: c.mappingId,
        };
        classOcc.set(`${hari}|${jam}|${c.kelas_id}`, slot);
        guruOcc.add(`${hari}|${jam}|${c.guru_id}`);
        created.push(slot);
      }
      const mk = `${c.kelas_id}|${hari}|${c.mapel.toLowerCase()}`;
      mapelPerDayCount.set(mk, (mapelPerDayCount.get(mk) || 0) + 1);
      const gd = `${c.guru_id}|${hari}`;
      guruPerDayCount.set(gd, (guruPerDayCount.get(gd) || 0) + c.size);
      const kd = `${c.kelas_id}|${hari}`;
      kelasPerDayCount.set(kd, (kelasPerDayCount.get(kd) || 0) + c.size);
      return created;
    };

    // Sort chunks most-constrained-first with tiny randomization on restarts
    const ordered = [...baseChunks].sort((a, b) => {
      if (a.size !== b.size) return b.size - a.size;
      const gBlocksA = blockedSetByGuru.get(a.guru_id)?.size || 0;
      const gBlocksB = blockedSetByGuru.get(b.guru_id)?.size || 0;
      const weightA = (guruLoad.get(a.guru_id) || 0) * 1.4 + (kelasLoad.get(a.kelas_id) || 0) + gBlocksA * 1.8;
      const weightB = (guruLoad.get(b.guru_id) || 0) * 1.4 + (kelasLoad.get(b.kelas_id) || 0) + gBlocksB * 1.8;
      if (attempt === 0) return weightB - weightA;
      return weightB - weightA + (rng() - 0.5) * 6;
    });

    const unplaced: Chunk[] = [];
    let sameDayPenalty = 0;

    for (const chunk of ordered) {
      const candidates: Array<{ hari: number; startJam: number; cost: number }> = [];
      for (const hari of config.activeDays) {
        const mk = `${chunk.kelas_id}|${hari}|${chunk.mapel.toLowerCase()}`;
        const repeatCount = mapelPerDayCount.get(mk) || 0;
        const gDay = guruPerDayCount.get(`${chunk.guru_id}|${hari}`) || 0;
        const kDay = kelasPerDayCount.get(`${chunk.kelas_id}|${hari}`) || 0;

        for (let jam = 1; jam <= config.maxJam - chunk.size + 1; jam++) {
          if (!canPlace(chunk, hari, jam)) continue;
          let cost = 0;
          if (config.avoidSameDayRepeat && repeatCount > 0) {
            cost += 120 * repeatCount;
          }
          // Prefer even distribution across days for both teacher & class
          cost += gDay * 5 + kDay * 3;
          // Slightly prefer filling earlier hours first (leaves clean gaps at end of day)
          cost += jam * 1.1;
          // For 2-JP blocks, mildly prefer odd starting hours (1-2, 3-4, 5-6, 7-8)
          if (chunk.size === 2 && jam % 2 === 1) {
            cost -= 4;
          }
          // Small noise for diverse solutions across restarts
          cost += rng() * 3.5;
          candidates.push({ hari, startJam: jam, cost });
        }
      }

      if (candidates.length === 0) {
        unplaced.push(chunk);
        continue;
      }

      candidates.sort((a, b) => a.cost - b.cost);
      const chosen = candidates[0];
      const mk = `${chunk.kelas_id}|${chosen.hari}|${chunk.mapel.toLowerCase()}`;
      if ((mapelPerDayCount.get(mk) || 0) > 0) sameDayPenalty += 1;
      placeChunk(chunk, chosen.hari, chosen.startJam);
    }

    // Simple 1-step swap-repair for any unplaced chunk (size 1 or 2)
    const stillUnplaced: UnplacedChunk[] = [];
    for (const chunk of unplaced) {
      let repaired = false;

      if (chunk.size === 1) {
        // Try moving an existing size-1 slot of the same class to another free position
        for (const hari of config.activeDays) {
          if (repaired) break;
          for (let jam = 1; jam <= config.maxJam; jam++) {
            if (repaired) break;
            if (isGuruBlocked(chunk.guru_id, hari, jam)) continue;
            if (guruOcc.has(`${hari}|${jam}|${chunk.guru_id}`)) continue;
            const ck = `${hari}|${jam}|${chunk.kelas_id}`;
            if (lockedClassSlots.has(ck)) continue;
            const occupant = classOcc.get(ck);
            if (!occupant) {
              placeChunk(chunk, hari, jam);
              repaired = true;
              break;
            }
            // Try relocating occupant elsewhere
            for (const h2 of config.activeDays) {
              if (repaired) break;
              for (let j2 = 1; j2 <= config.maxJam; j2++) {
                const ck2 = `${h2}|${j2}|${occupant.kelas_id}`;
                if (lockedClassSlots.has(ck2) || classOcc.has(ck2)) continue;
                if (isGuruBlocked(occupant.guru_id, h2, j2)) continue;
                if (guruOcc.has(`${h2}|${j2}|${occupant.guru_id}`)) continue;

                // Perform swap
                classOcc.delete(ck);
                guruOcc.delete(`${hari}|${jam}|${occupant.guru_id}`);
                classOcc.set(ck2, { ...occupant, hari: h2, jam: j2 });
                guruOcc.add(`${h2}|${j2}|${occupant.guru_id}`);
                placeChunk(chunk, hari, jam);
                repaired = true;
                break;
              }
            }
          }
        }
      }

      if (!repaired) {
        // Determine a helpful human-readable reason
        const freeClassSlots = config.activeDays.reduce((sum, h) => {
          for (let j = 1; j <= config.maxJam; j++) {
            const ck = `${h}|${j}|${chunk.kelas_id}`;
            if (!lockedClassSlots.has(ck) && !classOcc.has(ck)) sum += 1;
          }
          return sum;
        }, 0);

        const reason =
          freeClassSlots < chunk.size
            ? 'Slot kosong di kelas tidak cukup'
            : chunk.size === 2
              ? 'Tidak ada 2 jam berurutan bebas bentrok (coba ubah ke 1 JP)'
              : 'Guru bentrok atau berhalangan di seluruh slot kosong kelas';

        stillUnplaced.push({
          ...chunk,
          reason,
        });
      }
    }

    const placedList = Array.from(classOcc.values());
    const placedJp = placedList.length;
    const score = placedJp * 1000 - stillUnplaced.length * 50 - sameDayPenalty * 10;

    if (score > bestScore) {
      bestScore = score;
      bestPlaced = placedList;
      bestUnplaced = stillUnplaced;
    }

    // Perfect solution found!
    if (stillUnplaced.length === 0 && sameDayPenalty === 0) {
      break;
    }
  }

  return {
    placed: bestPlaced,
    unplaced: bestUnplaced,
    totalRequestedJp,
    totalPlacedJp: bestPlaced.length,
    attemptsRun,
  };
}
