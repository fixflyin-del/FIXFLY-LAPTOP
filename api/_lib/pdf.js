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

function resolveInvoiceHeaderBannerPath() {
  const candidates = [
    path.join(__dirname, '..', '..', 'data', 'invoice-header.jpg'),
    path.join(ROOT_DIR, 'data', 'invoice-header.jpg'),
    path.join(process.cwd(), 'data', 'invoice-header.jpg'),
    path.join(__dirname, '..', '..', 'data', 'invoice-header.png'),
    path.join(ROOT_DIR, 'data', 'invoice-header.png'),
    path.join(process.cwd(), 'data', 'invoice-header.png'),
    path.join(ROOT_DIR, 'public', 'assets', 'aistudio', 'file_000000005f2c820881429fdf8a6cdc81_a2639c5f.png')
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function readJpegBannerInfo() {
  const candidates = [
    path.join(__dirname, '..', '..', 'data', 'invoice-header.jpg'),
    path.join(ROOT_DIR, 'data', 'invoice-header.jpg'),
    path.join(process.cwd(), 'data', 'invoice-header.jpg')
  ];
  for (const p of candidates) {
    if (!fs.existsSync(p)) continue;
    try {
      const buf = fs.readFileSync(p);
      if (buf.length < 16 || buf[0] !== 0xFF || buf[1] !== 0xD8) continue;
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xFF) break;
        const marker = buf[i + 1];
        if (marker === 0xC0 || marker === 0xC1 || marker === 0xC2) {
          const height = buf.readUInt16BE(i + 5);
          const width = buf.readUInt16BE(i + 7);
          const comps = buf[i + 9];
          if (width > 0 && height > 0) {
            return { buf, width, height, colorSpace: comps === 1 ? '/DeviceGray' : '/DeviceRGB' };
          }
          break;
        }
        const segLen = buf.readUInt16BE(i + 2);
        if (segLen < 2) break;
        i += 2 + segLen;
      }
    } catch (e) {
      // ignore unreadable image
    }
  }
  return null;
}

function hexToRgbPdf(hex) {
  const clean = String(hex || '#000000').replace('#', '');
  const r = (parseInt(clean.slice(0, 2), 16) || 0) / 255;
  const g = (parseInt(clean.slice(2, 4), 16) || 0) / 255;
  const b = (parseInt(clean.slice(4, 6), 16) || 0) / 255;
  return `${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)}`;
}

function wrapTextLines(str, maxChars) {
  const rawWords = String(str || '-').replace(/\s+/g, ' ').trim().split(' ');
  const words = [];
  for (const w of rawWords) {
    if (w.length <= maxChars) {
      words.push(w);
    } else {
      for (let i = 0; i < w.length; i += maxChars) {
        words.push(w.slice(i, i + maxChars));
      }
    }
  }
  const out = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= maxChars) cur += ' ' + w;
    else { out.push(cur); cur = w; }
  }
  if (cur) out.push(cur);
  return out.length ? out : ['-'];
}

// Pure-Node corporate PDF writer (embeds Fixfly JPEG letterhead + crisp teal-bordered invoice layout with zero external deps)
function buildNativeCorporateInvoicePdf({ invoice, booking, items = [], settings = {} }) {
  const pageW = 595.28;
  const pageH = 841.89;
  const marginX = 32;
  const contentW = pageW - marginX * 2;
  const borderColor = '#0B6E8C';
  const navyColor = '#0B2347';
  const tintFill = '#EBF6FC';
  const softColFill = '#F4FAFD';

  const businessName = settings.businessName || 'Fixfly Innovations Pvt. Ltd.';
  const supportEmail = settings.supportEmail || 'info@fixfly.in';
  const helpline = settings.helplinePhone || '+91 9931354354';
  const landline = settings.landlinePhone || '022-6964-7030';
  const regAddr = settings.registeredAddress || 'Office No. 43-A, F GRD W P Welfare Centre Hutments, Sion, Mumbai - 400022, Maharashtra';
  const footerTerms = settings.invoiceFooterTerms ||
    'Standard Service Invoice issued in INR. Warranty covers only listed replacement parts/services for the stated duration.';

  const payStatus = invoice.paymentStatus || (Number(invoice.balanceDue || 0) <= 0 ? 'Paid' : 'Unpaid');
  const isPaidFull = Number(invoice.balanceDue || 0) <= 0;
  const jpegBanner = readJpegBannerInfo();

  const ops = [];
  const pdfY = (topY) => (pageH - topY).toFixed(2);
  const drawRect = (x, topY, w, h, { fill, stroke, lw = 0.9 } = {}) => {
    const by = pageH - topY - h;
    ops.push('q');
    if (fill) ops.push(`${hexToRgbPdf(fill)} rg`);
    if (stroke) ops.push(`${hexToRgbPdf(stroke)} RG ${lw} w`);
    ops.push(`${x.toFixed(2)} ${by.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re ${fill && stroke ? 'B' : fill ? 'f' : 'S'}`);
    ops.push('Q');
  };
  const drawLine = (x1, y1, x2, y2, stroke = borderColor, lw = 0.9) => {
    ops.push(`q ${hexToRgbPdf(stroke)} RG ${lw} w ${x1.toFixed(2)} ${pdfY(y1)} m ${x2.toFixed(2)} ${pdfY(y2)} l S Q`);
  };
  const drawText = (text, x, topY, { font = 'F1', size = 8.5, color = '#0F172A', align = 'left', width = 0 } = {}) => {
    const safe = escapePdfText(text);
    const estWidth = safe.length * size * 0.50;
    let drawX = x;
    if (align === 'center' && width > 0) drawX = x + Math.max(0, (width - estWidth) / 2);
    else if (align === 'right' && width > 0) drawX = x + Math.max(0, width - estWidth);
    const baselineY = pageH - topY - size * 0.85;
    ops.push(`q ${hexToRgbPdf(color)} rg BT /${font} ${size} Tf ${drawX.toFixed(2)} ${baselineY.toFixed(2)} Td (${safe}) Tj ET Q`);
  };

  // 1) Official Fixfly Corporate Letterhead Banner (embedded JPEG XObject)
  let y = 0;
  if (jpegBanner) {
    const bannerH = Math.round(pageW * (jpegBanner.height / jpegBanner.width));
    const by = pageH - bannerH;
    ops.push(`q ${pageW.toFixed(2)} 0 0 ${bannerH.toFixed(2)} 0 ${by.toFixed(2)} cm /Im1 Do Q`);
    y = bannerH + 10;
  } else {
    drawRect(0, 0, pageW, 110, { fill: '#F0F9FF' });
    drawRect(0, 86, pageW, 24, { fill: navyColor });
    drawText(businessName, 36, 18, { font: 'F2', size: 18, color: navyColor });
    drawText(`Registered Office: ${regAddr}`, 36, 44, { size: 8.5, color: '#1E293B' });
    drawText(`www.fixfly.in  |  ${supportEmail}  |  ${landline}  |  ${helpline}`, 36, 62, { size: 8.5, color: '#1E293B' });
    drawText('Corporate IT Service Provider Company  |  Doorstep Service Provider App  |  After-Sale Service Provider', 0, 93, { font: 'F2', size: 8.5, color: '#FFFFFF', align: 'center', width: pageW });
    y = 120;
  }

  // 2) SERVICE INVOICE Title Bar + Paid Badge
  const titleBarH = 24;
  drawRect(marginX, y, contentW, titleBarH, { fill: tintFill, stroke: borderColor });
  drawText('SERVICE INVOICE', marginX, y + 6, { font: 'F2', size: 11.5, color: navyColor, align: 'center', width: contentW });
  const badgeText = isPaidFull ? 'PAID IN FULL' : payStatus.toUpperCase();
  drawRect(marginX + contentW - 86, y + 4.5, 78, 15, { fill: isPaidFull ? '#059669' : '#D97706' });
  drawText(badgeText, marginX + contentW - 86, y + 7.5, { font: 'F2', size: 7.5, color: '#FFFFFF', align: 'center', width: 78 });
  y += titleBarH;

  // 3) 2-Column Crisp Bordered Customer Detail + Invoice & Service Detail Box
  const infoBoxH = 98;
  const midX = marginX + Math.round(contentW * 0.5);
  const leftW = midX - marginX;
  const rightW = marginX + contentW - midX;
  const subH = 18;
  drawRect(marginX, y, contentW, infoBoxH, { stroke: borderColor });
  drawLine(midX, y, midX, y + infoBoxH, borderColor);
  drawRect(marginX, y, leftW, subH, { fill: '#F6FBFE', stroke: borderColor });
  drawRect(midX, y, rightW, subH, { fill: '#F6FBFE', stroke: borderColor });
  drawText('Customer Detail', marginX, y + 5, { font: 'F2', size: 8.5, color: navyColor, align: 'center', width: leftW });
  drawText('Invoice & Service Detail', midX, y + 5, { font: 'F2', size: 8.5, color: navyColor, align: 'center', width: rightW });

  let ly = y + subH + 7;
  const addrLines = wrapTextLines(booking.serviceAddress || '-', 36).slice(0, 2);
  [
    ['Name', booking.customerName || 'Fixfly Customer', true],
    ['Phone', booking.customerPhone || '-', false],
    ['Email', booking.customerEmail || '-', false],
    ['Address', addrLines[0] || '-', false]
  ].forEach(([lbl, val, bold]) => {
    drawText(lbl, marginX + 8, ly, { font: 'F2', size: 8, color: '#334155' });
    drawText(val, marginX + 58, ly, { font: bold ? 'F2' : 'F1', size: 8.2, color: '#0F172A' });
    ly += 13.5;
  });
  if (addrLines[1]) {
    drawText(addrLines[1], marginX + 58, ly - 2, { size: 8.2, color: '#0F172A' });
  }

  let ry = y + subH + 7;
  [
    ['Invoice No.', invoice.invoiceNumber || '-', true, navyColor],
    ['Invoice Date', formatDisplayDate(invoice.issuedAt), true, '#0F172A'],
    ['Booking ID', booking.bookingCode || '-', true, '#0F172A'],
    ['Device', `${booking.deviceCategory || 'Laptop'}${booking.deviceModel ? ' (' + booking.deviceModel + ')' : ''}`, false, '#0F172A'],
    ['Engineer', booking.assignedEngineerName || 'Fixfly Engineer', false, '#0F172A'],
    ['Payment', isPaidFull ? 'Paid (Balance Rs. 0)' : payStatus, true, isPaidFull ? '#059669' : '#B45309']
  ].forEach(([lbl, val, bold, col]) => {
    drawText(lbl, midX + 8, ry, { font: 'F2', size: 8, color: '#334155' });
    drawText(val, midX + 82, ry, { font: bold ? 'F2' : 'F1', size: 8.2, color: col });
    ry += 13.2;
  });
  y += infoBoxH + 8;

  // 4) Work Performed Summary
  const resLines = wrapTextLines(booking.resolutionNote || 'Doorstep diagnostics and repair completed.', 95).slice(0, 2);
  const noteBoxH = 18 + resLines.length * 11;
  drawRect(marginX, y, contentW, noteBoxH, { fill: '#F8FAFC', stroke: '#CBD5E1', lw: 0.7 });
  drawText('WORK PERFORMED & RESOLUTION SUMMARY', marginX + 8, y + 5, { font: 'F2', size: 7.8, color: borderColor });
  resLines.forEach((line, idx) => {
    drawText(line, marginX + 8, y + 16 + idx * 11, { size: 8.2, color: '#1E293B' });
  });
  y += noteBoxH + 8;

  // 5) Crisp Bordered Items & Warranty Table
  const cols = [
    { label: 'Sr. No.', x: marginX, w: 34, align: 'center' },
    { label: 'Name of Product / Service', x: marginX + 34, w: 200, align: 'left' },
    { label: 'Qty', x: marginX + 234, w: 34, align: 'center' },
    { label: 'Rate', x: marginX + 268, w: 68, align: 'right' },
    { label: 'Warranty & Validity', x: marginX + 336, w: 117, align: 'left' },
    { label: 'Total', x: marginX + 453, w: contentW - 453, align: 'right' }
  ];
  const tableHeaderH = 24;
  drawRect(marginX, y, contentW, tableHeaderH, { fill: tintFill, stroke: borderColor });
  cols.forEach((col, i) => {
    if (i > 0) drawLine(col.x, y, col.x, y + tableHeaderH, borderColor);
    drawText(col.label, col.x + 4, y + 8, { font: 'F2', size: 8, color: navyColor, align: col.align, width: col.w - 8 });
  });

  const effectiveItems = (Array.isArray(items) && items.length > 0)
    ? items
    : (Array.isArray(invoice && invoice.items) ? invoice.items : []);
  const tableRows = [];
  let totalQty = 0;
  for (const it of effectiveItems) {
    const q = Math.max(1, Number(it.quantity || 1));
    totalQty += q;
    const wLine1 = it.warrantyLabel || 'No Warranty';
    const wLine2 = it.warrantyCode && it.warrantyCode !== 'none' && it.warrantyExpiry
      ? `${formatDisplayDate(it.warrantyStart)} - ${formatDisplayDate(it.warrantyExpiry)}`
      : '';
    tableRows.push({ desc: it.partName, qty: String(q), unit: formatInr(it.unitPrice), w1: wLine1, w2: wLine2, total: formatInr(it.lineTotal) });
  }
  const hasServiceWarrantyNative = Boolean(invoice.serviceWarrantyCode && invoice.serviceWarrantyCode !== 'none');
  if (Number(invoice.serviceCharge || 0) > 0 || hasServiceWarrantyNative || tableRows.length === 0) {
    totalQty += 1;
    const sw1 = invoice.serviceWarrantyLabel || 'No Warranty';
    const sw2 = hasServiceWarrantyNative && invoice.serviceWarrantyExpiry
      ? `${formatDisplayDate(invoice.serviceWarrantyStart)} - ${formatDisplayDate(invoice.serviceWarrantyExpiry)}`
      : '';
    tableRows.push({ desc: 'Doorstep Service / Labour Charge', qty: '1', unit: formatInr(invoice.serviceCharge || 0), w1: sw1, w2: sw2, total: formatInr(invoice.serviceCharge || 0) });
  }
  if (Number(invoice.otherCharges || 0) > 0) {
    totalQty += 1;
    tableRows.push({ desc: 'Other Approved Charges', qty: '1', unit: formatInr(invoice.otherCharges), w1: 'No Warranty', w2: '', total: formatInr(invoice.otherCharges) });
  }

  const bodyStartY = y + tableHeaderH;
  const rowH = 26;
  const bodyH = Math.max(tableRows.length * rowH + 8, 118);
  const totalCol = cols[cols.length - 1];
  drawRect(totalCol.x, bodyStartY, totalCol.w, bodyH, { fill: softColFill });

  let rowY = bodyStartY;
  tableRows.forEach((r, idx) => {
    drawText(String(idx + 1), cols[0].x + 3, rowY + 6, { size: 8.2, align: 'center', width: cols[0].w - 6 });
    drawText(String(r.desc || '').slice(0, 44), cols[1].x + 5, rowY + 6, { font: 'F2', size: 8.2 });
    drawText(r.qty, cols[2].x + 3, rowY + 6, { size: 8.2, align: 'center', width: cols[2].w - 6 });
    drawText(r.unit, cols[3].x + 4, rowY + 6, { size: 8.2, align: 'right', width: cols[3].w - 8 });
    drawText(r.w1, cols[4].x + 5, rowY + 5, { size: 7.5, color: '#334155' });
    if (r.w2) drawText(r.w2, cols[4].x + 5, rowY + 14.5, { size: 6.8, color: '#64748B' });
    drawText(r.total, cols[5].x + 4, rowY + 6, { font: 'F2', size: 8.3, color: navyColor, align: 'right', width: cols[5].w - 8 });
    if (idx < tableRows.length - 1) drawLine(marginX, rowY + rowH, marginX + contentW, rowY + rowH, '#DCEAF2', 0.5);
    rowY += rowH;
  });

  const bodyEndY = bodyStartY + bodyH;
  drawRect(marginX, bodyStartY, contentW, bodyH, { stroke: borderColor });
  for (let i = 1; i < cols.length; i++) drawLine(cols[i].x, bodyStartY, cols[i].x, bodyEndY, borderColor);

  const totalBarH = 22;
  drawRect(marginX, bodyEndY, contentW, totalBarH, { fill: tintFill, stroke: borderColor });
  drawLine(cols[2].x, bodyEndY, cols[2].x, bodyEndY + totalBarH, borderColor);
  drawLine(cols[5].x, bodyEndY, cols[5].x, bodyEndY + totalBarH, borderColor);
  drawText('Total', cols[1].x + 5, bodyEndY + 6.5, { font: 'F2', size: 8.8, color: navyColor, align: 'right', width: cols[1].w - 10 });
  drawText(String(totalQty), cols[2].x + 3, bodyEndY + 6.5, { font: 'F2', size: 8.8, color: navyColor, align: 'center', width: cols[2].w - 6 });
  drawText(formatInr(invoice.subtotal), cols[5].x + 4, bodyEndY + 6.5, { font: 'F2', size: 8.8, color: navyColor, align: 'right', width: cols[5].w - 8 });
  y = bodyEndY + totalBarH + 12;

  // 6) Bottom Summary: Payment Confirmation + Terms (Left) & Totals Box (Right)
  const summaryBoxW = 225;
  const summaryBoxX = marginX + contentW - summaryBoxW;
  const hasDiscount = Number(invoice.discount || 0) > 0;
  const summaryBoxH = hasDiscount ? 92 : 78;
  drawRect(summaryBoxX, y, summaryBoxW, summaryBoxH, { fill: '#F8FAFC', stroke: borderColor });
  let ty = y + 9;
  const sumRows = [
    ['Subtotal', formatInr(invoice.subtotal), false, '#0F172A'],
    ...(hasDiscount ? [['Discount', '- ' + formatInr(invoice.discount), false, '#059669']] : []),
    ['Grand Total (INR)', formatInr(invoice.grandTotal), true, navyColor],
    ['Amount Paid', formatInr(invoice.amountPaid), false, '#059669'],
    ['Balance Due', formatInr(invoice.balanceDue), true, isPaidFull ? '#059669' : '#BE123C']
  ];
  sumRows.forEach(([lbl, val, bold, col]) => {
    drawText(lbl, summaryBoxX + 10, ty, { font: bold ? 'F2' : 'F1', size: bold ? 9.2 : 8.3, color: col });
    drawText(val, summaryBoxX + 115, ty, { font: bold ? 'F2' : 'F1', size: bold ? 9.2 : 8.3, color: col, align: 'right', width: summaryBoxW - 125 });
    ty += bold ? 17 : 14.5;
  });

  const leftTermsW = summaryBoxX - marginX - 14;
  drawRect(marginX, y, leftTermsW, 24, { fill: isPaidFull ? '#ECFDF5' : '#FFFBEB', stroke: isPaidFull ? '#A7F3D0' : '#FDE68A', lw: 0.7 });
  drawText(
    isPaidFull ? 'Payment Received in Full  |  Pending Balance: Rs. 0' : `Payment Status: ${payStatus}  |  Balance Due: ${formatInr(invoice.balanceDue)}`,
    marginX + 10, y + 7.5, { font: 'F2', size: 8.2, color: isPaidFull ? '#065F46' : '#92400E' }
  );
  drawText('WARRANTY & SERVICE TERMS', marginX, y + 32, { font: 'F2', size: 8, color: navyColor });
  wrapTextLines(footerTerms, 58).slice(0, 3).forEach((line, idx) => {
    drawText(line, marginX, y + 44 + idx * 10, { size: 7.4, color: '#475569' });
  });

  const footY = Math.max(y + summaryBoxH + 18, 785);
  drawLine(marginX, footY, marginX + contentW, footY, '#CBD5E1', 0.7);
  drawText(`Computer-generated standard service invoice from ${businessName}  |  www.fixfly.in  |  ${supportEmail}  |  ${landline}`, marginX, footY + 7, { size: 7.3, color: '#64748B', align: 'center', width: contentW });

  const streamBuf = Buffer.from(ops.join('\n') + '\n', 'ascii');
  const resources = jpegBanner
    ? '<< /Font << /F1 5 0 R /F2 6 0 R >> /XObject << /Im1 7 0 R >> >>'
    : '<< /Font << /F1 5 0 R /F2 6 0 R >> >>';

  const objBuffers = [
    Buffer.from('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n', 'ascii'),
    Buffer.from('2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n', 'ascii'),
    Buffer.from(`3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Contents 4 0 R /Resources ${resources} >> endobj\n`, 'ascii'),
    Buffer.concat([
      Buffer.from(`4 0 obj << /Length ${streamBuf.length} >> stream\n`, 'ascii'),
      streamBuf,
      Buffer.from('endstream endobj\n', 'ascii')
    ]),
    Buffer.from('5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n', 'ascii'),
    Buffer.from('6 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >> endobj\n', 'ascii')
  ];

  if (jpegBanner) {
    objBuffers.push(Buffer.concat([
      Buffer.from(
        `7 0 obj << /Type /XObject /Subtype /Image /Width ${jpegBanner.width} /Height ${jpegBanner.height} /ColorSpace ${jpegBanner.colorSpace} /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBanner.buf.length} >> stream\n`,
        'ascii'
      ),
      jpegBanner.buf,
      Buffer.from('\nendstream endobj\n', 'ascii')
    ]));
  }

  const parts = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  let offset = parts[0].length;
  const offsets = [0];
  for (const ob of objBuffers) {
    offsets.push(offset);
    parts.push(ob);
    offset += ob.length;
  }
  const xrefPos = offset;
  let xref = `xref\n0 ${objBuffers.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    xref += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  xref += `trailer << /Size ${objBuffers.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  parts.push(Buffer.from(xref, 'ascii'));
  return Buffer.concat(parts);
}

function generateStandardInvoicePdfBuffer({ invoice, booking, items = [], settings = {} }) {
  const businessName = settings.businessName || 'Fixfly Innovations Pvt. Ltd.';
  const supportEmail = settings.supportEmail || 'info@fixfly.in';
  const helpline = settings.helplinePhone || '+91 9931354354';
  const landline = settings.landlinePhone || '022-6964-7030';
  const regAddr = settings.registeredAddress || 'Office No. 43-A, F GRD W P Welfare Centre Hutments, Sion, Mumbai - 400022, Maharashtra';
  const footerTerms = settings.invoiceFooterTerms ||
    'Standard Service Invoice issued in INR. Warranty covers only listed replacement parts/services for the stated duration.';

  const payStatus = invoice.paymentStatus || (Number(invoice.balanceDue || 0) <= 0 ? 'Paid' : 'Unpaid');
  const isPaidFull = Number(invoice.balanceDue || 0) <= 0;

  if (!PDFDocument) {
    return Promise.resolve(buildNativeCorporateInvoicePdf({ invoice, booking, items, settings }));
  }

  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 32, compress: false });
      const chunks = [];
      doc.on('data', c => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const pageW = 595.28;
      const marginX = 32;
      const contentW = pageW - marginX * 2; // 531.28pt
      const borderColor = '#0B6E8C';
      const navyColor = '#0B2347';
      const tintFill = '#EBF6FC';
      const softColFill = '#F4FAFD';

      // 1) OFFICIAL FIXFLY CORPORATE LETTERHEAD BANNER (Full-width 3:1 aspect ratio)
      let y = 0;
      const bannerPath = resolveInvoiceHeaderBannerPath();
      let renderedBanner = false;
      if (bannerPath) {
        try {
          const bannerH = Math.round(pageW / 3); // 198pt for 3:1 letterhead
          doc.image(bannerPath, 0, 0, { width: pageW, height: bannerH });
          y = bannerH + 10;
          renderedBanner = true;
        } catch (e) {
          renderedBanner = false;
        }
      }

      if (!renderedBanner) {
        // High-polish vector fallback letterhead if banner image is absent
        doc.rect(0, 0, pageW, 112).fill('#F0F9FF');
        doc.rect(0, 88, pageW, 24).fill(navyColor);
        doc.fillColor('#0E8A9C').font('Helvetica-Bold').fontSize(20).text('Fixfly', 36, 18, { continued: true })
          .fillColor(navyColor).text(' Innovations Pvt. Ltd.');
        doc.fillColor('#1E293B').font('Helvetica').fontSize(8.5)
          .text(`Registered Office: ${regAddr}`, 36, 44, { width: 520 })
          .text(`www.fixfly.in   |   ${supportEmail}   |   ${landline}   |   ${helpline}`, 36, 62, { width: 520 });
        doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(9)
          .text('Corporate IT Service Provider Company  |  Doorstep Service Provider App  |  After-Sale Service Provider', 0, 96, { width: pageW, align: 'center' });
        y = 122;
      }

      // 2) SERVICE INVOICE TITLE STRIP (Strictly Standard Service Invoice — Zero Tax/GST)
      const titleBarH = 24;
      doc.rect(marginX, y, contentW, titleBarH).fillAndStroke(tintFill, borderColor);
      doc.fillColor(navyColor).font('Helvetica-Bold').fontSize(11.5)
        .text('SERVICE INVOICE', marginX, y + 6, { width: contentW, align: 'center' });

      const badgeText = isPaidFull ? 'PAID IN FULL' : payStatus.toUpperCase();
      const badgeColor = isPaidFull ? '#059669' : '#D97706';
      doc.roundedRect(marginX + contentW - 84, y + 4.5, 76, 15, 7.5).fill(badgeColor);
      doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(7.5)
        .text(badgeText, marginX + contentW - 84, y + 8.5, { width: 76, align: 'center' });

      y += titleBarH;

      // 3) TWO-COLUMN CRISP BORDERED CUSTOMER & INVOICE DETAIL BOX
      const infoBoxH = 98;
      const midX = marginX + Math.round(contentW * 0.50); // 298pt
      const leftW = midX - marginX;
      const rightW = marginX + contentW - midX;

      doc.lineWidth(0.9).strokeColor(borderColor);
      doc.rect(marginX, y, contentW, infoBoxH).stroke();
      doc.moveTo(midX, y).lineTo(midX, y + infoBoxH).stroke();

      // Sub-headers for both columns
      const subH = 18;
      doc.rect(marginX, y, leftW, subH).fillAndStroke('#F6FBFE', borderColor);
      doc.rect(midX, y, rightW, subH).fillAndStroke('#F6FBFE', borderColor);
      doc.fillColor(navyColor).font('Helvetica-Bold').fontSize(8.5)
        .text('Customer Detail', marginX, y + 5, { width: leftW, align: 'center' })
        .text('Invoice & Service Detail', midX, y + 5, { width: rightW, align: 'center' });

      // Left column fields
      const lx = marginX + 8;
      const lValX = marginX + 58;
      const lValW = leftW - 66;
      let ly = y + subH + 7;

      const drawLeftRow = (label, val, bold = false, maxH = 14) => {
        doc.fillColor('#334155').font('Helvetica-Bold').fontSize(8).text(label, lx, ly, { width: 48 });
        doc.fillColor('#0F172A').font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.2)
          .text(String(val || '-'), lValX, ly, { width: lValW, height: maxH });
        ly += maxH + 2;
      };

      drawLeftRow('Name', booking.customerName || 'Fixfly Customer', true, 12);
      drawLeftRow('Phone', booking.customerPhone || '-', false, 12);
      drawLeftRow('Email', booking.customerEmail || '-', false, 12);
      drawLeftRow('Address', booking.serviceAddress || '-', false, 24);

      // Right column fields
      const rx = midX + 8;
      const rValX = midX + 82;
      const rValW = rightW - 90;
      let ry = y + subH + 7;

      const drawRightRow = (label, val, opts = {}) => {
        doc.fillColor('#334155').font('Helvetica-Bold').fontSize(8).text(label, rx, ry, { width: 72 });
        doc.fillColor(opts.color || '#0F172A').font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.2)
          .text(String(val || '-'), rValX, ry, { width: rValW, height: 12 });
        ry += 13.5;
      };

      drawRightRow('Invoice No.', invoice.invoiceNumber || '-', { bold: true, color: navyColor });
      drawRightRow('Invoice Date', formatDisplayDate(invoice.issuedAt), { bold: true });
      drawRightRow('Booking ID', booking.bookingCode || '-', { bold: true });
      drawRightRow('Device', `${booking.deviceCategory || 'Laptop'}${booking.deviceModel ? ' (' + booking.deviceModel + ')' : ''}`);
      drawRightRow('Engineer', booking.assignedEngineerName || 'Fixfly Engineer');
      drawRightRow('Payment', isPaidFull ? 'Paid (Balance Rs. 0)' : payStatus, { bold: true, color: isPaidFull ? '#059669' : '#B45309' });

      y += infoBoxH + 8;

      // 4) WORK PERFORMED & RESOLUTION SUMMARY BAR
      const resNote = String(booking.resolutionNote || 'Doorstep diagnostics and repair completed.');
      const noteTextH = Math.min(36, Math.max(12, Math.ceil(resNote.length / 95) * 11));
      const noteBoxH = noteTextH + 18;
      doc.rect(marginX, y, contentW, noteBoxH).fillAndStroke('#F8FAFC', '#CBD5E1');
      doc.fillColor(borderColor).font('Helvetica-Bold').fontSize(7.8)
        .text('WORK PERFORMED & RESOLUTION SUMMARY', marginX + 8, y + 5);
      doc.fillColor('#1E293B').font('Helvetica').fontSize(8.3)
        .text(resNote, marginX + 8, y + 16, { width: contentW - 16, height: noteTextH + 4 });

      y += noteBoxH + 8;

      // 5) CRISP BORDERED ITEMS & WARRANTY TABLE (Structured Grid Matching Reference)
      const cols = [
        { key: 'sr', label: 'Sr.\nNo.', x: marginX, w: 30, align: 'center' },
        { key: 'desc', label: 'Name of Product / Service', x: marginX + 30, w: 204, align: 'left' },
        { key: 'qty', label: 'Qty', x: marginX + 234, w: 34, align: 'center' },
        { key: 'unit', label: 'Rate', x: marginX + 268, w: 68, align: 'right' },
        { key: 'warranty', label: 'Warranty & Validity', x: marginX + 336, w: 117, align: 'left' },
        { key: 'total', label: 'Total', x: marginX + 453, w: contentW - 453, align: 'right' }
      ];

      const tableHeaderH = 26;
      doc.lineWidth(0.9).strokeColor(borderColor);
      doc.rect(marginX, y, contentW, tableHeaderH).fillAndStroke(tintFill, borderColor);
      cols.forEach((col, i) => {
        if (i > 0) doc.moveTo(col.x, y).lineTo(col.x, y + tableHeaderH).stroke();
        doc.fillColor(navyColor).font('Helvetica-Bold').fontSize(8)
          .text(col.label, col.x + 4, col.label.includes('\n') ? y + 4 : y + 8, { width: col.w - 8, align: col.align });
      });

      const tableBodyStartY = y + tableHeaderH;
      y = tableBodyStartY;

      const effectiveItems = (Array.isArray(items) && items.length > 0)
        ? items
        : (Array.isArray(invoice && invoice.items) ? invoice.items : []);
      const tableRows = [];
      let totalQty = 0;
      for (const it of effectiveItems) {
        const q = Math.max(1, Number(it.quantity || 1));
        totalQty += q;
        const wInfo = it.warrantyCode && it.warrantyCode !== 'none' && it.warrantyExpiry
          ? `${it.warrantyLabel}\n${formatDisplayDate(it.warrantyStart)} - ${formatDisplayDate(it.warrantyExpiry)}`
          : (it.warrantyLabel || 'No Warranty');
        tableRows.push({
          desc: it.partName,
          qty: String(q),
          unit: formatInr(it.unitPrice),
          warranty: wInfo,
          total: formatInr(it.lineTotal)
        });
      }

      const hasServiceWarranty = Boolean(invoice.serviceWarrantyCode && invoice.serviceWarrantyCode !== 'none');
      if (Number(invoice.serviceCharge || 0) > 0 || hasServiceWarranty || tableRows.length === 0) {
        totalQty += 1;
        const swInfo = hasServiceWarranty && invoice.serviceWarrantyExpiry
          ? `${invoice.serviceWarrantyLabel}\n${formatDisplayDate(invoice.serviceWarrantyStart)} - ${formatDisplayDate(invoice.serviceWarrantyExpiry)}`
          : (invoice.serviceWarrantyLabel || 'No Warranty');
        tableRows.push({
          desc: 'Doorstep Service / Labour Charge',
          qty: '1',
          unit: formatInr(invoice.serviceCharge || 0),
          warranty: swInfo,
          total: formatInr(invoice.serviceCharge || 0)
        });
      }

      if (Number(invoice.otherCharges || 0) > 0) {
        totalQty += 1;
        tableRows.push({
          desc: 'Other Approved Charges',
          qty: '1',
          unit: formatInr(invoice.otherCharges),
          warranty: 'No Warranty',
          total: formatInr(invoice.otherCharges)
        });
      }

      // Compute table body height (minimum 118pt so the bordered grid looks stately & balanced even for 1-2 items)
      let rowsHeight = 0;
      const rowHeights = tableRows.map(r => (r.warranty.includes('\n') ? 28 : 22));
      rowHeights.forEach(h => { rowsHeight += h; });
      const bodyHeight = Math.max(rowsHeight + 10, 118);

      // Soft tint on Total column for clean visual scanning
      const totalCol = cols[cols.length - 1];
      doc.rect(totalCol.x, tableBodyStartY, totalCol.w, bodyHeight).fill(softColFill);

      // Draw row text
      tableRows.forEach((row, idx) => {
        const rh = rowHeights[idx];
        doc.fillColor('#0F172A').font('Helvetica').fontSize(8.2)
          .text(String(idx + 1), cols[0].x + 3, y + 6, { width: cols[0].w - 6, align: 'center' })
          .font('Helvetica-Bold').text(row.desc, cols[1].x + 5, y + 6, { width: cols[1].w - 10 })
          .font('Helvetica').text(row.qty, cols[2].x + 3, y + 6, { width: cols[2].w - 6, align: 'center' })
          .text(row.unit, cols[3].x + 4, y + 6, { width: cols[3].w - 8, align: 'right' })
          .fontSize(7.6).fillColor('#334155').text(row.warranty, cols[4].x + 5, y + 5, { width: cols[4].w - 10 })
          .font('Helvetica-Bold').fontSize(8.3).fillColor(navyColor).text(row.total, cols[5].x + 4, y + 6, { width: cols[5].w - 8, align: 'right' });
        if (idx < tableRows.length - 1) {
          doc.moveTo(marginX, y + rh).lineTo(marginX + contentW, y + rh).strokeColor('#DCEAF2').lineWidth(0.5).stroke();
        }
        y += rh;
      });

      // Outer border + crisp vertical column dividers across the full body height
      const tableBodyEndY = tableBodyStartY + bodyHeight;
      doc.lineWidth(0.9).strokeColor(borderColor);
      doc.rect(marginX, tableBodyStartY, contentW, bodyHeight).stroke();
      for (let i = 1; i < cols.length; i++) {
        doc.moveTo(cols[i].x, tableBodyStartY).lineTo(cols[i].x, tableBodyEndY).stroke();
      }

      // Table Total Footer Strip (Matching Reference Bottom Total Bar)
      const totalBarH = 22;
      doc.rect(marginX, tableBodyEndY, contentW, totalBarH).fillAndStroke(tintFill, borderColor);
      for (let i = 1; i < cols.length; i++) {
        if (i === 2 || i === 5) {
          doc.moveTo(cols[i].x, tableBodyEndY).lineTo(cols[i].x, tableBodyEndY + totalBarH).stroke();
        }
      }
      doc.fillColor(navyColor).font('Helvetica-Bold').fontSize(8.8)
        .text('Total', cols[1].x + 5, tableBodyEndY + 6.5, { width: cols[1].w - 10, align: 'right' })
        .text(String(totalQty), cols[2].x + 3, tableBodyEndY + 6.5, { width: cols[2].w - 6, align: 'center' })
        .text(formatInr(invoice.subtotal), cols[5].x + 4, tableBodyEndY + 6.5, { width: cols[5].w - 8, align: 'right' });

      y = tableBodyEndY + totalBarH + 12;

      // 6) BOTTOM SUMMARY: WARRANTY TERMS (LEFT) + GRAND TOTAL & PAID BOX (RIGHT)
      const summaryBoxW = 225;
      const summaryBoxX = marginX + contentW - summaryBoxW;
      const hasDiscount = Number(invoice.discount || 0) > 0;
      const summaryBoxH = hasDiscount ? 96 : 80;

      doc.roundedRect(summaryBoxX, y, summaryBoxW, summaryBoxH, 5).fillAndStroke('#F8FAFC', borderColor);
      let ty = y + 9;
      const addSumRow = (label, val, bold = false, color = '#0F172A') => {
        doc.fillColor(color).font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 9.5 : 8.4)
          .text(label, summaryBoxX + 10, ty, { width: 112 })
          .text(val, summaryBoxX + 122, ty, { width: summaryBoxW - 132, align: 'right' });
        ty += bold ? 18 : 15;
      };

      addSumRow('Subtotal', formatInr(invoice.subtotal));
      if (hasDiscount) {
        addSumRow('Discount', '- ' + formatInr(invoice.discount), false, '#059669');
      }
      addSumRow('Grand Total (INR)', formatInr(invoice.grandTotal), true, navyColor);
      addSumRow('Amount Paid', formatInr(invoice.amountPaid), false, '#059669');
      addSumRow('Balance Due', formatInr(invoice.balanceDue), true, isPaidFull ? '#059669' : '#BE123C');

      // Left column: Payment Confirmation + Warranty & Service Terms
      const leftTermsW = summaryBoxX - marginX - 14;
      doc.roundedRect(marginX, y, leftTermsW, 24, 5).fillAndStroke(isPaidFull ? '#ECFDF5' : '#FFFBEB', isPaidFull ? '#A7F3D0' : '#FDE68A');
      doc.fillColor(isPaidFull ? '#065F46' : '#92400E').font('Helvetica-Bold').fontSize(8.5)
        .text(
          isPaidFull
            ? 'Payment Received in Full  •  Pending Balance: Rs. 0'
            : `Payment Status: ${payStatus}  •  Balance Due: ${formatInr(invoice.balanceDue)}`,
          marginX + 10,
          y + 7.5,
          { width: leftTermsW - 20 }
        );

      doc.fillColor(navyColor).font('Helvetica-Bold').fontSize(8).text('WARRANTY & SERVICE TERMS', marginX, y + 32);
      doc.fillColor('#475569').font('Helvetica').fontSize(7.4).text(footerTerms, marginX, y + 44, { width: leftTermsW });

      // Footer strip
      const footY = Math.max(y + summaryBoxH + 22, 785);
      doc.moveTo(marginX, footY).lineTo(marginX + contentW, footY).strokeColor('#CBD5E1').lineWidth(0.7).stroke();
      doc.fillColor('#64748B').font('Helvetica').fontSize(7.5)
        .text(
          `Computer-generated standard service invoice from ${businessName}  |  www.fixfly.in  |  ${supportEmail}  |  ${landline}  |  ${helpline}`,
          marginX,
          footY + 7,
          { width: contentW, align: 'center' }
        );

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

module.exports = {
  generateStandardInvoicePdfBuffer
};
