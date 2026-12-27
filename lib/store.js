const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.LIVEPOS_DATA_DIR || path.join(__dirname, '..', 'data');
const STORE_FILE = path.join(DATA_DIR, 'store.json');

const DEFAULT_STORE = {
  settings: {
    shopName: '',
    printerIp: '',
    printerPort: 9100,
    paperWidth: 80,
    autoCut: true,
    fbAppId: process.env.FB_APP_ID || '',
    fbAppSecret: process.env.FB_APP_SECRET || '',
    fbPageId: '',
    fbPageName: '',
    fbAccessToken: '',
    pollIntervalMs: 3000,
    autoMessageOnOrder: true,
    autoPrintOnOrder: true,
    defaultShippingFee: 0,
    paymentQrDataUrl: '',
    paymentBankInfo: '',
    supabaseUrl: process.env.SUPABASE_URL || '',
    supabaseKey: process.env.SUPABASE_KEY || ''
  },
  fbAccounts: [],
  activePageId: null,
  nextCustomerSeq: 1,
  customers: {},
  activeSessionId: null,
  sessions: {}
};

let state = null;
let saveTimer = null;

/**
 * Smart Vietnamese livestream price detector.
 * Handles: "hoa 80", "hoa80", "80hoa", "80/hoa", "80.hoa", "hoa.80", "80 trắng", "top90", "váy 120k", "150.000", "150000"
 * Ignores phone numbers (9-11 digits starting with 0).
 */
function parsePriceFromComment(text) {
  const raw = String(text || '').trim();
  if (!raw) return 0;

  // Remove phone numbers first (e.g. 0987654321, 098.765.4321)
  const cleaned = raw.replace(/(?:0|\+84)[\d.\-\s]{8,12}\d/g, ' ');

  // 1. Explicit "k" suffix: e.g., 80k, 120K, 85.5k, hoa80k
  const kMatch = cleaned.match(/(\d+(?:[.,]\d+)?)\s*[kK](?![a-zA-ZÀ-ỹ])/);
  if (kMatch) {
    const num = parseFloat(kMatch[1].replace(',', '.'));
    if (!Number.isNaN(num) && num >= 1 && num <= 50000) {
      return Math.round(num * 1000);
    }
  }

  // 2. Full formatted VND: e.g., 80.000, 150,000, 1.200.000
  const fullMatch = cleaned.match(/\b(\d{1,3}(?:[.,]\d{3})+)(?:đ|d|vnd)?\b/i);
  if (fullMatch) {
    const num = parseInt(fullMatch[1].replace(/[.,]/g, ''), 10);
    if (!Number.isNaN(num) && num >= 10000 && num <= 50000000) {
      return num;
    }
  }

  // 3. Raw large integer: e.g., 80000, 150000
  const rawVndMatch = cleaned.match(/(?:^|[^0-9])(\d{5,8})(?:[^0-9]|$)/);
  if (rawVndMatch) {
    const num = parseInt(rawVndMatch[1], 10);
    if (!Number.isNaN(num) && num >= 10000 && num <= 50000000 && num % 500 === 0) {
      return num;
    }
  }

  // 4. Shorthand thousands attached or separated from code:
  //    hoa80, 80hoa, 80/hoa, 80.hoa, hoa.80, 80 trắng, top90, 150 2
  const matches = [...cleaned.matchAll(/\d+/g)].map((m) => parseInt(m[0], 10));
  // Prefer realistic shorthand prices (10..5000, especially multiples of 5 or >= 20)
  const preferred = matches.find((n) => n >= 20 && n <= 5000);
  if (preferred !== undefined) {
    return preferred * 1000;
  }
  const fallback = matches.find((n) => n >= 10 && n < 20);
  if (fallback !== undefined) {
    return fallback * 1000;
  }

  return 0;
}

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadStore() {
  ensureDataDir();
  if (fs.existsSync(STORE_FILE)) {
    try {
      const raw = fs.readFileSync(STORE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      state = {
        ...DEFAULT_STORE,
        ...parsed,
        settings: { ...DEFAULT_STORE.settings, ...(parsed.settings || {}) },
        fbAccounts: Array.isArray(parsed.fbAccounts) ? parsed.fbAccounts : [],
        customers: parsed.customers || {},
        sessions: parsed.sessions || {}
      };
      // Migrate existing sessions/orders to ensure invoices map & price field exist
      for (const sess of Object.values(state.sessions)) {
        if (!sess.invoices) sess.invoices = {};
        for (const ord of sess.orders || []) {
          if (typeof ord.price !== 'number') {
            ord.price = parsePriceFromComment(ord.message);
          }
        }
      }
    } catch (err) {
      console.error('Lỗi đọc store.json, tạo mới:', err.message);
      state = structuredClone(DEFAULT_STORE);
    }
  } else {
    state = structuredClone(DEFAULT_STORE);
  }

  if (!state.activeSessionId || !state.sessions[state.activeSessionId]) {
    const firstId = Object.keys(state.sessions)[0];
    if (firstId) {
      state.activeSessionId = firstId;
    } else {
      createSession({
        title: 'Phiên Live thử nghiệm',
        isSimulation: true,
        fbLiveVideoId: null,
        startedAt: new Date().toISOString()
      });
    }
  }
  return state;
}

function persistNow() {
  ensureDataDir();
  const tmpFile = `${STORE_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmpFile, STORE_FILE);
}

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      persistNow();
    } catch (err) {
      console.error('Lỗi lưu store.json:', err.message);
    }
  }, 150);
}

function getState() {
  if (!state) loadStore();
  return state;
}

function updateSettings(partial) {
  const s = getState();
  s.settings = { ...s.settings, ...partial };
  scheduleSave();
  return s.settings;
}

function upsertFbAccount(account) {
  const s = getState();
  const idx = s.fbAccounts.findIndex((a) => a.userId === account.userId);
  const record = {
    userId: account.userId,
    userName: account.userName,
    avatar: account.avatar || null,
    userAccessToken: account.userAccessToken || null,
    connectedAt: new Date().toISOString(),
    pages: account.pages || []
  };
  if (idx >= 0) s.fbAccounts[idx] = record;
  else s.fbAccounts.unshift(record);

  if (!s.activePageId && record.pages.length > 0) {
    selectPage(record.pages[0].id);
  }
  scheduleSave();
  return record;
}

function removeFbAccount(userId) {
  const s = getState();
  s.fbAccounts = s.fbAccounts.filter((a) => a.userId !== userId);
  scheduleSave();
}

function findPageById(pageId) {
  const s = getState();
  for (const acc of s.fbAccounts) {
    const p = (acc.pages || []).find((pg) => pg.id === pageId);
    if (p) return { page: p, account: acc };
  }
  return null;
}

function selectPage(pageId) {
  const s = getState();
  const found = findPageById(pageId);
  if (!found) return null;
  s.activePageId = found.page.id;
  s.settings.fbPageId = found.page.id;
  s.settings.fbPageName = found.page.name;
  s.settings.fbAccessToken = found.page.accessToken;
  scheduleSave();
  return found.page;
}

function getOrCreateCustomer({ fbUserId, name, avatar }) {
  const s = getState();
  const safeName = (name || 'Khách Facebook').trim();
  const key = fbUserId ? `fb_${fbUserId}` : `name_${safeName.toLowerCase()}`;

  if (!s.customers[key]) {
    const seq = s.nextCustomerSeq++;
    const customerId = `KH${String(seq).padStart(3, '0')}`;
    s.customers[key] = {
      key,
      customerId,
      seq,
      fbUserId: fbUserId || null,
      psid: null,
      name: safeName,
      avatar: avatar || null,
      createdAt: new Date().toISOString()
    };
    scheduleSave();
  } else {
    let changed = false;
    if (safeName && s.customers[key].name !== safeName) {
      s.customers[key].name = safeName;
      changed = true;
    }
    if (avatar && s.customers[key].avatar !== avatar) {
      s.customers[key].avatar = avatar;
      changed = true;
    }
    if (changed) scheduleSave();
  }
  return s.customers[key];
}

function setCustomerPsid(customerKey, psid) {
  if (!psid) return;
  const s = getState();
  if (s.customers[customerKey] && s.customers[customerKey].psid !== psid) {
    s.customers[customerKey].psid = psid;
    scheduleSave();
  }
}

function formatOffset(commentTimeIso, sessionStartedAtIso) {
  const cMs = new Date(commentTimeIso).getTime();
  const sMs = new Date(sessionStartedAtIso).getTime();
  if (Number.isNaN(cMs) || Number.isNaN(sMs)) return '00:00';
  const diffSec = Math.max(0, Math.floor((cMs - sMs) / 1000));
  const hrs = Math.floor(diffSec / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  const secs = diffSec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  if (hrs > 0) return `${hrs}:${pad(mins)}:${pad(secs)}`;
  return `${pad(mins)}:${pad(secs)}`;
}

function createSession({
  title,
  fbLiveVideoId = null,
  fbObjectId = null,
  sourceType = 'live',
  pageId = null,
  pageName = null,
  isSimulation = false,
  startedAt = null
}) {
  const s = getState();
  const targetObjId = fbObjectId || fbLiveVideoId || null;

  if (targetObjId && !isSimulation) {
    const existing = Object.values(s.sessions).find(
      (sess) => !sess.isSimulation && (sess.fbObjectId === targetObjId || sess.fbLiveVideoId === targetObjId)
    );
    if (existing) {
      s.activeSessionId = existing.id;
      scheduleSave();
      return existing;
    }
  }

  const id = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const session = {
    id,
    title: title || (isSimulation ? 'Phiên Live thử nghiệm' : `Livestream ${new Date().toLocaleDateString('vi-VN')}`),
    fbLiveVideoId: targetObjId,
    fbObjectId: targetObjId,
    sourceType: isSimulation ? 'simulation' : sourceType,
    pageId: pageId || s.settings.fbPageId || null,
    pageName: pageName || s.settings.fbPageName || null,
    isSimulation: Boolean(isSimulation),
    startedAt: startedAt || new Date().toISOString(),
    status: 'LIVE',
    comments: [],
    orders: [],
    invoices: {}
  };
  s.sessions[id] = session;
  s.activeSessionId = id;
  scheduleSave();
  return session;
}

function getActiveSession() {
  const s = getState();
  return s.sessions[s.activeSessionId] || null;
}

function setActiveSession(sessionId) {
  const s = getState();
  if (!s.sessions[sessionId]) return null;
  s.activeSessionId = sessionId;
  scheduleSave();
  return s.sessions[sessionId];
}

function listSessions() {
  const s = getState();
  return Object.values(s.sessions)
    .map((sess) => ({
      id: sess.id,
      title: sess.title,
      fbLiveVideoId: sess.fbLiveVideoId,
      fbObjectId: sess.fbObjectId || sess.fbLiveVideoId,
      sourceType: sess.sourceType || (sess.isSimulation ? 'simulation' : 'live'),
      pageId: sess.pageId || null,
      pageName: sess.pageName || null,
      isSimulation: sess.isSimulation,
      startedAt: sess.startedAt,
      status: sess.status,
      commentCount: sess.comments.length,
      orderCount: sess.orders.length
    }))
    .sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt));
}

function addCommentToSession(sessionId, { fbCommentId, fbUserId, customerName, avatar, message, createdAt }) {
  const s = getState();
  const session = s.sessions[sessionId];
  if (!session) return null;

  if (fbCommentId && session.comments.some((c) => c.fbCommentId === fbCommentId)) {
    return null;
  }

  const customer = getOrCreateCustomer({ fbUserId, name: customerName, avatar });
  const commentTime = createdAt || new Date().toISOString();
  const offsetLabel = formatOffset(commentTime, session.startedAt);
  const msgText = (message || '').trim();

  const comment = {
    id: `cmt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    fbCommentId: fbCommentId || null,
    customerKey: customer.key,
    customerId: customer.customerId,
    fbUserId: customer.fbUserId,
    customerName: customer.name,
    avatar: customer.avatar,
    message: msgText,
    detectedPrice: parsePriceFromComment(msgText),
    createdAt: commentTime,
    offsetLabel,
    orderId: null
  };

  session.comments.unshift(comment);
  session.comments.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  scheduleSave();
  return comment;
}

function createOrderFromComment(sessionId, commentId) {
  const s = getState();
  const session = s.sessions[sessionId];
  if (!session) throw new Error('Không tìm thấy phiên live');
  if (!session.invoices) session.invoices = {};

  const comment = session.comments.find((c) => c.id === commentId);
  if (!comment) throw new Error('Không tìm thấy bình luận');

  let order = session.orders.find((o) => o.commentId === commentId);
  let isNew = false;

  if (!order) {
    isNew = true;
    order = {
      id: `ord_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      orderSeq: session.orders.length + 1,
      commentId: comment.id,
      fbCommentId: comment.fbCommentId,
      customerKey: comment.customerKey,
      customerId: comment.customerId,
      fbUserId: comment.fbUserId,
      customerName: comment.customerName,
      message: comment.message,
      price: parsePriceFromComment(comment.message),
      isManual: false,
      commentCreatedAt: comment.createdAt,
      offsetLabel: formatOffset(comment.createdAt, session.startedAt),
      createdAt: new Date().toISOString(),
      printStatus: 'pending',
      printError: null,
      printCount: 0,
      fbMessageStatus: 'pending',
      fbMessageError: null,
      fbMessageText: ''
    };
    session.orders.push(order);
    comment.orderId = order.id;

    // Initialize customer invoice entry if not yet present
    if (!session.invoices[comment.customerKey]) {
      session.invoices[comment.customerKey] = {
        shippingFee: Number(s.settings.defaultShippingFee) || 0,
        deposit: 0,
        status: 'draft',
        note: '',
        sentAt: null
      };
    }
  }

  const customerOrders = session.orders
    .filter((o) => o.customerKey === comment.customerKey)
    .sort((a, b) => a.orderSeq - b.orderSeq);

  const cumulativeMessage = customerOrders.map((o) => o.message).join('\n');
  order.fbMessageText = cumulativeMessage;

  scheduleSave();
  return { order, customerOrders, cumulativeMessage, isNew, session };
}

/**
 * Admin manually adds an extra item to a customer's bill in the live session.
 */
function addManualOrderItem(sessionId, customerKey, { name, price }) {
  const s = getState();
  const session = s.sessions[sessionId];
  if (!session) throw new Error('Không tìm thấy phiên live');
  if (!session.invoices) session.invoices = {};

  const customer = s.customers[customerKey];
  if (!customer) throw new Error('Không tìm thấy khách hàng');

  const itemName = String(name || '').trim();
  if (!itemName) throw new Error('Vui lòng nhập tên sản phẩm');
  const itemPrice = Math.max(0, Number(price) || 0);

  const now = new Date().toISOString();
  const order = {
    id: `ord_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    orderSeq: session.orders.length + 1,
    commentId: null,
    fbCommentId: null,
    customerKey: customer.key,
    customerId: customer.customerId,
    fbUserId: customer.fbUserId,
    customerName: customer.name,
    message: itemName,
    price: itemPrice,
    isManual: true,
    commentCreatedAt: now,
    offsetLabel: formatOffset(now, session.startedAt),
    createdAt: now,
    printStatus: 'skipped',
    printError: null,
    printCount: 0,
    fbMessageStatus: 'skipped',
    fbMessageError: null,
    fbMessageText: ''
  };
  session.orders.push(order);

  if (!session.invoices[customerKey]) {
    session.invoices[customerKey] = {
      shippingFee: Number(s.settings.defaultShippingFee) || 0,
      deposit: 0,
      status: 'draft',
      note: '',
      sentAt: null
    };
  }
  scheduleSave();
  return order;
}

function updateOrderStatus(sessionId, orderId, patch) {
  const s = getState();
  const session = s.sessions[sessionId];
  if (!session) return null;
  const order = session.orders.find((o) => o.id === orderId);
  if (!order) return null;
  Object.assign(order, patch);
  scheduleSave();
  return order;
}

function deleteOrder(sessionId, orderId) {
  const s = getState();
  const session = s.sessions[sessionId];
  if (!session) return false;
  const idx = session.orders.findIndex((o) => o.id === orderId);
  if (idx === -1) return false;
  const [removed] = session.orders.splice(idx, 1);
  if (removed.commentId) {
    const cmt = session.comments.find((c) => c.id === removed.commentId);
    if (cmt) cmt.orderId = null;
  }
  scheduleSave();
  return true;
}

function updateCustomerInvoice(sessionId, customerKey, patch) {
  const s = getState();
  const session = s.sessions[sessionId];
  if (!session) throw new Error('Không tìm thấy phiên live');
  if (!session.invoices) session.invoices = {};

  const current = session.invoices[customerKey] || {
    shippingFee: Number(s.settings.defaultShippingFee) || 0,
    deposit: 0,
    status: 'draft',
    note: '',
    sentAt: null
  };

  if (patch.shippingFee !== undefined) current.shippingFee = Math.max(0, Number(patch.shippingFee) || 0);
  if (patch.deposit !== undefined) current.deposit = Math.max(0, Number(patch.deposit) || 0);
  if (patch.status !== undefined) current.status = patch.status;
  if (patch.note !== undefined) current.note = String(patch.note || '');
  if (patch.sentAt !== undefined) current.sentAt = patch.sentAt;

  // Bulk update individual item prices/names if supplied
  if (Array.isArray(patch.items)) {
    for (const itemPatch of patch.items) {
      const ord = session.orders.find((o) => o.id === itemPatch.id && o.customerKey === customerKey);
      if (ord) {
        if (itemPatch.message !== undefined) ord.message = String(itemPatch.message || '').trim() || ord.message;
        if (itemPatch.price !== undefined) ord.price = Math.max(0, Number(itemPatch.price) || 0);
      }
    }
  }

  session.invoices[customerKey] = current;
  scheduleSave();
  return getCustomerInvoice(sessionId, customerKey);
}

function getCustomerInvoice(sessionId, customerKey) {
  const s = getState();
  const session = s.sessions[sessionId];
  if (!session) return null;

  const customer = s.customers[customerKey];
  const items = (session.orders || [])
    .filter((o) => o.customerKey === customerKey)
    .sort((a, b) => a.orderSeq - b.orderSeq);

  const meta = (session.invoices && session.invoices[customerKey]) || {
    shippingFee: Number(s.settings.defaultShippingFee) || 0,
    deposit: 0,
    status: 'draft',
    note: '',
    sentAt: null
  };

  const goodsTotal = items.reduce((sum, o) => sum + (Number(o.price) || 0), 0);
  const shippingFee = Number(meta.shippingFee) || 0;
  const deposit = Number(meta.deposit) || 0;
  const finalTotal = Math.max(0, goodsTotal + shippingFee - deposit);

  return {
    sessionId: session.id,
    customerKey,
    customerId: customer?.customerId || items[0]?.customerId || '',
    customerName: customer?.name || items[0]?.customerName || '',
    fbUserId: customer?.fbUserId || null,
    psid: customer?.psid || null,
    items,
    goodsTotal,
    shippingFee,
    deposit,
    finalTotal,
    status: meta.status || 'draft',
    note: meta.note || '',
    sentAt: meta.sentAt || null
  };
}

function getSessionRevenue(sessionId) {
  const s = getState();
  const session = s.sessions[sessionId];
  if (!session) {
    return {
      totalCustomers: 0,
      totalItems: 0,
      goodsTotal: 0,
      shippingTotal: 0,
      depositTotal: 0,
      finalTotal: 0,
      sentInvoicesCount: 0,
      paidInvoicesCount: 0,
      customers: []
    };
  }

  const keys = new Set((session.orders || []).map((o) => o.customerKey));
  const customers = [];
  let totalItems = 0;
  let goodsTotal = 0;
  let shippingTotal = 0;
  let depositTotal = 0;
  let finalTotal = 0;
  let sentInvoicesCount = 0;
  let paidInvoicesCount = 0;

  for (const key of keys) {
    const inv = getCustomerInvoice(sessionId, key);
    if (!inv) continue;
    customers.push(inv);
    totalItems += inv.items.length;
    goodsTotal += inv.goodsTotal;
    shippingTotal += inv.shippingFee;
    depositTotal += inv.deposit;
    finalTotal += inv.finalTotal;
    if (inv.status === 'sent') sentInvoicesCount++;
    if (inv.status === 'paid') paidInvoicesCount++;
  }

  customers.sort((a, b) => a.customerId.localeCompare(b.customerId));

  return {
    totalCustomers: customers.length,
    totalItems,
    goodsTotal,
    shippingTotal,
    depositTotal,
    finalTotal,
    grossRevenue: goodsTotal + shippingTotal,
    sentInvoicesCount,
    paidInvoicesCount,
    customers
  };
}

function updateSession(sessionId, patch) {
  const s = getState();
  const session = s.sessions[sessionId];
  if (!session) return null;
  Object.assign(session, patch);
  if (patch.startedAt) {
    for (const c of session.comments) {
      c.offsetLabel = formatOffset(c.createdAt, session.startedAt);
    }
    for (const o of session.orders) {
      o.offsetLabel = formatOffset(o.commentCreatedAt, session.startedAt);
    }
  }
  scheduleSave();
  return session;
}

module.exports = {
  DATA_DIR,
  parsePriceFromComment,
  loadStore,
  getState,
  updateSettings,
  upsertFbAccount,
  removeFbAccount,
  findPageById,
  selectPage,
  getOrCreateCustomer,
  setCustomerPsid,
  formatOffset,
  createSession,
  getActiveSession,
  setActiveSession,
  listSessions,
  addCommentToSession,
  createOrderFromComment,
  addManualOrderItem,
  updateOrderStatus,
  deleteOrder,
  updateCustomerInvoice,
  getCustomerInvoice,
  getSessionRevenue,
  updateSession
};
