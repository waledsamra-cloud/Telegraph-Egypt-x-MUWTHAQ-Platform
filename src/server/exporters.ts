import ExcelJS from 'exceljs';
import {
  AlignmentType,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import PDFDocument from 'pdfkit';
import fs from 'node:fs';
import { preparePdfText } from '../domain/arabicShaper.ts';
import { formatMinorCurrency } from '../domain/finance.ts';
import type { FinanceContract, FinanceInvoice, KpiReport } from '../domain/types.ts';

const DEJAVU_REGULAR = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
const DEJAVU_BOLD = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';

function reportDisplayTitle(report: KpiReport): { en: string; ar: string } {
  return report.reportType === 'video_telegraph'
    ? {
        en: 'Telegraph Egypt — Video Production and Editing',
        ar: 'تليجراف مصر — إنتاج ومونتاج الفيديو',
      }
    : {
        en: 'Mohamed Fouda — Script Writing',
        ar: 'محمد فودة — كتابة الإسكربتات',
      };
}

/**
 * Generates real XLSX workbook conforming to MUWTHAQ BUSINESS / MONTHLY KPI SUBMISSION FORM (§9):
 * - RTL sheet view enabled
 * - Sections: Production Team, Monthly Production, Production by week
 * - Bilingual EN + AR in the same cell
 * - Clickable Files, Social, and Script hyperlinks
 * - ZERO internal staff names (no Shalaby, no editors)
 */
export async function exportKpiReportToXlsx(report: KpiReport): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Telegraph Egypt x MUWTHAQ Platform';
  wb.created = new Date();

  const title = reportDisplayTitle(report);
  const ws = wb.addWorksheet('KPI Submission', {
    views: [{ rightToLeft: true }],
  });

  ws.columns = [
    { key: 'idx', width: 8 },
    { key: 'week', width: 12 },
    { key: 'date', width: 16 },
    { key: 'code', width: 18 },
    { key: 'title', width: 42 },
    { key: 'type', width: 18 },
    { key: 'lang', width: 10 },
    { key: 'status', width: 20 },
    { key: 'files', width: 28 },
    { key: 'social', width: 28 },
    { key: 'script', width: 28 },
  ];

  // Header Banner
  const headerRow = ws.addRow(['MUWTHAQ BUSINESS / MONTHLY KPI SUBMISSION FORM']);
  ws.mergeCells(`A${headerRow.number}:K${headerRow.number}`);
  headerRow.font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF04739B' } };
  headerRow.alignment = { horizontal: 'center', vertical: 'middle' };
  headerRow.height = 28;

  // Section 1: Production Team
  ws.addRow([]);
  const sec1 = ws.addRow(['Production Team / فريق الإنتاج']);
  sec1.font = { bold: true, size: 12, color: { argb: 'FF04739B' } };
  ws.addRow(['Name / الاسم', `${title.en}\n${title.ar}`]);
  ws.addRow(['Period / الفترة', `${report.monthKey} (Closing: ${report.closingDateYmd})`]);
  ws.addRow([
    'Work Type / نوع العمل',
    report.reportType === 'video_telegraph'
      ? 'Video Production & Editing / إنتاج ومونتاج الفيديو'
      : 'Script Writing / كتابة الإسكربتات',
  ]);
  ws.addRow(['Report Version / إصدار التقرير', `v${report.versionNumber}${report.isSupplementary ? ' (Supplementary / تكميلي)' : ''}`]);

  // Section 2: Monthly Production Summary
  const includedItems = report.items.filter((i) => i.decision === 'included' || i.decision === 'supplementary');
  const achieved = includedItems.length;
  const target = report.monthlyTargetAtClose;
  const pct = target && target > 0 ? `${Math.round((achieved / target) * 1000) / 10}%` : 'غير محدد / Not Set';

  ws.addRow([]);
  const sec2 = ws.addRow(['Monthly Production / الإنتاج الشهري']);
  sec2.font = { bold: true, size: 12, color: { argb: 'FF04739B' } };
  ws.addRow(['Monthly Target / المستهدف الشهري', target ?? 'غير محدد / Not Set']);
  ws.addRow(['Achieved / المنجز المدرج', achieved]);
  ws.addRow(['Variance / العجز أو الزيادة', target !== null ? achieved - target : 'غير محدد']);
  ws.addRow(['Completion % / نسبة الإنجاز', pct]);

  // Section 3: Production by Week
  ws.addRow([]);
  const sec3 = ws.addRow(['Production by week / الإنتاج حسب الأسبوع']);
  sec3.font = { bold: true, size: 12, color: { argb: 'FF04739B' } };
  const wkHead = ws.addRow([
    'Week / الأسبوع',
    'Range / النطاق',
    'Workdays / أيام العمل',
    'Target / المستهدف',
    'Achieved / المنجز',
    'Variance / الفرق',
    '% / النسبة',
  ]);
  wkHead.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  wkHead.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFED8338' } };

  for (const w of report.weeklyAllocationsAtClose) {
    const wAch = includedItems.filter((i) => i.weekIndex === w.weekIndex).length;
    const wPct = w.targetCount > 0 ? `${Math.round((wAch / w.targetCount) * 1000) / 10}%` : 'غير محدد';
    ws.addRow([
      `W${w.weekIndex}`,
      `${w.weekStartYmd} -> ${w.weekEndYmd}`,
      w.workdayCount,
      w.targetCount,
      wAch,
      wAch - w.targetCount,
      wPct,
    ]);
  }

  // Detailed Items Table
  ws.addRow([]);
  const tableHead = ws.addRow([
    '#',
    'Week / الأسبوع',
    'Delivery Date / التسليم',
    'Topic Code / الرمز',
    'Title (EN / AR) / العنوان',
    'Type / النوع',
    'Lang / اللغة',
    'Status / الحالة',
    'Files / الملفات',
    'Social / النشر',
    'Script / الإسكربت',
  ]);
  tableHead.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  tableHead.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF04739B' } };

  includedItems.forEach((item, idx) => {
    const row = ws.addRow([
      idx + 1,
      `W${item.weekIndex}`,
      item.deliveryDateUtc.slice(0, 10),
      item.topicCode,
      `${item.titleEn}\n${item.titleAr}`,
      item.materialType,
      item.language.toUpperCase(),
      `${item.statusLabel} / ${item.publishingStatus}`,
      item.filesLink ? { text: 'Open Files', hyperlink: item.filesLink } : '—',
      item.socialLinks[0] ? { text: 'Open Social', hyperlink: item.socialLinks[0] } : '—',
      item.scriptLink ? { text: 'Open Script', hyperlink: item.scriptLink } : '—',
    ]);
    row.getCell(5).alignment = { wrapText: true, vertical: 'middle' };
    if (item.filesLink) row.getCell(9).font = { color: { argb: 'FF04739B' }, underline: true };
    if (item.socialLinks[0]) row.getCell(10).font = { color: { argb: 'FF04739B' }, underline: true };
    if (item.scriptLink) row.getCell(11).font = { color: { argb: 'FF04739B' }, underline: true };
  });

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

/**
 * Generates real RTL DOCX document conforming to MUWTHAQ BUSINESS / MONTHLY KPI SUBMISSION FORM (§9).
 */
export async function exportKpiReportToDocx(report: KpiReport): Promise<Buffer> {
  const title = reportDisplayTitle(report);
  const includedItems = report.items.filter((i) => i.decision === 'included' || i.decision === 'supplementary');
  const achieved = includedItems.length;
  const target = report.monthlyTargetAtClose;
  const pct = target && target > 0 ? `${Math.round((achieved / target) * 1000) / 10}%` : 'غير محدد / Not Set';

  const itemRows: TableRow[] = [
    new TableRow({
      tableHeader: true,
      children: ['Week', 'Code', 'Title (EN / AR)', 'Delivery', 'Status', 'Links'].map(
        (h) =>
          new TableCell({
            shading: { fill: '04739B' },
            children: [
              new Paragraph({
                children: [new TextRun({ text: h, bold: true, color: 'FFFFFF', size: 20 })],
              }),
            ],
          }),
      ),
    }),
    ...includedItems.map((item) => {
      const linkRuns: Array<TextRun | ExternalHyperlink> = [];
      if (item.filesLink) {
        linkRuns.push(
          new ExternalHyperlink({
            link: item.filesLink,
            children: [new TextRun({ text: 'Files ', color: '04739B', underline: {} })],
          }),
        );
      }
      if (item.socialLinks[0]) {
        linkRuns.push(
          new ExternalHyperlink({
            link: item.socialLinks[0],
            children: [new TextRun({ text: 'Social ', color: 'ED8338', underline: {} })],
          }),
        );
      }
      if (item.scriptLink) {
        linkRuns.push(
          new ExternalHyperlink({
            link: item.scriptLink,
            children: [new TextRun({ text: 'Script', color: '04739B', underline: {} })],
          }),
        );
      }
      if (linkRuns.length === 0) linkRuns.push(new TextRun({ text: '—' }));

      return new TableRow({
        children: [
          new TableCell({ children: [new Paragraph(`W${item.weekIndex}`)] }),
          new TableCell({ children: [new Paragraph(item.topicCode)] }),
          new TableCell({
            children: [
              new Paragraph({ children: [new TextRun({ text: item.titleEn, bold: true })] }),
              new Paragraph({ bidirectional: true, children: [new TextRun({ text: item.titleAr })] }),
            ],
          }),
          new TableCell({ children: [new Paragraph(item.deliveryDateUtc.slice(0, 10))] }),
          new TableCell({ children: [new Paragraph(`${item.statusLabel} · ${item.publishingStatus}`)] }),
          new TableCell({ children: [new Paragraph({ children: linkRuns })] }),
        ],
      });
    }),
  ];

  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            alignment: AlignmentType.CENTER,
            children: [new TextRun({ text: 'MUWTHAQ BUSINESS / MONTHLY KPI SUBMISSION FORM', bold: true, color: '04739B' })],
          }),
          new Paragraph({
            bidirectional: true,
            alignment: AlignmentType.CENTER,
            children: [new TextRun({ text: `${title.ar} — ${title.en}`, bold: true, size: 24 })],
          }),
          new Paragraph({
            bidirectional: true,
            children: [
              new TextRun({
                text: `الفترة: ${report.monthKey} | تاريخ الإغلاق: ${report.closingDateYmd} | الإصدار: v${report.versionNumber}`,
              }),
            ],
          }),
          new Paragraph({
            bidirectional: true,
            children: [
              new TextRun({
                text: `المستهدف الشهري: ${target ?? 'غير محدد'} | المنجز: ${achieved} | النسبة: ${pct}`,
                bold: true,
                color: '04739B',
              }),
            ],
          }),
          new Paragraph({ text: '' }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: itemRows,
          }),
        ],
      },
    ],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}

/**
 * Generates real RTL-capable PDF using PDFKit + DejaVuSans.ttf + Arabic contextual shaping.
 */
export async function exportKpiReportToPdf(report: KpiReport): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const hasDejaVu = fs.existsSync(DEJAVU_REGULAR) && fs.existsSync(DEJAVU_BOLD);
    if (hasDejaVu) {
      doc.registerFont('ArReg', DEJAVU_REGULAR);
      doc.registerFont('ArBold', DEJAVU_BOLD);
    }
    const fontReg = hasDejaVu ? 'ArReg' : 'Helvetica';
    const fontBold = hasDejaVu ? 'ArBold' : 'Helvetica-Bold';

    const title = reportDisplayTitle(report);
    const includedItems = report.items.filter((i) => i.decision === 'included' || i.decision === 'supplementary');
    const achieved = includedItems.length;
    const target = report.monthlyTargetAtClose;
    const pct = target && target > 0 ? `${Math.round((achieved / target) * 1000) / 10}%` : 'Not Set';

    // Top Telegraph Brand Bar
    doc.rect(0, 0, doc.page.width, 64).fill('#04739B');
    doc.fillColor('#FFFFFF').font(fontBold).fontSize(14).text('MUWTHAQ BUSINESS / MONTHLY KPI SUBMISSION FORM', 40, 18, { align: 'center' });
    doc.font(fontReg).fontSize(10).text(`${title.en} | ${preparePdfText(title.ar)}`, 40, 38, { align: 'center' });

    doc.moveDown(2.5);
    doc.fillColor('#0F172A').font(fontBold).fontSize(11).text(`Period: ${report.monthKey}   |   Closing Date: ${report.closingDateYmd}   |   Version: v${report.versionNumber}`);
    doc.moveDown(0.5);
    doc.fillColor('#04739B').font(fontBold).fontSize(11).text(
      `Monthly Target: ${target ?? 'Not Set'}   |   Achieved: ${achieved}   |   Completion: ${pct}`,
    );

    doc.moveDown(1);
    doc.fillColor('#ED8338').font(fontBold).fontSize(11).text('Production by Week');
    doc.moveDown(0.3);
    doc.fillColor('#334155').font(fontReg).fontSize(9.5);
    for (const w of report.weeklyAllocationsAtClose) {
      const wAch = includedItems.filter((i) => i.weekIndex === w.weekIndex).length;
      doc.text(`Week ${w.weekIndex} (${w.weekStartYmd} to ${w.weekEndYmd}) — Workdays: ${w.workdayCount} | Target: ${w.targetCount} | Achieved: ${wAch}`);
    }

    doc.moveDown(1);
    doc.fillColor('#04739B').font(fontBold).fontSize(11).text('Deliverables List');
    doc.moveDown(0.4);
    doc.font(fontReg).fontSize(9).fillColor('#0F172A');

    includedItems.forEach((item, idx) => {
      if (doc.y > 740) doc.addPage();
      doc.font(fontBold).fillColor('#0F172A').text(`${idx + 1}. [${item.topicCode}] W${item.weekIndex} — ${item.titleEn}`);
      doc.font(fontReg).fillColor('#475569').text(preparePdfText(item.titleAr), { align: 'right' });
      doc.fillColor('#64748B').text(
        `Delivered: ${item.deliveryDateUtc.slice(0, 10)} | Type: ${item.materialType} (${item.language.toUpperCase()}) | Status: ${item.statusLabel} / ${item.publishingStatus}`,
      );
      if (item.filesLink) {
        doc.fillColor('#04739B').text(`Files: ${item.filesLink}`, { link: item.filesLink, underline: true });
      }
      if (item.socialLinks[0]) {
        doc.fillColor('#ED8338').text(`Social: ${item.socialLinks[0]}`, { link: item.socialLinks[0], underline: true });
      }
      doc.moveDown(0.5);
    });

    doc.end();
  });
}

/**
 * Generates bilingual progress report text (Arabic or English) for sharing or claim bundles.
 */
export function buildBilingualProgressSummary(report: KpiReport, lang: 'ar' | 'en'): string {
  const title = reportDisplayTitle(report);
  const included = report.items.filter((i) => i.decision === 'included' || i.decision === 'supplementary');
  const achieved = included.length;
  const target = report.monthlyTargetAtClose;
  const pct = target && target > 0 ? `${Math.round((achieved / target) * 1000) / 10}%` : lang === 'ar' ? 'غير محدد' : 'Not Set';

  if (lang === 'ar') {
    const lines = [
      `تقرير الإنجاز الشهري — ${title.ar}`,
      `الشهر: ${report.monthKey} | تاريخ الإغلاق: ${report.closingDateYmd} | الإصدار: v${report.versionNumber}`,
      `المستهدف الشهري: ${target ?? 'غير محدد'} | المنجز المدرج: ${achieved} | نسبة الإنجاز: ${pct}`,
      '',
      'التوزيع الأسبوعي:',
      ...report.weeklyAllocationsAtClose.map((w) => {
        const wAch = included.filter((i) => i.weekIndex === w.weekIndex).length;
        return `- الأسبوع ${w.weekIndex} (${w.weekStartYmd} إلى ${w.weekEndYmd}): المستهدف ${w.targetCount} | المنجز ${wAch}`;
      }),
      '',
      'قائمة المواد المدرجة:',
      ...included.map(
        (i, idx) =>
          `${idx + 1}. [${i.topicCode}] ${i.titleAr} (${i.titleEn}) — تسليم: ${i.deliveryDateUtc.slice(0, 10)} — حالة النشر: ${i.publishingStatus}`,
      ),
    ];
    return lines.join('\n');
  }

  const lines = [
    `Monthly Progress Report — ${title.en}`,
    `Period: ${report.monthKey} | Closing Date: ${report.closingDateYmd} | Version: v${report.versionNumber}`,
    `Monthly Target: ${target ?? 'Not Set'} | Claimed Deliverables: ${achieved} | Completion: ${pct}`,
    '',
    'Weekly Breakdown:',
    ...report.weeklyAllocationsAtClose.map((w) => {
      const wAch = included.filter((i) => i.weekIndex === w.weekIndex).length;
      return `- Week ${w.weekIndex} (${w.weekStartYmd} to ${w.weekEndYmd}): Target ${w.targetCount} | Achieved ${wAch}`;
    }),
    '',
    'Included Deliverables:',
    ...included.map(
      (i, idx) =>
        `${idx + 1}. [${i.topicCode}] ${i.titleEn} / ${i.titleAr} — Delivered: ${i.deliveryDateUtc.slice(0, 10)} — Publishing: ${i.publishingStatus}`,
    ),
  ];
  return lines.join('\n');
}

/**
 * Generates Private Finance Invoice PDF (fixed monthly retainer per contract).
 */
export async function exportInvoiceToPdf(invoice: FinanceInvoice, contract: FinanceContract | undefined): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 45 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const hasDejaVu = fs.existsSync(DEJAVU_REGULAR) && fs.existsSync(DEJAVU_BOLD);
    if (hasDejaVu) {
      doc.registerFont('ArReg', DEJAVU_REGULAR);
      doc.registerFont('ArBold', DEJAVU_BOLD);
    }
    const fontReg = hasDejaVu ? 'ArReg' : 'Helvetica';
    const fontBold = hasDejaVu ? 'ArBold' : 'Helvetica-Bold';

    doc.rect(0, 0, doc.page.width, 72).fill('#04739B');
    doc.fillColor('#FFFFFF').font(fontBold).fontSize(18).text('INVOICE', 45, 22);
    doc.font(fontReg).fontSize(11).text(invoice.invoiceNumber, 45, 44);
    doc.font(fontBold).fontSize(11).text(
      contract ? contract.beneficiaryNameEn : invoice.contractKey,
      45,
      28,
      { align: 'right' },
    );

    doc.moveDown(3);
    doc.fillColor('#0F172A').font(fontBold).fontSize(11).text(`Billing Month: ${invoice.monthKey}`);
    doc.font(fontReg).fontSize(10).text(`Due Date: ${invoice.dueDate}`);
    doc.text(`Status: ${invoice.status.toUpperCase()} | Approval Valid: ${invoice.approvalValid ? 'YES' : 'PENDING'}`);
    doc.moveDown(1);

    doc.font(fontBold).text('From (Sender):');
    doc.font(fontReg).text(preparePdfText(invoice.senderDetails || contract?.senderDetails || 'Not Configured'));
    doc.moveDown(0.5);
    doc.font(fontBold).text('Bill To (Recipient):');
    doc.font(fontReg).text(preparePdfText(invoice.recipientDetails || contract?.recipientDetails || 'Not Configured'));
    doc.moveDown(1);

    doc.rect(45, doc.y, doc.page.width - 90, 56).fill('#F8FAFC').stroke('#CBD5E1');
    const boxY = doc.y + 14;
    doc.fillColor('#0F172A').font(fontBold).fontSize(11).text(
      `Fixed Monthly Retainer (${invoice.contractKey === 'video_telegraph' ? 'Telegraph Egypt — Video Production & Editing' : 'Mohamed Fouda — Script Writing'})`,
      58,
      boxY,
    );
    doc.fillColor('#04739B').font(fontBold).fontSize(14).text(
      formatMinorCurrency(invoice.amountMinor, invoice.currency, 'en'),
      58,
      boxY + 20,
    );

    doc.moveDown(4);
    if (contract?.bankDetails) {
      doc.fillColor('#0F172A').font(fontBold).fontSize(10).text('Bank / Payment Details:');
      doc.font(fontReg).text(preparePdfText(contract.bankDetails));
    }

    doc.end();
  });
}
