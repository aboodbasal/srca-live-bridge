// SRCA live-call bridge — runs on Railway as a single persistent Node process.
// Holds the message store in memory (no Redis needed because there's only one
// process, unlike Vercel serverless where state splits across instances).
//
// Called by translate.nubd.ai/console.html (dispatcher) and
// translate.nubd.ai/caller.html (caller). Both ends POST messages to
// /api/live-send and poll /api/live-poll for new ones.

const express = require('express');
const cors = require('cors');

const app = express();

/* ---------- CORS ----------
   Allow the Vercel frontend to call this Railway service from a different
   origin. Locked to translate.nubd.ai + the bare Vercel URL + localhost for
   dev. If the demo is being accessed from any other domain, add it here. */
const ALLOWED_ORIGINS = [
  'https://translate.nubd.ai',
  'https://srca-translation-console.vercel.app',
  'http://localhost:3000',
  'http://localhost:5173',
];
app.use(cors({
  origin: (origin, cb) => {
    // Allow no-origin requests (curl, server-to-server) and any allowed origin
    if (!origin) return cb(null, true);
    if (ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
    // Also allow any vercel preview deployment under the project
    if (/^https:\/\/srca-translation-console-[\w-]+\.vercel\.app$/.test(origin)) return cb(null, true);
    return cb(new Error('Origin not allowed: ' + origin));
  },
  credentials: false,
  maxAge: 86400,
}));

app.use(express.json({ limit: '2mb' }));   // room for base64 audio (~500KB cap below)

/* ---------- in-memory store ----------
   Persistent because Railway gives us a single long-lived Node process.
   Keyed by uppercased call code → array of message objects sorted by ts. */
const calls = new Map();
const MAX_AUDIO_BYTES = 500 * 1024;
const MAX_MSGS_PER_CALL = 200;
const CALL_TTL_MS = 60 * 60 * 1000;        // 1h retention

function genId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function gc() {
  const cutoff = Date.now() - CALL_TTL_MS;
  for (const [k, v] of calls.entries()) {
    if (!v.length || v[v.length - 1].ts < cutoff) calls.delete(k);
  }
}

/* ---------- POST /api/live-send ---------- */
app.post('/api/live-send', (req, res) => {
  const {
    code, from, text, lang,
    translation, translationLang, kind,
    audio, audioMime,
  } = req.body || {};

  if (!code || !from || !text) {
    return res.status(400).json({ error: 'missing_fields' });
  }
  if (typeof code !== 'string' || !/^[\w-]{1,32}$/.test(code)) {
    return res.status(400).json({ error: 'bad_code' });
  }
  if (from !== 'caller' && from !== 'dispatcher') {
    return res.status(400).json({ error: 'bad_from' });
  }
  if (typeof text !== 'string' || text.length > 2000) {
    return res.status(400).json({ error: 'bad_text' });
  }

  let audioStored = null;
  let audioMimeStored = null;
  if (audio) {
    if (typeof audio !== 'string') return res.status(400).json({ error: 'bad_audio' });
    if (audio.length > MAX_AUDIO_BYTES) {
      return res.status(413).json({ error: 'audio_too_large', limit: MAX_AUDIO_BYTES });
    }
    audioStored = audio;
    audioMimeStored = (typeof audioMime === 'string' && audioMime.startsWith('audio/'))
      ? audioMime : 'audio/webm';
  }

  const codeUpper = code.toUpperCase();
  const arr = calls.get(codeUpper) || [];

  const msg = {
    id: genId(),
    from,
    text,
    lang: lang || null,
    translation: translation || null,
    translationLang: translationLang || null,
    kind: kind || 'message',
    audio: audioStored,
    audioMime: audioMimeStored,
    ts: Date.now(),
  };

  arr.push(msg);
  if (arr.length > MAX_MSGS_PER_CALL) arr.splice(0, arr.length - MAX_MSGS_PER_CALL);
  calls.set(codeUpper, arr);

  if (calls.size > 50) gc();

  res.status(200).json({ id: msg.id, ts: msg.ts, hasAudio: !!audioStored });
});

/* ---------- GET /api/live-poll ---------- */
app.get('/api/live-poll', (req, res) => {
  const code = (req.query.code || '').toString().toUpperCase();
  const since = parseInt(req.query.since || '0', 10);

  if (!code || !/^[\w-]{1,32}$/.test(code)) {
    return res.status(400).json({ error: 'bad_code' });
  }

  const arr = calls.get(code) || [];
  const newMsgs = arr.filter(m => m.ts > since);
  const lastTs = arr.length ? arr[arr.length - 1].ts : since;

  res.status(200).json({
    messages: newMsgs,
    cursor: lastTs,
    callExists: arr.length > 0,
  });
});

/* ---------- healthcheck / root ---------- */
app.get('/', (req, res) => {
  res.json({
    service: 'srca-live-bridge',
    status: 'alive',
    activeCalls: calls.size,
    uptime: process.uptime(),
  });
});

const port = process.env.PORT || 3000;
app.listen(port, '0.0.0.0', () => {
  console.log(`SRCA live-bridge listening on ${port}`);
});
