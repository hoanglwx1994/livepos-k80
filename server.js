const express = require('express');
const path = require('path');
const QRCode = require('qrcode');

const store = require('./lib/store');
const printer = require('./lib/printer');
const fb = require('./lib/facebook');
const excel = require('./lib/excel');
const supa = require('./lib/supabase');
const pkg = require('./package.json');

function createApp(port = Number(process.env.PORT) || 3000) {
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use(express.static(path.join(__dirname, 'public')));

  store.loadStore();

  // --- SSE realtime broadcast ---
  const sseClients = new Set();

  function broadcast(event, payload) {
    const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(data);
      } catch (_) {
        sseClients.delete(res);
      }
    }
  }

  app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
    sseClients.add(res);
    req.on('close', () => sseClients.delete(res));
  });

  // --- Facebook Live/Post Comment Poller ---
  let pollTimer = null;
  let isPollingActive = false;
  let lastPollError = null;

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    isPollingActive = false;
    broadcast('poll_status', { isPolling: false, error: lastPollError });
  }

  function getSessionPageToken(session) {
    const state = store.getState();
    if (session?.pageId) {
      const found = store.findPageById(session.pageId);
      if (found?.page?.accessToken) return found.page.accessToken;
    }
    return state.settings.fbAccessToken || '';
  }

  function triggerSupabaseSync(sessionId, customerKey = null) {
    const state = store.getState();
    const settings = state.settings;
    if (!settings.supabaseUrl || !settings.supabaseKey) return;
    const session = state.sessions[sessionId];
    if (!session) return;
    const rev = store.getSessionRevenue(sessionId);
    const inv = customerKey ? store.getCustomerInvoice(sessionId, customerKey) : null;
    if (customerKey && state.customers[customerKey]) {
      supa.syncCustomer(settings, state.customers[customerKey]);
    }
    supa.syncSessionAndInvoice(settings, session, rev, inv);
  }

  async function pollOnce() {
    const session = store.getActiveSession();
    const targetId = session?.fbObjectId || session?.fbLiveVideoId;
    const token = getSessionPageToken(session);

    if (!session || session.isSimulation || !targetId || !token) {
      stopPolling();
      return;
    }

    try {
      const comments = await fb.fetchObjectComments(targetId, token, 50);
      lastPollError = null;
      const chronological = [...comments].reverse();
      let addedCount = 0;
      for (const c of chronological) {
        const added = store.addCommentToSession(session.id, c);
        if (added) {
          addedCount++;
          broadcast('new_comment', { sessionId: session.id, comment: added });
        }
      }
      if (addedCount > 0) {
        broadcast('session_updated', { sessionId: session.id });
      }
    } catch (err) {
      lastPollError = err.message;
      broadcast('poll_status', { isPolling: isPollingActive, error: lastPollError });
    }
  }

  function startPolling() {
    stopPolling();
    const state = store.getState();
    const session = store.getActiveSession();
    const targetId = session?.fbObjectId || session?.fbLiveVideoId;
    if (!session || session.isSimulation || !targetId) return;

    isPollingActive = true;
    lastPollError = null;
    const interval = Math.max(2000, Number(state.settings.pollIntervalMs) || 3000);
    broadcast('poll_status', { isPolling: true, error: null });
    pollOnce();
    pollTimer = setInterval(pollOnce, interval);
  }

  async function getLanInfo() {
    const ips = printer.getLocalLanIps();
    const urls = ips.map((x) => `http://${x.ip}:${port}`);
    const primaryUrl = urls[0] || `http://localhost:${port}`;
    let qrDataUrl = null;
    try {
      qrDataUrl = await QRCode.toDataURL(primaryUrl, { width: 220, margin: 1 });
    } catch (_) {}
    return { primaryUrl, urls, qrDataUrl, port };
  }

  function sanitizeFbAccounts(accounts) {
    return (accounts || []).map((a) => ({
      userId: a.userId,
      userName: a.userName,
      avatar: a.avatar,
      connectedAt: a.connectedAt,
      pages: (a.pages || []).map((p) => ({
        id: p.id,
        name: p.name,
        avatar: p.avatar
      }))
    }));
  }

  const IS_VERCEL = Boolean(process.env.VERCEL);

  function getOAuthRedirectUri(req) {
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    const host = req.headers['x-forwarded-host'] || req.get('host') || `localhost:${port}`;
    return `${proto}://${host}/auth/facebook/callback`;
  }

  function renderOAuthCallbackHtml({ ok, error = '' }) {
    const payload = JSON.stringify({ type: 'fb_login_done', ok, error });
    const fallbackUrl = ok ? '/?fb_login=ok' : `/?fb_error=${encodeURIComponent(error)}`;
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Facebook Login</title></head>
      <body style="font-family:sans-serif;text-align:center;padding:40px;">
        <h3>${ok ? '✅ Đăng nhập Facebook thành công!' : '❌ Lỗi đăng nhập Facebook'}</h3>
        <p>${ok ? 'Đang quay lại ứng dụng...' : String(error || '').replace(/</g, '&lt;')}</p>
        <script>
          if (window.opener && !window.opener.closed) {
            window.opener.postMessage(${payload}, '*');
            setTimeout(() => window.close(), 300);
          } else {
            window.location.href = ${JSON.stringify(fallbackUrl)};
          }
        </script>
      </body></html>`;
  }

  // --- Facebook OAuth Login Routes ---
  app.get('/auth/facebook/login', (req, res) => {
    const settings = store.getState().settings;
    const appId = (settings.fbAppId || process.env.FB_APP_ID || '').trim();
    if (!appId) {
      return res.send(renderOAuthCallbackHtml({ ok: false, error: 'Chưa cấu hình Facebook App ID & App Secret trong Cài đặt.' }));
    }
    const redirectUri = getOAuthRedirectUri(req);
    try {
      const loginUrl = fb.buildOAuthLoginUrl({ appId, redirectUri, stateToken: 'livepos_k80' });
      res.redirect(loginUrl);
    } catch (err) {
      res.send(renderOAuthCallbackHtml({ ok: false, error: err.message }));
    }
  });

  app.get('/auth/facebook/callback', async (req, res) => {
    const { code, error, error_description } = req.query;
    if (error) return res.send(renderOAuthCallbackHtml({ ok: false, error: error_description || error }));
    if (!code) return res.send(renderOAuthCallbackHtml({ ok: false, error: 'Không nhận được mã xác thực từ Facebook.' }));

    const settings = store.getState().settings;
    const appId = (settings.fbAppId || process.env.FB_APP_ID || '').trim();
    const appSecret = (settings.fbAppSecret || process.env.FB_APP_SECRET || '').trim();
    const redirectUri = getOAuthRedirectUri(req);

    try {
      const account = await fb.completeOAuthLogin({ appId, appSecret, redirectUri, code });
      store.upsertFbAccount(account);
      broadcast('fb_accounts_updated', { userName: account.userName, pageCount: account.pages.length });
      res.send(renderOAuthCallbackHtml({ ok: true }));
    } catch (err) {
      res.send(renderOAuthCallbackHtml({ ok: false, error: err.message }));
    }
  });

  // --- API Routes ---
  app.get('/api/state', async (req, res) => {
    const state = store.getState();
    const activeSession = store.getActiveSession();
    const lan = IS_VERCEL ? { primaryUrl: '', urls: [], qrDataUrl: null, port } : await getLanInfo();
    const revenue = activeSession ? store.getSessionRevenue(activeSession.id) : null;
    res.json({
      appVersion: pkg.version,
      isVercel: IS_VERCEL,
      oauthCallbackUrl: getOAuthRedirectUri(req),
      settings: {
        ...state.settings,
        hasFbAppConfig: Boolean((state.settings.fbAppId || process.env.FB_APP_ID) && (state.settings.fbAppSecret || process.env.FB_APP_SECRET))
      },
      fbAccounts: sanitizeFbAccounts(state.fbAccounts),
      activePageId: state.activePageId || state.settings.fbPageId || null,
      activeSession,
      revenue,
      sessions: store.listSessions(),
      polling: { isPolling: isPollingActive, error: lastPollError },
      lan
    });
  });

  app.post('/api/settings', (req, res) => {
    const allowed = [
      'shopName',
      'printerIp',
      'printerPort',
      'paperWidth',
      'autoCut',
      'fbAppId',
      'fbAppSecret',
      'fbPageId',
      'fbPageName',
      'fbAccessToken',
      'pollIntervalMs',
      'autoMessageOnOrder',
      'autoPrintOnOrder',
      'defaultShippingFee',
      'paymentQrDataUrl',
      'paymentBankInfo',
      'supabaseUrl',
      'supabaseKey'
    ];
    const patch = {};
    for (const key of allowed) {
      if (req.body[key] !== undefined) patch[key] = req.body[key];
    }
    const updated = store.updateSettings(patch);
    broadcast('settings_updated', updated);
    res.json({ ok: true, settings: updated });
  });

  app.post('/api/supabase/test', async (req, res) => {
    try {
      const settings = store.getState().settings;
      const url = (req.body.supabaseUrl || settings.supabaseUrl || '').trim();
      const key = (req.body.supabaseKey || settings.supabaseKey || '').trim();
      await supa.testConnection(url, key);
      res.json({ ok: true, message: 'Kết nối Supabase thành công!' });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/facebook/verify', async (req, res) => {
    try {
      const token = (req.body.accessToken || store.getState().settings.fbAccessToken || '').trim();
      const info = await fb.verifyPageToken(token);
      store.updateSettings({
        fbAccessToken: token,
        fbPageId: info.pageId,
        fbPageName: info.pageName
      });
      store.upsertFbAccount({
        userId: `manual_${info.pageId}`,
        userName: `Token thủ công (${info.pageName})`,
        avatar: info.picture,
        pages: [{ id: info.pageId, name: info.pageName, avatar: info.picture, accessToken: token }]
      });
      store.selectPage(info.pageId);
      broadcast('fb_accounts_updated', { pageName: info.pageName });
      res.json({ ok: true, page: info });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/facebook/select-page', (req, res) => {
    const page = store.selectPage(req.body?.pageId);
    if (!page) return res.status(404).json({ ok: false, error: 'Không tìm thấy Fanpage này' });
    broadcast('fb_accounts_updated', { activePageId: page.id });
    res.json({ ok: true, page: { id: page.id, name: page.name, avatar: page.avatar } });
  });

  app.delete('/api/facebook/accounts/:userId', (req, res) => {
    store.removeFbAccount(req.params.userId);
    broadcast('fb_accounts_updated', {});
    res.json({ ok: true });
  });

  app.get('/api/facebook/pages/:pageId/feed', async (req, res) => {
    try {
      const pageId = req.params.pageId;
      const type = req.query.type === 'post' ? 'post' : 'live';
      const found = store.findPageById(pageId);
      const token = found?.page?.accessToken || store.getState().settings.fbAccessToken;

      if (!token) {
        return res.status(400).json({ ok: false, error: 'Chưa có quyền truy cập Fanpage. Vui lòng Đăng nhập Facebook trước.' });
      }
      const items = type === 'post' ? await fb.listPagePosts(pageId, token) : await fb.listPageLiveVideos(pageId, token);
      res.json({ ok: true, type, items });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/sessions', (req, res) => {
    const { title, fbLiveVideoId, fbObjectId, sourceType, pageId, pageName, isSimulation, startedAt } = req.body || {};
    const session = store.createSession({
      title,
      fbLiveVideoId: fbLiveVideoId || null,
      fbObjectId: fbObjectId || fbLiveVideoId || null,
      sourceType: sourceType || (isSimulation ? 'simulation' : 'live'),
      pageId: pageId || null,
      pageName: pageName || null,
      isSimulation: Boolean(isSimulation),
      startedAt: startedAt || new Date().toISOString()
    });

    if (!session.isSimulation && (session.fbObjectId || session.fbLiveVideoId)) startPolling();
    else stopPolling();

    broadcast('session_switched', { sessionId: session.id });
    res.json({ ok: true, session, sessions: store.listSessions() });
  });

  app.post('/api/sessions/:id/activate', (req, res) => {
    const session = store.setActiveSession(req.params.id);
    if (!session) return res.status(404).json({ ok: false, error: 'Không tìm thấy phiên live' });
    if (!session.isSimulation && (session.fbObjectId || session.fbLiveVideoId)) startPolling();
    else stopPolling();
    broadcast('session_switched', { sessionId: session.id });
    res.json({ ok: true, session });
  });

  app.post('/api/sessions/:id/poll', (req, res) => {
    if (req.body?.active) startPolling();
    else stopPolling();
    res.json({ ok: true, isPolling: isPollingActive, error: lastPollError });
  });

  // --- Simulation comment injection ---
  const SAMPLE_CUSTOMERS = [
    { fbUserId: 'sim_101', name: 'Kim Xuan Nguyen' },
    { fbUserId: 'sim_102', name: 'Trần Thu Hà' },
    { fbUserId: 'sim_103', name: 'Lê Minh Anh' },
    { fbUserId: 'sim_104', name: 'Phạm Ngọc Lan' },
    { fbUserId: 'sim_105', name: 'Nguyễn Thảo Vy' }
  ];
  const SAMPLE_MESSAGES = [
    'hoa80',
    '80/hoa',
    'top.90',
    '120vay',
    '80 trắng',
    'váy hoa nhí 150k',
    'chốt mã áo 110',
    'C được mã 2 ko?'
  ];

  app.post('/api/sessions/:id/simulate-comment', (req, res) => {
    const sessionId = req.params.id;
    const { customerName, fbUserId, message } = req.body || {};

    let chosenName = customerName;
    let chosenFbId = fbUserId;
    if (!chosenName) {
      const sample = SAMPLE_CUSTOMERS[Math.floor(Math.random() * SAMPLE_CUSTOMERS.length)];
      chosenName = sample.name;
      chosenFbId = sample.fbUserId;
    } else if (!chosenFbId) {
      chosenFbId = `sim_${chosenName.trim().toLowerCase().replace(/\s+/g, '_')}`;
    }

    const chosenMsg = message || SAMPLE_MESSAGES[Math.floor(Math.random() * SAMPLE_MESSAGES.length)];
    const comment = store.addCommentToSession(sessionId, {
      fbCommentId: null,
      fbUserId: chosenFbId,
      customerName: chosenName,
      avatar: null,
      message: chosenMsg,
      createdAt: new Date().toISOString()
    });

    if (!comment) return res.status(404).json({ ok: false, error: 'Không tìm thấy phiên live' });
    broadcast('new_comment', { sessionId, comment });
    res.json({ ok: true, comment });
  });

  // --- Create Order (Tạo đơn) ---
  app.post('/api/sessions/:id/orders', async (req, res) => {
    const sessionId = req.params.id;
    const { commentId, escposBase64, skipPrint = false, skipMessage = false } = req.body || {};

    try {
      const { order, customerOrders, cumulativeMessage, session } = store.createOrderFromComment(sessionId, commentId);
      const settings = store.getState().settings;

      // 1. Print K80 (direct LAN on PC, or Cloud Print Queue via Supabase when on Vercel)
      let printResult = { status: 'skipped', error: null };
      if (!skipPrint && settings.autoPrintOnOrder !== false) {
        const buf = escposBase64
          ? Buffer.from(escposBase64, 'base64')
          : printer.buildFallbackTextEscPos({
              customerId: order.customerId,
              customerName: order.customerName,
              dateTimeStr: new Date(order.commentCreatedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false }),
              offsetLabel: order.offsetLabel,
              comment: order.message,
              autoCut: settings.autoCut !== false
            });

        if (IS_VERCEL) {
          if (settings.supabaseUrl && settings.supabaseKey) {
            try {
              await supa.enqueuePrintJob(settings, {
                sessionId,
                customerId: order.customerId,
                customerName: order.customerName,
                commentText: order.message,
                escposBase64: buf.toString('base64')
              });
              printResult = { status: 'queued_cloud', error: null };
              store.updateOrderStatus(sessionId, order.id, {
                printStatus: 'printed',
                printError: null,
                printCount: (order.printCount || 0) + 1
              });
            } catch (err) {
              printResult = { status: 'error', error: err.message };
              store.updateOrderStatus(sessionId, order.id, { printStatus: 'error', printError: err.message });
            }
          } else {
            printResult = { status: 'preview', error: 'Cần cấu hình Supabase để gửi lệnh in từ Vercel về PC' };
            store.updateOrderStatus(sessionId, order.id, { printStatus: 'preview', printError: null });
          }
        } else if (settings.printerIp && settings.printerIp.trim()) {
          try {
            await printer.sendRawToPrinter(settings.printerIp, settings.printerPort || 9100, buf);
            printResult = { status: 'printed', error: null };
            store.updateOrderStatus(sessionId, order.id, {
              printStatus: 'printed',
              printError: null,
              printCount: (order.printCount || 0) + 1
            });
          } catch (err) {
            printResult = { status: 'error', error: err.message };
            store.updateOrderStatus(sessionId, order.id, { printStatus: 'error', printError: err.message });
          }
        } else {
          printResult = { status: 'preview', error: 'Chưa cấu hình IP máy in K80' };
          store.updateOrderStatus(sessionId, order.id, { printStatus: 'preview', printError: null });
        }
      }

      // 2. Send cumulative FB Private Reply & capture PSID for later Invoice image sending!
      let messageResult = { status: 'skipped', text: cumulativeMessage, error: null };
      if (!skipMessage && settings.autoMessageOnOrder !== false) {
        const pageId = session.pageId || settings.fbPageId;
        const token = getSessionPageToken(session);

        if (session.isSimulation || !order.fbCommentId) {
          messageResult = { status: 'simulated', text: cumulativeMessage, error: null };
          store.updateOrderStatus(sessionId, order.id, {
            fbMessageStatus: 'simulated',
            fbMessageError: null,
            fbMessageText: cumulativeMessage
          });
        } else if (!pageId || !token) {
          messageResult = { status: 'error', text: cumulativeMessage, error: 'Chưa đăng nhập Fanpage Facebook' };
          store.updateOrderStatus(sessionId, order.id, {
            fbMessageStatus: 'error',
            fbMessageError: messageResult.error,
            fbMessageText: cumulativeMessage
          });
        } else {
          try {
            const replyRes = await fb.sendPrivateReplyToComment({
              pageId,
              accessToken: token,
              fbCommentId: order.fbCommentId,
              text: cumulativeMessage
            });
            if (replyRes.recipientId) {
              store.setCustomerPsid(order.customerKey, replyRes.recipientId);
            }
            messageResult = { status: 'sent', text: cumulativeMessage, error: null };
            store.updateOrderStatus(sessionId, order.id, {
              fbMessageStatus: 'sent',
              fbMessageError: null,
              fbMessageText: cumulativeMessage
            });
          } catch (err) {
            messageResult = { status: 'error', text: cumulativeMessage, error: err.message };
            store.updateOrderStatus(sessionId, order.id, {
              fbMessageStatus: 'error',
              fbMessageError: err.message,
              fbMessageText: cumulativeMessage
            });
          }
        }
      }

      triggerSupabaseSync(sessionId, order.customerKey);
      broadcast('order_updated', { sessionId, order });
      res.json({ ok: true, order, customerOrders, cumulativeMessage, printResult, messageResult });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  // --- Customer Invoice Management & Live Revenue APIs ---
  app.get('/api/sessions/:id/revenue', (req, res) => {
    const rev = store.getSessionRevenue(req.params.id);
    res.json({ ok: true, revenue: rev });
  });

  app.get('/api/sessions/:id/customers/:customerKey/invoice', (req, res) => {
    const inv = store.getCustomerInvoice(req.params.id, decodeURIComponent(req.params.customerKey));
    if (!inv) return res.status(404).json({ ok: false, error: 'Không tìm thấy hóa đơn khách' });
    res.json({ ok: true, invoice: inv });
  });

  app.put('/api/sessions/:id/customers/:customerKey/invoice', (req, res) => {
    try {
      const customerKey = decodeURIComponent(req.params.customerKey);
      const inv = store.updateCustomerInvoice(req.params.id, customerKey, req.body || {});
      triggerSupabaseSync(req.params.id, customerKey);
      broadcast('session_updated', { sessionId: req.params.id });
      res.json({ ok: true, invoice: inv });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/sessions/:id/customers/:customerKey/items', (req, res) => {
    try {
      const customerKey = decodeURIComponent(req.params.customerKey);
      const item = store.addManualOrderItem(req.params.id, customerKey, req.body || {});
      const inv = store.getCustomerInvoice(req.params.id, customerKey);
      triggerSupabaseSync(req.params.id, customerKey);
      broadcast('session_updated', { sessionId: req.params.id });
      res.json({ ok: true, item, invoice: inv });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/sessions/:id/customers/:customerKey/send-invoice', async (req, res) => {
    const sessionId = req.params.id;
    const customerKey = decodeURIComponent(req.params.customerKey);
    const { invoiceImageBase64, summaryText } = req.body || {};

    const session = store.getState().sessions[sessionId];
    if (!session) return res.status(404).json({ ok: false, error: 'Không tìm thấy phiên live' });

    const inv = store.getCustomerInvoice(sessionId, customerKey);
    if (!inv || inv.items.length === 0) {
      return res.status(400).json({ ok: false, error: 'Khách chưa có sản phẩm nào để gửi hóa đơn.' });
    }

    const fmt = (n) => Number(n || 0).toLocaleString('vi-VN') + 'đ';
    const textToSend =
      summaryText ||
      [
        `HÓA ĐƠN MUA HÀNG (${inv.customerId} - ${inv.customerName})`,
        ...inv.items.map((i, idx) => `${idx + 1}. ${i.message}: ${fmt(i.price)}`),
        `----------------`,
        `Tiền hàng: ${fmt(inv.goodsTotal)}`,
        ...(inv.shippingFee > 0 ? [`Phí ship: ${fmt(inv.shippingFee)}`] : []),
        ...(inv.deposit > 0 ? [`Đã cọc: -${fmt(inv.deposit)}`] : []),
        `TỔNG THANH TOÁN: ${fmt(inv.finalTotal)}`
      ].join('\n');

    if (session.isSimulation) {
      const updated = store.updateCustomerInvoice(sessionId, customerKey, {
        status: 'sent',
        sentAt: new Date().toISOString()
      });
      triggerSupabaseSync(sessionId, customerKey);
      broadcast('session_updated', { sessionId });
      return res.json({
        ok: true,
        status: 'simulated',
        message: 'Đã tạo & gửi hóa đơn (Chế độ Giả lập). Khi live thật trên Fanpage, ảnh hóa đơn + QR sẽ gửi thẳng vào Messenger khách!',
        invoice: updated
      });
    }

    const settings = store.getState().settings;
    const pageId = session.pageId || settings.fbPageId;
    const token = getSessionPageToken(session);

    if (!pageId || !token) {
      return res.status(400).json({ ok: false, error: 'Chưa đăng nhập Fanpage Facebook.' });
    }

    try {
      const psid = inv.psid;
      if (psid) {
        await fb.sendMessengerText({ pageId, accessToken: token, psid, text: textToSend });
        if (invoiceImageBase64) {
          const cleanB64 = invoiceImageBase64.replace(/^data:image\/\w+;base64,/, '');
          const imgBuf = Buffer.from(cleanB64, 'base64');
          await fb.sendMessengerImageBuffer({
            pageId,
            accessToken: token,
            psid,
            imageBuffer: imgBuf,
            filename: `HoaDon_${inv.customerId}.png`
          });
        }
      } else {
        // Fallback: try private reply on customer's latest comment_id if PSID not yet captured
        const latestWithFbId = [...inv.items].reverse().find((i) => i.fbCommentId);
        if (!latestWithFbId) {
          throw new Error('Chưa có mã hội thoại Messenger (PSID) của khách. Hãy bấm Tạo đơn 1 bình luận của khách trước, hoặc tải ảnh hóa đơn gửi tay.');
        }
        const replyRes = await fb.sendPrivateReplyToComment({
          pageId,
          accessToken: token,
          fbCommentId: latestWithFbId.fbCommentId,
          text: textToSend
        });
        if (replyRes.recipientId) {
          store.setCustomerPsid(customerKey, replyRes.recipientId);
          if (invoiceImageBase64) {
            const cleanB64 = invoiceImageBase64.replace(/^data:image\/\w+;base64,/, '');
            await fb.sendMessengerImageBuffer({
              pageId,
              accessToken: token,
              psid: replyRes.recipientId,
              imageBuffer: Buffer.from(cleanB64, 'base64'),
              filename: `HoaDon_${inv.customerId}.png`
            });
          }
        }
      }

      const updated = store.updateCustomerInvoice(sessionId, customerKey, {
        status: 'sent',
        sentAt: new Date().toISOString()
      });
      triggerSupabaseSync(sessionId, customerKey);
      broadcast('session_updated', { sessionId });
      res.json({ ok: true, status: 'sent', message: 'Đã gửi hóa đơn + ảnh QR qua Messenger cho khách!', invoice: updated });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/sessions/:id/orders/:orderId/reprint', async (req, res) => {
    const { id: sessionId, orderId } = req.params;
    const { escposBase64 } = req.body || {};
    const session = store.getState().sessions[sessionId];
    if (!session) return res.status(404).json({ ok: false, error: 'Không tìm thấy phiên live' });
    const order = session.orders.find((o) => o.id === orderId);
    if (!order) return res.status(404).json({ ok: false, error: 'Không tìm thấy đơn' });

    const settings = store.getState().settings;
    if (!settings.printerIp || !settings.printerIp.trim()) {
      return res.status(400).json({ ok: false, error: 'Chưa nhập địa chỉ IP máy in K80 trong Cài đặt.' });
    }

    try {
      const buf = escposBase64
        ? Buffer.from(escposBase64, 'base64')
        : printer.buildFallbackTextEscPos({
            customerId: order.customerId,
            customerName: order.customerName,
            dateTimeStr: new Date(order.commentCreatedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false }),
            offsetLabel: order.offsetLabel,
            comment: order.message,
            autoCut: settings.autoCut !== false
          });
      await printer.sendRawToPrinter(settings.printerIp, settings.printerPort || 9100, buf);
      store.updateOrderStatus(sessionId, orderId, {
        printStatus: 'printed',
        printError: null,
        printCount: (order.printCount || 0) + 1
      });
      broadcast('order_updated', { sessionId, order });
      res.json({ ok: true, order });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.post('/api/sessions/:id/orders/:orderId/resend-message', async (req, res) => {
    const { id: sessionId, orderId } = req.params;
    const session = store.getState().sessions[sessionId];
    if (!session) return res.status(404).json({ ok: false, error: 'Không tìm thấy phiên live' });
    const order = session.orders.find((o) => o.id === orderId);
    if (!order) return res.status(404).json({ ok: false, error: 'Không tìm thấy đơn' });

    const customerOrders = session.orders
      .filter((o) => o.customerKey === order.customerKey)
      .sort((a, b) => a.orderSeq - b.orderSeq);
    const cumulativeMessage = customerOrders.map((o) => o.message).join('\n');

    if (session.isSimulation || !order.fbCommentId) {
      store.updateOrderStatus(sessionId, orderId, {
        fbMessageStatus: 'simulated',
        fbMessageText: cumulativeMessage,
        fbMessageError: null
      });
      broadcast('order_updated', { sessionId, order });
      return res.json({ ok: true, status: 'simulated', text: cumulativeMessage });
    }

    const pageId = session.pageId || store.getState().settings.fbPageId;
    const token = getSessionPageToken(session);
    try {
      const replyRes = await fb.sendPrivateReplyToComment({
        pageId,
        accessToken: token,
        fbCommentId: order.fbCommentId,
        text: cumulativeMessage
      });
      if (replyRes.recipientId) store.setCustomerPsid(order.customerKey, replyRes.recipientId);
      store.updateOrderStatus(sessionId, orderId, {
        fbMessageStatus: 'sent',
        fbMessageText: cumulativeMessage,
        fbMessageError: null
      });
      broadcast('order_updated', { sessionId, order });
      res.json({ ok: true, status: 'sent', text: cumulativeMessage });
    } catch (err) {
      store.updateOrderStatus(sessionId, orderId, { fbMessageStatus: 'error', fbMessageError: err.message });
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  app.delete('/api/sessions/:id/orders/:orderId', (req, res) => {
    const session = store.getState().sessions[req.params.id];
    const target = session?.orders.find((o) => o.id === req.params.orderId);
    const ok = store.deleteOrder(req.params.id, req.params.orderId);
    if (!ok) return res.status(404).json({ ok: false, error: 'Không tìm thấy đơn để xóa' });
    if (target) triggerSupabaseSync(req.params.id, target.customerKey);
    broadcast('session_updated', { sessionId: req.params.id });
    res.json({ ok: true });
  });

  app.post('/api/printer/test', async (req, res) => {
    const settings = store.getState().settings;
    const ip = (req.body.printerIp || settings.printerIp || '').trim();
    const port = Number(req.body.printerPort || settings.printerPort || 9100);
    const { escposBase64 } = req.body || {};

    try {
      const buf = escposBase64
        ? Buffer.from(escposBase64, 'base64')
        : printer.buildFallbackTextEscPos({
            customerId: 'KH001',
            customerName: 'In Thu May K80',
            dateTimeStr: new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false }),
            offsetLabel: '00:01',
            comment: 'hoa80 - Ket noi may in thanh cong!',
            autoCut: settings.autoCut !== false
          });

      if (IS_VERCEL) {
        await supa.enqueuePrintJob(settings, {
          sessionId: 'test',
          customerId: 'KH001',
          customerName: 'In thử từ Vercel',
          commentText: 'Test Print Cloud',
          escposBase64: buf.toString('base64')
        });
        return res.json({ ok: true, message: 'Đã gửi lệnh in thử qua Cloud tới máy PC ở nhà!' });
      }

      await printer.sendRawToPrinter(ip, port, buf);
      res.json({ ok: true, message: `Đã gửi lệnh in thử tới ${ip}:${port}` });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/printer/scan', async (req, res) => {
    if (IS_VERCEL) {
      return res.json({
        ok: true,
        printers: [],
        scannedSubnets: [],
        note: 'Đang chạy trên Cloud (Vercel) — hãy quét tìm IP máy in trực tiếp trên app PC ở nhà.'
      });
    }
    try {
      const port = Number(req.query.port) || 9100;
      const customSubnet = (req.query.subnet || '').trim();
      const result = await printer.scanLanPrinters(port, { includeUpstreamSubnets: true, customSubnet });
      res.json({ ok: true, printers: result.printers, scannedSubnets: result.scannedSubnets });
    } catch (err) {
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  app.get('/api/sessions/:id/export-excel', async (req, res) => {
    const session = store.getState().sessions[req.params.id];
    if (!session) return res.status(404).send('Không tìm thấy phiên live');

    try {
      const buffer = await excel.buildOrdersExcelBuffer(session);
      const safeTitle = (session.title || 'don-live')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9_-]+/g, '_')
        .slice(0, 40);
      const dateTag = new Date().toISOString().slice(0, 10);
      const filename = `LivePOS_${safeTitle}_${dateTag}.xlsx`;

      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
    } catch (err) {
      res.status(500).send('Lỗi xuất Excel: ' + err.message);
    }
  });

  return { app, stopPolling };
}

function startCloudPrintWorker() {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    const settings = store.getState().settings;
    if (!settings?.supabaseUrl || !settings?.supabaseKey || !settings?.printerIp) return;

    busy = true;
    try {
      const jobs = await supa.fetchPendingPrintJobs(settings);
      for (const job of jobs) {
        try {
          const buf = Buffer.from(job.escpos_base64, 'base64');
          await printer.sendRawToPrinter(settings.printerIp, settings.printerPort || 9100, buf);
          await supa.markPrintJob(settings, job.id, 'printed');
          console.log(`[CloudPrint] Đã in phiếu ${job.customer_id} (${job.customer_name}) -> ${settings.printerIp}`);
        } catch (err) {
          await supa.markPrintJob(settings, job.id, 'error', err.message).catch(() => {});
          console.error(`[CloudPrint] Lỗi in job ${job.id}:`, err.message);
        }
      }
    } catch (_) {
      // Ignore transient network errors while polling
    } finally {
      busy = false;
    }
  }, 1500);
  return () => clearInterval(timer);
}

function startServer(port = Number(process.env.PORT) || 3000) {
  const { app, stopPolling } = createApp(port);
  const stopCloudPrint = startCloudPrintWorker();
  return new Promise((resolve, reject) => {
    const server = app.listen(port, '0.0.0.0', () => {
      const lanIps = printer.getLocalLanIps();
      console.log('\n=======================================================');
      console.log(`  LivePOS K80 v${pkg.version} - Chốt đơn Livestream & In bill LAN`);
      console.log('=======================================================');
      console.log(`  Trên máy tính PC  : http://localhost:${port}`);
      for (const item of lanIps) {
        console.log(`  Trên iPhone/Android: http://${item.ip}:${port}  (${item.interfaceName})`);
      }
      console.log('  Cloud Print Bridge : Tự động lắng nghe lệnh in từ Supabase');
      console.log('=======================================================\n');
      resolve({
        server,
        port,
        stopPolling: () => {
          stopPolling();
          stopCloudPrint();
        }
      });
    });
    server.on('error', reject);
  });
}

if (require.main === module) {
  startServer().catch((err) => {
    console.error('Lỗi khởi động server:', err);
    process.exit(1);
  });
}

module.exports = { createApp, startServer };
