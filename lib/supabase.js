/**
 * Lightweight zero-dependency Supabase REST sync client.
 * Uses Supabase PostgREST directly via built-in Node 22 fetch() so Windows builds stay small & fast.
 */

function normalizeUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

async function supabaseRequest(url, apiKey, pathWithQuery, { method = 'GET', body = null, prefer = null } = {}) {
  const base = normalizeUrl(url);
  if (!base || !apiKey) {
    throw new Error('Chưa nhập Supabase URL hoặc API Key.');
  }

  const headers = {
    apikey: apiKey,
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json'
  };
  if (prefer) headers.Prefer = prefer;

  const res = await fetch(`${base}/rest/v1/${pathWithQuery}`, {
    method,
    headers,
    ...(body ? { body: JSON.stringify(body) } : {})
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Supabase HTTP ${res.status}: ${errText.slice(0, 200)}`);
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

module.exports = {
  testConnection,
  syncCustomer,
  syncSessionAndInvoice
};
