/**
 * K80 Thermal Receipt Renderer (576px width = 80mm paper, 203 DPI).
 * Renders crisp Vietnamese text onto an HTML5 Canvas and converts it directly
 * into ESC/POS GS v 0 monochrome raster bytes + optional auto-cut.
 * Zero native font/C++ dependencies required on Windows!
 */
window.ReceiptRenderer = (function () {
  function formatDateTimeVN(isoStr) {
    const d = isoStr ? new Date(isoStr) : new Date();
    if (Number.isNaN(d.getTime())) return String(isoStr || '');
    return d.toLocaleString('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  }

  function wrapLines(ctx, text, maxWidth) {
    const paragraphs = String(text || '').split(/\r?\n/);
    const lines = [];
    for (const para of paragraphs) {
      if (!para.trim()) {
        lines.push('');
        continue;
      }
      const words = para.split(/\s+/);
      let current = '';
      for (const word of words) {
        const test = current ? `${current} ${word}` : word;
        if (ctx.measureText(test).width <= maxWidth) {
          current = test;
        } else {
          if (current) lines.push(current);
          // Handle single word longer than maxWidth
          if (ctx.measureText(word).width > maxWidth) {
            let chunk = '';
            for (const ch of word) {
              if (ctx.measureText(chunk + ch).width > maxWidth) {
                lines.push(chunk);
                chunk = ch;
              } else {
                chunk += ch;
              }
            }
            current = chunk;
          } else {
            current = word;
          }
        }
      }
      if (current) lines.push(current);
    }
    return lines.length ? lines : [''];
  }

  /**
   * Render receipt to Canvas and return { canvas, previewDataUrl, escposBase64 }.
   */
  function render({
    shopName = '',
    customerId = 'KH001',
    customerName = 'Khách Facebook',
    commentCreatedAt = new Date().toISOString(),
    offsetLabel = '00:00',
    comment = '',
    paperWidth = 80,
    autoCut = true
  }) {
    const width = Number(paperWidth) === 58 ? 384 : 576;
    const padX = 18;
    const contentW = width - padX * 2;
    const fontFamily = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif';

    // 1. Measure pass
    const measureCanvas = document.createElement('canvas');
    measureCanvas.width = width;
    measureCanvas.height = 100;
    const mCtx = measureCanvas.getContext('2d');

    const nameFontSize = width === 576 ? 34 : 26;
    const metaFontSize = width === 576 ? 24 : 20;
    const commentFontSize = width === 576 ? 42 : 32;

    mCtx.font = `700 ${nameFontSize}px ${fontFamily}`;
    const nameLines = wrapLines(mCtx, customerName, contentW);

    mCtx.font = `700 ${commentFontSize}px ${fontFamily}`;
    const commentLines = wrapLines(mCtx, comment, contentW);

    let y = 16;
    if (shopName && shopName.trim()) {
      y += 38;
    }
    // ID Khách header box
    y += 66;
    // Customer Name
    y += 12 + nameLines.length * (nameFontSize + 10);
    // Date time + Live offset
    y += 8 + (metaFontSize + 10) * 2;
    // Divider
    y += 22;
    // Comment text
    y += 10 + commentLines.length * (commentFontSize + 14);
    // Bottom divider & feed margin
    y += 40;

    // Height must be multiple of 8 for clean raster rows
    const height = Math.ceil(y / 8) * 8;

    // 2. Draw pass
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#000000';
    ctx.textBaseline = 'top';

    let curY = 14;

    if (shopName && shopName.trim()) {
      ctx.font = `700 ${width === 576 ? 26 : 22}px ${fontFamily}`;
      ctx.textAlign = 'center';
      ctx.fillText(shopName.trim(), width / 2, curY);
      curY += 36;
    }

    // ID Khách box (prominent, easy to read during packing)
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#000000';
    ctx.strokeRect(padX, curY, contentW, 54);
    ctx.font = `800 ${width === 576 ? 36 : 28}px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.fillText(`ID: ${customerId}`, width / 2, curY + 9);
    curY += 66;

    // Tên khách
    ctx.textAlign = 'left';
    ctx.font = `700 ${nameFontSize}px ${fontFamily}`;
    for (const line of nameLines) {
      ctx.fillText(line, padX, curY);
      curY += nameFontSize + 10;
    }

    curY += 6;
    // Ngày giờ & Phút livestream
    ctx.font = `600 ${metaFontSize}px ${fontFamily}`;
    ctx.fillText(`Ngày giờ: ${formatDateTimeVN(commentCreatedAt)}`, padX, curY);
    curY += metaFontSize + 10;
    ctx.fillText(`Thời gian live: Phút ${offsetLabel}`, padX, curY);
    curY += metaFontSize + 12;

    // Dashed divider
    ctx.setLineDash([8, 6]);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(padX, curY);
    ctx.lineTo(width - padX, curY);
    ctx.stroke();
    ctx.setLineDash([]);
    curY += 16;

    // Nguyên nội dung comment (in lớn, đậm, rõ nét)
    ctx.font = `800 ${commentFontSize}px ${fontFamily}`;
    for (const line of commentLines) {
      ctx.fillText(line, padX, curY);
      curY += commentFontSize + 14;
    }

    curY += 10;
    ctx.setLineDash([8, 6]);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(padX, curY);
    ctx.lineTo(width - padX, curY);
    ctx.stroke();
    ctx.setLineDash([]);

    const escposBytes = canvasToEscPosRaster(canvas, autoCut);
    const escposBase64 = uint8ToBase64(escposBytes);
    const previewDataUrl = canvas.toDataURL('image/png');

    return { canvas, previewDataUrl, escposBase64 };
  }

  /**
   * Convert Canvas RGBA pixels into ESC/POS GS v 0 raster command buffer.
   */
  function canvasToEscPosRaster(canvas, autoCut = true) {
    const width = canvas.width;
    const height = canvas.height;
    const ctx = canvas.getContext('2d');
    const imgData = ctx.getImageData(0, 0, width, height).data;

    const bytesPerRow = Math.ceil(width / 8);
    const rasterSize = bytesPerRow * height;

    // ESC @ (2) + GS v 0 m xL xH yL yH (8) + raster + feed LF x4 (4) + optional cut GS V 66 0 (4)
    const cutBytes = autoCut ? [0x1d, 0x56, 0x42, 0x00] : [];
    const totalLen = 2 + 8 + rasterSize + 4 + cutBytes.length;
    const out = new Uint8Array(totalLen);

    let offset = 0;
    // Initialize printer
    out[offset++] = 0x1b;
    out[offset++] = 0x40;

    // GS v 0 (Print raster bit image)
    out[offset++] = 0x1d;
    out[offset++] = 0x76;
    out[offset++] = 0x30;
    out[offset++] = 0x00; // Normal mode
    out[offset++] = bytesPerRow & 0xff;
    out[offset++] = (bytesPerRow >> 8) & 0xff;
    out[offset++] = height & 0xff;
    out[offset++] = (height >> 8) & 0xff;

    for (let y = 0; y < height; y++) {
      for (let xByte = 0; xByte < bytesPerRow; xByte++) {
        let byte = 0;
        for (let bit = 0; bit < 8; bit++) {
          const x = xByte * 8 + bit;
          if (x < width) {
            const idx = (y * width + x) * 4;
            const r = imgData[idx];
            const g = imgData[idx + 1];
            const b = imgData[idx + 2];
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            if (lum < 170) {
              byte |= 0x80 >> bit;
            }
          }
        }
        out[offset++] = byte;
      }
    }

    // Feed 4 lines so tear/cut bar clears text
    out[offset++] = 0x0a;
    out[offset++] = 0x0a;
    out[offset++] = 0x0a;
    out[offset++] = 0x0a;

    for (const b of cutBytes) {
      out[offset++] = b;
    }

    return out;
  }

  function uint8ToBase64(bytes) {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  return { render, formatDateTimeVN };
})();
