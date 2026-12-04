'use strict';

const fs = require('fs');
const path = require('path');
const { ROOT_DIR, formatInr, formatDisplayDate } = require('./config');

let PDFDocument = null;
try {
  PDFDocument = require('pdfkit');
} catch (e) {
  PDFDocument = null;
}

function escapePdfText(str) {
  return String(str || '')
    .replace(/₹/g, 'Rs. ')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

// Pure-Node fallback PDF writer if pdfkit is ever unavailable
function buildFallbackPdfBuffer(lines) {
  const safeLines = lines.slice(0, 54);
  let stream = 'BT\n/F1 10 Tf\n42 795 Td\n14 TL\n';
  for (let i = 0; i < safeLines.length; i++) {
    const txt = escapePdfText(safeLines[i]).slice(0, 96);
    if (i === 0) stream += `(${txt}) Tj\n`;
    else stream += `T* (${txt}) Tj\n`;
  }
  stream += 'ET\n';

  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n',
    `4 0 obj << /Length ${Buffer.byteLength(stream, 'ascii')} >> stream\n${stream}endstream endobj\n`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n'
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'ascii'));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, 'ascii');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'ascii');
}

function generateStandardInvoicePdfBuffer({ invoice, booking, items = [], settings = {} }) {
  const businessName = settings.businessName || 'Fixfly Innovations Pvt. Ltd.';
  const supportEmail = settings.supportEmail || 'info@fixfly.in';
  const helpline = settings.helplinePhone || '+91 9931354354';
  const landline = settings.landlinePhone || '022-6964-7030';
  const regAddr = settings.registeredAddress || 'Sion, Mumbai - 400022';
  const footerTerms = settings.invoiceFooterTerms ||
    'Standard Service Invoice issued in INR. Warranty covers only listed replacement parts/services for the stated duration.';

  const fallbackLines = [
    `${businessName} - SERVICE INVOICE`,
    `Invoice No: ${invoice.invoiceNumber} | Booking ID: ${booking.bookingCode} | Date: ${formatDisplayDate(invoice.issuedAt)}`,
    `Helpline: ${helpline} | Landline: ${landline} | Email: ${supportEmail}`,
    `Office: ${regAddr}`,
    '----------------------------------------------------------------------------------------',
    `Bill To: ${booking.customerName} | Phone: ${booking.customerPhone} | Email: ${booking.customerEmail || '-'}`,
    `Address: ${booking.serviceAddress}`,
    `Device: ${booking.deviceCategory} | Service: ${booking.serviceTitle || 'Doorstep Repair'}`,
    `Technician: ${booking.assignedEngineerName || 'Fixfly Engineer'}${booking.assignedEngineerPhoneShared ? ' (' + booking.assignedEngineerPhoneShared + ')' : ''}`,
    `Work Performed: ${booking.resolutionNote || '-'}`,
    '----------------------------------------------------------------------------------------',
    'ITEMS & WARRANTY COVERAGE:',
    ...items.map((it, idx) =>
      `${idx + 1}. ${it.partName} | Qty ${it.quantity} x ${formatInr(it.unitPrice)} = ${formatInr(it.lineTotal)} | Warranty: ${it.warrantyLabel}${it.warrantyExpiry ? ' (' + formatDisplayDate(it.warrantyStart) + ' to ' + formatDisplayDate(it.warrantyExpiry) + ')' : ''}`
    ),
    `Service / Labour Charge: ${formatInr(invoice.serviceCharge)} | Warranty: ${invoice.serviceWarrantyLabel || 'No Warranty'}${invoice.serviceWarrantyExpiry ? ' (Valid till ' + formatDisplayDate(invoice.serviceWarrantyExpiry) + ')' : ''}`,
    Number(invoice.otherCharges || 0) > 0 ? `Other Approved Charges: ${formatInr(invoice.otherCharges)}` : null,
    '----------------------------------------------------------------------------------------',
    `Subtotal: ${formatInr(invoice.subtotal)}`,
    Number(invoice.discount || 0) > 0 ? `Discount: - ${formatInr(invoice.discount)}` : null,
    `Grand Total: ${formatInr(invoice.grandTotal)}`,
    `Amount Paid: ${formatInr(invoice.amountPaid)} (${invoice.paymentStatus} | ${invoice.paymentMethod || 'Unpaid'})`,
    `Balance Due: ${formatInr(invoice.balanceDue)}`,
    '----------------------------------------------------------------------------------------',
    `Terms: ${footerTerms}`
  ].filter(Boolean);

  if (!PDFDocument) {
    return Promise.resolve(buildFallbackPdfBuffer(fallbackLines));
  }

  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 42, compress: false });
      const chunks = [];
      doc.on('data', c => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      // Header Banner (Navy & Sky Brand)
      doc.rect(0, 0, 595, 96).fill('#072242');
      const logoPath = path.join(ROOT_DIR, 'fixfly-logo.png');
      let titleX = 42;
      if (fs.existsSync(logoPath)) {
        try {
          doc.image(logoPath, 42, 20, { height: 48 });
          titleX = 110;
        } catch (e) {}
      }
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(17).text(businessName, titleX, 22);
      doc.fillColor('#bae6fd').font('Helvetica').fontSize(8.5)
        .text(`Helpline: ${helpline}  |  Landline: ${landline}  |  ${supportEmail}`, titleX, 44)
        .text(regAddr, titleX, 58, { width: 320 });

      // Right-aligned Invoice Badge (STRICTLY Standard Service Invoice - NO GST)
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(14).text('SERVICE INVOICE', 400, 22, { width: 153, align: 'right' });
      doc.fillColor('#e2e8f0').font('Helvetica').fontSize(8.5)
        .text(`Invoice No: ${invoice.invoiceNumber}`, 390, 44, { width: 163, align: 'right' })
        .text(`Booking ID: ${booking.bookingCode}`, 390, 57, { width: 163, align: 'right' })
        .text(`Issued: ${formatDisplayDate(invoice.issuedAt)}`, 390, 70, { width: 163, align: 'right' });

      // Customer & Job Summary Grid
      let y = 114;
      doc.roundedRect(42, y, 250, 86, 6).fillAndStroke('#f8fafc', '#cbd5e1');
      doc.roundedRect(303, y, 250, 86, 6).fillAndStroke('#f8fafc', '#cbd5e1');

      doc.fillColor('#0679cc').font('Helvetica-Bold').fontSize(8.5).text('CUSTOMER DETAILS', 52, y + 10);
      doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(10).text(booking.customerName || '-', 52, y + 23, { width: 230 });
      doc.fillColor('#334155').font('Helvetica').fontSize(8.5)
        .text(`Phone: ${booking.customerPhone || '-'}`, 52, y + 38, { width: 230 })
        .text(`Email: ${booking.customerEmail || '-'}`, 52, y + 50, { width: 230 })
        .text(`Address: ${booking.serviceAddress || '-'}`, 52, y + 62, { width: 230, height: 22 });

      doc.fillColor('#0679cc').font('Helvetica-Bold').fontSize(8.5).text('SERVICE & DEVICE DETAILS', 313, y + 10);
      doc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(10).text(`${booking.deviceCategory || 'Computer'} - ${booking.serviceTitle || 'Doorstep Repair'}`, 313, y + 23, { width: 230 });
      doc.fillColor('#334155').font('Helvetica').fontSize(8.5)
        .text(`Technician: ${booking.assignedEngineerName || 'Fixfly Engineer'}${booking.assignedEngineerPhoneShared ? ' (' + booking.assignedEngineerPhoneShared + ')' : ''}`, 313, y + 38, { width: 230 })
        .text(`Completed: ${formatDisplayDate(booking.completedAt || invoice.issuedAt)}`, 313, y + 50, { width: 230 })
        .text(`Payment Status: ${invoice.paymentStatus || 'Unpaid'}`, 313, y + 62, { width: 230 });

      // Work Performed / Resolution Summary
      y = 212;
      doc.fillColor('#072242').font('Helvetica-Bold').fontSize(9).text('WORK PERFORMED & RESOLUTION SUMMARY', 42, y);
      y += 14;
      doc.fillColor('#334155').font('Helvetica').fontSize(8.8).text(booking.resolutionNote || 'Doorstep diagnostics and repair completed.', 42, y, { width: 511 });
      y = doc.y + 14;

      // Line Items Table Header
      doc.rect(42, y, 511, 22).fill('#072242');
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(8.5)
        .text('Description / Spare Part', 50, y + 7, { width: 195 })
        .text('Qty', 250, y + 7, { width: 32, align: 'center' })
        .text('Unit Price', 286, y + 7, { width: 65, align: 'right' })
        .text('Warranty & Validity', 358, y + 7, { width: 118 })
        .text('Amount', 478, y + 7, { width: 68, align: 'right' });
      y += 24;

      const tableRows = [];
      for (const it of items) {
        const wInfo = it.warrantyCode && it.warrantyCode !== 'none' && it.warrantyExpiry
          ? `${it.warrantyLabel}\n${formatDisplayDate(it.warrantyStart)} - ${formatDisplayDate(it.warrantyExpiry)}`
          : (it.warrantyLabel || 'No Warranty');
        tableRows.push({
          desc: it.partName,
          qty: String(it.quantity),
          unit: formatInr(it.unitPrice),
          warranty: wInfo,
          total: formatInr(it.lineTotal)
        });
      }

      if (Number(invoice.serviceCharge || 0) > 0 || tableRows.length === 0) {
        const swInfo = invoice.serviceWarrantyCode && invoice.serviceWarrantyCode !== 'none' && invoice.serviceWarrantyExpiry
          ? `${invoice.serviceWarrantyLabel}\n${formatDisplayDate(invoice.serviceWarrantyStart)} - ${formatDisplayDate(invoice.serviceWarrantyExpiry)}`
          : (invoice.serviceWarrantyLabel || 'No Warranty');
        tableRows.push({
          desc: 'Service / Labour Charge',
          qty: '1',
          unit: formatInr(invoice.serviceCharge || 0),
          warranty: swInfo,
          total: formatInr(invoice.serviceCharge || 0)
        });
      }

      if (Number(invoice.otherCharges || 0) > 0) {
        tableRows.push({
          desc: 'Other Approved Charges',
          qty: '1',
          unit: formatInr(invoice.otherCharges),
          warranty: 'No Warranty',
          total: formatInr(invoice.otherCharges)
        });
      }

      tableRows.forEach((row, idx) => {
        const rowH = row.warranty.includes('\n') ? 30 : 22;
        if (idx % 2 === 1) doc.rect(42, y, 511, rowH).fill('#f8fafc');
        doc.fillColor('#0f172a').font('Helvetica').fontSize(8.3)
          .text(row.desc, 50, y + 6, { width: 195 })
          .text(row.qty, 250, y + 6, { width: 32, align: 'center' })
          .text(row.unit, 286, y + 6, { width: 65, align: 'right' })
          .text(row.warranty, 358, y + 5, { width: 118 })
          .font('Helvetica-Bold').text(row.total, 478, y + 6, { width: 68, align: 'right' });
        doc.moveTo(42, y + rowH).lineTo(553, y + rowH).strokeColor('#e2e8f0').lineWidth(0.6).stroke();
        y += rowH;
      });

      // Totals Summary Block (Strictly Standard Non-Tax Totals)
      y += 14;
      const boxX = 330;
      const boxW = 223;
      doc.roundedRect(boxX, y, boxW, 110, 6).fillAndStroke('#f8fafc', '#cbd5e1');

      let ty = y + 10;
      const addSumRow = (label, val, bold = false, color = '#0f172a') => {
        doc.fillColor(color).font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 10 : 8.8)
          .text(label, boxX + 12, ty, { width: 110 })
          .text(val, boxX + 122, ty, { width: 89, align: 'right' });
        ty += bold ? 19 : 16;
      };

      addSumRow('Subtotal', formatInr(invoice.subtotal));
      if (Number(invoice.discount || 0) > 0) {
        addSumRow('Discount', '- ' + formatInr(invoice.discount), false, '#047857');
      }
      addSumRow('Grand Total (INR)', formatInr(invoice.grandTotal), true, '#072242');
      addSumRow(`Amount Paid (${invoice.paymentMethod || 'Unpaid'})`, formatInr(invoice.amountPaid), false, '#047857');
      addSumRow('Balance Due', formatInr(invoice.balanceDue), true, Number(invoice.balanceDue || 0) > 0 ? '#be123c' : '#072242');

      // Payment Reference on Left
      doc.fillColor('#072242').font('Helvetica-Bold').fontSize(9).text('PAYMENT DETAILS', 42, y + 4);
      doc.fillColor('#334155').font('Helvetica').fontSize(8.5)
        .text(`Status: ${invoice.paymentStatus || 'Unpaid'}`, 42, y + 20)
        .text(`Method: ${invoice.paymentMethod || 'Unpaid'}`, 42, y + 34)
        .text(`Reference: ${invoice.paymentReference || 'N/A'}`, 42, y + 48);

      // Footer Terms
      const footY = Math.max(y + 128, 695);
      doc.moveTo(42, footY).lineTo(553, footY).strokeColor('#cbd5e1').lineWidth(0.8).stroke();
      doc.fillColor('#475569').font('Helvetica-Bold').fontSize(8).text('WARRANTY & SERVICE TERMS', 42, footY + 8);
      doc.fillColor('#64748b').font('Helvetica').fontSize(7.6).text(footerTerms, 42, footY + 20, { width: 511 });
      doc.fillColor('#94a3b8').fontSize(7.5).text(`Computer-generated standard service invoice from ${businessName} (${supportEmail} | ${helpline}).`, 42, 795, { width: 511, align: 'center' });

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

module.exports = {
  generateStandardInvoicePdfBuffer
};
