/**
 * Lightweight zero-dependency Supabase PostgREST client.
 * Supports BOTH legacy JWT keys (eyJ...) and new Supabase keys (sb_secret_... / sb_publishable_...).
 * Also powers the Cloud Print Queue so Vercel (chotdon.vercel.app) can trigger K80 printing on the home PC!
 */

function normalizeUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

async function supabaseRequest(url, apiKey, pathWithQuery, { method = 'GET', body = null, prefer = null } = {}) {
  const base = normalizeUrl(url);
  const key = String(apiKey || '').trim();
  if (!base || !key) {
    throw new Error('Chưa nhập Supabase URL hoặc API Key.');
  }

  const headers = {
    apikey: key,
    'Content-Type': 'application/json'
  };
  // Legacy JWT keys use Authorization: Bearer; new sb_* keys use apikey header only
  if (!key.startsWith('sb_')) {
    headers.Authorization = `Bearer ${key}`;
  }
  if (prefer) headers.Prefer = prefer;

  const res = await fetch(`${base}/rest/v1/${pathWithQuery}`, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {})
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Supabase HTTP ${res.status}: ${errText.slice(0, 220)}`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function testConnection(url, apiKey) {
  await supabaseRequest(url, apiKey, 'livepos_sessions?select=id&limit=1');
  return { ok: true };
}

async function syncCustomer(settings, customer) {
  if (!settings?.supabaseUrl || !settings?.supabaseKey) return;
  try {
    await supabaseRequest(settings.supabaseUrl, settings.supabaseKey, 'livepos_customers?on_conflict=customer_key', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates',
      body: {
        customer_key: customer.key,
        customer_id: customer.customerId,
        fb_user_id: customer.fbUserId || null,
        psid: customer.psid || null,
        name: customer.name,
        avatar: customer.avatar || null,
        updated_at: new Date().toISOString()
      }
    });
  } catch (err) {
    console.warn('Supabase syncCustomer lỗi:', err.message);
  }
}

async function syncSessionAndInvoice(settings, session, revenueSummary, invoiceObj = null) {
  if (!settings?.supabaseUrl || !settings?.supabaseKey) return;
  try {
    await supabaseRequest(settings.supabaseUrl, settings.supabaseKey, 'livepos_sessions?on_conflict=id', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates',
      body: {
        id: session.id,
        title: session.title,
        page_id: session.pageId || null,
        page_name: session.pageName || null,
        source_type: session.sourceType || 'live',
        is_simulation: Boolean(session.isSimulation),
        started_at: session.startedAt || new Date().toISOString(),
        total_customers: revenueSummary.totalCustomers,
        total_items: revenueSummary.totalItems,
        total_goods_amount: revenueSummary.goodsTotal,
        total_shipping: revenueSummary.shippingTotal,
        total_deposit: revenueSummary.depositTotal,
        total_net_amount: revenueSummary.finalTotal,
        updated_at: new Date().toISOString()
      }
    });

    if (invoiceObj) {
      await supabaseRequest(settings.supabaseUrl, settings.supabaseKey, 'livepos_invoices?on_conflict=id', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates',
        body: {
          id: `${session.id}__${invoiceObj.customerKey}`,
          session_id: session.id,
          customer_key: invoiceObj.customerKey,
          customer_id: invoiceObj.customerId,
          customer_name: invoiceObj.customerName,
          items: invoiceObj.items,
          goods_total: invoiceObj.goodsTotal,
          shipping_fee: invoiceObj.shippingFee,
          deposit: invoiceObj.deposit,
          final_total: invoiceObj.finalTotal,
          status: invoiceObj.status,
          note: invoiceObj.note || '',
          sent_at: invoiceObj.sentAt || null,
          updated_at: new Date().toISOString()
        }
      });
    }
  } catch (err) {
    console.warn('Supabase sync lỗi:', err.message);
  }
}

/**
 * Enqueue a K80 ESC/POS print job into Supabase so the home PC picks it up and prints it!
 */
async function enqueuePrintJob(settings, { sessionId, customerId, customerName, commentText, escposBase64 }) {
  if (!settings?.supabaseUrl || !settings?.supabaseKey) {
    throw new Error('Chưa cấu hình Supabase URL & API Key để gửi lệnh in qua Cloud.');
  }
  const id = `job_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  await supabaseRequest(settings.supabaseUrl, settings.supabaseKey, 'livepos_print_jobs', {
    method: 'POST',
    body: {
      id,
      session_id: sessionId || null,
      customer_id: customerId || '',
      customer_name: customerName || '',
      comment_text: commentText || '',
      escpos_base64: escposBase64,
      status: 'pending'
    }
  });
  return { ok: true, id };
}

/**
 * Fetch oldest pending print jobs (called by home PC Print Bridge every 1.5s).
 */
async function fetchPendingPrintJobs(settings) {
  if (!settings?.supabaseUrl || !settings?.supabaseKey) return [];
  const rows = await supabaseRequest(
    settings.supabaseUrl,
    settings.supabaseKey,
    'livepos_print_jobs?status=eq.pending&order=created_at.asc&limit=5'
  );
  return Array.isArray(rows) ? rows : [];
}

async function markPrintJob(settings, jobId, status, error = null) {
  if (!settings?.supabaseUrl || !settings?.supabaseKey) return;
  await supabaseRequest(
    settings.supabaseUrl,
    settings.supabaseKey,
    `livepos_print_jobs?id=eq.${encodeURIComponent(jobId)}`,
    {
      method: 'PATCH',
      body: {
        status,
        error: error || null,
        ...(status === 'printed' ? { printed_at: new Date().toISOString() } : {})
      }
    }
  );
}

module.exports = {
  testConnection,
  syncCustomer,
  syncSessionAndInvoice,
  enqueuePrintJob,
  fetchPendingPrintJobs,
  markPrintJob
};
