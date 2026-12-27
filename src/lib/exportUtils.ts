import { toJpeg, toPng } from 'html-to-image';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import type { RekapGuruSummary, RekapRawRow } from '../types/kbm.ts';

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
  summaries: RekapGuruSummary[],
  rawRows: RekapRawRow[],
  startDate: string,
  endDate: string,
  filenamePrefix: string
): void {
  const wb = XLSX.utils.book_new();

  const summarySheetData = summaries.map((s) => ({
    Kode: s.guru_kode,
    'Nama Guru': s.guru_nama,
    Hadir: s.hadir,
    Izin: s.izin,
    Sakit: s.sakit,
    Alpha: s.alpha,
    Cuti: s.cuti,
    'Total Jam Mengajar': s.total_mengajar,
    'Persentase Hadir (%)': Number(s.persentase.toFixed(1)),
    'Jam Piket Hadir': s.piket_hadir,
    'Total Jam Piket': s.piket_total,
  }));

  const wsSummary = XLSX.utils.json_to_sheet(summarySheetData);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Rekap Guru');

  const rawSheetData = rawRows.map((r) => ({
    Tanggal: r.tanggal,
    Kelas: r.kelas_nama,
    Jenis: r.kelas_jenis,
    Jam: r.jam,
    'Kode Guru': r.guru_kode,
    'Nama Guru': r.guru_nama,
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
  summaries: RekapGuruSummary[],
  rawRows: RekapRawRow[],
  startDate: string,
  endDate: string,
  filenamePrefix: string
): void {
  const summaryLines = [
    ['REKAP KEHADIRAN GURU', `${startDate} s.d. ${endDate}`],
    [
      'Kode',
      'Nama Guru',
      'Hadir',
      'Izin',
      'Sakit',
      'Alpha',
      'Cuti',
      'Total Jam Mengajar',
      'Persentase (%)',
      'Piket Hadir',
      'Total Piket',
    ],
    ...summaries.map((s) => [
      s.guru_kode,
      s.guru_nama,
      s.hadir,
      s.izin,
      s.sakit,
      s.alpha,
      s.cuti,
      s.total_mengajar,
      s.persentase.toFixed(1),
      s.piket_hadir,
      s.piket_total,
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

export function exportRekapPDF(
  summaries: RekapGuruSummary[],
  rawRows: RekapRawRow[],
  startDate: string,
  endDate: string,
  title: string,
  filenamePrefix: string
): { rawOmitted: boolean } {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  doc.setFontSize(14);
  doc.text(title, 14, 16);
  doc.setFontSize(10);
  doc.setTextColor(100);
  doc.text(`Periode: ${startDate} s.d. ${endDate}`, 14, 22);

  autoTable(doc, {
    startY: 27,
    head: [
      [
        'Kode',
        'Nama Guru',
        'Hadir',
        'Izin',
        'Sakit',
        'Alpha',
        'Cuti',
        'Mengajar',
        'Persentase',
        'Piket',
      ],
    ],
    body: summaries.map((s) => [
      s.guru_kode,
      s.guru_nama,
      String(s.hadir),
      String(s.izin),
      String(s.sakit),
      String(s.alpha),
      String(s.cuti),
      String(s.total_mengajar),
      s.total_mengajar > 0 ? formatPersenIndo(s.persentase) : '—',
      `${s.piket_hadir}/${s.piket_total}`,
    ]),
    styles: { fontSize: 8.5, cellPadding: 2 },
    headStyles: { fillColor: [15, 118, 110] },
  });

  const rawOmitted = rawRows.length > 400;
  if (rawRows.length > 0 && !rawOmitted) {
    doc.addPage();
    doc.setFontSize(12);
    doc.setTextColor(20);
    doc.text('Lampiran Data Mentah Kehadiran', 14, 16);

    autoTable(doc, {
      startY: 22,
      head: [['Tanggal', 'Kelas', 'Jam', 'Guru', 'Status', 'Pengganti', 'Tugas', 'Keterangan']],
      body: rawRows.map((r) => [
        r.tanggal,
        r.kelas_nama,
        String(r.jam),
        r.guru_nama,
        r.status,
        r.pengganti_guru_nama || '-',
        r.tugas || '-',
        r.keterangan || '',
      ]),
      styles: { fontSize: 7.5, cellPadding: 1.5 },
      headStyles: { fillColor: [30, 41, 59] },
    });
  }

  doc.save(`${filenamePrefix}_${startDate}_sd_${endDate}.pdf`);
  return { rawOmitted };
}
