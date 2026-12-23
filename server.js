/**
 * ╔═══════════════════════════════════════════════════════════╗
 * ║  CLAW BOOKLITE — OpenCLAW Node.js Server                 ║
 * ║  Connections: Claude · Reddit · KDP · Goodreads          ║
 * ║              X/Twitter · Facebook · Instagram            ║
 * ╚═══════════════════════════════════════════════════════════╝
 *
 * Run:  node server.js
 * Port: 3100  (open claw-booklite.html → served at localhost:3100)
 *
 * See .env.example for optional provider settings.
 */

require('dotenv').config();
const http    = require('http');
const https   = require('https');
const fs      = require('fs');
const path    = require('path');
const url     = require('url');
const qs      = require('querystring');

const PORT = 3100;
const {publicationGate} = require('./review/gate');
const {createInterface} = require('node:readline/promises');
const authorize = publicationGate(async payload => {
  if (process.env.BOOKLITE_LIVE_POSTS !== 'true' || !process.stdin.isTTY) return false;
  const terminal = createInterface({input: process.stdin, output: process.stdout});
  try {
    const answer = await terminal.question('Review channel and payload: ' + payload +
      '\nType PUBLISH to send this exact post, or press Enter to decline: ',
      {signal: AbortSignal.timeout(60000)});
    return answer === 'PUBLISH';
  } catch {
    return false;
  } finally {
    terminal.close();
  }
});

// ─── CORS helper ────────────────────────────────────────────
function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', 'http://localhost:3100');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

// ─── JSON response helper ────────────────────────────────────
function json(res, data, status = 200) {
  cors(res);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
}

// ─── Read request body ───────────────────────────────────────
function body(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => data += chunk);
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); }
      catch (e) { resolve({}); }
    });
    req.on('error', reject);
  });
}

// ─── Generic HTTPS fetch ─────────────────────────────────────
function fetch(options, postData = null) {
  return new Promise((resolve, reject) => {
    const req = https.request(options, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
        catch (e) { resolve({ status: res.statusCode, body: data }); }
      });
    });
    req.on('error', reject);
    if (postData) req.write(postData);
    req.end();
  });
}

// ══════════════════════════════════════════════════════════════
//  1. CLAUDE API — Brain + Post Generation
// ══════════════════════════════════════════════════════════════
async function claudeQuery(messages, systemPrompt, maxTokens = 1200) {
  const payload = JSON.stringify({
    model: 'claude-sonnet-4-20250514',
    max_tokens: maxTokens,
    system: systemPrompt,
    messages,
  });
  const result = await fetch({
    hostname: 'api.anthropic.com',
    path: '/v1/messages',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'Content-Length': Buffer.byteLength(payload),
    },
  }, payload);
  return result;
}

// ══════════════════════════════════════════════════════════════
//  2. REDDIT API
// ══════════════════════════════════════════════════════════════
let redditToken = null;
let redditTokenExpiry = 0;

async function redditAuth() {
  if (redditToken && Date.now() < redditTokenExpiry) return redditToken;
  const creds = Buffer.from(
    `${process.env.REDDIT_CLIENT_ID}:${process.env.REDDIT_CLIENT_SECRET}`
  ).toString('base64');
  const payload = qs.stringify({
    grant_type: 'password',
    username: process.env.REDDIT_USERNAME,
    password: process.env.REDDIT_PASSWORD,
  });
  const result = await fetch({
    hostname: 'www.reddit.com',
    path: '/api/v1/access_token',
    method: 'POST',
    headers: {
      'Authorization': `Basic ${creds}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'CLAWBookLite/1.0 by ' + process.env.REDDIT_USERNAME,
      'Content-Length': Buffer.byteLength(payload),
    },
  }, payload);
  if (result.body.access_token) {
    redditToken = result.body.access_token;
    redditTokenExpiry = Date.now() + (result.body.expires_in - 60) * 1000;
  }
  return redditToken;
}

async function redditPost(subreddit, title, text) {
  const token = await redditAuth();
  const payload = qs.stringify({ sr: subreddit, kind: 'self', title, text, api_type: 'json' });
  return fetch({
    hostname: 'oauth.reddit.com',
    path: '/api/submit',
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'User-Agent': 'CLAWBookLite/1.0 by ' + process.env.REDDIT_USERNAME,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(payload),
    },
  }, payload);
}

async function redditRead(subreddit, sort = 'hot', limit = 10) {
  const token = await redditAuth();
  return fetch({
    hostname: 'oauth.reddit.com',
    path: `/r/${subreddit}/${sort}.json?limit=${limit}`,
    method: 'GET',
    headers: {
      'Authorization': `Bearer ${token}`,
      'User-Agent': 'CLAWBookLite/1.0 by ' + process.env.REDDIT_USERNAME,
    },
  });
}

// ══════════════════════════════════════════════════════════════
//  3. X / TWITTER API v2
// ══════════════════════════════════════════════════════════════
function xOAuthHeader(method, url, params = {}) {
  // OAuth 1.0a signing for X API v2 free tier
  const crypto = require('crypto');
  const nonce = crypto.randomBytes(16).toString('hex');
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const oauthParams = {
    oauth_consumer_key: process.env.X_API_KEY,
    oauth_nonce: nonce,
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: timestamp,
    oauth_token: process.env.X_ACCESS_TOKEN,
    oauth_version: '1.0',
  };
  const allParams = { ...oauthParams, ...params };
  const sortedKeys = Object.keys(allParams).sort();
  const paramStr = sortedKeys
    .map(k => `${encodeURIComponent(k)}=${encodeURIComponent(allParams[k])}`)
    .join('&');
  const base = `${method}&${encodeURIComponent(url)}&${encodeURIComponent(paramStr)}`;
  const signingKey = `${encodeURIComponent(process.env.X_API_SECRET)}&${encodeURIComponent(process.env.X_ACCESS_SECRET)}`;
  const signature = crypto.createHmac('sha1', signingKey).update(base).digest('base64');
  oauthParams['oauth_signature'] = signature;
  return 'OAuth ' + Object.keys(oauthParams)
    .sort()
    .map(k => `${encodeURIComponent(k)}="${encodeURIComponent(oauthParams[k])}"`)
    .join(', ');
}

async function xPost(text, replyToId = null) {
  const payload = JSON.stringify(replyToId
    ? { text, reply: { in_reply_to_tweet_id: replyToId } }
    : { text }
  );
  const tweetUrl = 'https://api.twitter.com/2/tweets';
  return fetch({
    hostname: 'api.twitter.com',
    path: '/2/tweets',
    method: 'POST',
    headers: {
      'Authorization': xOAuthHeader('POST', tweetUrl),
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(payload),
    },
  }, payload);
}

async function xThread(tweets) {
  // Post a thread — each tweet replies to the previous
  let lastId = null;
  const results = [];
  for (const text of tweets) {
    const result = await xPost(text, lastId);
    if (result.body?.data?.id) lastId = result.body.data.id;
    results.push(result.body);
    await new Promise(r => setTimeout(r, 500)); // rate limit buffer
  }
  return results;
}

// ══════════════════════════════════════════════════════════════
//  4. FACEBOOK PAGES API (Graph API v19)
// ══════════════════════════════════════════════════════════════
async function fbPost(message, link = null) {
  const params = { message, access_token: process.env.FB_PAGE_ACCESS_TOKEN };
  if (link) params.link = link;
  const payload = qs.stringify(params);
  return fetch({
    hostname: 'graph.facebook.com',
    path: `/v19.0/${process.env.FB_PAGE_ID}/feed`,
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(payload),
    },
  }, payload);
}

async function fbGroupPost(groupId, message) {
  const payload = qs.stringify({ message, access_token: process.env.FB_PAGE_ACCESS_TOKEN });
  return fetch({
    hostname: 'graph.facebook.com',
    path: `/v19.0/${groupId}/feed`,
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(payload),
    },
  }, payload);
}

async function fbPageInsights() {
  const fields = 'fan_count,followers_count,engaged_users,impressions,reach';
  const result = await fetch({
    hostname: 'graph.facebook.com',
    path: `/v19.0/${process.env.FB_PAGE_ID}?fields=${fields}&access_token=${process.env.FB_PAGE_ACCESS_TOKEN}`,
    method: 'GET',
  });
  return result;
}

// ══════════════════════════════════════════════════════════════
//  5. INSTAGRAM GRAPH API
// ══════════════════════════════════════════════════════════════
async function igCreateMedia(caption, imageUrl = null) {
  // Step 1: Create media container
  const params = {
    caption,
    access_token: process.env.FB_PAGE_ACCESS_TOKEN,
  };
  if (imageUrl) {
    params.image_url = imageUrl;
    params.media_type = 'IMAGE';
  } else {
    // Text-only not supported natively — use a quote card image URL or skip
    params.media_type = 'IMAGE';
  }
  const payload = qs.stringify(params);
  const containerResult = await fetch({
    hostname: 'graph.facebook.com',
    path: `/v19.0/${process.env.IG_USER_ID}/media`,
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(payload),
    },
  }, payload);
  return containerResult;
}

async function igPublishMedia(creationId) {
  // Step 2: Publish the container
  const payload = qs.stringify({
    creation_id: creationId,
    access_token: process.env.FB_PAGE_ACCESS_TOKEN,
  });
  return fetch({
    hostname: 'graph.facebook.com',
    path: `/v19.0/${process.env.IG_USER_ID}/media_publish`,
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(payload),
    },
  }, payload);
}

async function igPost(caption, imageUrl = null) {
  const container = await igCreateMedia(caption, imageUrl);
  const creationId = container.body?.id;
  if (!creationId) return { error: 'Failed to create IG media container', raw: container.body };
  // Brief pause — IG recommends waiting before publish
  await new Promise(r => setTimeout(r, 2000));
  return igPublishMedia(creationId);
}

// ══════════════════════════════════════════════════════════════
//  6. GOODREADS API (OAuth 1.0a)
//  Note: Goodreads API was officially deprecated in Dec 2020.
//  Review posting via API is no longer officially supported.
//  This implements what still works: search + shelf read.
//  Review posting requires a workaround via authenticated session.
// ══════════════════════════════════════════════════════════════
async function goodreadsSearch(query) {
  const result = await fetch({
    hostname: 'www.goodreads.com',
    path: `/search.xml?key=${process.env.GOODREADS_KEY}&q=${encodeURIComponent(query)}`,
    method: 'GET',
  });
  return result;
}

// ══════════════════════════════════════════════════════════════
//  7. KDP / AMAZON — Sales & Rank Data
//  No official KDP API exists. Options:
//  a) KDP Reports CSV download (manual/automated)
//  b) BookReport Chrome extension data export
//  c) Third-party services: Publisher Rocket, KDSpy
//  d) Amazon Product Advertising API (for BSR rank only)
//  This implements BSR rank fetch via Product Advertising API
//  AND a KDP CSV parser for sales data you export manually.
// ══════════════════════════════════════════════════════════════
function parseKdpCsv(csvText) {
  const lines = csvText.trim().split('\n');
  const headers = lines[0].split('\t').map(h => h.trim());
  return lines.slice(1).map(line => {
    const vals = line.split('\t');
    const row = {};
    headers.forEach((h, i) => row[h] = (vals[i] || '').trim());
    return row;
  });
}

async function kdpRankFetch(asin) {
  // Uses Rainforest API (affordable Amazon data proxy — ~$15/mo for 1000 req)
  // Swap RAINFOREST_API_KEY in .env, or remove if using Product Advertising API
  if (!process.env.RAINFOREST_API_KEY) {
    return { rank: null, note: 'Set RAINFOREST_API_KEY in .env for live BSR data' };
  }
  const result = await fetch({
    hostname: 'api.rainforestapi.com',
    path: `/request?api_key=${process.env.RAINFOREST_API_KEY}&type=product&asin=${asin}&amazon_domain=amazon.com`,
    method: 'GET',
  });
  const bsr = result.body?.product?.bestsellers_rank?.[0];
  return {
    rank: bsr?.rank || null,
    category: bsr?.category || null,
    price: result.body?.product?.buybox_winner?.price?.value || null,
    reviews: result.body?.product?.rating || null,
    reviewCount: result.body?.product?.ratings_total || null,
  };
}

// ══════════════════════════════════════════════════════════════
//  HTTP ROUTER
// ══════════════════════════════════════════════════════════════
const server = http.createServer(async (req, res) => {
  const parsed = url.parse(req.url, true);
  const pathname = parsed.pathname;

  const origins = ['http://localhost:3100', 'http://127.0.0.1:3100'];
  if (!origins.includes('http://' + req.headers.host) ||
      (req.headers.origin && !origins.includes(req.headers.origin))) {
    return json(res, { error: 'Local dashboard only' }, 403);
  }

  // OPTIONS preflight
  if (req.method === 'OPTIONS') {
    cors(res);
    res.writeHead(204);
    res.end();
    return;
  }

  // ── Serve static HTML ──────────────────────────────────────
  if (pathname === '/' || pathname === '/index.html') {
    const htmlPath = path.join(__dirname, 'claw-booklite.html');
    if (fs.existsSync(htmlPath)) {
      cors(res);
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(fs.readFileSync(htmlPath));
    } else {
      json(res, { error: 'claw-booklite.html not found in server directory' }, 404);
    }
    return;
  }

  // ── Health check (env keys present — no live ping) ────────
  if (pathname === '/api/health') {
    json(res, {
      status: 'CLAW BookLite server online',
      connections: {
        claude:     !!process.env.ANTHROPIC_API_KEY,
        reddit:     !!(process.env.REDDIT_CLIENT_ID && process.env.REDDIT_CLIENT_SECRET),
        x:          !!(process.env.X_API_KEY && process.env.X_ACCESS_TOKEN),
        facebook:   !!process.env.FB_PAGE_ACCESS_TOKEN,
        instagram:  !!process.env.IG_USER_ID,
        goodreads:  !!process.env.GOODREADS_KEY,
        kdp:        !!(process.env.RAINFOREST_API_KEY || process.env.KDP_CSV_PATH),
      },
      timestamp: new Date().toISOString(),
    });
    return;
  }

  // ── Live connection test — actually pings each service ─────
  if (pathname.startsWith('/api/test/') && req.method === 'GET') {
    const service = pathname.replace('/api/test/', '').toLowerCase();
    try {
      let ok = false, detail = '';

      if (service === 'claude') {
        if (!process.env.ANTHROPIC_API_KEY) { json(res, { ok: false, detail: 'ANTHROPIC_API_KEY not set in .env' }); return; }
        const r = await claudeQuery([{ role: 'user', content: 'reply with the single word: ok' }], 'You are a test.', 10);
        ok = r.status === 200;
        detail = ok ? 'API key valid — Claude responded' : `HTTP ${r.status}: ${JSON.stringify(r.body).substring(0,120)}`;

      } else if (service === 'reddit') {
        if (!process.env.REDDIT_CLIENT_ID) { json(res, { ok: false, detail: 'REDDIT_CLIENT_ID not set in .env' }); return; }
        const token = await redditAuth();
        ok = !!token;
        detail = ok ? 'OAuth token obtained — credentials valid' : 'Failed to get token — check CLIENT_ID/SECRET/USERNAME/PASSWORD';

      } else if (service === 'x') {
        if (!process.env.X_API_KEY) { json(res, { ok: false, detail: 'X_API_KEY not set in .env' }); return; }
        // Verify credentials endpoint — read-only, no post
        const tweetUrl = 'https://api.twitter.com/2/users/me';
        const r = await fetch({
          hostname: 'api.twitter.com',
          path: '/2/users/me',
          method: 'GET',
          headers: { 'Authorization': xOAuthHeader('GET', tweetUrl) },
        });
        ok = r.status === 200;
        detail = ok ? `Authenticated as @${r.body?.data?.username||'unknown'}` : `HTTP ${r.status}: ${JSON.stringify(r.body).substring(0,120)}`;

      } else if (service === 'facebook') {
        if (!process.env.FB_PAGE_ACCESS_TOKEN) { json(res, { ok: false, detail: 'FB_PAGE_ACCESS_TOKEN not set in .env' }); return; }
        const r = await fetch({
          hostname: 'graph.facebook.com',
          path: `/v19.0/${process.env.FB_PAGE_ID}?fields=name,fan_count&access_token=${process.env.FB_PAGE_ACCESS_TOKEN}`,
          method: 'GET',
        });
        ok = r.status === 200 && !!r.body?.name;
        detail = ok ? `Connected to Page: "${r.body.name}" · ${r.body.fan_count||0} followers` : `HTTP ${r.status}: ${JSON.stringify(r.body).substring(0,120)}`;

      } else if (service === 'instagram') {
        if (!process.env.IG_USER_ID) { json(res, { ok: false, detail: 'IG_USER_ID not set in .env' }); return; }
        const r = await fetch({
          hostname: 'graph.facebook.com',
          path: `/v19.0/${process.env.IG_USER_ID}?fields=username,followers_count&access_token=${process.env.FB_PAGE_ACCESS_TOKEN}`,
          method: 'GET',
        });
        ok = r.status === 200 && !!r.body?.username;
        detail = ok ? `Connected as @${r.body.username} · ${r.body.followers_count||0} followers` : `HTTP ${r.status}: ${JSON.stringify(r.body).substring(0,120)}`;

      } else if (service === 'goodreads') {
        detail = 'Goodreads API deprecated Dec 2020 — review posting not available via API. Use CLAW Brain to generate copy, post manually.';
        ok = false;

      } else if (service === 'kdp') {
        if (!process.env.RAINFOREST_API_KEY) { json(res, { ok: false, detail: 'RAINFOREST_API_KEY not set in .env — or use CSV export instead' }); return; }
        const asin = process.env.BOOK_ASIN || 'B01N0Y6E04'; // test ASIN fallback
        const r = await fetch({
          hostname: 'api.rainforestapi.com',
          path: `/request?api_key=${process.env.RAINFOREST_API_KEY}&type=product&asin=${asin}&amazon_domain=amazon.com`,
          method: 'GET',
        });
        ok = r.status === 200 && !!r.body?.product;
        detail = ok ? `Rainforest API live — BSR rank: #${r.body?.product?.bestsellers_rank?.[0]?.rank||'n/a'}` : `HTTP ${r.status}: ${JSON.stringify(r.body).substring(0,120)}`;

      } else {
        json(res, { ok: false, detail: `Unknown service: ${service}` }, 404);
        return;
      }

      json(res, { ok, detail, service, tested: new Date().toISOString() });
    } catch (e) {
      json(res, { ok: false, detail: e.message, service });
    }
    return;
  }

  // ── 1. CLAUDE — Brain query ────────────────────────────────
  if (pathname === '/api/brain' && req.method === 'POST') {
    try {
      const b = await body(req);
      const result = await claudeQuery(b.messages, b.system, b.max_tokens || 1200);
      json(res, result.body);
    } catch (e) {
      json(res, { error: e.message }, 500);
    }
    return;
  }

  // ── 2. REDDIT ──────────────────────────────────────────────
  if (pathname === '/api/reddit/post' && req.method === 'POST') {
    try {
      const b = await body(req);
      if (!await authorize(pathname, b)) {
        return json(res, {success: false, error: 'Publishing disabled, duplicate or declined'}, 403);
      }
      const result = await redditPost(b.subreddit, b.title, b.text);
      // Extract post URL from Reddit's nested response
      const postData = result.body?.json?.data;
      json(res, {
        success: !result.body?.json?.errors?.length,
        errors: result.body?.json?.errors || [],
        url: postData?.url || null,
        id: postData?.id || null,
        raw: result.body,
      });
    } catch (e) {
      json(res, { error: e.message }, 500);
    }
    return;
  }

  if (pathname === '/api/reddit/read' && req.method === 'GET') {
    try {
      const { subreddit = 'Stoicism', sort = 'hot', limit = 10 } = parsed.query;
      const result = await redditRead(subreddit, sort, limit);
      const posts = result.body?.data?.children?.map(c => ({
        id: c.data.id,
        title: c.data.title,
        selftext: c.data.selftext?.substring(0, 300),
        score: c.data.score,
        comments: c.data.num_comments,
        url: `https://reddit.com${c.data.permalink}`,
        created: new Date(c.data.created_utc * 1000).toISOString(),
        flair: c.data.link_flair_text,
      })) || [];
      json(res, { subreddit, sort, count: posts.length, posts });
    } catch (e) {
      json(res, { error: e.message }, 500);
    }
    return;
  }

  // ── 3. X / TWITTER ────────────────────────────────────────
  if (pathname === '/api/x/post' && req.method === 'POST') {
    try {
      const b = await body(req);
      if (!await authorize(pathname, b)) {
        return json(res, {success: false, error: 'Publishing disabled, duplicate or declined'}, 403);
      }
      if (Array.isArray(b.tweets)) {
        const results = await xThread(b.tweets);
        json(res, { success: true, thread: results });
      } else {
        const result = await xPost(b.text);
        json(res, {
          success: !!result.body?.data?.id,
          id: result.body?.data?.id || null,
          raw: result.body,
        });
      }
    } catch (e) {
      json(res, { error: e.message }, 500);
    }
    return;
  }

  // ── 4. FACEBOOK ────────────────────────────────────────────
  if (pathname === '/api/facebook/post' && req.method === 'POST') {
    try {
      const b = await body(req);
      if (!await authorize(pathname, b)) {
        return json(res, {success: false, error: 'Publishing disabled, duplicate or declined'}, 403);
      }
      const result = b.groupId
        ? await fbGroupPost(b.groupId, b.message)
        : await fbPost(b.message, b.link);
      json(res, {
        success: !!result.body?.id,
        postId: result.body?.id || null,
        raw: result.body,
      });
    } catch (e) {
      json(res, { error: e.message }, 500);
    }
    return;
  }

  if (pathname === '/api/facebook/insights' && req.method === 'GET') {
    try {
      const result = await fbPageInsights();
      json(res, result.body);
    } catch (e) {
      json(res, { error: e.message }, 500);
    }
    return;
  }

  // ── 5. INSTAGRAM ───────────────────────────────────────────
  if (pathname === '/api/instagram/post' && req.method === 'POST') {
    try {
      const b = await body(req);
      if (!await authorize(pathname, b)) {
        return json(res, {success: false, error: 'Publishing disabled, duplicate or declined'}, 403);
      }
      const result = await igPost(b.caption, b.imageUrl);
      json(res, {
        success: !!result.body?.id,
        mediaId: result.body?.id || null,
        raw: result.body,
      });
    } catch (e) {
      json(res, { error: e.message }, 500);
    }
    return;
  }

  // ── 6. GOODREADS ───────────────────────────────────────────
  if (pathname === '/api/goodreads/search' && req.method === 'GET') {
    try {
      const { q = 'Stoic Daily Cagle' } = parsed.query;
      const result = await goodreadsSearch(q);
      json(res, { query: q, raw: result.body });
    } catch (e) {
      json(res, { error: e.message }, 500);
    }
    return;
  }

  // ── 7. KDP / AMAZON ────────────────────────────────────────
  if (pathname === '/api/kdp/rank' && req.method === 'GET') {
    try {
      const { asin = process.env.BOOK_ASIN } = parsed.query;
      const result = await kdpRankFetch(asin);
      json(res, result);
    } catch (e) {
      json(res, { error: e.message }, 500);
    }
    return;
  }

  if (pathname === '/api/kdp/upload-csv' && req.method === 'POST') {
    // Parse a KDP report CSV uploaded from the dashboard
    try {
      const b = await body(req);
      const rows = parseKdpCsv(b.csv);
      const totalUnits = rows.reduce((sum, r) => sum + parseInt(r['Units Sold'] || r['Qty'] || 0), 0);
      const totalRoyalties = rows.reduce((sum, r) => sum + parseFloat(r['Royalty'] || 0), 0);
      json(res, { rows, totalUnits, totalRoyalties: totalRoyalties.toFixed(2) });
    } catch (e) {
      json(res, { error: e.message }, 500);
    }
    return;
  }

  // ── 404 ────────────────────────────────────────────────────
  json(res, { error: 'Not found', path: pathname }, 404);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`
╔═══════════════════════════════════════════════╗
║  CLAW BOOKLITE SERVER                         ║
║  http://localhost:${PORT}                        ║
╠═══════════════════════════════════════════════╣
║  Dashboard  →  http://localhost:${PORT}/         ║
║  Health     →  http://localhost:${PORT}/api/health║
╠═══════════════════════════════════════════════╣
║  Connections wired:                           ║
║  ✓ Claude API (Brain)                         ║
║  ✓ Reddit API (post + read)                   ║
║  ✓ X/Twitter API v2                           ║
║  ✓ Facebook Graph API                         ║
║  ✓ Instagram Graph API                        ║
║  ✓ Goodreads API (search)                     ║
║  ✓ KDP rank (Rainforest) + CSV parser         ║
╚═══════════════════════════════════════════════╝
  `);
});
