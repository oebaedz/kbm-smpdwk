import { toJpeg, toPng } from 'html-to-image';
import jsPDF from 'jspdf';
import autoTable, { type Styles } from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type { RekapPeriodMode, RekapRawRow, SchoolProfile } from '../types/kbm.ts';
import { renderRekapSummaryChartsDataUrl } from './rekapChartUtils.ts';
import {
  DEFAULT_PERSEN_COLORS,
  formatShortDateIndo,
  getPersenBadgeColors,
  hexToRgb,
  REKAP_FOOTNOTE_AUTO_HADIR_LIBUR,
  REKAP_FOOTNOTE_MURNI_KBM,
  type PersenColorConfig,
  type RekapDisplaySummary,
} from './rekapUtils.ts';

export function formatTanggalIndo(dateStr: string): string {
  if (!dateStr) return '-';
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

export function formatTanggalTanpaHariIndo(dateStr: string): string {
  if (!dateStr) return '-';
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

export function formatPersenIndo(val: number): string {
  return `${val.toFixed(1).replace('.', ',')}%`;
}

export async function renderElementToImage(
  element: HTMLElement,
  format: 'png' | 'jpeg'
): Promise<string> {
  const options = {
    quality: 0.95,
    pixelRatio: 2,
    backgroundColor: '#FFFFFF',
    skipFonts: true,
  };
  if (format === 'jpeg') {
    return toJpeg(element, options);
  }
  return toPng(element, options);
}

export function triggerDownloadDataUrl(dataUrl: string, filename: string): void {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function exportRekapExcel(
  summaries: RekapDisplaySummary[],
  rawRows: RekapRawRow[],
  startDate: string,
  endDate: string,
  filenamePrefix: string,
  includePiket = false,
  autoHadirLibur = true
): void {
  const wb = XLSX.utils.book_new();
  const footnote = autoHadirLibur
    ? REKAP_FOOTNOTE_AUTO_HADIR_LIBUR
    : REKAP_FOOTNOTE_MURNI_KBM;

  const summarySheetData = summaries.map((s, idx) => ({
    No: idx + 1,
    Kode: s.guru_kode,
    'Nama Guru': s.guru_nama,
    Hadir: s.hadir_eff,
    Izin: s.izin_eff,
    Sakit: s.sakit_eff,
    Alpha: s.alpha_eff,
    Cuti: s.cuti_eff,
    [includePiket ? 'Jam Efektif (+Piket)' : 'Jam Efektif']: s.jam_efektif,
    'Persentase Hadir (%)': s.jam_efektif > 0 ? Number(s.persentase_eff.toFixed(1)) : 0,
    'Jam Piket Hadir': s.piket_hadir,
    'Total Jam Piket': s.piket_total,
    'Ganti Cuti Hadir': s.ganti_hadir,
    'Total Ganti Cuti': s.ganti_total,
    'Termasuk Piket': includePiket ? 'Ya' : 'Tidak',
    'Ketentuan Libur': autoHadirLibur ? 'Auto-Hadir Libur' : 'Murni KBM Efektif',
  }));

  const wsSummary = XLSX.utils.json_to_sheet(summarySheetData);
  XLSX.utils.sheet_add_aoa(wsSummary, [[''], [`Catatan: ${footnote}`]], { origin: -1 });
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Rekap Guru');

  const rawSheetData = rawRows.map((r) => ({
    Tanggal: r.tanggal,
    Kelas: r.kelas_nama,
    Jenis: r.kelas_jenis,
    Jam: r.jam,
    'Kode Guru': r.guru_kode,
    'Nama Guru': r.guru_nama,
    'Menggantikan (Cuti)': r.cuti_dari_guru_nama || '-',
    Status: r.status,
    'Guru Pengganti': r.pengganti_guru_nama || '-',
    Tugas: r.tugas || '-',
    Keterangan: r.keterangan || '',
  }));

  const wsRaw = XLSX.utils.json_to_sheet(rawSheetData);
  XLSX.utils.book_append_sheet(wb, wsRaw, 'Data Mentah');

  XLSX.writeFile(wb, `${filenamePrefix}_${startDate}_sd_${endDate}.xlsx`);
}

export function exportRekapCSV(
  summaries: RekapDisplaySummary[],
  rawRows: RekapRawRow[],
  startDate: string,
  endDate: string,
  filenamePrefix: string,
  includePiket = false,
  autoHadirLibur = true
): void {
  const summaryLines = [
    [
      'REKAP KEHADIRAN GURU',
      `${startDate} s.d. ${endDate}`,
      includePiket ? 'Termasuk Jam Piket' : 'Tanpa Jam Piket',
      autoHadirLibur ? REKAP_FOOTNOTE_AUTO_HADIR_LIBUR : REKAP_FOOTNOTE_MURNI_KBM,
    ],
    [
      'Kode',
      'Nama Guru',
      'Hadir',
      'Izin',
      'Sakit',
      'Alpha',
      'Cuti',
      'Jam Efektif',
      'Persentase (%)',
      'Piket Hadir',
      'Total Piket',
      'Ganti Hadir',
      'Total Ganti',
    ],
    ...summaries.map((s) => [
      s.guru_kode,
      s.guru_nama,
      s.hadir_eff,
      s.izin_eff,
      s.sakit_eff,
      s.alpha_eff,
      s.cuti_eff,
      s.jam_efektif,
      s.jam_efektif > 0 ? s.persentase_eff.toFixed(1) : '0.0',
      s.piket_hadir,
      s.piket_total,
      s.ganti_hadir,
      s.ganti_total,
    ]),
    [],
    ['DATA MENTAH'],
    [
      'Tanggal',
      'Kelas',
      'Jenis',
      'Jam',
      'Kode Guru',
      'Nama Guru',
      'Menggantikan (Cuti)',
      'Status',
      'Guru Pengganti',
      'Tugas',
      'Keterangan',
    ],
    ...rawRows.map((r) => [
      r.tanggal,
      r.kelas_nama,
      r.kelas_jenis,
      r.jam,
      r.guru_kode,
      r.guru_nama,
      r.cuti_dari_guru_nama || '-',
      r.status,
      r.pengganti_guru_nama || '-',
      r.tugas || '-',
      r.keterangan || '',
    ]),
  ];

  const csvContent = summaryLines
    .map((row) =>
      row
        .map((cell) => {
          const str = String(cell ?? '');
          return `"${str.replace(/"/g, '""')}"`;
        })
        .join(',')
    )
    .join('\n');

  const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  triggerDownloadDataUrl(url, `${filenamePrefix}_${startDate}_sd_${endDate}.csv`);
  URL.revokeObjectURL(url);
}

async function loadLogoAsDataUrl(url: string): Promise<string | null> {
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('data:image/')) {
    return trimmed;
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    return null;
  }

  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const done = (res: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(res);
    };
    const timer = window.setTimeout(() => done(null), 3500);
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const w = img.naturalWidth || 128;
        const h = img.naturalHeight || 128;
        const maxDim = 256;
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return done(null);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        done(canvas.toDataURL('image/png'));
      } catch {
        done(null);
      }
    };
    img.onerror = () => done(null);
    img.src = trimmed;
  });
}

export interface PdfQrSignature {
  code: string;
  qrDataUrl: string;
  approvedAt?: string | null;
}

export interface ExportRekapPdfOptions {
  summaries: RekapDisplaySummary[];
  rawRows: RekapRawRow[];
  startDate: string;
  endDate: string;
  title: string;
  filenamePrefix: string;
  mode: 'all' | 'single';
  periodMode?: RekapPeriodMode;
  periodLabel: string;
  includePiket: boolean;
  autoHadirLibur?: boolean;
  schoolProfile?: SchoolProfile;
  persenColors?: PersenColorConfig;
  printDate?: string;
  qrSignature?: PdfQrSignature | null;
}

export async function exportRekapPDF(
  options: ExportRekapPdfOptions
): Promise<{ rawOmitted: boolean }> {
  const {
    summaries,
    rawRows,
    startDate,
    endDate,
    title,
    filenamePrefix,
    mode,
    periodMode,
    periodLabel,
    includePiket,
    autoHadirLibur = true,
    schoolProfile,
    persenColors = DEFAULT_PERSEN_COLORS,
    printDate,
    qrSignature,
  } = options;

  const exportRows =
    mode === 'all' && !includePiket
      ? summaries.filter((s) => s.jam_efektif > 0 || s.ganti_total > 0)
      : summaries;
  const showGantiCol = exportRows.some((s) => s.ganti_total > 0);

  // Selalu 1 halaman A4 Portrait (210 x 297 mm)
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  const pageH = 297;
  const marginX = 10;
  const usableW = pageW - marginX * 2; // 190 mm

  // ========================
  // KOP SEKOLAH
  // ========================
  let y = 9;
  const logoDataUrl = schoolProfile?.logo_url
    ? await loadLogoAsDataUrl(schoolProfile.logo_url)
    : null;

  const hasSchoolHeader = Boolean(
    schoolProfile &&
      (schoolProfile.nama_sekolah.trim() ||
        schoolProfile.yayasan.trim() ||
        schoolProfile.alamat.trim() ||
        logoDataUrl)
  );

  if (hasSchoolHeader && schoolProfile) {
    const kopStartY = y;
    const logoSize = 18;
    const textCenterX = logoDataUrl ? marginX + logoSize + (usableW - logoSize) / 2 : pageW / 2;
    const maxTextW = logoDataUrl ? usableW - logoSize - 6 : usableW - 4;

    if (logoDataUrl) {
      try {
        doc.addImage(logoDataUrl, 'PNG', marginX, kopStartY + 0.5, logoSize, logoSize, undefined, 'FAST');
      } catch {
        // Lewati logo bila gagal dirender oleh jsPDF
      }
    }

    let textY = kopStartY + 4;
    if (schoolProfile.yayasan.trim()) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.setTextColor(71, 85, 105);
      doc.text(schoolProfile.yayasan.trim().toUpperCase(), textCenterX, textY, {
        align: 'center',
        maxWidth: maxTextW,
      });
      textY += 4.3;
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12.5);
    doc.setTextColor(15, 23, 42);
    doc.text(
      (schoolProfile.nama_sekolah.trim() || 'LAPORAN KBM SEKOLAH').toUpperCase(),
      textCenterX,
      textY,
      { align: 'center', maxWidth: maxTextW }
    );
    textY += 4.1;

    const metaParts = [
      schoolProfile.alamat.trim(),
      schoolProfile.npsn.trim() ? `NPSN: ${schoolProfile.npsn.trim()}` : '',
      schoolProfile.telepon.trim() ? `Telp. ${schoolProfile.telepon.trim()}` : '',
    ].filter(Boolean);
    if (metaParts.length > 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.9);
      doc.setTextColor(71, 85, 105);
      doc.text(metaParts.join(' · '), textCenterX, textY, {
        align: 'center',
        maxWidth: maxTextW,
      });
      textY += 3.3;
    }

    const contactParts = [
      schoolProfile.email.trim(),
      schoolProfile.website.trim(),
      schoolProfile.tahun_ajaran.trim() ? `Tahun Ajaran ${schoolProfile.tahun_ajaran.trim()}` : '',
    ].filter(Boolean);
    if (contactParts.length > 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.6);
      doc.setTextColor(100, 116, 139);
      doc.text(contactParts.join(' · '), textCenterX, textY, {
        align: 'center',
        maxWidth: maxTextW,
      });
      textY += 2.8;
    }

    const kopBottom = Math.max(textY + 1.5, logoDataUrl ? kopStartY + logoSize + 2.2 : textY + 1.5);
    doc.setDrawColor(15, 118, 110);
    doc.setLineWidth(0.7);
    doc.line(marginX, kopBottom, pageW - marginX, kopBottom);
    doc.setDrawColor(30, 41, 59);
    doc.setLineWidth(0.25);
    doc.line(marginX, kopBottom + 1.0, pageW - marginX, kopBottom + 1.0);
    y = kopBottom + 5.8;
  } else {
    y = 14;
  }

  // ========================
  // JUDUL & META PERIODE
  // ========================
  const cleanMonthLabel = periodLabel.replace(/^Bulanan\s*·\s*/i, '').trim() || periodLabel;
  if (mode === 'all' && periodMode === 'bulanan') {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(71, 85, 105);
    doc.text('REKAPITULASI KEHADIRAN GURU', pageW / 2, y, { align: 'center' });
    y += 5.4;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14.5);
    doc.setTextColor(15, 23, 42);
    doc.text(`BULAN ${cleanMonthLabel.toUpperCase()}`, pageW / 2, y, { align: 'center' });
    y += 4.3;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(71, 85, 105);
    doc.text(`Periode: ${formatShortDateIndo(startDate)} s.d. ${formatShortDateIndo(endDate)}`, pageW / 2, y, {
      align: 'center',
    });
    y += 4.0;
  } else {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.8);
    doc.setTextColor(15, 23, 42);
    doc.text(title.toUpperCase(), pageW / 2, y, { align: 'center' });
    y += 4.3;

    if (periodMode === 'bulanan') {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.setTextColor(15, 23, 42);
      doc.text(`BULAN ${cleanMonthLabel.toUpperCase()}`, pageW / 2, y, { align: 'center' });
      y += 4.1;
    }

    const subtitleParts = [
      `Periode: ${formatShortDateIndo(startDate)} s.d. ${formatShortDateIndo(endDate)}`,
      periodMode !== 'bulanan' && periodLabel ? `(${periodLabel})` : '',
    ].filter(Boolean);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.3);
    doc.setTextColor(71, 85, 105);
    doc.text(subtitleParts.join(' '), pageW / 2, y, { align: 'center' });
    y += 4.2;
  }

  // ========================
  // GRAFIK RINGKASAN 3 PANEL (MODE ALL)
  // ========================
  const totals = exportRows.reduce(
    (acc, s) => {
      acc.efektif += s.jam_efektif;
      acc.hadir += s.hadir_eff;
      acc.izin += s.izin_eff;
      acc.sakit += s.sakit_eff;
      acc.alpha += s.alpha_eff;
      acc.cuti += s.cuti_eff;
      acc.piketHadir += s.piket_hadir;
      acc.piketTotal += s.piket_total;
      acc.gantiHadir += s.ganti_hadir;
      acc.gantiTotal += s.ganti_total;
      return acc;
    },
    {
      efektif: 0,
      hadir: 0,
      izin: 0,
      sakit: 0,
      alpha: 0,
      cuti: 0,
      piketHadir: 0,
      piketTotal: 0,
      gantiHadir: 0,
      gantiTotal: 0,
    }
  );
  const totalPct = totals.efektif > 0 ? (totals.hadir / totals.efektif) * 100 : 0;

  if (mode === 'all') {
    const chartDataUrl = renderRekapSummaryChartsDataUrl({
      summaries: exportRows,
      totals,
      persenColors,
    });
    if (chartDataUrl) {
      const chartH = (usableW * 260) / 1140; // rasio tepat 1140x260
      try {
        doc.addImage(chartDataUrl, 'PNG', marginX, y, usableW, chartH, undefined, 'FAST');
        y += chartH + 4;
      } catch {
        // Lanjutkan tanpa grafik bila canvas gagal dirender
      }
    }
  }

  // ========================
  // TABEL (AUTO-SCALE 1 HALAMAN PORTRAIT)
  // ========================
  const signatureReserve = qrSignature ? 45 : 40;
  const bottomMargin = 13;
  const availH = pageH - y - signatureReserve - bottomMargin;
  let finalTableY = y;
  let rawOmitted = false;

  if (mode === 'all') {
    const totalRowCount = Math.max(1, exportRows.length + 2);
    const targetRowH = availH / totalRowCount;
    let fontSize = 7.6;
    let cellPadding = 1.45;
    if (targetRowH < 3.4) {
      fontSize = 4.6;
      cellPadding = 0.35;
    } else if (targetRowH < 4.3) {
      fontSize = 5.4;
      cellPadding = 0.48;
    } else if (targetRowH < 5.2) {
      fontSize = 6.1;
      cellPadding = 0.68;
    } else if (targetRowH < 6.2) {
      fontSize = 6.8;
      cellPadding = 0.95;
    }

    const fmtNum = (val: number) => (val === 0 ? '-' : String(val));

    const headCols = [
      'No',
      'Nama Guru',
      includePiket ? 'Jam Efektif*' : 'Jam Efektif',
      'Hadir',
      'Izin',
      'Sakit',
      'Alpha',
      'Cuti',
      'Piket',
      ...(showGantiCol ? ['Ganti'] : []),
      'Persentase',
    ];
    const pctColIdx = showGantiCol ? 10 : 9;

    const bodyRows = exportRows.map((s, idx) => {
      const row = [
        String(idx + 1),
        s.guru_nama,
        fmtNum(s.jam_efektif),
        fmtNum(s.hadir_eff),
        fmtNum(s.izin_eff),
        fmtNum(s.sakit_eff),
        fmtNum(s.alpha_eff),
        fmtNum(s.cuti_eff),
        s.piket_total > 0 ? `${s.piket_hadir}/${s.piket_total}` : '',
      ];
      if (showGantiCol) {
        row.push(s.ganti_total > 0 ? `${s.ganti_hadir}/${s.ganti_total}` : '-');
      }
      row.push(s.jam_efektif > 0 ? formatPersenIndo(s.persentase_eff) : '-');
      return row;
    });

    const footRow: Array<string | { content: string; colSpan?: number; styles?: { halign?: 'left' | 'center' | 'right' } }> = [
      { content: 'TOTAL / RATA-RATA', colSpan: 2, styles: { halign: 'center' } },
      fmtNum(totals.efektif),
      fmtNum(totals.hadir),
      fmtNum(totals.izin),
      fmtNum(totals.sakit),
      fmtNum(totals.alpha),
      fmtNum(totals.cuti),
      totals.piketTotal > 0 ? `${totals.piketHadir}/${totals.piketTotal}` : '',
    ];
    if (showGantiCol) {
      footRow.push(totals.gantiTotal > 0 ? `${totals.gantiHadir}/${totals.gantiTotal}` : '-');
    }
    footRow.push(totals.efektif > 0 ? formatPersenIndo(totalPct) : '-');

    // Total lebar kolom tepat = 190 mm
    const columnStyles: { [key: string]: Partial<Styles> } = showGantiCol
      ? {
          0: { cellWidth: 8, halign: 'center' },
          1: { cellWidth: 55, halign: 'left' },
          2: { cellWidth: 19, halign: 'center', fontStyle: 'bold' },
          3: { cellWidth: 12, halign: 'center' },
          4: { cellWidth: 11, halign: 'center' },
          5: { cellWidth: 11, halign: 'center' },
          6: { cellWidth: 12, halign: 'center' },
          7: { cellWidth: 11, halign: 'center' },
          8: { cellWidth: 16, halign: 'center' },
          9: { cellWidth: 16, halign: 'center' },
          10: { cellWidth: 19, halign: 'center', fontStyle: 'bold' },
        }
      : {
          0: { cellWidth: 8, halign: 'center' },
          1: { cellWidth: 70, halign: 'left' },
          2: { cellWidth: 19, halign: 'center', fontStyle: 'bold' },
          3: { cellWidth: 12, halign: 'center' },
          4: { cellWidth: 11, halign: 'center' },
          5: { cellWidth: 11, halign: 'center' },
          6: { cellWidth: 12, halign: 'center' },
          7: { cellWidth: 11, halign: 'center' },
          8: { cellWidth: 17, halign: 'center' },
          9: { cellWidth: 19, halign: 'center', fontStyle: 'bold' },
        };

    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX, bottom: signatureReserve + bottomMargin },
      tableWidth: usableW,
      pageBreak: 'avoid',
      rowPageBreak: 'avoid',
      head: [headCols],
      body: bodyRows,
      foot: [footRow],
      showFoot: 'lastPage',
      styles: {
        fontSize,
        cellPadding: { top: cellPadding, bottom: cellPadding, left: 1.15, right: 1.15 },
        lineColor: [226, 232, 240],
        lineWidth: 0.15,
        textColor: [30, 41, 59],
        overflow: 'ellipsize',
        valign: 'middle',
        halign: 'center',
      },
      headStyles: {
        fillColor: [15, 118, 110],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        halign: 'center',
        cellPadding: { top: Math.max(1.2, cellPadding), bottom: Math.max(1.2, cellPadding), left: 0.9, right: 0.9 },
      },
      footStyles: {
        fillColor: [241, 245, 249],
        textColor: [15, 23, 42],
        fontStyle: 'bold',
        halign: 'center',
        lineColor: [203, 213, 225],
        lineWidth: 0.2,
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      columnStyles,
      didParseCell: (data) => {
        if (data.section === 'head') {
          data.cell.styles.halign = 'center';
        }
        if (data.section === 'body' && data.column.index === pctColIdx) {
          const s = exportRows[data.row.index];
          if (s) {
            const colors = getPersenBadgeColors(
              s.persentase_eff,
              s.jam_efektif > 0,
              persenColors
            );
            data.cell.styles.textColor = colors.textRgb;
            data.cell.styles.fillColor = colors.bgRgb;
          }
        }
        if (data.section === 'foot' && data.column.index === pctColIdx) {
          const colors = getPersenBadgeColors(totalPct, totals.efektif > 0, persenColors);
          data.cell.styles.halign = 'center';
          data.cell.styles.textColor = colors.textRgb;
          data.cell.styles.fillColor = colors.bgRgb;
        }
      },
    });

    finalTableY =
      (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 40;
    rawOmitted = rawRows.length > 0;
  } else {
    const single = exportRows[0];
    if (single) {
      const singleShowGanti = single.ganti_total > 0;
      const singlePctIdx = singleShowGanti ? 9 : 8;
      const singleHead = [
        'Nama Guru',
        includePiket ? 'Jam Efektif*' : 'Jam Efektif',
        'Hadir',
        'Izin',
        'Sakit',
        'Alpha',
        'Cuti',
        'Piket',
        ...(singleShowGanti ? ['Ganti'] : []),
        'Persentase',
      ];
      const singleFmtNum = (val: number) => (val === 0 ? '-' : String(val));
      const singleBody = [
        single.guru_nama,
        singleFmtNum(single.jam_efektif),
        singleFmtNum(single.hadir_eff),
        singleFmtNum(single.izin_eff),
        singleFmtNum(single.sakit_eff),
        singleFmtNum(single.alpha_eff),
        singleFmtNum(single.cuti_eff),
        single.piket_total > 0 ? `${single.piket_hadir}/${single.piket_total}` : '',
        ...(singleShowGanti
          ? [single.ganti_total > 0 ? `${single.ganti_hadir}/${single.ganti_total}` : '-']
          : []),
        single.jam_efektif > 0 ? formatPersenIndo(single.persentase_eff) : '-',
      ];

      autoTable(doc, {
        startY: y,
        margin: { left: marginX, right: marginX },
        tableWidth: usableW,
        head: [singleHead],
        body: [singleBody],
        styles: { fontSize: 7.4, cellPadding: 1.8, halign: 'center', valign: 'middle' },
        headStyles: { fillColor: [15, 118, 110], textColor: [255, 255, 255], fontStyle: 'bold', halign: 'center' },
        columnStyles: singleShowGanti
          ? {
              0: { cellWidth: 55, halign: 'left', fontStyle: 'bold' },
              1: { cellWidth: 19 },
              2: { cellWidth: 13 },
              3: { cellWidth: 12 },
              4: { cellWidth: 12 },
              5: { cellWidth: 12 },
              6: { cellWidth: 12 },
              7: { cellWidth: 16 },
              8: { cellWidth: 17 },
              9: { cellWidth: 22, fontStyle: 'bold' },
            }
          : {
              0: { cellWidth: 64, halign: 'left', fontStyle: 'bold' },
              1: { cellWidth: 20 },
              2: { cellWidth: 14 },
              3: { cellWidth: 13 },
              4: { cellWidth: 13 },
              5: { cellWidth: 13 },
              6: { cellWidth: 13 },
              7: { cellWidth: 18 },
              8: { cellWidth: 22, fontStyle: 'bold' },
            },
        didParseCell: (data) => {
          if (data.section === 'head') {
            data.cell.styles.halign = 'center';
          }
          if (data.section === 'body' && data.column.index === singlePctIdx) {
            const colors = getPersenBadgeColors(
              single.persentase_eff,
              single.jam_efektif > 0,
              persenColors
            );
            data.cell.styles.textColor = colors.textRgb;
            data.cell.styles.fillColor = colors.bgRgb;
          }
        },
      });
      finalTableY =
        (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 18;
    }

    const detailRows = includePiket
      ? rawRows
      : rawRows.filter((r) => r.kelas_jenis !== 'piket');
    const detailAvailH = pageH - (finalTableY + 9) - signatureReserve - bottomMargin;
    const maxDetailRows = Math.max(0, Math.floor((detailAvailH - 6) / 4.2));
    const shownDetail = detailRows.slice(0, maxDetailRows);
    rawOmitted = detailRows.length > shownDetail.length;

    if (shownDetail.length > 0) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(30, 41, 59);
      doc.text(
        rawOmitted
          ? `Rincian Absensi (${shownDetail.length} dari ${detailRows.length} baris ditampilkan agar muat 1 halaman)`
          : `Rincian Absensi (${shownDetail.length} baris)`,
        marginX,
        finalTableY + 6
      );

      autoTable(doc, {
        startY: finalTableY + 8,
        margin: { left: marginX, right: marginX, bottom: signatureReserve + bottomMargin },
        tableWidth: usableW,
        head: [['Tanggal', 'Kelas', 'Jam', 'Status', 'Keterangan', 'Tugas', 'Pengganti']],
        body: shownDetail.map((r) => [
          r.tanggal,
          r.kelas_nama,
          String(r.jam),
          r.status,
          r.keterangan || '-',
          r.tugas || '-',
          r.pengganti_guru_nama || '-',
        ]),
        styles: {
          fontSize: 6.4,
          cellPadding: { top: 0.7, bottom: 0.7, left: 1.2, right: 1.2 },
          overflow: 'ellipsize',
          lineColor: [226, 232, 240],
          lineWidth: 0.12,
        },
        headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold' },
        alternateRowStyles: { fillColor: [248, 250, 252] },
      });

      finalTableY =
        (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ??
        finalTableY + 20;
    }
  }

  // ========================
  // LEGENDA WARNA (KIRI) & TTD KEPALA SEKOLAH / QR (KANAN)
  // ========================
  const sigTopY = Math.min(pageH - signatureReserve - bottomMargin + 2, Math.max(finalTableY + 6, pageH - (qrSignature ? 56 : 51)));

  let legY = sigTopY + 3;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.6);
  doc.setTextColor(71, 85, 105);
  doc.text('Keterangan Warna Persentase:', marginX, legY);
  legY += 3.2;

  const legendItems: Array<{ label: string; hex: string }> = [
    { label: '100%', hex: persenColors.perfect },
    { label: '< 100%', hex: persenColors.good },
    { label: '< 90%', hex: persenColors.warn },
    { label: '< 80%', hex: persenColors.danger },
  ];

  let legX = marginX;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.4);
  for (const item of legendItems) {
    const rgb = hexToRgb(item.hex);
    doc.setFillColor(rgb[0], rgb[1], rgb[2]);
    doc.roundedRect(legX, legY - 2.1, 2.8, 2.8, 0.4, 0.4, 'F');
    doc.setTextColor(51, 65, 85);
    doc.text(item.label, legX + 3.8, legY + 0.1);
    legX += 17;
  }

  legY += 5.2;
  doc.setFontSize(6.2);
  doc.setTextColor(100, 116, 139);
  doc.text(
    autoHadirLibur ? REKAP_FOOTNOTE_AUTO_HADIR_LIBUR : REKAP_FOOTNOTE_MURNI_KBM,
    marginX,
    legY
  );
  legY += 3.2;
  doc.text(
    includePiket
      ? '*Jam Efektif & Persentase mencakup jam mengajar + jam piket.'
      : 'Jam Efektif & Persentase hanya menghitung jam mengajar (tanpa piket).',
    marginX,
    legY
  );
  legY += 3.2;
  doc.setTextColor(100, 116, 139);
  doc.text('Tanda (-) pada tabel berarti tidak ada jam pada kategori tersebut.', marginX, legY);

  // Blok Kanan: TTD Kepala Sekolah (dengan QR bila sudah disahkan)
  const sigCenterX = pageW - marginX - 33;
  let rightY = sigTopY + 3;
  const kotaTtd = schoolProfile?.kota?.trim() || '';
  const tanggalTtd = formatTanggalTanpaHariIndo(printDate || endDate);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.6);
  doc.setTextColor(30, 41, 59);
  doc.text(kotaTtd ? `${kotaTtd}, ${tanggalTtd}` : tanggalTtd, sigCenterX, rightY, {
    align: 'center',
  });
  rightY += 3.8;
  doc.text('Kepala Sekolah,', sigCenterX, rightY, { align: 'center' });

  let nameY = rightY + 19;
  if (qrSignature?.qrDataUrl) {
    const qrSize = 20;
    try {
      doc.addImage(
        qrSignature.qrDataUrl,
        'PNG',
        sigCenterX - qrSize / 2,
        rightY + 1.8,
        qrSize,
        qrSize,
        undefined,
        'FAST'
      );
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(5.4);
      doc.setTextColor(15, 118, 110);
      doc.text('Scan untuk verifikasi', sigCenterX, rightY + qrSize + 3.9, {
        align: 'center',
      });
      nameY = rightY + qrSize + 7.5;
    } catch {
      nameY = rightY + 19;
    }
  }

  const kepalaName = schoolProfile?.kepala_sekolah?.trim() || '';
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.1);
  doc.setTextColor(15, 23, 42);
  if (kepalaName) {
    doc.text(kepalaName, sigCenterX, nameY, { align: 'center', maxWidth: 66 });
    const nameWidth = Math.min(62, Math.max(36, doc.getTextWidth(kepalaName)));
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.25);
    doc.line(sigCenterX - nameWidth / 2, nameY + 1.1, sigCenterX + nameWidth / 2, nameY + 1.1);
  } else {
    doc.setFont('helvetica', 'normal');
    doc.text('( ........................................ )', sigCenterX, nameY, {
      align: 'center',
    });
  }

  // Footer resmi untuk validitas dokumen
  const footerLineY = pageH - 10.5;
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.line(marginX, footerLineY, pageW - marginX, footerLineY);

  const footerSchoolParts = [
    schoolProfile?.nama_sekolah?.trim() || 'Sistem Laporan KBM',
    schoolProfile?.npsn?.trim() ? `NPSN ${schoolProfile.npsn.trim()}` : '',
    schoolProfile?.website?.trim() || schoolProfile?.email?.trim() || '',
  ].filter(Boolean);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.2);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `${footerSchoolParts.join('  ·  ')}  —  Dokumen resmi digenerate otomatis oleh Sistem Laporan KBM`,
    marginX,
    footerLineY + 4.2,
    { maxWidth: 138 }
  );

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(qrSignature ? 15 : 100, qrSignature ? 118 : 116, qrSignature ? 110 : 139);
  const footerRightText = qrSignature
    ? `Terverifikasi Digital  ·  Cetak ${tanggalTtd}  ·  Hal. 1/1`
    : `Cetak ${tanggalTtd}  ·  Hal. 1/1`;
  doc.text(footerRightText, pageW - marginX, footerLineY + 4.2, { align: 'right' });

  while (doc.getNumberOfPages() > 1) {
    doc.deletePage(doc.getNumberOfPages());
  }

  doc.save(`${filenamePrefix}_${startDate}_sd_${endDate}.pdf`);
  return { rawOmitted };
}
