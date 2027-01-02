// Supabase Edge Function: send-jadwal-reminder
// Dipanggil oleh pg_cron (dengan header x-cron-secret) atau manual dari Admin.
// Mengambil gambar harian yang sudah di-pre-render dari bucket Storage "jadwal-harian"
// lalu mengirimkannya ke grup WAHA melalui Edge Function "send-waha".
//
// Secrets yang diperlukan di Supabase Edge Functions:
//   - SUPABASE_URL (otomatis tersedia)
//   - SUPABASE_SERVICE_ROLE_KEY (otomatis tersedia)
//   - CRON_SECRET (nilai acak rahasia, sama dengan header di pg_cron)
//   - WAHA_EDGE_FUNCTION (opsional, default: "send-waha")

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const HARI_NAMES = ['Ahad', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
};

function getWibToday(): string {
  const now = new Date();
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(now); // YYYY-MM-DD
}

function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function getDow(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Ahad..6=Sabtu
}

function formatDateIndo(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function formatJamRanges(jams: number[]): string {
  const uniq = Array.from(new Set(jams)).sort((a, b) => a - b);
  if (uniq.length === 0) return '-';
  const parts: string[] = [];
  let s = uniq[0];
  let e = uniq[0];
  for (let i = 1; i < uniq.length; i++) {
    if (uniq[i] === e + 1) e = uniq[i];
    else {
      parts.push(s === e ? `${s}` : `${s}–${e}`);
      s = uniq[i];
      e = uniq[i];
    }
  }
  parts.push(s === e ? `${s}` : `${s}–${e}`);
  return parts.join(', ');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    const cronSecret = Deno.env.get('CRON_SECRET') || '';
    const wahaFnName = Deno.env.get('WAHA_EDGE_FUNCTION') || 'send-waha';

    const admin = createClient(supabaseUrl, serviceRoleKey);

    // Validasi akses: header x-cron-secret ATAU JWT admin aktif
    const reqSecret = req.headers.get('x-cron-secret') || '';
    let authorized = Boolean(cronSecret && reqSecret === cronSecret);

    if (!authorized) {
      const authHeader = req.headers.get('authorization') || '';
      const token = authHeader.replace(/^Bearer\s+/i, '');
      if (token) {
        const { data: userRes } = await admin.auth.getUser(token);
        if (userRes?.user?.id) {
          const { data: prof } = await admin
            .from('kbm_profil')
            .select('peran, aktif')
            .eq('pengguna_id', userRes.user.id)
            .maybeSingle();
          if (prof?.peran === 'admin' && prof?.aktif) {
            authorized = true;
          }
        }
      }
    }

    if (!authorized) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = await req.json().catch(() => ({} as Record<string, unknown>));
    const force = body?.force === true;

    const { data: settings, error: setErr } = await admin
      .from('kbm_reminder_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();

    if (setErr || !settings) {
      throw new Error('Pengaturan reminder belum tersedia. Jalankan migrasi 009.');
    }

    if (!settings.aktif && !force) {
      return new Response(JSON.stringify({ ok: true, skipped: true, reason: 'Reminder nonaktif' }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (!settings.group_chat_id) {
      throw new Error('Grup WA tujuan belum dipilih di pengaturan reminder.');
    }

    const todayWib = getWibToday();
    const targetDate =
      typeof body?.targetDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.targetDate)
        ? body.targetDate
        : settings.mode_hari === 'hari_ini'
          ? todayWib
          : addDays(todayWib, 1);

    const dow = getDow(targetDate);

    // Cek kalender libur & Jumat
    const { data: liburRow } = await admin
      .from('kbm_libur')
      .select('tipe, keterangan')
      .eq('tanggal', targetDate)
      .maybeSingle();

    if (settings.skip_libur && liburRow?.tipe === 'libur' && !force) {
      const msg = `Dilewati: ${targetDate} libur (${liburRow.keterangan || '-'}).`;
      await admin
        .from('kbm_reminder_settings')
        .update({ last_sent_at: new Date().toISOString(), last_sent_status: msg })
        .eq('id', 1);
      return new Response(JSON.stringify({ ok: true, skipped: true, reason: msg }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (settings.skip_jumat && dow === 5 && liburRow?.tipe !== 'buka_khusus' && !force) {
      const msg = `Dilewati: ${targetDate} adalah hari Jumat.`;
      await admin
        .from('kbm_reminder_settings')
        .update({ last_sent_at: new Date().toISOString(), last_sent_status: msg })
        .eq('id', 1);
      return new Response(JSON.stringify({ ok: true, skipped: true, reason: msg }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Cek apakah ada Jam Musiman aktif untuk targetDate (mis. Ramadhan / Ujian)
    let activeMusiman: {
      id: number;
      nama: string;
      jam_list?: Array<{ jam?: string; seninSabtu?: string; ahad?: string }>;
      keterangan?: string;
    } | null = null;
    try {
      const { data: musimanRows, error: musErr } = await admin
        .from('kbm_jam_musiman')
        .select('id, nama, tanggal_mulai, tanggal_selesai, jam_list, keterangan')
        .eq('aktif', true)
        .lte('tanggal_mulai', targetDate)
        .gte('tanggal_selesai', targetDate)
        .order('tanggal_mulai', { ascending: false })
        .order('tanggal_selesai', { ascending: true });
      if (!musErr && Array.isArray(musimanRows) && musimanRows.length > 0) {
        activeMusiman = musimanRows[0];
      }
    } catch {
      // Tabel opsional (migrasi 013)
    }

    // Ambil gambar pre-rendered dari Storage bucket "jadwal-harian"
    // Jika Jam Musiman aktif, prioritaskan gambar khusus musiman/{id}/hari-{dow}.jpg
    let filePath = `hari-${dow}.jpg`;
    let usedMusimanImage = false;
    let fileBlob: Blob | null = null;

    if (activeMusiman) {
      const musimanPath = `musiman/${activeMusiman.id}/hari-${dow}.jpg`;
      const { data: mBlob, error: mErr } = await admin.storage
        .from('jadwal-harian')
        .download(musimanPath);
      if (!mErr && mBlob) {
        filePath = musimanPath;
        fileBlob = mBlob;
        usedMusimanImage = true;
      }
    }

    if (!fileBlob) {
      const { data: defaultBlob, error: dlErr } = await admin.storage
        .from('jadwal-harian')
        .download(`hari-${dow}.jpg`);
      if (dlErr || !defaultBlob) {
        throw new Error(
          `Gambar "hari-${dow}.jpg" belum ada di Storage. Klik "Perbarui Gambar Harian" di menu Admin → Jadwal → Reminder & Harian.`
        );
      }
      fileBlob = defaultBlob;
    }

    const base64 = arrayBufferToBase64(await fileBlob.arrayBuffer());
    const dataUrl = `data:image/jpeg;base64,${base64}`;

    // Siapkan catatan jam khusus bila ada Jam Musiman aktif
    let jamInfoText = '';
    if (activeMusiman) {
      const list = Array.isArray(activeMusiman.jam_list) ? activeMusiman.jam_list : [];
      const firstSlot = list[0];
      const lastSlot = list[list.length - 1];
      const pickTime = (slot?: { seninSabtu?: string; ahad?: string }) =>
        dow === 0 ? slot?.ahad || slot?.seninSabtu || '' : slot?.seninSabtu || slot?.ahad || '';
      const startPart = pickTime(firstSlot).split(/[–-]/)[0]?.trim() || '';
      const endParts = pickTime(lastSlot).split(/[–-]/);
      const endPart = (endParts[1] || endParts[0] || '').trim();
      const rangeStr = startPart && endPart ? `${startPart}–${endPart}` : '';
      jamInfoText = `⏰ *Jam Khusus (${activeMusiman.nama})*${rangeStr ? `: ${rangeStr}` : ''}`;
      if (!usedMusimanImage && list.length > 0) {
        const detailLines = list
          .map((jr) => `  Jam ${jr.jam}: ${pickTime(jr)}`)
          .filter((s) => !s.endsWith(': '));
        if (detailLines.length > 0) {
          jamInfoText += `\n${detailLines.join('\n')}`;
        }
      }
    }

    // Ambil daftar guru piket aktif untuk caption
    const { data: piketRows } = await admin
      .from('kbm_piket')
      .select('guru_id, jam_awal, jam_akhir, berlaku_mulai, kbm_guru(nama, aktif)')
      .eq('hari', dow)
      .lte('berlaku_mulai', targetDate)
      .order('berlaku_mulai', { ascending: false });

    const piketByGuru = new Map<number, { nama: string; latest: string; jams: number[] }>();
    for (const r of piketRows || []) {
      const g = r.kbm_guru as { nama?: string; aktif?: boolean } | null;
      if (g && g.aktif === false) continue;
      const cur = piketByGuru.get(r.guru_id);
      if (!cur) {
        const jams: number[] = [];
        for (let j = r.jam_awal; j <= r.jam_akhir; j++) jams.push(j);
        piketByGuru.set(r.guru_id, { nama: g?.nama || 'Guru', latest: r.berlaku_mulai, jams });
      } else if (r.berlaku_mulai === cur.latest) {
        for (let j = r.jam_awal; j <= r.jam_akhir; j++) cur.jams.push(j);
      }
    }

    const piketLines = Array.from(piketByGuru.values())
      .sort((a, b) => a.nama.localeCompare(b.nama, 'id'))
      .map((p) => `• ${p.nama} (Jam ${formatJamRanges(p.jams)})`);

    // Ambil info guru cuti & pengganti aktif pada targetDate (hanya yang punya jadwal di hari tsb)
    let cutiLines: string[] = [];
    let { data: cutiRows, error: cutiErr } = await admin
      .from('kbm_cuti_pengalihan')
      .select(
        'id, guru_cuti_id, keterangan, kelas_id, kelas:kbm_kelas(nama), guru_cuti:kbm_guru!kbm_cuti_pengalihan_guru_cuti_id_fkey(nama), pengganti:kbm_guru!kbm_cuti_pengalihan_pengganti_guru_id_fkey(nama)'
      )
      .lte('tanggal_mulai', targetDate)
      .gte('tanggal_selesai', targetDate);

    if (cutiErr && (cutiErr.message || '').toLowerCase().includes('kelas_id')) {
      const retry = await admin
        .from('kbm_cuti_pengalihan')
        .select(
          'id, guru_cuti_id, keterangan, guru_cuti:kbm_guru!kbm_cuti_pengalihan_guru_cuti_id_fkey(nama), pengganti:kbm_guru!kbm_cuti_pengalihan_pengganti_guru_id_fkey(nama)'
        )
        .lte('tanggal_mulai', targetDate)
        .gte('tanggal_selesai', targetDate);
      cutiRows = retry.data as typeof cutiRows;
    }

    if (Array.isArray(cutiRows) && cutiRows.length > 0) {
      // Resolusi jadwal efektif pada targetDate untuk memastikan guru cuti benar-benar mengajar hari itu
      const { data: jadwalRows } = await admin
        .from('kbm_jadwal')
        .select('id, kelas_id, jam, hari, guru_id, berlaku_mulai, kbm_kelas!inner(aktif, jenis)')
        .in('hari', [dow, -1])
        .lte('berlaku_mulai', targetDate)
        .eq('kbm_kelas.aktif', true)
        .neq('kbm_kelas.jenis', 'piket');

      type EffectiveSlot = {
        id: number;
        kelas_id: number;
        jam: number;
        hari: number;
        guru_id: number;
        berlaku_mulai: string;
      };
      const bestSlotByKelasJam = new Map<string, EffectiveSlot>();
      for (const jr of (jadwalRows || []) as Array<Record<string, unknown>>) {
        const kelasId = Number(jr.kelas_id);
        const jam = Number(jr.jam);
        const hariVal = Number(jr.hari);
        const guruId = Number(jr.guru_id);
        const rowId = Number(jr.id);
        const berlaku = String(jr.berlaku_mulai || '');
        if (!kelasId || !jam || !guruId) continue;

        const key = `${kelasId}|${jam}`;
        const prev = bestSlotByKelasJam.get(key);
        const isBetter =
          !prev ||
          (hariVal === dow && prev.hari !== dow) ||
          (hariVal === prev.hari && berlaku > prev.berlaku_mulai) ||
          (hariVal === prev.hari && berlaku === prev.berlaku_mulai && rowId > prev.id);
        if (isBetter) {
          bestSlotByKelasJam.set(key, {
            id: rowId,
            kelas_id: kelasId,
            jam,
            hari: hariVal,
            guru_id: guruId,
            berlaku_mulai: berlaku,
          });
        }
      }

      const defaultRuleByGuru = new Map<number, (typeof cutiRows)[number]>();
      const overrideRuleByGuruKelas = new Map<string, (typeof cutiRows)[number]>();
      for (const c of cutiRows) {
        const guruCutiId = Number((c as { guru_cuti_id?: number }).guru_cuti_id);
        const kelasId = (c as { kelas_id?: number | null }).kelas_id;
        if (!guruCutiId) continue;
        if (kelasId && Number(kelasId) > 0) {
          overrideRuleByGuruKelas.set(`${guruCutiId}|${Number(kelasId)}`, c);
        } else {
          defaultRuleByGuru.set(guruCutiId, c);
        }
      }

      const matchedRules = new Set<(typeof cutiRows)[number]>();
      for (const slot of bestSlotByKelasJam.values()) {
        const matched =
          overrideRuleByGuruKelas.get(`${slot.guru_id}|${slot.kelas_id}`) ??
          defaultRuleByGuru.get(slot.guru_id);
        if (matched) matchedRules.add(matched);
      }

      const effectiveCutiRows = cutiRows.filter((c) => matchedRules.has(c));
      cutiLines = effectiveCutiRows.flatMap((c) => {
        const gc = c.guru_cuti as { nama?: string } | null;
        const gp = c.pengganti as { nama?: string } | null;
        const kl = (c as { kelas?: { nama?: string } | null }).kelas;
        const kelasSuffix = kl?.nama ? ` (Khusus ${kl.nama})` : '';
        return [
          `• Cuti: ${gc?.nama || 'Guru'}${kelasSuffix}`,
          `  Pengganti: ${gp?.nama || '-'}`,
        ];
      });
    }

    // Ambil nama sekolah untuk placeholder {sekolah}
    const { data: sekolahRow } = await admin
      .from('kbm_sekolah_profil')
      .select('nama_sekolah')
      .eq('id', 1)
      .maybeSingle();
    const schoolName = typeof sekolahRow?.nama_sekolah === 'string' ? sekolahRow.nama_sekolah.trim() : '';

    const labelWaktu = settings.mode_hari === 'hari_ini' ? 'Hari Ini' : 'Besok';
    const judul = `REMINDER JADWAL ${labelWaktu.toUpperCase()}`;
    const tanggalIndo = formatDateIndo(targetDate);
    const defaultTemplate = ['*{judul}*', '{hari}, {tanggal}', '{piket_section}', '{cuti_section}'].join('\n');
    const activeTemplate =
      typeof settings.caption_template === 'string' && settings.caption_template.trim()
        ? settings.caption_template
        : defaultTemplate;

    const piketSection =
      piketLines.length > 0 ? `\n*Guru Piket:*\n${piketLines.join('\n')}` : '';
    const cutiSection =
      cutiLines.length > 0 ? `\n*Pengganti Guru Cuti:*\n${cutiLines.join('\n')}` : '';
    const hasJamPlaceholder = activeTemplate.includes('{jam_info}');

    let renderedCaption = activeTemplate
      .replaceAll('{judul}', judul)
      .replaceAll('{label_waktu}', labelWaktu)
      .replaceAll('{hari}', HARI_NAMES[dow])
      .replaceAll('{tanggal}', tanggalIndo)
      .replaceAll('{sekolah}', schoolName)
      .replaceAll('{jam_info}', jamInfoText)
      .replaceAll('{piket}', piketLines.length > 0 ? piketLines.join('\n') : '-')
      .replaceAll('{piket_section}', piketSection)
      .replaceAll('{cuti}', cutiLines.length > 0 ? cutiLines.join('\n') : '-')
      .replaceAll('{cuti_section}', cutiSection)
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (jamInfoText && !hasJamPlaceholder) {
      renderedCaption = `${renderedCaption}\n\n${jamInfoText}`;
    }

    // Kirim melalui Edge Function send-waha
    const fnRes = await fetch(`${supabaseUrl}/functions/v1/${wahaFnName}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${serviceRoleKey}`,
      },
      body: JSON.stringify({
        target: settings.group_chat_id,
        message: renderedCaption,
        image: dataUrl,
        filename: `jadwal-${HARI_NAMES[dow].toLowerCase()}-${targetDate}.jpg`,
      }),
    });

    const fnBody = await fnRes.text();
    if (!fnRes.ok) {
      throw new Error(`send-waha gagal (${fnRes.status}): ${fnBody.slice(0, 200)}`);
    }

    const okMsg = `Terkirim: ${HARI_NAMES[dow]}, ${targetDate} ke ${settings.group_name || settings.group_chat_id}`;
    await admin
      .from('kbm_reminder_settings')
      .update({
        last_sent_at: new Date().toISOString(),
        last_sent_status: okMsg,
        updated_at: new Date().toISOString(),
      })
      .eq('id', 1);

    return new Response(JSON.stringify({ ok: true, status: okMsg }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return new Response(JSON.stringify({ ok: false, error: msg }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
