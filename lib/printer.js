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
      finish(new Error(`Hết thời gian kết nối máy in ${ip}:${port}. Kiểm tra máy in đã bật và kiểm tra lớp mạng Modem chính/Mesh.`));
    });

    socket.on('error', (err) => {
      finish(new Error(`Không kết nối được máy in ${ip}:${port} (${err.code || err.message})`));
    });

    socket.connect(Number(port) || 9100, ip.trim(), () => {
      socket.write(buffer, (writeErr) => {
        if (writeErr) {
          return finish(new Error(`Lỗi gửi dữ liệu in: ${writeErr.message}`));
        }
        setTimeout(() => finish(null), 120);
      });
    });
  });
}

function stripDiacritics(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

function buildFallbackTextEscPos({ customerId, customerName, dateTimeStr, offsetLabel, comment, autoCut = true }) {
  const chunks = [];
  const push = (...bytes) => chunks.push(Buffer.from(bytes));
  const text = (s) => chunks.push(Buffer.from(stripDiacritics(s) + '\n', 'ascii'));

  push(0x1b, 0x40);
  push(0x1b, 0x61, 0x01);
  push(0x1b, 0x45, 0x01);
  push(0x1d, 0x21, 0x11);
  text(`ID: ${customerId}`);
  push(0x1d, 0x21, 0x00);
  text('------------------------------------------------');

  push(0x1b, 0x61, 0x00);
  push(0x1b, 0x45, 0x01);
  text(`Khach: ${customerName}`);
  push(0x1b, 0x45, 0x00);
  text(`Thoi gian: ${dateTimeStr}`);
  text(`Phut live: ${offsetLabel}`);
  text('------------------------------------------------');

  push(0x1b, 0x45, 0x01);
  push(0x1d, 0x21, 0x11);
  text(comment);
  push(0x1d, 0x21, 0x00);
  push(0x1b, 0x45, 0x00);
  text('------------------------------------------------');
  text('\n\n\n');

  if (autoCut) {
    push(0x1d, 0x56, 0x42, 0x00);
  }

  return Buffer.concat(chunks);
}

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

function probePort(ip, port = 9100, timeoutMs = 280) {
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
 * Scan local PC subnet AND common upstream main-router subnets (for Mesh/secondary router setups!)
 * e.g., PC on Mesh 192.168.68.x can still reach printer on main router 192.168.1.x!
 */
async function scanLanPrinters(port = 9100, { includeUpstreamSubnets = true, customSubnet = '' } = {}) {
  const lanIps = getLocalLanIps();
  const subnetsToScan = new Set();

  // 1. Custom subnet if user specified (e.g. "192.168.1")
  if (customSubnet && /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(customSubnet.trim())) {
    subnetsToScan.add(customSubnet.trim());
  }

  // 2. All local PC interface subnets
  for (const { ip } of lanIps) {
    const parts = ip.split('.');
    if (parts.length === 4) {
      subnetsToScan.add(`${parts[0]}.${parts[1]}.${parts[2]}`);
    }
  }

  // 3. Common main-modem subnets in Vietnam (VNPT, Viettel, FPT, TP-Link, Xprinter default)
  if (includeUpstreamSubnets) {
    ['192.168.1', '192.168.0', '192.168.100', '192.168.123', '192.168.2'].forEach((s) => subnetsToScan.add(s));
  }

  const found = [];
  const scannedSubnets = [...subnetsToScan];

  for (const subnet of scannedSubnets) {
    // Probe in batches of 64 IPs for fast scanning (~1.1s per subnet)
    for (let start = 1; start <= 254; start += 64) {
      const batch = [];
      for (let i = start; i < start + 64 && i <= 254; i++) {
        batch.push(probePort(`${subnet}.${i}`, port, 260));
      }
      const results = await Promise.all(batch);
      for (const hit of results) {
        if (hit && !found.some((f) => f.ip === hit)) {
          found.push({ ip: hit, port, subnet });
        }
      }
    }
  }

  return { printers: found, scannedSubnets };
}

module.exports = {
  sendRawToPrinter,
  buildFallbackTextEscPos,
  getLocalLanIps,
  scanLanPrinters
};
