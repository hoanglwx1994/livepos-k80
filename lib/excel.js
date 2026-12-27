const ExcelJS = require('exceljs');
const store = require('./store');

function formatDateTimeVN(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return isoStr;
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

async function buildOrdersExcelBuffer(session) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'LivePOS K80';
  wb.created = new Date();

  // --- Sheet 1: Chi tiết đơn chốt ---
  const sheet1 = wb.addWorksheet('Chi tiết đơn chốt');
  sheet1.columns = [
    { header: 'STT', key: 'stt', width: 7 },
    { header: 'ID Khách', key: 'customerId', width: 12 },
    { header: 'Tên Khách', key: 'customerName', width: 24 },
    { header: 'Ngày giờ bình luận', key: 'commentTime', width: 20 },
    { header: 'Phút live', key: 'offsetLabel', width: 12 },
    { header: 'Sản phẩm / Comment', key: 'message', width: 32 },
    { header: 'Đơn giá (VNĐ)', key: 'price', width: 16 },
    { header: 'Nguồn', key: 'source', width: 12 },
    { header: 'Trạng thái in', key: 'printStatus', width: 14 },
    { header: 'Tin nhắn FB', key: 'fbMessageStatus', width: 15 }
  ];

  const headerRow1 = sheet1.getRow(1);
  headerRow1.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF279B37' } };
  headerRow1.alignment = { vertical: 'middle', horizontal: 'center' };
  headerRow1.height = 24;

  const printLabel = (s) => (s === 'printed' ? 'Đã in' : s === 'error' ? 'Lỗi in' : s === 'preview' ? 'Xem thử' : 'Bỏ qua');
  const msgLabel = (s) => (s === 'sent' ? 'Đã gửi' : s === 'simulated' ? 'Giả lập' : s === 'error' ? 'Lỗi gửi' : 'Bỏ qua');

  const ordersSorted = [...(session.orders || [])].sort((a, b) => a.orderSeq - b.orderSeq);

  ordersSorted.forEach((o, idx) => {
    const row = sheet1.addRow({
      stt: idx + 1,
      customerId: o.customerId,
      customerName: o.customerName,
      commentTime: formatDateTimeVN(o.commentCreatedAt),
      offsetLabel: o.offsetLabel,
      message: o.message,
      price: Number(o.price) || 0,
      source: o.isManual ? 'Thêm tay' : 'Comment',
      printStatus: printLabel(o.printStatus),
      fbMessageStatus: msgLabel(o.fbMessageStatus)
    });
    row.getCell('price').numFmt = '#,##0';
    row.getCell('message').alignment = { wrapText: true };
  });

  // --- Sheet 2: Hóa đơn & Doanh thu theo khách ---
  const sheet2 = wb.addWorksheet('Hóa đơn & Doanh thu');
  sheet2.columns = [
    { header: 'STT', key: 'stt', width: 7 },
    { header: 'ID Khách', key: 'customerId', width: 12 },
    { header: 'Tên Khách', key: 'customerName', width: 24 },
    { header: 'Số SP', key: 'count', width: 9 },
    { header: 'Danh sách mặt hàng', key: 'summary', width: 38 },
    { header: 'Tiền hàng (VNĐ)', key: 'goodsTotal', width: 17 },
    { header: 'Phí ship (VNĐ)', key: 'shippingFee', width: 15 },
    { header: 'Tiền cọc (VNĐ)', key: 'deposit', width: 15 },
    { header: 'Còn thanh toán (VNĐ)', key: 'finalTotal', width: 20 },
    { header: 'Trạng thái HĐ', key: 'status', width: 16 }
  ];

  const headerRow2 = sheet2.getRow(1);
  headerRow2.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E78C8' } };
  headerRow2.alignment = { vertical: 'middle', horizontal: 'center' };
  headerRow2.height = 24;

  const rev = store.getSessionRevenue(session.id);
  const statusMap = { draft: 'Chưa gửi HĐ', sent: 'Đã gửi HĐ', paid: 'Đã thanh toán' };

  rev.customers.forEach((inv, idx) => {
    const row = sheet2.addRow({
      stt: idx + 1,
      customerId: inv.customerId,
      customerName: inv.customerName,
      count: inv.items.length,
      summary: inv.items.map((i) => `${i.message}${i.price ? ` (${Number(i.price).toLocaleString('vi-VN')}đ)` : ''}`).join('\n'),
      goodsTotal: inv.goodsTotal,
      shippingFee: inv.shippingFee,
      deposit: inv.deposit,
      finalTotal: inv.finalTotal,
      status: statusMap[inv.status] || 'Chưa gửi HĐ'
    });
    ['goodsTotal', 'shippingFee', 'deposit', 'finalTotal'].forEach((k) => {
      row.getCell(k).numFmt = '#,##0';
    });
    row.getCell('summary').alignment = { wrapText: true };
  });

  // Summary total row
  const totalRow = sheet2.addRow({
    stt: '',
    customerId: 'TỔNG CỘNG',
    customerName: `${rev.totalCustomers} khách`,
    count: rev.totalItems,
    summary: '',
    goodsTotal: rev.goodsTotal,
    shippingFee: rev.shippingTotal,
    deposit: rev.depositTotal,
    finalTotal: rev.finalTotal,
    status: ''
  });
  totalRow.font = { bold: true };
  totalRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8F5E9' } };
  ['goodsTotal', 'shippingFee', 'deposit', 'finalTotal'].forEach((k) => {
    totalRow.getCell(k).numFmt = '#,##0';
  });

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

module.exports = { buildOrdersExcelBuffer };
