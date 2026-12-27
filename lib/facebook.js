const GRAPH_BASE = 'https://graph.facebook.com/v21.0';
const OAUTH_DIALOG_BASE = 'https://www.facebook.com/v21.0/dialog/oauth';

const REQUIRED_SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_read_user_content',
  'pages_manage_metadata',
  'pages_messaging'
];

async function graphRequest(endpoint, { method = 'GET', accessToken = null, params = {}, body = null } = {}) {
  const url = new URL(`${GRAPH_BASE}${endpoint}`);
  if (accessToken) {
    url.searchParams.set('access_token', accessToken);
  }
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      url.searchParams.set(k, String(v));
    }
  }

  const fetchOpts = {
    method,
    headers: { 'Content-Type': 'application/json' }
  };
  if (body) {
    fetchOpts.body = JSON.stringify(body);
  }

  const res = await fetch(url.toString(), fetchOpts);
  const data = await res.json().catch(() => ({}));

  if (!res.ok || data.error) {
    const fbErr = data.error || {};
    const msg = fbErr.message || `Facebook API HTTP ${res.status}`;
    const code = fbErr.code ? ` (mã ${fbErr.code})` : '';
    throw new Error(`${msg}${code}`);
  }
  return data;
}

function buildOAuthLoginUrl({ appId, redirectUri, stateToken }) {
  if (!appId) {
    throw new Error('Chưa cấu hình Facebook App ID. Vui lòng nhập App ID & App Secret trong Cài đặt 1 lần duy nhất.');
  }
  const url = new URL(OAUTH_DIALOG_BASE);
  url.searchParams.set('client_id', appId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('scope', REQUIRED_SCOPES.join(','));
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('state', stateToken || 'livepos');
  return url.toString();
}

async function completeOAuthLogin({ appId, appSecret, redirectUri, code }) {
  if (!appId || !appSecret) {
    throw new Error('Thiếu Facebook App ID hoặc App Secret.');
  }

  const shortRes = await graphRequest('/oauth/access_token', {
    params: { client_id: appId, client_secret: appSecret, redirect_uri: redirectUri, code }
  });
  let userToken = shortRes.access_token;

  try {
    const longRes = await graphRequest('/oauth/access_token', {
      params: {
        grant_type: 'fb_exchange_token',
        client_id: appId,
        client_secret: appSecret,
        fb_exchange_token: userToken
      }
    });
    if (longRes.access_token) userToken = longRes.access_token;
  } catch (err) {
    console.warn('Không đổi được long-lived token, dùng short-lived token:', err.message);
  }

  const me = await graphRequest('/me', {
    accessToken: userToken,
    params: { fields: 'id,name,picture{url}' }
  });

  const pagesRes = await graphRequest('/me/accounts', {
    accessToken: userToken,
    params: { fields: 'id,name,access_token,picture{url},fan_count', limit: 50 }
  });

  const pages = (pagesRes.data || []).map((p) => ({
    id: p.id,
    name: p.name,
    avatar: p.picture?.data?.url || null,
    accessToken: p.access_token
  }));

  return {
    userId: me.id,
    userName: me.name,
    avatar: me.picture?.data?.url || null,
    userAccessToken: userToken,
    pages
  };
}

async function verifyPageToken(accessToken) {
  const data = await graphRequest('/me', {
    accessToken,
    params: { fields: 'id,name,picture{url}' }
  });
  return {
    pageId: data.id,
    pageName: data.name,
    picture: data.picture?.data?.url || null
  };
}

async function listPageLiveVideos(pageId, accessToken) {
  const data = await graphRequest(`/${pageId}/live_videos`, {
    accessToken,
    params: {
      fields: 'id,title,description,status,creation_time,permalink_url,live_views,video{picture},comments.limit(0).summary(true),reactions.limit(0).summary(true)',
      limit: 20
    }
  });

  return (data.data || []).map((v) => ({
    id: v.id,
    sourceType: 'live',
    title: v.title || v.description || `Livestream ${v.id}`,
    status: v.status,
    creationTime: v.creation_time,
    permalinkUrl: v.permalink_url,
    thumbnail: v.video?.picture || null,
    liveViews: v.live_views || 0,
    commentCount: v.comments?.summary?.total_count || 0,
    likeCount: v.reactions?.summary?.total_count || 0
  }));
}

async function listPagePosts(pageId, accessToken) {
  const data = await graphRequest(`/${pageId}/posts`, {
    accessToken,
    params: {
      fields: 'id,message,story,created_time,full_picture,permalink_url,comments.limit(0).summary(true),reactions.limit(0).summary(true)',
      limit: 20
    }
  });

  return (data.data || []).map((p) => ({
    id: p.id,
    sourceType: 'post',
    title: (p.message || p.story || `Bài đăng ${p.id}`).slice(0, 140),
    status: 'POST',
    creationTime: p.created_time,
    permalinkUrl: p.permalink_url,
    thumbnail: p.full_picture || null,
    liveViews: 0,
    commentCount: p.comments?.summary?.total_count || 0,
    likeCount: p.reactions?.summary?.total_count || 0
  }));
}

async function fetchObjectComments(objectId, accessToken, limit = 50) {
  const data = await graphRequest(`/${objectId}/comments`, {
    accessToken,
    params: {
      fields: 'id,from{id,name,picture{url}},message,created_time',
      order: 'reverse_chronological',
      limit
    }
  });

  return (data.data || []).map((c) => ({
    fbCommentId: c.id,
    fbUserId: c.from?.id || null,
    customerName: c.from?.name || 'Khách Facebook',
    avatar: c.from?.picture?.data?.url || null,
    message: c.message || '',
    createdAt: c.created_time
  }));
}

async function sendPrivateReplyToComment({ pageId, accessToken, fbCommentId, text }) {
  if (!pageId || !accessToken) throw new Error('Chưa cấu hình Fanpage / Access Token.');
  if (!fbCommentId) throw new Error('Bình luận này không có ID Facebook (chế độ giả lập).');

  const data = await graphRequest(`/${pageId}/messages`, {
    method: 'POST',
    accessToken,
    body: {
      recipient: { comment_id: fbCommentId },
      message: { text }
    }
  });

  return {
    ok: true,
    recipientId: data.recipient_id || null,
    messageId: data.message_id || null
  };
}

/**
 * Send a text message to a customer via Messenger Send API using PSID.
 */
async function sendMessengerText({ pageId, accessToken, psid, text }) {
  if (!pageId || !accessToken) throw new Error('Chưa cấu hình Fanpage / Access Token.');
  if (!psid) throw new Error('Chưa có mã PSID Messenger của khách (hãy bấm Tạo đơn 1 lần để Fanpage gửi tin nhắn mở hội thoại trước).');

  const data = await graphRequest(`/${pageId}/messages`, {
    method: 'POST',
    accessToken,
    body: {
      recipient: { id: psid },
      messaging_type: 'RESPONSE',
      message: { text }
    }
  });

  return { ok: true, messageId: data.message_id || null };
}

/**
 * Upload and send a PNG Invoice+QR image directly via Facebook Messenger Send API (multipart/form-data).
 */
async function sendMessengerImageBuffer({ pageId, accessToken, psid, imageBuffer, filename = 'hoa-don.png' }) {
  if (!pageId || !accessToken) throw new Error('Chưa cấu hình Fanpage / Access Token.');
  if (!psid) throw new Error('Chưa có mã PSID Messenger của khách.');

  const url = new URL(`${GRAPH_BASE}/${pageId}/messages`);
  url.searchParams.set('access_token', accessToken);

  const form = new FormData();
  form.append('recipient', JSON.stringify({ id: psid }));
  form.append('messaging_type', 'RESPONSE');
  form.append('message', JSON.stringify({ attachment: { type: 'image', payload: { is_reusable: false } } }));
  form.append('filedata', new Blob([imageBuffer], { type: 'image/png' }), filename);

  const res = await fetch(url.toString(), { method: 'POST', body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const fbErr = data.error || {};
    throw new Error(fbErr.message || `Lỗi gửi ảnh Messenger (HTTP ${res.status})`);
  }

  return { ok: true, messageId: data.message_id || null };
}

module.exports = {
  REQUIRED_SCOPES,
  buildOAuthLoginUrl,
  completeOAuthLogin,
  verifyPageToken,
  listPageLiveVideos,
  listPagePosts,
  fetchObjectComments,
  fetchLiveComments: fetchObjectComments,
  sendPrivateReplyToComment,
  sendMessengerText,
  sendMessengerImageBuffer
};
