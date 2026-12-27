/**
 * Generates a clean, high-resolution Vietnamese Invoice PNG image (720px wide)
 * including customer items, shipping fee, deposit deduction, final amount,
 * and the Shop's uploaded Payment QR code.
 */
window.InvoiceRenderer = (function () {
  function fmtVnd(n) {
    return `${Number(n || 0).toLocaleString('vi-VN')}đ`;
  }

  function loadImage(src) {
    return new Promise((resolve) => {
      if (!src) return resolve(null);
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  function wrapLines(ctx, text, maxWidth) {
    const words = String(text || '').split(/\s+/);
    const lines = [];
    let current = '';
    for (const w of words) {
      const test = current ? `${current} ${w}` : w;
      if (ctx.measureText(test).width <= maxWidth) current = test;
      else {
        if (current) lines.push(current);
        current = w;
      }
    }
    if (current) lines.push(current);
    return lines.length ? lines : [''];
  }

  async function renderInvoiceImage({
    shopName = 'SHOP LIVESTREAM',
    customerId = 'KH001',
    customerName = 'Khách hàng',
    items = [],
    goodsTotal = 0,
    shippingFee = 0,
    deposit = 0,
    finalTotal = 0,
    note = '',
    paymentQrDataUrl = '',
    paymentBankInfo = ''
  }) {
    const W = 720;
    const pad = 36;
    const contentW = W - pad * 2;
    const font = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif';

    const qrImg = await loadImage(paymentQrDataUrl);

    // Measure height
    const mCanvas = document.createElement('canvas');
    mCanvas.width = W;
    mCanvas.height = 100;
    const mCtx = mCanvas.getContext('2d');
    mCtx.font = `600 22px ${font}`;

    const measuredItems = items.map((item) => {
      const lines = wrapLines(mCtx, item.message, contentW - 210);
      return { ...item, lines };
    });

    let totalH = 190; // Header + customer info
    totalH += 46; // Table header
    for (const it of measuredItems) {
      totalH += Math.max(46, it.lines.length * 28 + 20);
    }
    totalH += 190; // Totals block
    if (note && note.trim()) totalH += 56;
    if (qrImg) totalH += 340;
    if (paymentBankInfo && paymentBankInfo.trim()) totalH += 70;
    totalH += 50; // Footer

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = totalH;
    const ctx = canvas.getContext('2d');

    // Background
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, totalH);

    // Top green banner
    ctx.fillStyle = '#279b37';
    ctx.fillRect(0, 0, W, 112);

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = `800 30px ${font}`;
    ctx.fillText((shopName || 'HÓA ĐƠN BÁN HÀNG').toUpperCase(), W / 2, 22);

    ctx.font = `600 20px ${font}`;
    const nowStr = new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false });
    ctx.fillText(`HÓA ĐƠN LIVESTREAM · ${nowStr}`, W / 2, 66);

    // Customer Info strip
    let y = 128;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#1c2430';
    ctx.font = `700 24px ${font}`;
    ctx.fillText(`Khách hàng: ${customerName}`, pad, y);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#279b37';
    ctx.font = `800 24px ${font}`;
    ctx.fillText(`ID: ${customerId}`, W - pad, y);
    y += 46;

    // Table Header
    ctx.fillStyle = '#edf2f7';
    ctx.fillRect(pad, y, contentW, 42);
    ctx.fillStyle = '#37474f';
    ctx.font = `700 19px ${font}`;
    ctx.textAlign = 'left';
    ctx.fillText('MẶT HÀNG ĐÃ CHỐT', pad + 14, y + 11);
    ctx.textAlign = 'right';
    ctx.fillText('THÀNH TIỀN', W - pad - 14, y + 11);
    y += 46;

    // Table Rows
    measuredItems.forEach((it, idx) => {
      const rowH = Math.max(46, it.lines.length * 28 + 20);
      if (idx % 2 === 1) {
        ctx.fillStyle = '#fafbfc';
        ctx.fillRect(pad, y, contentW, rowH);
      }

      ctx.fillStyle = '#1a1f24';
      ctx.font = `600 22px ${font}`;
      ctx.textAlign = 'left';
      it.lines.forEach((line, lIdx) => {
        ctx.fillText(lIdx === 0 ? `${idx + 1}. ${line}` : `    ${line}`, pad + 12, y + 10 + lIdx * 28);
      });

      ctx.textAlign = 'right';
      ctx.font = `700 22px ${font}`;
      ctx.fillText(fmtVnd(it.price), W - pad - 12, y + 10);

      // Row divider
      ctx.strokeStyle = '#e5e9ef';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pad, y + rowH);
      ctx.lineTo(W - pad, y + rowH);
      ctx.stroke();
      y += rowH;
    });

    // Totals box
    y += 18;
    const drawSummaryLine = (label, value, color = '#263238', bold = false, size = 22) => {
      ctx.font = `${bold ? 800 : 600} ${size}px ${font}`;
      ctx.fillStyle = color;
      ctx.textAlign = 'left';
      ctx.fillText(label, pad + 10, y);
      ctx.textAlign = 'right';
      ctx.fillText(value, W - pad - 10, y);
      y += size + 16;
    };

    drawSummaryLine(`Tiền hàng (${items.length} SP):`, fmtVnd(goodsTotal));
    drawSummaryLine('Phí ship:', fmtVnd(shippingFee));
    if (Number(deposit) > 0) {
      drawSummaryLine('Khách đã cọc:', `-${fmtVnd(deposit)}`, '#e65100', true, 22);
    }

    // Highlight Final Total box
    ctx.fillStyle = '#e8f5e9';
    ctx.fillRect(pad, y - 4, contentW, 56);
    ctx.strokeStyle = '#279b37';
    ctx.lineWidth = 2;
    ctx.strokeRect(pad, y - 4, contentW, 56);
    y += 10;
    drawSummaryLine('CÒN PHẢI THANH TOÁN:', fmtVnd(finalTotal), '#1b5e20', true, 28);
    y += 8;

    if (note && note.trim()) {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#546e7a';
      ctx.font = `italic 19px ${font}`;
      ctx.fillText(`Ghi chú: ${note.trim()}`, pad + 10, y);
      y += 40;
    }

    // Payment QR Code section
    if (qrImg) {
      y += 8;
      ctx.textAlign = 'center';
      ctx.fillStyle = '#1c2430';
      ctx.font = `700 22px ${font}`;
      ctx.fillText('QUÉT MÃ QR ĐỂ CHUYỂN KHOẢN', W / 2, y);
      y += 34;

      const qrSize = 270;
      const qrX = (W - qrSize) / 2;
      ctx.strokeStyle = '#cfd8dc';
      ctx.lineWidth = 2;
      ctx.strokeRect(qrX - 8, y - 8, qrSize + 16, qrSize + 16);
      ctx.drawImage(qrImg, qrX, y, qrSize, qrSize);
      y += qrSize + 24;
    }

    if (paymentBankInfo && paymentBankInfo.trim()) {
      ctx.textAlign = 'center';
      ctx.fillStyle = '#37474f';
      ctx.font = `600 19px ${font}`;
      const infoLines = paymentBankInfo.trim().split(/\r?\n/).slice(0, 3);
      for (const l of infoLines) {
        ctx.fillText(l, W / 2, y);
        y += 24;
      }
    }

    // Footer thank you
    ctx.textAlign = 'center';
    ctx.fillStyle = '#78909c';
    ctx.font = `600 18px ${font}`;
    ctx.fillText('Cảm ơn quý khách đã ủng hộ shop!', W / 2, totalH - 36);

    return canvas.toDataURL('image/png');
  }

  return { renderInvoiceImage, fmtVnd };
})();
