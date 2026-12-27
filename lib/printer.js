const net = require('net');
const os = require('os');

/**
 * Send raw ESC/POS buffer to a LAN/Wi-Fi thermal printer via TCP port 9100.
 */
function sendRawToPrinter(ip, port = 9100, buffer, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    if (!ip || !ip.trim()) {
      return reject(new Error('Chưa cấu hình địa chỉ IP máy in K80 trong Cài đặt.'));
    }

    const socket = new net.Socket();
    let settled = false;

    const finish = (err) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch (_) {}
      if (err) reject(err);
      else resolve({ ok: true, bytesSent: buffer.length });
    };

    socket.setTimeout(timeoutMs);

    socket.on('timeout', () => {
      finish(new Error(`Hết thời gian kết nối máy in ${ip}:${port}. Kiểm tra máy in đã bật và chung mạng LAN/Wi-Fi chưa.`));
    });

    socket.on('error', (err) => {
      finish(new Error(`Không kết nối được máy in ${ip}:${port} (${err.code || err.message})`));
    });

    socket.connect(Number(port) || 9100, ip.trim(), () => {
      socket.write(buffer, (writeErr) => {
        if (writeErr) {
          return finish(new Error(`Lỗi gửi dữ liệu in: ${writeErr.message}`));
        }
        // Small delay before closing so printer finishes flushing buffer
        setTimeout(() => finish(null), 120);
      });
    });
  });
}

/**
 * Remove Vietnamese diacritics for ASCII fallback mode (only used if client doesn't send raster bitmap).
 */
function stripDiacritics(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

/**
 * Build a basic ESC/POS text receipt buffer as fallback if raster image wasn't supplied.
 */
function buildFallbackTextEscPos({ customerId, customerName, dateTimeStr, offsetLabel, comment, autoCut = true }) {
  const chunks = [];
  const push = (...bytes) => chunks.push(Buffer.from(bytes));
  const text = (s) => chunks.push(Buffer.from(stripDiacritics(s) + '\n', 'ascii'));

  // ESC @ (Initialize)
  push(0x1b, 0x40);
  // Center + Bold + Double height/width for Customer ID
  push(0x1b, 0x61, 0x01); // Center
  push(0x1b, 0x45, 0x01); // Bold on
  push(0x1d, 0x21, 0x11); // 2x size
  text(`ID: ${customerId}`);
  push(0x1d, 0x21, 0x00); // Normal size
  text('------------------------------------------------');

  // Left align metadata
  push(0x1b, 0x61, 0x00);
  push(0x1b, 0x45, 0x01);
  text(`Khach: ${customerName}`);
  push(0x1b, 0x45, 0x00);
  text(`Thoi gian: ${dateTimeStr}`);
  text(`Phut live: ${offsetLabel}`);
  text('------------------------------------------------');

  // Big bold comment
  push(0x1b, 0x45, 0x01);
  push(0x1d, 0x21, 0x11);
  text(comment);
  push(0x1d, 0x21, 0x00);
  push(0x1b, 0x45, 0x00);
  text('------------------------------------------------');
  text('\n\n\n');

  if (autoCut) {
    // GS V 66 0 (Partial cut)
    push(0x1d, 0x56, 0x42, 0x00);
  }

  return Buffer.concat(chunks);
}

/**
 * Get local IPv4 addresses of this PC so user can open Web App from iPhone Safari.
 */
function getLocalLanIps() {
  const interfaces = os.networkInterfaces();
  const ips = [];
  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        ips.push({ interfaceName: name, ip: addr.address });
      }
    }
  }
  return ips;
}

/**
 * Probe a single IP:port quickly to check if an ESC/POS printer is listening.
 */
function probePort(ip, port = 9100, timeoutMs = 400) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let done = false;
    const finish = (open) => {
      if (done) return;
      done = true;
      try {
        socket.destroy();
      } catch (_) {}
      resolve(open ? ip : null);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, ip);
  });
}

/**
 * Scan the local /24 subnet for devices listening on TCP port 9100 (K80 thermal printers).
 */
async function scanLanPrinters(port = 9100) {
  const lanIps = getLocalLanIps();
  if (lanIps.length === 0) return [];

  const found = [];
  const visitedSubnets = new Set();

  for (const { ip } of lanIps) {
    const parts = ip.split('.');
    if (parts.length !== 4) continue;
    const subnet = `${parts[0]}.${parts[1]}.${parts[2]}`;
    if (visitedSubnets.has(subnet)) continue;
    visitedSubnets.add(subnet);

    // Probe in batches of 50 to avoid overwhelming socket limits
    for (let start = 1; start <= 254; start += 50) {
      const batch = [];
      for (let i = start; i < start + 50 && i <= 254; i++) {
        batch.push(probePort(`${subnet}.${i}`, port, 350));
      }
      const results = await Promise.all(batch);
      for (const hit of results) {
        if (hit) found.push({ ip: hit, port });
      }
    }
  }
  return found;
}

module.exports = {
  sendRawToPrinter,
  buildFallbackTextEscPos,
  getLocalLanIps,
  scanLanPrinters
};
