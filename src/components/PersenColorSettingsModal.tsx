import React, { useState } from 'react';
import { Palette, RotateCcw, X } from 'lucide-react';
import {
  COLOR_PRESET_SWATCHES,
  DEFAULT_PERSEN_COLORS,
  getPersenBadgeColors,
  type PersenColorConfig,
} from '../lib/rekapUtils.ts';
import { formatPersenIndo } from '../lib/exportUtils.ts';

interface PersenColorSettingsModalProps {
  open: boolean;
  value: PersenColorConfig;
  onSave: (next: PersenColorConfig) => void;
  onClose: () => void;
}

const COLOR_TIERS: Array<{
  key: keyof PersenColorConfig;
  label: string;
  desc: string;
  samplePct: number;
}> = [
  {
    key: 'perfect',
    label: '100%',
    desc: 'Kehadiran penuh tanpa absen',
    samplePct: 100,
  },
  {
    key: 'good',
    label: '90% – <100%',
    desc: 'Baik (di bawah 100%, minimal 90%)',
    samplePct: 94.5,
  },
  {
    key: 'warn',
    label: '< 90%',
    desc: 'Perlu perhatian (80% s.d. <90%)',
    samplePct: 85.0,
  },
  {
    key: 'danger',
    label: '< 80%',
    desc: 'Rendah (di bawah 80%)',
    samplePct: 72.5,
  },
];

export const PersenColorSettingsModal: React.FC<PersenColorSettingsModalProps> = ({
  open,
  value,
  onSave,
  onClose,
}) => {
  const [draft, setDraft] = useState<PersenColorConfig>(value);

  React.useEffect(() => {
    if (open) setDraft(value);
  }, [open, value]);

  if (!open) return null;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(draft);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-[1px] p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="persen-color-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSave}
        className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white shadow-xl overflow-hidden max-h-[92vh] flex flex-col"
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 sm:px-5 py-3.5">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-teal-50 text-teal-700 shrink-0">
              <Palette className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="persen-color-modal-title"
                className="text-sm sm:text-base font-bold text-slate-900 truncate"
              >
                Atur Warna Persentase Hadir
              </h2>
              <p className="text-[11px] text-slate-500">
                Diterapkan ke tabel, kartu mobile, grafik tren, dan PDF rekap.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pengaturan warna"
            className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 min-h-[36px] min-w-[36px] inline-flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto">
          {COLOR_TIERS.map((tier) => {
            const hex = draft[tier.key];
            const preview = getPersenBadgeColors(tier.samplePct, true, draft);
            return (
              <div
                key={tier.key}
                className="rounded-xl border border-slate-200 bg-slate-50/50 p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs sm:text-sm font-bold text-slate-900">
                      {tier.label}
                    </div>
                    <div className="text-[11px] text-slate-500">{tier.desc}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className="rounded-lg border px-2 py-0.5 text-xs font-mono font-bold tabular-nums"
                      style={{
                        color: preview.textHex,
                        backgroundColor: preview.bgHex,
                        borderColor: preview.borderHex,
                      }}
                    >
                      {formatPersenIndo(tier.samplePct)}
                    </span>
                    <label className="relative inline-flex items-center cursor-pointer" title={`Pilih warna untuk ${tier.label}`}>
                      <input
                        type="color"
                        aria-label={`Warna ${tier.label}`}
                        value={hex}
                        onChange={(e) =>
                          setDraft((prev) => ({ ...prev, [tier.key]: e.target.value }))
                        }
                        className="h-8 w-10 cursor-pointer rounded-lg border border-slate-300 bg-white p-0.5"
                      />
                    </label>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {COLOR_PRESET_SWATCHES.map((swatch) => {
                      const active = hex.toLowerCase() === swatch.toLowerCase();
                      return (
                        <button
                          key={swatch}
                          type="button"
                          onClick={() =>
                            setDraft((prev) => ({ ...prev, [tier.key]: swatch }))
                          }
                          aria-label={`Pilih preset warna ${swatch}`}
                          className={`h-6 w-6 rounded-full border transition-transform ${
                            active
                              ? 'scale-110 border-slate-900 ring-2 ring-slate-900/20'
                              : 'border-white shadow-xs hover:scale-105'
                          }`}
                          style={{ backgroundColor: swatch }}
                        />
                      );
                    })}
                  </div>
                  <span className="font-mono text-[10px] uppercase text-slate-500">
                    {hex}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-4 sm:px-5 py-3">
          <button
            type="button"
            onClick={() => setDraft({ ...DEFAULT_PERSEN_COLORS })}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[38px]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Bawaan
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[38px]"
            >
              Batal
            </button>
            <button
              type="submit"
              className="rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 min-h-[38px]"
            >
              Simpan Warna
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
