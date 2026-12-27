(function () {
  const state = {
    screen: 'orders', // 'channels' | 'feed' | 'orders'
    settings: {},
    fbAccounts: [],
    activePageId: null,
    activeSession: null,
    revenue: null,
    sessions: [],
    polling: { isPolling: false, error: null },
    lan: null,
    feedType: 'live',
    feedItems: [],
    feedLoading: false,
    filter: 'all',
    searchQuery: '',
    currentPreviewOrder: null,
    pendingQrDataUrl: null,
    currentInvoicePreview: null
  };

  let toastTimer = null;
  let deferredPwaPrompt = null;

  const $ = (id) => document.getElementById(id);
  const fmtVnd = (n) => `${Number(n || 0).toLocaleString('vi-VN')}đ`;

  // --- Register Service Worker & Android PWA Install Prompt ---
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPwaPrompt = e;
    $('pwaInstallBanner').classList.remove('hidden');
  });

  $('btnPwaInstall').addEventListener('click', async () => {
    if (!deferredPwaPrompt) return;
    deferredPwaPrompt.prompt();
    await deferredPwaPrompt.userChoice;
    deferredPwaPrompt = null;
    $('pwaInstallBanner').classList.add('hidden');
  });

  // --- Helpers ---
  function showToast(msg, type = 'info', durationMs = 4500) {
    const bar = $('toastBar');
    $('toastText').textContent = msg;
    bar.className = `toast-bar ${type}`;
    if (toastTimer) clearTimeout(toastTimer);
    if (durationMs > 0) {
      toastTimer = setTimeout(() => bar.classList.add('hidden'), durationMs);
    }
  }

  function openModal(id) {
    $(id).classList.remove('hidden');
  }

  function closeModal(id) {
    $(id).classList.add('hidden');
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatShortTime(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleTimeString('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  }

  function formatRelativeTime(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '';
    const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
    if (diffMin < 1) return 'vừa xong';
    if (diffMin < 60) return `${diffMin} phút trước`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr} tiếng trước`;
    return `${Math.floor(diffHr / 24)} ngày trước`;
  }

  function avatarColor(name) {
    const colors = ['#5c7cfa', '#20c997', '#ff922b', '#f06595', '#845ef7', '#339af0', '#2b8a3e'];
    let hash = 0;
    const s = String(name || 'K');
    for (let i = 0; i < s.length; i++) hash = s.charCodeAt(i) + ((hash << 5) - hash);
    return colors[Math.abs(hash) % colors.length];
  }

  function initials(name) {
    const parts = String(name || 'K').trim().split(/\s+/);
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...opts
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `Lỗi máy chủ (${res.status})`);
    }
    return data;
  }

  // --- Screen Navigation ---
  function setScreen(name) {
    state.screen = name;
    $('screenChannels').classList.toggle('hidden', name !== 'channels');
    $('screenPageFeed').classList.toggle('hidden', name !== 'feed');
    $('screenOrders').classList.toggle('hidden', name !== 'orders');

    if (name === 'channels') renderChannelsScreen();
    if (name === 'feed') renderPageFeedScreen();
    if (name === 'orders') renderOrdersScreen();
  }

  function getActivePageObj() {
    for (const acc of state.fbAccounts) {
      const p = (acc.pages || []).find((pg) => pg.id === state.activePageId);
      if (p) return p;
    }
    return null;
  }

  // --- Load full state ---
  async function refreshState() {
    const data = await api('/api/state');
    state.isVercel = Boolean(data.isVercel);
    state.oauthCallbackUrl = data.oauthCallbackUrl || `${location.origin}/auth/facebook/callback`;
    state.settings = data.settings;
    state.fbAccounts = data.fbAccounts || [];
    state.activePageId = data.activePageId;
    state.activeSession = data.activeSession;
    state.revenue = data.revenue || null;
    state.sessions = data.sessions || [];
    state.polling = data.polling || { isPolling: false, error: null };
    state.lan = data.lan || null;

    if (state.screen === 'channels') renderChannelsScreen();
    else if (state.screen === 'feed') renderPageFeedHeader();
    else renderOrdersScreen();
  }

  // =========================================================
  // SCREEN 1: CHỌN KÊNH FACEBOOK
  // =========================================================
  function renderChannelsScreen() {
    const container = $('connectedChannelsList');
    const isLocalhost = location.hostname === 'localhost' || location.hostname === '127.0.0.1';

    $('fbLoginHint').innerHTML = isLocalhost
      ? 'Bấm nút <b>Đăng nhập facebook</b> để cấp quyền Fanpage. Sau khi đăng nhập xong, iPhone/Android chung Wi-Fi sẽ tự động đồng bộ danh sách Fanpage!'
      : 'Lưu ý: Facebook chỉ cho đăng nhập trực tiếp từ máy tính PC (<code>localhost</code>). Hãy bấm nút Đăng nhập Facebook trên màn hình PC 1 lần, danh sách Fanpage sẽ hiện ngay ở đây!';

    if (!state.fbAccounts || state.fbAccounts.length === 0) {
      container.innerHTML = `<p class="hint-text" style="padding:8px 0;">Chưa có kênh Facebook nào được kết nối. Hãy bấm <b>Đăng nhập facebook</b> ở trên.</p>`;
      return;
    }

    container.innerHTML = state.fbAccounts
      .map((acc) => {
        const accAvatar = acc.avatar
          ? `<img src="${escapeHtml(acc.avatar)}" alt="" />`
          : escapeHtml(initials(acc.userName));

        const pagesHtml = (acc.pages || [])
          .map((p) => {
            const pAvatar = p.avatar
              ? `<img src="${escapeHtml(p.avatar)}" alt="" />`
              : escapeHtml(initials(p.name));
            return `
              <div class="channel-page-row" data-pick-page="${escapeHtml(p.id)}">
                <div class="channel-left">
                  <div class="avatar" style="background:#111;width:38px;height:38px;font-size:14px;">${pAvatar}</div>
                  <div>
                    <div class="channel-name">${escapeHtml(p.name)}</div>
                    <div class="channel-sub">Fanpage · Bấm để xem Bài live / Bài đăng</div>
                  </div>
                </div>
                <span style="color:#90a4ae;font-size:18px;">•••</span>
              </div>`;
          })
          .join('');

        return `
          <div class="channel-account-row">
            <div class="channel-left">
              <div class="avatar" style="background:${avatarColor(acc.userName)};width:42px;height:42px;">${accAvatar}</div>
              <div>
                <div class="channel-name">${escapeHtml(acc.userName)}</div>
                <div class="channel-sub">${(acc.pages || []).length} Fanpage</div>
              </div>
            </div>
            <button class="btn btn-outline" style="padding:4px 8px;font-size:12px;" data-remove-acc="${escapeHtml(acc.userId)}">Ngắt</button>
          </div>
          ${pagesHtml}`;
      })
      .join('');

    container.querySelectorAll('[data-pick-page]').forEach((el) => {
      el.addEventListener('click', async () => {
        await api('/api/facebook/select-page', { method: 'POST', body: JSON.stringify({ pageId: el.dataset.pickPage }) });
        await refreshState();
        setScreen('feed');
        loadPageFeed();
      });
    });

    container.querySelectorAll('[data-remove-acc]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Ngắt kết nối tài khoản Facebook này?')) return;
        await api(`/api/facebook/accounts/${btn.dataset.removeAcc}`, { method: 'DELETE' });
        await refreshState();
        showToast('Đã ngắt kết nối kênh Facebook', 'info');
      });
    });
  }

  // =========================================================
  // SCREEN 2: BÀI LIVE / BÀI ĐĂNG CỦA FANPAGE
  // =========================================================
  function renderPageFeedHeader() {
    const page = getActivePageObj();
    $('feedPageName').textContent = page?.name || state.settings.fbPageName || 'Chọn Fanpage';
    const av = $('feedPageAvatar');
    if (page?.avatar) av.innerHTML = `<img src="${escapeHtml(page.avatar)}" alt="" />`;
    else av.textContent = initials(page?.name || 'FP');
  }

  function renderPageFeedScreen() {
    renderPageFeedHeader();
    const list = $('pageFeedList');
    if (state.feedLoading) {
      list.innerHTML = '<div class="empty-state"><h3>Đang tải từ Facebook...</h3></div>';
      return;
    }
    if (!state.feedItems || state.feedItems.length === 0) {
      list.innerHTML = `
        <div class="empty-state">
          <h3>Chưa có ${state.feedType === 'live' ? 'bài Live' : 'bài đăng'} nào</h3>
          <p>Bấm nút <b>↻ Tải lại</b> hoặc đổi giữa <b>Bài live</b> và <b>Bài đăng</b>.</p>
        </div>`;
      return;
    }

    list.innerHTML = state.feedItems
      .map((item) => {
        const isLiveNow = item.status === 'LIVE';
        const thumbHtml = item.thumbnail
          ? `<img src="${escapeHtml(item.thumbnail)}" alt="" />`
          : `<span style="font-size:28px;">${item.sourceType === 'live' ? '🎥' : '📝'}</span>`;
        const badgeHtml = isLiveNow
          ? `<span class="live-badge-red">▶ TRỰC TIẾP</span>`
          : item.sourceType === 'live'
            ? `<span class="vod-cam-badge">🎥</span>`
            : '';

        return `
          <div class="feed-item" data-open-feed-id="${escapeHtml(item.id)}">
            <div class="feed-thumb-wrap">${thumbHtml}${badgeHtml}</div>
            <div class="feed-info">
              <div class="feed-title">${escapeHtml(item.title)}</div>
              <div class="feed-meta">${window.ReceiptRenderer.formatDateTimeVN(item.creationTime)} (${formatRelativeTime(item.creationTime)})</div>
              <div class="feed-stats"><span>👍 ${item.likeCount || 0}</span><span>💬 ${item.commentCount || 0}</span></div>
            </div>
          </div>`;
      })
      .join('');

    list.querySelectorAll('[data-open-feed-id]').forEach((el) => {
      el.addEventListener('click', async () => {
        const item = state.feedItems.find((x) => x.id === el.dataset.openFeedId);
        if (!item) return;
        const page = getActivePageObj();
        try {
          await api('/api/sessions', {
            method: 'POST',
            body: JSON.stringify({
              title: item.title,
              fbObjectId: item.id,
              fbLiveVideoId: item.id,
              sourceType: item.sourceType,
              pageId: page?.id || state.settings.fbPageId,
              pageName: page?.name || state.settings.fbPageName,
              startedAt: item.creationTime,
              isSimulation: false
            })
          });
          await refreshState();
          setScreen('orders');
          showToast(`Đã kết nối: ${item.title.slice(0, 40)}`, 'success');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });
  }

  async function loadPageFeed() {
    const pageId = state.activePageId || state.settings.fbPageId;
    if (!pageId) return setScreen('channels');
    state.feedLoading = true;
    renderPageFeedScreen();
    try {
      const data = await api(`/api/facebook/pages/${pageId}/feed?type=${state.feedType}`);
      state.feedItems = data.items || [];
    } catch (err) {
      state.feedItems = [];
      showToast(err.message, 'error', 5000);
    } finally {
      state.feedLoading = false;
      renderPageFeedScreen();
    }
  }

  // =========================================================
  // SCREEN 3: TẠO ĐƠN HÀNG (COMMENT FEED)
  // =========================================================
  function renderOrdersScreen() {
    const sess = state.activeSession;
    $('headerTitle').textContent = 'Tạo đơn hàng';
    $('btnSessionPicker').textContent = (sess?.pageName || (sess?.isSimulation ? 'Giả lập' : 'Kênh FB')) + ' ▾';

    const pill = $('liveStatusPill');
    if (!sess) {
      pill.textContent = 'Chưa chọn';
      pill.className = 'status-pill paused';
    } else if (sess.isSimulation) {
      pill.textContent = 'Giả lập';
      pill.className = 'status-pill sim';
    } else if (state.polling.isPolling) {
      pill.textContent = '● Đang Live';
      pill.className = 'status-pill live';
    } else {
      pill.textContent = 'Tạm dừng';
      pill.className = 'status-pill paused';
    }

    $('ordersCountBadge').textContent = (sess?.orders || []).length;
    renderComments();
  }

  function getOrderByCommentId(commentId) {
    return (state.activeSession?.orders || []).find((o) => o.commentId === commentId) || null;
  }

  function getCustomerOrderCount(customerKey) {
    return (state.activeSession?.orders || []).filter((o) => o.customerKey === customerKey).length;
  }

  function renderComments() {
    const listEl = $('commentList');
    const sess = state.activeSession;
    if (!sess) {
      listEl.innerHTML = '<div class="empty-state"><h3>Chưa chọn phiên live</h3></div>';
      $('totalCommentsCount').textContent = '0';
      return;
    }

    const allComments = sess.comments || [];
    $('totalCommentsCount').textContent = allComments.length;

    const q = state.searchQuery.trim().toLowerCase();
    const filtered = allComments.filter((c) => {
      const ord = getOrderByCommentId(c.id);
      if (state.filter === 'confirmed' && !ord) return false;
      if (state.filter === 'unconfirmed' && ord) return false;
      if (q) {
        const hay = `${c.customerName} ${c.customerId} ${c.message}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state">
          <h3>Chưa có bình luận nào</h3>
          <p>${sess.isSimulation
            ? 'Bấm nút <b>+ Giả lập</b> góc dưới bên phải để test in K80, nhận diện giá & gửi hóa đơn QR!'
            : 'Đang chờ bình luận mới từ Facebook...'}</p>
        </div>`;
      return;
    }

    listEl.innerHTML = filtered
      .map((c) => {
        const ord = getOrderByCommentId(c.id);
        const custCount = getCustomerOrderCount(c.customerKey);
        const isOrdered = Boolean(ord);
        const avatarHtml = c.avatar
          ? `<img src="${escapeHtml(c.avatar)}" alt="" />`
          : escapeHtml(initials(c.customerName));

        const displayPrice = isOrdered ? ord.price : c.detectedPrice;

        let statusBadges = `<span class="badge badge-id">${escapeHtml(c.customerId)}</span>`;
        if (displayPrice > 0) {
          statusBadges += `<span class="badge badge-price">${fmtVnd(displayPrice)}</span>`;
        }
        if (isOrdered) {
          statusBadges += `<span class="badge badge-ordered">✓ Đã chốt (${custCount})</span>`;
          if (ord.fbMessageStatus === 'sent') statusBadges += `<span class="badge badge-msg-ok">Đã nhắn tin</span>`;
          else if (ord.fbMessageStatus === 'simulated') statusBadges += `<span class="badge badge-msg-ok">Tin nhắn (Giả lập)</span>`;
          else if (ord.fbMessageStatus === 'error') statusBadges += `<span class="badge badge-err">Lỗi nhắn tin</span>`;
          if (ord.printStatus === 'error') statusBadges += `<span class="badge badge-err">Lỗi in</span>`;
        } else {
          statusBadges += `<span class="badge badge-normal">Bình thường</span>`;
        }

        return `
          <div class="comment-row" data-comment-id="${escapeHtml(c.id)}">
            <div class="avatar" style="background:${avatarColor(c.customerName)};cursor:pointer;" data-action="bill" data-cust="${escapeHtml(c.customerKey)}">${avatarHtml}</div>
            <div class="comment-card ${isOrdered ? 'ordered' : ''}">
              <div class="card-header">
                <span class="customer-name" style="cursor:pointer;" data-action="bill" data-cust="${escapeHtml(c.customerKey)}">${escapeHtml(c.customerName)}</span>
                <span class="comment-time">${formatShortTime(c.createdAt)} · Phút ${escapeHtml(c.offsetLabel)}</span>
              </div>
              <div class="badge-row">${statusBadges}</div>
              <div class="comment-text">${escapeHtml(c.message)}</div>
              <div class="card-actions">
                <button class="btn btn-order ${isOrdered ? 'is-ordered' : ''}" data-action="order" data-id="${escapeHtml(c.id)}">
                  ${isOrdered ? 'In lại' : 'Tạo đơn'}
                </button>
                <button class="btn btn-info" data-action="bill" data-cust="${escapeHtml(c.customerKey)}">Chốt bill / HĐ</button>
                <button class="btn btn-more" data-action="preview" data-id="${escapeHtml(c.id)}" title="Xem phiếu in K80">•••</button>
              </div>
            </div>
          </div>`;
      })
      .join('');
  }

  // --- Core Action: Tạo đơn ---
  async function handleCreateOrder(commentId, btnEl) {
    const sess = state.activeSession;
    if (!sess) return;
    const comment = sess.comments.find((c) => c.id === commentId);
    if (!comment) return;

    const existingOrder = getOrderByCommentId(commentId);
    const receipt = window.ReceiptRenderer.render({
      shopName: state.settings.shopName || '',
      customerId: comment.customerId,
      customerName: comment.customerName,
      commentCreatedAt: comment.createdAt,
      offsetLabel: comment.offsetLabel,
      comment: comment.message,
      paperWidth: state.settings.paperWidth || 80,
      autoCut: state.settings.autoCut !== false
    });

    if (btnEl) btnEl.disabled = true;

    try {
      if (existingOrder) {
        if (state.settings.printerIp) {
          await api(`/api/sessions/${sess.id}/orders/${existingOrder.id}/reprint`, {
            method: 'POST',
            body: JSON.stringify({ escposBase64: receipt.escposBase64 })
          });
          showToast(`Đã in lại phiếu cho ${comment.customerName} (${comment.customerId})`, 'success');
        } else {
          openReceiptPreview(comment, receipt.previewDataUrl);
          showToast('Chưa nhập IP máy in — đang hiển thị bản xem trước K80', 'info');
        }
        await refreshState();
        return;
      }

      const res = await api(`/api/sessions/${sess.id}/orders`, {
        method: 'POST',
        body: JSON.stringify({ commentId, escposBase64: receipt.escposBase64 })
      });

      await refreshState();

      const parts = [];
      if (res.printResult.status === 'printed') parts.push('Đã in K80');
      else if (res.printResult.status === 'preview') parts.push('Chưa đặt IP máy in');
      else if (res.printResult.status === 'error') parts.push(`Lỗi in: ${res.printResult.error}`);

      if (res.messageResult.status === 'sent') parts.push('Đã nhắn tin Fanpage');
      else if (res.messageResult.status === 'simulated') parts.push(`Tin nhắn gộp (${res.customerOrders.length} mã)`);
      else if (res.messageResult.status === 'error') parts.push(`Lỗi nhắn FB: ${res.messageResult.error}`);

      const isErr = res.printResult.status === 'error' || res.messageResult.status === 'error';
      showToast(`${comment.customerId} · ${parts.join(' | ')}`, isErr ? 'error' : 'success', 5000);
    } catch (err) {
      showToast(err.message, 'error', 5000);
    } finally {
      if (btnEl) btnEl.disabled = false;
    }
  }

  function openReceiptPreview(commentOrOrder, preRenderedUrl = null) {
    const receipt = window.ReceiptRenderer.render({
      shopName: state.settings.shopName || '',
      customerId: commentOrOrder.customerId,
      customerName: commentOrOrder.customerName,
      commentCreatedAt: commentOrOrder.commentCreatedAt || commentOrOrder.createdAt,
      offsetLabel: commentOrOrder.offsetLabel,
      comment: commentOrOrder.message,
      paperWidth: state.settings.paperWidth || 80,
      autoCut: state.settings.autoCut !== false
    });
    state.currentPreviewOrder = { item: commentOrOrder, escposBase64: receipt.escposBase64 };
    $('receiptPreviewImg').src = preRenderedUrl || receipt.previewDataUrl;
    openModal('modalReceipt');
  }

  // =========================================================
  // CUSTOMER BILL / INVOICE MANAGEMENT MODAL
  // =========================================================
  async function openCustomerBillModal(customerKey) {
    const sess = state.activeSession;
    if (!sess) return;

    let inv;
    try {
      const data = await api(`/api/sessions/${sess.id}/customers/${encodeURIComponent(customerKey)}/invoice`);
      inv = data.invoice;
    } catch (err) {
      showToast(err.message, 'error');
      return;
    }

    $('custModalTitle').textContent = `Chốt bill: ${inv.customerName} (${inv.customerId})`;
    const body = $('custModalBody');

    const cumulativeText = inv.items.map((o) => o.message).join('\n');

    body.innerHTML = `
      <div class="section-card">
        <p class="section-title">🧾 Các mặt hàng đã chốt (${inv.items.length} SP)</p>
        <div id="invItemsWrap" style="display:flex;flex-direction:column;gap:8px;">
          ${
            inv.items.length === 0
              ? '<p class="hint-text">Khách chưa có mặt hàng nào được bấm Tạo đơn. Bạn có thể bấm "+ Thêm sản phẩm" bên dưới.</p>'
              : inv.items
                  .map(
                    (o) => `
                  <div class="invoice-item-row" data-item-id="${escapeHtml(o.id)}">
                    <input type="text" class="inv-item-name" value="${escapeHtml(o.message)}" placeholder="Tên sản phẩm / mã" />
                    <input type="number" class="inv-item-price" value="${Number(o.price) || 0}" step="1000" min="0" placeholder="Giá (VNĐ)" />
                    <button class="btn btn-danger" style="padding:7px 9px;font-size:12px;" data-del-item="${escapeHtml(o.id)}" title="Xóa">✕</button>
                  </div>`
                  )
                  .join('')
          }
        </div>

        <div class="form-row" style="margin-top:6px;">
          <input type="text" id="newManualName" placeholder="+ Tên SP thêm tay (VD: Áo len 120)" style="flex:1.4;padding:8px;border:1px solid #cfd8dc;border-radius:6px;" />
          <input type="number" id="newManualPrice" placeholder="Giá VNĐ" step="1000" min="0" style="flex:0.8;padding:8px;border:1px solid #cfd8dc;border-radius:6px;" />
          <button class="btn btn-info" id="btnAddManualItem" style="flex:0 0 auto;padding:8px 10px;">+ Thêm</button>
        </div>
      </div>

      <div class="section-card">
        <p class="section-title">💰 Phí ship, Tiền cọc & Tổng bill</p>
        <div class="form-row">
          <div class="form-group">
            <label>Phí ship (VNĐ)</label>
            <input type="number" id="invShippingFee" value="${Number(inv.shippingFee) || 0}" step="1000" min="0" />
          </div>
          <div class="form-group">
            <label>Khách đã cọc (trừ ra)</label>
            <input type="number" id="invDeposit" value="${Number(inv.deposit) || 0}" step="1000" min="0" />
          </div>
        </div>
        <div class="form-row">
          <div class="form-group">
            <label>Trạng thái hóa đơn</label>
            <select id="invStatus">
              <option value="draft" ${inv.status === 'draft' ? 'selected' : ''}>Chưa gửi hóa đơn</option>
              <option value="sent" ${inv.status === 'sent' ? 'selected' : ''}>Đã gửi hóa đơn</option>
              <option value="paid" ${inv.status === 'paid' ? 'selected' : ''}>Đã thanh toán</option>
            </select>
          </div>
          <div class="form-group">
            <label>Ghi chú (in trên hóa đơn)</label>
            <input type="text" id="invNote" value="${escapeHtml(inv.note || '')}" placeholder="VD: Freeship đơn > 300k" />
          </div>
        </div>

        <div class="invoice-total-box">
          <div class="invoice-total-line"><span>Tiền hàng:</span><b id="calcGoodsTotal">${fmtVnd(inv.goodsTotal)}</b></div>
          <div class="invoice-total-line"><span>Phí ship:</span><b id="calcShipTotal">${fmtVnd(inv.shippingFee)}</b></div>
          <div class="invoice-total-line" style="color:#e65100;"><span>Khách đã cọc:</span><b id="calcDepositTotal">-${fmtVnd(inv.deposit)}</b></div>
          <div class="invoice-total-line grand"><span>CÒN THANH TOÁN:</span><span id="calcFinalTotal">${fmtVnd(inv.finalTotal)}</span></div>
        </div>
      </div>

      <div class="form-row">
        <button class="btn btn-outline" id="btnSaveBillOnly">💾 Lưu bill</button>
        <button class="btn btn-info" id="btnPreviewInvoiceImg">🖼️ Xem ảnh HĐ + QR</button>
      </div>
      <button class="btn btn-order is-ordered" id="btnSendBillMessenger" style="padding:12px;font-size:15px;">
        📤 Lưu & Gửi Hóa Đơn + QR qua Messenger
      </button>

      ${
        inv.items.length > 0
          ? `<details style="margin-top:4px;">
              <summary class="hint-text" style="cursor:pointer;font-weight:700;">Xem tin nhắn gộp mã chốt đơn (${inv.items.length} mã)</summary>
              <div class="msg-preview-box" style="margin-top:6px;">${escapeHtml(cumulativeText)}</div>
            </details>`
          : ''
      }
    `;

    function collectBillPayload() {
      const items = [];
      body.querySelectorAll('.invoice-item-row').forEach((row) => {
        items.push({
          id: row.dataset.itemId,
          message: row.querySelector('.inv-item-name').value.trim(),
          price: Math.max(0, Number(row.querySelector('.inv-item-price').value) || 0)
        });
      });
      return {
        items,
        shippingFee: Math.max(0, Number($('invShippingFee').value) || 0),
        deposit: Math.max(0, Number($('invDeposit').value) || 0),
        status: $('invStatus').value,
        note: $('invNote').value.trim()
      };
    }

    function recalcLiveTotals() {
      const p = collectBillPayload();
      const goods = p.items.reduce((s, x) => s + x.price, 0);
      const finalAmt = Math.max(0, goods + p.shippingFee - p.deposit);
      $('calcGoodsTotal').textContent = fmtVnd(goods);
      $('calcShipTotal').textContent = fmtVnd(p.shippingFee);
      $('calcDepositTotal').textContent = `-${fmtVnd(p.deposit)}`;
      $('calcFinalTotal').textContent = fmtVnd(finalAmt);
    }

    body.querySelectorAll('.inv-item-price, #invShippingFee, #invDeposit').forEach((inp) => {
      inp.addEventListener('input', recalcLiveTotals);
    });

    async function saveBill() {
      const payload = collectBillPayload();
      const res = await api(`/api/sessions/${sess.id}/customers/${encodeURIComponent(customerKey)}/invoice`, {
        method: 'PUT',
        body: JSON.stringify(payload)
      });
      await refreshState();
      return res.invoice;
    }

    $('btnSaveBillOnly').addEventListener('click', async () => {
      try {
        await saveBill();
        showToast('Đã lưu hóa đơn khách!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    $('btnAddManualItem').addEventListener('click', async () => {
      const name = $('newManualName').value.trim();
      const price = Number($('newManualPrice').value) || 0;
      if (!name) return showToast('Vui lòng nhập tên sản phẩm', 'error');
      try {
        await saveBill();
        await api(`/api/sessions/${sess.id}/customers/${encodeURIComponent(customerKey)}/items`, {
          method: 'POST',
          body: JSON.stringify({ name, price })
        });
        await refreshState();
        openCustomerBillModal(customerKey);
        showToast(`Đã thêm "${name}" vào hóa đơn`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    body.querySelectorAll('[data-del-item]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await api(`/api/sessions/${sess.id}/orders/${btn.dataset.delItem}`, { method: 'DELETE' });
          await refreshState();
          openCustomerBillModal(customerKey);
          showToast('Đã xóa sản phẩm khỏi hóa đơn', 'info');
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    });

    async function generateInvoicePng(savedInv) {
      return window.InvoiceRenderer.renderInvoiceImage({
        shopName: state.settings.shopName || state.settings.fbPageName || 'SHOP LIVESTREAM',
        customerId: savedInv.customerId,
        customerName: savedInv.customerName,
        items: savedInv.items,
        goodsTotal: savedInv.goodsTotal,
        shippingFee: savedInv.shippingFee,
        deposit: savedInv.deposit,
        finalTotal: savedInv.finalTotal,
        note: savedInv.note,
        paymentQrDataUrl: state.settings.paymentQrDataUrl || '',
        paymentBankInfo: state.settings.paymentBankInfo || ''
      });
    }

    $('btnPreviewInvoiceImg').addEventListener('click', async () => {
      try {
        const savedInv = await saveBill();
        const dataUrl = await generateInvoicePng(savedInv);
        state.currentInvoicePreview = { sessionId: sess.id, customerKey, savedInv, dataUrl };
        $('invoicePreviewImg').src = dataUrl;
        $('btnDownloadInvoiceImg').href = dataUrl;
        $('btnDownloadInvoiceImg').download = `HoaDon_${savedInv.customerId}.png`;
        openModal('modalInvoicePreview');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    $('btnSendBillMessenger').addEventListener('click', async () => {
      const btn = $('btnSendBillMessenger');
      btn.disabled = true;
      try {
        const savedInv = await saveBill();
        const dataUrl = await generateInvoicePng(savedInv);
        const res = await api(`/api/sessions/${sess.id}/customers/${encodeURIComponent(customerKey)}/send-invoice`, {
          method: 'POST',
          body: JSON.stringify({ invoiceImageBase64: dataUrl })
        });
        await refreshState();
        showToast(res.message || 'Đã gửi hóa đơn + QR qua Messenger!', 'success', 5500);
        // Also open preview so admin can see exact image sent
        state.currentInvoicePreview = { sessionId: sess.id, customerKey, savedInv: res.invoice, dataUrl };
        $('invoicePreviewImg').src = dataUrl;
        $('btnDownloadInvoiceImg').href = dataUrl;
        $('btnDownloadInvoiceImg').download = `HoaDon_${savedInv.customerId}.png`;
        openModal('modalInvoicePreview');
      } catch (err) {
        showToast(err.message, 'error', 6000);
      } finally {
        btn.disabled = false;
      }
    });

    openModal('modalCustomer');
  }

  $('btnSendInvoiceMessengerNow').addEventListener('click', async () => {
    const cur = state.currentInvoicePreview;
    if (!cur) return;
    const btn = $('btnSendInvoiceMessengerNow');
    btn.disabled = true;
    try {
      const res = await api(`/api/sessions/${cur.sessionId}/customers/${encodeURIComponent(cur.customerKey)}/send-invoice`, {
        method: 'POST',
        body: JSON.stringify({ invoiceImageBase64: cur.dataUrl })
      });
      await refreshState();
      showToast(res.message || 'Đã gửi hóa đơn + QR qua Messenger!', 'success', 5500);
      closeModal('modalInvoicePreview');
    } catch (err) {
      showToast(err.message, 'error', 6000);
    } finally {
      btn.disabled = false;
    }
  });

  // =========================================================
  // LIVE REVENUE & CONFIRMED ORDERS DRAWER
  // =========================================================
  async function openOrdersDrawer() {
    const sess = state.activeSession;
    if (!sess) return;
    let rev = state.revenue;
    try {
      const data = await api(`/api/sessions/${sess.id}/revenue`);
      rev = data.revenue;
      state.revenue = rev;
    } catch (_) {}

    $('ordersModalCount').textContent = rev?.totalItems || 0;

    $('revenueSummaryBox').innerHTML = `
      <div class="rev-box highlight">
        <div class="rev-label">TỔNG DOANH THU PHIÊN LIVE (Tiền hàng + Ship)</div>
        <div class="rev-value">${fmtVnd((rev?.goodsTotal || 0) + (rev?.shippingTotal || 0))}</div>
      </div>
      <div class="rev-box">
        <div class="rev-label">Khách chốt / Sản phẩm</div>
        <div class="rev-value">${rev?.totalCustomers || 0} khách · ${rev?.totalItems || 0} SP</div>
      </div>
      <div class="rev-box">
        <div class="rev-label">Tiền hàng</div>
        <div class="rev-value">${fmtVnd(rev?.goodsTotal || 0)}</div>
      </div>
      <div class="rev-box">
        <div class="rev-label">Đã cọc / Phí ship</div>
        <div class="rev-value" style="font-size:15px;">-${fmtVnd(rev?.depositTotal || 0)} / +${fmtVnd(rev?.shippingTotal || 0)}</div>
      </div>
      <div class="rev-box">
        <div class="rev-label">Còn phải thu</div>
        <div class="rev-value" style="color:#1976d2;">${fmtVnd(rev?.finalTotal || 0)}</div>
      </div>
    `;

    const container = $('ordersModalList');
    const customers = rev?.customers || [];
    const statusBadge = (st) =>
      st === 'paid'
        ? '<span class="badge badge-paid">✓ Đã TT</span>'
        : st === 'sent'
          ? '<span class="badge badge-sent">Đã gửi HĐ</span>'
          : '<span class="badge badge-id">Chưa gửi HĐ</span>';

    if (customers.length === 0) {
      container.innerHTML = '<p class="hint-text" style="text-align:center;padding:16px;">Chưa có khách nào được bấm Tạo đơn.</p>';
    } else {
      container.innerHTML = customers
        .map(
          (inv) => `
          <div class="order-mini-item">
            <div style="min-width:0;flex:1;">
              <div>
                <span class="badge badge-id">${escapeHtml(inv.customerId)}</span>
                <b>${escapeHtml(inv.customerName)}</b>
                ${statusBadge(inv.status)}
              </div>
              <div class="hint-text" style="margin-top:4px;">
                ${inv.items.length} SP · Tiền hàng: <b>${fmtVnd(inv.goodsTotal)}</b> · Còn TT: <b style="color:#1b5e20;">${fmtVnd(inv.finalTotal)}</b>
              </div>
            </div>
            <button class="btn btn-info" style="padding:6px 10px;font-size:12px;" data-open-cust-bill="${escapeHtml(inv.customerKey)}">Chốt bill</button>
          </div>`
        )
        .join('');

      container.querySelectorAll('[data-open-cust-bill]').forEach((btn) => {
        btn.addEventListener('click', () => {
          closeModal('modalOrders');
          openCustomerBillModal(btn.dataset.openCustBill);
        });
      });
    }
    openModal('modalOrders');
  }

  // =========================================================
  // SETTINGS MODAL (QR + Printer + Facebook + Supabase)
  // =========================================================
  function renderQrPreviewInSettings(dataUrl) {
    const wrap = $('qrUploadPreviewWrap');
    if (!dataUrl) {
      wrap.innerHTML = '<div class="hint-text">Chưa tải ảnh QR chuyển khoản.</div>';
      return;
    }
    wrap.innerHTML = `
      <img src="${dataUrl}" class="qr-preview-thumb" alt="QR Thanh Toán" />
      <button type="button" class="btn btn-outline" id="btnRemoveQrImg" style="padding:4px 10px;font-size:12px;margin:0 auto;display:block;">Xóa ảnh QR</button>
    `;
    $('btnRemoveQrImg').addEventListener('click', () => {
      state.pendingQrDataUrl = '';
      renderQrPreviewInSettings('');
    });
  }

  $('setPaymentQrFile').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      // Resize QR image to max 500px for crisp quality & small storage footprint
      const img = new Image();
      img.onload = () => {
        const maxDim = 500;
        let w = img.width;
        let h = img.height;
        if (w > maxDim || h > maxDim) {
          const scale = maxDim / Math.max(w, h);
          w = Math.round(w * scale);
          h = Math.round(h * scale);
        }
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        state.pendingQrDataUrl = c.toDataURL('image/png');
        renderQrPreviewInSettings(state.pendingQrDataUrl);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });

  function openSettingsModal() {
    const s = state.settings || {};
    $('setShopName').value = s.shopName || '';
    $('setDefaultShip').value = Number(s.defaultShippingFee) || 0;
    $('setPaymentBankInfo').value = s.paymentBankInfo || '';
    state.pendingQrDataUrl = s.paymentQrDataUrl || '';
    renderQrPreviewInSettings(state.pendingQrDataUrl);
    $('setPaymentQrFile').value = '';

    $('setPrinterIp').value = s.printerIp || '';
    $('setPrinterPort').value = s.printerPort || 9100;
    $('setPaperWidth').value = String(s.paperWidth || 80);
    $('setAutoCut').checked = s.autoCut !== false;
    $('setFbAppId').value = s.fbAppId || '';
    $('setFbAppSecret').value = s.fbAppSecret || '';
    $('setFbToken').value = s.fbAccessToken || '';
    $('setAutoMessage').checked = s.autoMessageOnOrder !== false;
    $('setSupabaseUrl').value = s.supabaseUrl || '';
    $('setSupabaseKey').value = s.supabaseKey || '';
    $('supabaseTestResult').textContent = '';
    $('fbConnectedInfo').innerHTML = s.fbPageId ? `✅ Fanpage đang chọn: <b>${escapeHtml(s.fbPageName || s.fbPageId)}</b>` : '';
    const cbUri = state.oauthCallbackUrl || `${location.origin}/auth/facebook/callback`;
    $('fbOAuthUriHint').innerHTML = `🔗 Link <b>Valid OAuth Redirect URI</b> để dán vào Meta App:<br/><code>${escapeHtml(cbUri)}</code>`;
    $('scanPrinterResult').textContent = '';
    openModal('modalSettings');
  }

  function openQrModal() {
    if (state.lan?.qrDataUrl) $('lanQrImg').src = state.lan.qrDataUrl;
    const urls = state.lan?.urls || [];
    $('lanUrlsList').innerHTML = urls.length ? urls.map((u) => `<div>${escapeHtml(u)}</div>`).join('') : 'http://localhost:3000';
    openModal('modalQr');
  }

  function exportExcel() {
    const sess = state.activeSession;
    if (!sess) return;
    window.location.href = `/api/sessions/${sess.id}/export-excel`;
    showToast('Đang tải file Excel (.xlsx)...', 'success');
  }

  // Listen for Facebook Login Popup completion
  window.addEventListener('message', (event) => {
    if (event.data?.type === 'fb_login_done') {
      if (event.data.ok) {
        refreshState().then(() => {
          setScreen('channels');
          showToast('Đăng nhập Facebook thành công! Chọn Fanpage để bắt đầu.', 'success', 5000);
        });
      } else {
        showToast(`Lỗi đăng nhập Facebook: ${event.data.error || 'Thất bại'}`, 'error', 7000);
      }
    }
  });

  // --- Wire Navigation & Event Listeners ---
  $('btnOrdersBack').addEventListener('click', () => {
    if (state.activePageId && state.fbAccounts.length > 0) {
      setScreen('feed');
      loadPageFeed();
    } else {
      setScreen('channels');
    }
  });

  $('btnSessionPicker').addEventListener('click', () => setScreen('channels'));
  $('btnChannelsBack').addEventListener('click', () => setScreen('orders'));
  $('btnFeedBack').addEventListener('click', () => setScreen('channels'));
  $('btnSwitchPageFromFeed').addEventListener('click', () => setScreen('channels'));

  $('btnFbOAuthLogin').addEventListener('click', () => {
    const isHttpsOrLocal = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (!state.settings.hasFbAppConfig) {
      openSettingsModal();
      showToast('Nhập Facebook App ID & App Secret 1 lần duy nhất rồi bấm Lưu, sau đó bấm Đăng nhập Facebook sẽ mở cửa sổ đăng nhập!', 'info', 6000);
      return;
    }
    if (!isHttpsOrLocal) {
      showToast('Hãy mở qua link HTTPS (chotdon.vercel.app) hoặc bấm Đăng nhập Facebook trên PC 1 lần để mở cửa sổ đăng nhập!', 'info', 6000);
      return;
    }
    const popup = window.open('/auth/facebook/login', 'fb_login_popup', 'width=520,height=680,menubar=no,toolbar=no,location=yes,status=no');
    if (!popup) {
      // Fallback if popup blocked on mobile Safari
      window.location.href = '/auth/facebook/login';
    }
  });

  $('btnOpenSimMode').addEventListener('click', async () => {
    const existingSim = state.sessions.find((s) => s.isSimulation);
    if (existingSim) await api(`/api/sessions/${existingSim.id}/activate`, { method: 'POST' });
    else await api('/api/sessions', { method: 'POST', body: JSON.stringify({ title: 'Phiên Live thử nghiệm', isSimulation: true }) });
    await refreshState();
    setScreen('orders');
  });

  $('feedTypeSelect').addEventListener('change', (e) => {
    state.feedType = e.target.value;
    loadPageFeed();
  });
  $('btnRefreshFeed').addEventListener('click', loadPageFeed);

  document.querySelectorAll('[data-open-settings]').forEach((b) => b.addEventListener('click', openSettingsModal));
  document.querySelectorAll('[data-open-qr]').forEach((b) => b.addEventListener('click', openQrModal));
  document.querySelectorAll('[data-close]').forEach((el) => el.addEventListener('click', () => closeModal(el.dataset.close)));
  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) backdrop.classList.add('hidden');
    });
  });

  $('commentList').addEventListener('click', (e) => {
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;
    if (action === 'order') handleCreateOrder(target.dataset.id, target);
    else if (action === 'bill') openCustomerBillModal(target.dataset.cust);
    else if (action === 'preview') {
      const c = state.activeSession?.comments.find((x) => x.id === target.dataset.id);
      if (c) openReceiptPreview(c);
    }
  });

  $('toastClose').addEventListener('click', () => $('toastBar').classList.add('hidden'));
  $('btnOrdersDrawer').addEventListener('click', openOrdersDrawer);
  $('btnExportExcel').addEventListener('click', exportExcel);
  $('btnDownloadExcelModal').addEventListener('click', exportExcel);

  $('btnToggleSearch').addEventListener('click', () => {
    $('searchBar').classList.toggle('hidden');
    if (!$('searchBar').classList.contains('hidden')) $('searchInput').focus();
  });
  $('searchInput').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderComments();
  });
  $('btnClearSearch').addEventListener('click', () => {
    state.searchQuery = '';
    $('searchInput').value = '';
    renderComments();
  });
  $('commentFilter').addEventListener('change', (e) => {
    state.filter = e.target.value;
    renderComments();
  });

  $('liveStatusPill').addEventListener('click', async () => {
    const sess = state.activeSession;
    if (!sess) return;
    if (sess.isSimulation) return openModal('modalSimulate');
    const next = !state.polling.isPolling;
    await api(`/api/sessions/${sess.id}/poll`, { method: 'POST', body: JSON.stringify({ active: next }) });
    await refreshState();
    showToast(next ? 'Đã bật tự động lấy bình luận Live' : 'Đã tạm dừng lấy bình luận', 'info');
  });

  $('btnOpenSimulate').addEventListener('click', () => openModal('modalSimulate'));
  $('btnSendSimComment').addEventListener('click', async () => {
    const sess = state.activeSession;
    if (!sess) return;
    try {
      await api(`/api/sessions/${sess.id}/simulate-comment`, {
        method: 'POST',
        body: JSON.stringify({
          customerName: $('simCustomerName').value.trim() || undefined,
          message: $('simMessage').value.trim() || undefined
        })
      });
      $('simMessage').value = '';
      closeModal('modalSimulate');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });
  $('btnQuickSimRandom').addEventListener('click', async () => {
    const sess = state.activeSession;
    if (!sess) return;
    await api(`/api/sessions/${sess.id}/simulate-comment`, { method: 'POST', body: JSON.stringify({}) });
    closeModal('modalSimulate');
  });

  $('btnSaveSettings').addEventListener('click', async () => {
    try {
      await api('/api/settings', {
        method: 'POST',
        body: JSON.stringify({
          shopName: $('setShopName').value.trim(),
          defaultShippingFee: Math.max(0, Number($('setDefaultShip').value) || 0),
          paymentQrDataUrl: state.pendingQrDataUrl || '',
          paymentBankInfo: $('setPaymentBankInfo').value.trim(),
          printerIp: $('setPrinterIp').value.trim(),
          printerPort: Number($('setPrinterPort').value) || 9100,
          paperWidth: Number($('setPaperWidth').value) || 80,
          autoCut: $('setAutoCut').checked,
          fbAppId: $('setFbAppId').value.trim(),
          fbAppSecret: $('setFbAppSecret').value.trim(),
          fbAccessToken: $('setFbToken').value.trim(),
          autoMessageOnOrder: $('setAutoMessage').checked,
          supabaseUrl: $('setSupabaseUrl').value.trim(),
          supabaseKey: $('setSupabaseKey').value.trim()
        })
      });
      await refreshState();
      closeModal('modalSettings');
      showToast('Đã lưu tất cả cài đặt!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('btnTestSupabase').addEventListener('click', async () => {
    const resEl = $('supabaseTestResult');
    resEl.textContent = 'Đang kiểm tra kết nối Supabase...';
    try {
      const r = await api('/api/supabase/test', {
        method: 'POST',
        body: JSON.stringify({
          supabaseUrl: $('setSupabaseUrl').value.trim(),
          supabaseKey: $('setSupabaseKey').value.trim()
        })
      });
      resEl.innerHTML = `<span style="color:#1b5e20;">✅ ${escapeHtml(r.message)}</span>`;
    } catch (err) {
      resEl.innerHTML = `<span style="color:#c62828;">❌ ${escapeHtml(err.message)}</span>`;
    }
  });

  $('btnVerifyFb').addEventListener('click', async () => {
    const token = $('setFbToken').value.trim();
    if (!token) return showToast('Vui lòng dán Page Access Token trước', 'error');
    try {
      const res = await api('/api/facebook/verify', { method: 'POST', body: JSON.stringify({ accessToken: token }) });
      $('fbConnectedInfo').innerHTML = `✅ Đã liên kết Fanpage: <b>${escapeHtml(res.page.pageName)}</b>`;
      await refreshState();
      showToast(`Đã liên kết Fanpage ${res.page.pageName}`, 'success');
    } catch (err) {
      $('fbConnectedInfo').innerHTML = `<span style="color:#c62828;">❌ ${escapeHtml(err.message)}</span>`;
    }
  });

  $('btnScanPrinter').addEventListener('click', async () => {
    const resEl = $('scanPrinterResult');
    resEl.textContent = 'Đang quét cả dải mạng Mesh và Modem chính (192.168.1 / 0 / 100 / 123...) cổng 9100 (khoảng 5-8 giây)...';
    try {
      const port = Number($('setPrinterPort').value) || 9100;
      const customSubnet = ($('setCustomSubnet')?.value || '').trim();
      const data = await api(`/api/printer/scan?port=${port}&subnet=${encodeURIComponent(customSubnet)}`);
      if (data.note) {
        resEl.textContent = data.note;
        return;
      }
      const scannedInfo = data.scannedSubnets?.length ? ` (Đã quét: ${data.scannedSubnets.map((s) => s + '.x').join(', ')})` : '';
      if (!data.printers || data.printers.length === 0) {
        resEl.innerHTML = `Không tìm thấy máy in nào mở cổng ${port}${escapeHtml(scannedInfo)}.<br/>Mẹo: Tắt máy in → giữ nút <b>FEED</b> → bật nguồn để xem dòng <b>IP Address</b> in trên giấy rồi gõ tay vào ô trên.`;
      } else {
        resEl.innerHTML =
          `Tìm thấy máy in${escapeHtml(scannedInfo)}: ` +
          data.printers
            .map((p) => `<button class="btn btn-info" style="padding:3px 8px;font-size:12px;margin:2px;" data-pick-ip="${escapeHtml(p.ip)}">${escapeHtml(p.ip)}</button>`)
            .join('');
        resEl.querySelectorAll('[data-pick-ip]').forEach((b) => {
          b.addEventListener('click', () => {
            $('setPrinterIp').value = b.dataset.pickIp;
            showToast(`Đã chọn IP máy in ${b.dataset.pickIp}`, 'success');
          });
        });
      }
    } catch (err) {
      resEl.textContent = 'Lỗi quét: ' + err.message;
    }
  });

  $('btnTestPrint').addEventListener('click', async () => {
    const ip = $('setPrinterIp').value.trim();
    const port = Number($('setPrinterPort').value) || 9100;
    const receipt = window.ReceiptRenderer.render({
      shopName: $('setShopName').value.trim(),
      customerId: 'KH001',
      customerName: 'Kim Xuan Nguyen',
      commentCreatedAt: new Date().toISOString(),
      offsetLabel: '05:12',
      comment: 'hoa80 - In thử máy K80 tiếng Việt có dấu!',
      paperWidth: Number($('setPaperWidth').value) || 80,
      autoCut: $('setAutoCut').checked
    });
    if (!ip && !state.isVercel) {
      $('receiptPreviewImg').src = receipt.previewDataUrl;
      openModal('modalReceipt');
      showToast('Chưa nhập IP máy in — hiển thị bản xem trước K80', 'info');
      return;
    }
    try {
      const r = await api('/api/printer/test', {
        method: 'POST',
        body: JSON.stringify({ printerIp: ip, printerPort: port, escposBase64: receipt.escposBase64 })
      });
      showToast(r.message || `Đã gửi lệnh in thử tới ${ip}:${port}!`, 'success');
    } catch (err) {
      showToast(err.message, 'error', 5000);
    }
  });

  $('btnReceiptPrintNow').addEventListener('click', async () => {
    if (!state.currentPreviewOrder) return;
    if (!state.settings.printerIp) {
      closeModal('modalReceipt');
      openSettingsModal();
      showToast('Vui lòng nhập IP máy in K80 trước khi in', 'info');
      return;
    }
    try {
      await api('/api/printer/test', {
        method: 'POST',
        body: JSON.stringify({
          printerIp: state.settings.printerIp,
          printerPort: state.settings.printerPort || 9100,
          escposBase64: state.currentPreviewOrder.escposBase64
        })
      });
      showToast('Đã gửi lệnh in ra máy K80!', 'success');
      closeModal('modalReceipt');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // --- SSE Realtime Sync ---
  function connectSSE() {
    const ev = new EventSource('/api/events');
    ev.addEventListener('new_comment', () => refreshState());
    ev.addEventListener('order_updated', () => refreshState());
    ev.addEventListener('session_updated', () => refreshState());
    ev.addEventListener('session_switched', () => refreshState());
    ev.addEventListener('fb_accounts_updated', () => {
      refreshState();
      showToast('Đã cập nhật danh sách kênh Facebook!', 'success');
    });
    ev.addEventListener('poll_status', (e) => {
      try {
        const info = JSON.parse(e.data);
        state.polling = info;
        if (state.screen === 'orders') renderOrdersScreen();
        if (info.error) showToast(`Lỗi Facebook API: ${info.error}`, 'error', 6000);
      } catch (_) {}
    });
  }

  const params = new URLSearchParams(location.search);
  const fbLogin = params.get('fb_login');
  const fbErr = params.get('fb_error');
  if (fbLogin || fbErr) history.replaceState({}, '', '/');

  refreshState()
    .then(() => {
      connectSSE();
      if (fbLogin === 'ok') {
        setScreen('channels');
        showToast('Đăng nhập Facebook thành công! Chọn Fanpage để bắt đầu.', 'success', 5000);
      } else if (fbErr) {
        setScreen('channels');
        showToast(`Lỗi đăng nhập Facebook: ${fbErr}`, 'error', 7000);
      }
    })
    .catch((err) => showToast(err.message, 'error'));
})();
