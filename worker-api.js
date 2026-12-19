// BAWOKEK PRES.CV — komentar & reaksi emoji per foto
// Cloudflare Worker + KV (binding GALERI_KV). Tanpa login untuk pengunjung.
// Pengganti /api Netlify (deploy Netlify terblokir kredit); perilaku ditiru persis.
//
// GET  /api                  -> ringkasan semua foto + foto tambahan admin
// GET  /api?photoId=1        -> { photoId, reactions, comments, commentCount }
// GET  /api?img=44           -> file foto tambahan (id > 43, dari admin panel)
// POST /api { photoId, name?, text, website? } -> tambah komentar
// POST /api { photoId, emoji }                 -> tambah reaksi (whitelist)
//
// Saklar tantangan dari admin panel: status di Blobs key "challenge-status"
// ({ on: boolean }), ikut terbaca di ringkasan GET /api sebagai challengeOn.
// Belum ada / rusak = MATI (default, kebalikan saklar website): chip
// Tantangan di galeri hanya dibuat JS bila challengeOn true.
//
// Saklar website dari admin panel: status di Blobs key "site-status"
// ({ on: boolean }). Belum ada / rusak = NYALA (default). Saat MATI semua
// GET/POST publik di sini dibalas 503 { closed:true } — ringkasan, komentar,
// reaksi, dan file foto tambahan tidak dilayani. Panel admin memakai
// function terpisah, jadi pemilik tetap bisa login untuk menyalakan lagi.
//
// Keamanan: hanya GET/POST, POST wajib same-origin + JSON kecil + skema ketat,
// photoId integer foto asli 1..43 atau foto tambahan yang ada di index, emoji whitelist, teks tanpa tautan/markup, honeypot,
// rate-limit per IP dihitung untuk SEMUA percobaan POST (ganti payload tidak
// me-reset hitungan). Rate-limit in-memory per instance = best-effort.


const EMOJIS = ["❤️", "😂", "😮", "😢", "🔥", "👍"];
const PHOTO_COUNT = 43;
const MAX_NAME = 40;
const MAX_TEXT = 500;
const MAX_BODY_BYTES = 4096;
const MAX_COMMENTS_STORED = 200;
const MAX_COMMENTS_RETURNED = 50;
const ALLOWED_KEYS = new Set(["photoId", "name", "text", "emoji", "website"]);
// Galeri di GitHub Pages dan salinan Netlify memanggil API ini
// cross-origin. HANYA dua origin persis ini yang diizinkan CORS + POST;
// origin lain tetap ditolak. Panel/tantangan/auth TIDAK ada di Worker ini.
const ALLOWED_ORIGINS = new Set([
  "https://karep00.github.io",
  "https://bawokekpres.netlify.app",
]);
// --- Rate limit per IP (best-effort per instance function) ---
// Semua POST: maks 40/10mnt. Komentar: jeda 10dtk, maks 5/10mnt.
// Reaksi: jeda 2dtk, maks 30/10mnt. GET: maks 600/10mnt (polling badge/lightbox).
// Counter fixed-window berbatas tetap per key (bukan array timestamp):
// tiap entri hanya {start,count,last} dan count di-cap. Jumlah key di-cap
// dengan eviction entri tertua (LRU), TIDAK pernah clear() semua sekaligus
// (yang akan me-reset limit pengguna lain). Tetap per-instance: instance
// function lain tidak berbagi hitungan ini (batas platform Netlify gratis,
// bukan rate limiter terpusat).
const MAX_RATE_KEYS = 5000;
function setBounded(map, key, value) {
  map.delete(key); // refresh urutan LRU
  map.set(key, value);
  while (map.size > MAX_RATE_KEYS) {
    map.delete(map.keys().next().value); // buang tertua saja
  }
}
const hits = new Map();
function rateLimited(ip, kind) {
  const now = Date.now();
  const win = {
    post:     { gap: 0,     max: 40,  span: 600000 },
    comment:  { gap: 10000, max: 5,   span: 600000 },
    reaction: { gap: 2000,  max: 30,  span: 600000 },
    get:      { gap: 0,     max: 600, span: 600000 },
  }[kind];
  const key = kind + ":" + ip;
  let entry = hits.get(key);
  if (!entry || now - entry.start >= win.span) {
    entry = { start: now, count: 0, last: 0 };
  }
  const limited =
    (win.gap && entry.last && now - entry.last < win.gap) ||
    entry.count >= win.max;
  // Percobaan yang ditolak pun tetap dihitung, tapi count di-cap.
  entry.count = Math.min(entry.count + 1, win.max + 1);
  entry.last = now;
  setBounded(hits, key, entry);
  return limited;
}
// Reaksi sama dari IP sama ke foto sama: maks 1 per 30 detik.
const lastReaction = new Map();
function reactionTooSoon(ip, id, emoji) {
  const key = ip + ":" + id + ":" + emoji;
  const now = Date.now();
  const prev = lastReaction.get(key) || 0;
  if (now - prev < 30000) return true;
  setBounded(lastReaction, key, now);
  return false;
}

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "referrer-policy": "no-referrer",
      "cross-origin-opener-policy": "same-origin",
      "cross-origin-resource-policy": "same-origin",
      ...extra,
    },
  });
}
const err = (msg, status, extra) => json({ error: msg }, status, extra);
const tooFast = () =>
  err("Terlalu cepat, tunggu sebentar", 429, { "retry-after": "10" });

function clientIp(request) {
  // cf-connecting-ip diisi Cloudflare di edge; x-forwarded-for tidak
  // dipakai karena bisa dipalsukan klien.
  return request.headers.get("cf-connecting-ip") || "unknown";
}

function sameOrigin(request, url) {
  // POST wajib membuktikan same-origin: header Origin yang sama persis
  // ATAU Sec-Fetch-Site: same-origin. Tanpa keduanya ditolak (browser
  // selalu mengirim Origin untuk fetch POST, jadi galeri sendiri aman).
  // Origin asing / Sec-Fetch-Site selain same-origin selalu ditolak.
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  // Origin terdaftar diterima walau Sec-Fetch-Site: cross-site
  // (memang beda origin dari Worker).
  if (ALLOWED_ORIGINS.has(origin)) return true;
  if (site && site !== "same-origin") return false;
  if (origin) {
    try {
      return new URL(origin).origin === url.origin;
    } catch {
      return false;
    }
  }
  return site === "same-origin";
}

function validPhotoId(v) {
  return Number.isInteger(v) && v >= 1 && v <= 100000;
}
function parseQueryPhotoId(q) {
  if (!/^[1-9][0-9]{0,5}$/.test(q || "")) return null;
  return parseInt(q, 10);
}
// Foto asli 1..43 selalu ada; id > 43 hanya sah bila ada di index tambahan.
async function photoExists(store, id) {
  if (id >= 1 && id <= PHOTO_COUNT) return true;
  const idx = await loadExtraIndex(store);
  return idx.photos.some((ph) => ph.id === id);
}

function cleanText(s, max) {
  return String(s ?? "")
    .replace(/[\u0000-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}
const LINK_RE =
  /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|id|io|xyz|top|site|online|link|click|me|co|gg|tv)\b)/i;
const MARKUP_RE =
  /[<>]|javascript\s*:|data\s*:\s*text\/html|on\w+\s*=|<\s*\/?\s*(script|img|svg|iframe|a)\b/i;
const badContent = (s) => LINK_RE.test(s) || MARKUP_RE.test(s);

// Moderasi dasar: kata sangat kasar (ID/EN) ditolak dengan pesan sopan.
// Daftar sengaja pendek & hanya kata yang nyaris tidak punya makna netral,
// dicocokkan per kata utuh (word boundary) setelah normalisasi leetspeak
// ringan, supaya false positive kecil. Ini bukan moderasi penuh: komentar
// tetap publik dan penghapusan dilakukan manual oleh pemilik (sengaja
// TIDAK ada endpoint hapus publik/admin permanen).
const PROFANITY_RE =
  /\b(kontol|memek|ngentot|bangsat|bajingan|jancok|fuck|fucking|motherfucker|bitch|asshole|cunt)\b/;
function hasProfanity(s) {
  const norm = String(s)
    .toLowerCase()
    .replace(/0/g, "o").replace(/1/g, "i").replace(/3/g, "e")
    .replace(/4/g, "a").replace(/5/g, "s").replace(/7/g, "t")
    .replace(/@/g, "a").replace(/\$/g, "s");
  return PROFANITY_RE.test(norm);
}

function emptyDoc() {
  const reactions = {};
  for (const e of EMOJIS) reactions[e] = 0;
  return { reactions, comments: [] };
}
function normalizeDoc(raw) {
  // Validasi ketat data lama dari storage: tipe salah / field asing /
  // komentar invalid dibuang, reaksi hanya whitelist angka 0..1e6.
  const doc = emptyDoc();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return doc;
  if (
    raw.reactions &&
    typeof raw.reactions === "object" &&
    !Array.isArray(raw.reactions)
  ) {
    for (const e of EMOJIS) {
      const n = Number(raw.reactions[e]);
      if (Number.isFinite(n) && n > 0) {
        doc.reactions[e] = Math.min(Math.floor(n), 1000000);
      }
    }
  }
  if (Array.isArray(raw.comments)) {
    const seen = new Set();
    const now = Date.now();
    doc.comments = raw.comments
      .filter(
        (c) =>
          c &&
          typeof c === "object" &&
          !Array.isArray(c) &&
          typeof c.text === "string" &&
          (c.name === undefined || typeof c.name === "string")
      )
      .map((c, i) => {
        const at = Number(c.at);
        return {
          id: cleanText(typeof c.id === "string" ? c.id : "", 32) ||
            "legacy-" + i,
          name: cleanText(c.name || "Anonim", MAX_NAME) || "Anonim",
          text: cleanText(c.text, MAX_TEXT),
          // Timestamp invalid / jauh di masa depan dinolkan.
          at:
            Number.isFinite(at) && at > 0 && at <= now + 86400000
              ? Math.floor(at)
              : 0,
        };
      })
      .filter(
        (c) =>
          c.text &&
          !badContent(c.text) &&
          !badContent(c.name) &&
          !hasProfanity(c.text) &&
          !hasProfanity(c.name) &&
          !seen.has(c.id) &&
          seen.add(c.id)
      )
      .slice(-MAX_COMMENTS_STORED);
  }
  return doc;
}
const keyFor = (id) => "photo-" + String(id).padStart(2, "0");
// Foto tambahan dari admin panel: index di key "extra-index", file di
// "extra-photo-<id>", id mulai 44 dan tidak pernah dipakai ulang.
const EXTRA_INDEX_KEY = "extra-index";
const extraKeyFor = (id) => "extra-photo-" + id;
function normalizeExtraIndex(raw) {
  const out = { nextId: PHOTO_COUNT + 1, photos: [] };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  if (Number.isInteger(raw.nextId) && raw.nextId > PHOTO_COUNT) out.nextId = raw.nextId;
  if (Array.isArray(raw.photos)) {
    const seen = new Set();
    for (const ph of raw.photos) {
      if (!ph || typeof ph !== "object") continue;
      const id = ph.id;
      if (!Number.isInteger(id) || id <= PHOTO_COUNT || seen.has(id)) continue;
      if (!["image/jpeg", "image/png", "image/webp"].includes(ph.contentType)) continue;
      seen.add(id);
      out.photos.push({
        id,
        contentType: ph.contentType,
        size: Number.isFinite(Number(ph.size)) ? Math.max(0, Math.floor(Number(ph.size))) : 0,
        at: Number.isFinite(Number(ph.at)) && Number(ph.at) > 0 ? Math.floor(Number(ph.at)) : 0,
        caption: cleanText(typeof ph.caption === "string" ? ph.caption : "", 120),
      });
      if (id >= out.nextId) out.nextId = id + 1;
    }
    out.photos.sort((a, b) => a.id - b.id);
  }
  return out;
}
async function loadExtraIndex(store) {
  return normalizeExtraIndex(
    await store.get(EXTRA_INDEX_KEY, { type: "json", consistency: "strong" })
  );
}
const extraPublic = (ph) => ({
  id: ph.id,
  src: "/api?img=" + ph.id,
  caption: ph.caption || "",
  at: ph.at,
});
// Status saklar website. Default NYALA bila key belum ada / bentuknya salah,
// supaya galeri tidak pernah tertutup sendiri karena data rusak.
const SITE_STATUS_KEY = "site-status";
async function siteIsOn(store) {
  const raw = await store.get(SITE_STATUS_KEY, { type: "json", consistency: "strong" });
  return !(raw && typeof raw === "object" && !Array.isArray(raw) && raw.on === false);
}
const closedResponse = () =>
  json({ closed: true, error: "Website sedang ditutup sementara" }, 503, { "retry-after": "300" });
// Status saklar tantangan. Default MATI bila key belum ada / bentuknya
// salah: hanya on === true persis yang menyalakan.
const CHALLENGE_STATUS_KEY = "challenge-status";
async function challengeIsOn(store) {
  const raw = await store.get(CHALLENGE_STATUS_KEY, { type: "json", consistency: "strong" });
  return !!(raw && typeof raw === "object" && !Array.isArray(raw) && raw.on === true);
}

async function loadDoc(store, id) {
  const raw = await store.get(keyFor(id), { type: "json", consistency: "strong" });
  return normalizeDoc(raw);
}
function publicDoc(id, doc) {
  return {
    photoId: id,
    reactions: doc.reactions,
    reactionTotal: EMOJIS.reduce((s, e) => s + doc.reactions[e], 0),
    commentCount: doc.comments.length,
    comments: doc.comments.slice(-MAX_COMMENTS_RETURNED).reverse(),
  };
}

// Baca body sebagai stream dengan batas keras: berhenti & cancel begitu
// melewati MAX_BODY_BYTES, tidak membaca seluruh body raksasa dulu.
// Return string body, atau null bila terlalu besar.
async function readBodyLimited(request) {
  const stream = request.body;
  if (!stream || typeof stream.getReader !== "function") {
    const raw = await request.text();
    return new TextEncoder().encode(raw).length > MAX_BODY_BYTES
      ? null
      : raw;
  }
  const reader = stream.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      try { await reader.cancel(); } catch { /* abaikan */ }
      return null;
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { buf.set(c, off); off += c.byteLength; }
  return new TextDecoder().decode(buf);
}

// Mitigasi race read-modify-write KV (BUKAN transaksi atomik penuh —
// KV eventually consistent, tidak menyediakan itu): simpan, baca ulang, dan bila
// perubahan kita tertimpa penulis bersamaan, merge ulang di atas data
// terbaru. Maks 3 percobaan. Return doc terverifikasi, atau null bila
// tetap tertimpa setelah semua percobaan.
async function saveCommentMerged(store, id, comment) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const doc = await loadDoc(store, id);
    if (!doc.comments.some((c) => c.id === comment.id)) {
      doc.comments.push(comment);
      doc.comments = doc.comments.slice(-MAX_COMMENTS_STORED);
      await store.setJSON(keyFor(id), doc);
    }
    const verify = await loadDoc(store, id);
    if (verify.comments.some((c) => c.id === comment.id)) return verify;
    // Komentar kita hilang tertimpa -> loop: merge di atas data terbaru.
  }
  return null;
}
async function saveReactionMerged(store, id, emoji) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const doc = await loadDoc(store, id);
    const before = doc.reactions[emoji];
    doc.reactions[emoji] = before + 1;
    await store.setJSON(keyFor(id), doc);
    const verify = await loadDoc(store, id);
    // Delta kita (atau penulis bersamaan) sudah tercatat.
    if (verify.reactions[emoji] >= before + 1) return verify;
  }
  return null;
}


// ---- Adapter KV: meniru antarmuka store lama (get/setJSON/list) ----
// Key sama persis dengan Blobs lama supaya migrasi tinggal salin:
//   photo-01..photo-43 / photo-<id>  JSON {reactions, comments}
//   site-status / challenge-status   JSON {on: boolean}
//   extra-index                      JSON {nextId, photos:[...]}
//   extra-photo-<id>                 base64 mentah, atau JSON
//                                    {contentType, dataBase64}, atau
//                                    data URL — didekode saat ?img=.
// KV eventually consistent: tulisan bisa butuh beberapa detik terlihat
// di edge lain (komentar/reaksi tetap tersimpan, tampil menyusul).
class KVStore {
  constructor(kv) { this.kv = kv; }
  async get(key, opts = {}) {
    if (opts.type === "json") {
      try { return await this.kv.get(key, "json"); }
      catch { return null; } // JSON rusak = dianggap belum ada
    }
    if (opts.type === "arrayBuffer") {
      const text = await this.kv.get(key, "text");
      if (text === null || text === undefined) return null;
      return decodeBase64Value(text);
    }
    return this.kv.get(key, "text");
  }
  async setJSON(key, value) {
    await this.kv.put(key, JSON.stringify(value));
  }
  async list({ prefix = "" } = {}) {
    const blobs = [];
    let cursor;
    do {
      const page = await this.kv.list({ prefix, limit: 1000, cursor });
      for (const k of page.keys) blobs.push({ key: k.name });
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);
    return { blobs };
  }
}
function decodeBase64Value(text) {
  let b64 = String(text).trim();
  if (b64.startsWith("{")) {
    try {
      const parsed = JSON.parse(b64);
      if (parsed && typeof parsed.dataBase64 === "string") b64 = parsed.dataBase64;
    } catch { /* bukan JSON, lanjut apa adanya */ }
  }
  const comma = b64.indexOf(",");
  if (b64.startsWith("data:") && comma !== -1) b64 = b64.slice(comma + 1);
  b64 = b64.replace(/\s+/g, "");
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  } catch {
    return null;
  }
}

async function handler(request, env) {
  try {
    const url = new URL(request.url);
    const ip = clientIp(request);

    if (request.method !== "GET" && request.method !== "POST") {
      return err("Method tidak diizinkan", 405, { allow: "GET, POST" });
    }
    if (!env || !env.GALERI_KV) return err("Terjadi kesalahan, coba lagi sebentar", 500);
    const store = new KVStore(env.GALERI_KV);

    if (request.method === "GET") {
      if (rateLimited(ip, "get")) return tooFast();
      if (!(await siteIsOn(store))) return closedResponse();
      const imgQ = url.searchParams.get("img");
      if (imgQ !== null) {
        const id = parseQueryPhotoId(imgQ);
        if (id === null || id <= PHOTO_COUNT) return err("Foto tidak ditemukan", 404);
        const idx = await loadExtraIndex(store);
        const meta = idx.photos.find((ph) => ph.id === id);
        if (!meta) return err("Foto tidak ditemukan", 404);
        const data = await store.get(extraKeyFor(id), { type: "arrayBuffer", consistency: "strong" });
        if (!data) return err("Foto tidak ditemukan", 404);
        return new Response(data, {
          status: 200,
          headers: {
            "content-type": meta.contentType,
            "cache-control": "public, max-age=86400, immutable",
            "x-content-type-options": "nosniff",
            "content-security-policy": "default-src 'none'; sandbox",
            // Foto tambahan itu publik; cross-origin supaya <img> di
            // salinan GitHub Pages tidak diblokir CORP.
            "cross-origin-resource-policy": "cross-origin",
          },
        });
      }
      const q = url.searchParams.get("photoId");
      if (q !== null) {
        const id = parseQueryPhotoId(q);
        if (id === null || !(await photoExists(store, id))) return err("photoId tidak valid", 400);
        return json(publicDoc(id, await loadDoc(store, id)));
      }
      const idx = await loadExtraIndex(store);
      const photos = {};
      for (let i = 1; i <= PHOTO_COUNT; i++) photos[i] = publicDoc(i, emptyDoc());
      for (const ph of idx.photos) photos[ph.id] = publicDoc(ph.id, emptyDoc());
      const { blobs } = await store.list({ prefix: "photo-" });
      await Promise.all(
        blobs.map(async (b) => {
          const id = parseQueryPhotoId(b.key.replace("photo-", "").replace(/^0+/, "") || "0");
          if (id !== null && photos[id]) photos[id] = publicDoc(id, await loadDoc(store, id));
        })
      );
      return json({
        photos,
        extraPhotos: idx.photos.map(extraPublic),
        totalPhotos: PHOTO_COUNT + idx.photos.length,
        challengeOn: await challengeIsOn(store),
      });
    }

    // ---- POST ----
    // Hitung semua percobaan POST lebih dulu: ganti-ganti payload tidak
    // bisa dipakai melewati rate limit.
    if (rateLimited(ip, "post")) return tooFast();
    if (!sameOrigin(request, url)) return err("Origin tidak diizinkan", 403);
    if (!(await siteIsOn(store))) return closedResponse();

    const ctype = (request.headers.get("content-type") || "").toLowerCase();
    if (!/^application\/json(\s*;.*)?$/.test(ctype)) {
      return err("Content-Type harus application/json", 415);
    }
    const declared = Number(request.headers.get("content-length") || 0);
    if (declared > MAX_BODY_BYTES) return err("Body terlalu besar", 413);
    const raw = await readBodyLimited(request);
    if (raw === null) return err("Body terlalu besar", 413);
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return err("Body harus JSON", 400);
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return err("Body tidak valid", 400);
    }
    for (const k of Object.keys(body)) {
      if (!ALLOWED_KEYS.has(k)) return err("Field tidak dikenal", 400);
    }
    // Honeypot: bot yang mengisi field tersembunyi ditolak diam-diam.
    if (body.website !== undefined) {
      if (typeof body.website !== "string") return err("Body tidak valid", 400);
      if (body.website.trim() !== "") return json({ ok: true });
    }
    if (!validPhotoId(body.photoId)) return err("photoId tidak valid", 400);
    const id = body.photoId;
    if (!(await photoExists(store, id))) return err("photoId tidak valid", 400);

    const hasEmoji = body.emoji !== undefined;
    const hasText = body.text !== undefined;
    if (hasEmoji === hasText) return err("Pilih reaksi atau komentar", 400);

    if (hasEmoji) {
      if (typeof body.emoji !== "string" || !EMOJIS.includes(body.emoji)) {
        return err("Emoji tidak diizinkan", 400);
      }
      if (body.name !== undefined) return err("Body tidak valid", 400);
      if (rateLimited(ip, "reaction")) return tooFast();
      if (reactionTooSoon(ip, id, body.emoji)) return tooFast();
      const saved = await saveReactionMerged(store, id, body.emoji);
      if (!saved) return err("Terjadi kesalahan, coba lagi sebentar", 503);
      return json({ ok: true, ...publicDoc(id, saved) });
    }

    // Komentar
    if (typeof body.text !== "string") return err("Komentar tidak valid", 400);
    if (body.name !== undefined && typeof body.name !== "string") {
      return err("Nama tidak valid", 400);
    }
    if (body.text.length > MAX_TEXT + 100) return err("Komentar terlalu panjang", 400);
    const text = cleanText(body.text, MAX_TEXT + 1);
    const name = cleanText(body.name, MAX_NAME + 1) || "Anonim";
    if (!text) return err("Komentar kosong", 400);
    if (text.length > MAX_TEXT) return err("Komentar maks " + MAX_TEXT + " karakter", 400);
    if (name.length > MAX_NAME) return err("Nama maks " + MAX_NAME + " karakter", 400);
    if (badContent(text) || badContent(name)) {
      return err("Komentar tidak boleh berisi tautan atau markup", 400);
    }
    if (hasProfanity(text) || hasProfanity(name)) {
      return err("Komentar ditolak, hindari kata kasar ya", 400);
    }
    if (rateLimited(ip, "comment")) return tooFast();
    const now = Date.now();
    const existing = await loadDoc(store, id);
    const dup = existing.comments.some(
      (c) => c.text.toLowerCase() === text.toLowerCase() && now - c.at < 60000
    );
    if (dup) return err("Komentar yang sama baru saja terkirim", 409);
    const comment = {
      id: now.toString(36) + Math.random().toString(36).slice(2, 8),
      name,
      text,
      at: now,
    };
    const saved = await saveCommentMerged(store, id, comment);
    if (!saved) return err("Terjadi kesalahan, coba lagi sebentar", 503);
    return json({ ok: true, ...publicDoc(id, saved) }, 201);
  } catch {
    // Jangan bocorkan error internal/stack ke pengunjung.
    return err("Terjadi kesalahan, coba lagi sebentar", 500);
  }
}

// CORS hanya untuk dua origin terdaftar. Preflight OPTIONS dijawab di
// sini (tidak dihitung rate-limit, tidak menyentuh KV); semua respons
// handler untuk origin itu diberi Access-Control-Allow-Origin persis
// origin tersebut (bukan "*"), termasuk 503 saklar website mati supaya
// halaman tutup tetap terbaca dari GitHub Pages / Netlify.
export async function handleRequest(request, env) {
  const origin = request.headers.get("origin");
  if (!ALLOWED_ORIGINS.has(origin)) return handler(request, env);
  if (request.method === "OPTIONS") {
    const reqMethod = (
      request.headers.get("access-control-request-method") || ""
    ).toUpperCase();
    if (reqMethod !== "GET" && reqMethod !== "POST") {
      return err("Method tidak diizinkan", 405, { allow: "GET, POST" });
    }
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-origin": origin,
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "content-type, accept",
        "access-control-max-age": "86400",
        vary: "Origin, Access-Control-Request-Method, Access-Control-Request-Headers",
        "cache-control": "no-store",
      },
    });
  }
  const res = await handler(request, env);
  const headers = new Headers(res.headers);
  headers.set("access-control-allow-origin", origin);
  headers.set("vary", "Origin");
  headers.set("cross-origin-resource-policy", "cross-origin");
  return new Response(res.body, { status: res.status, headers });
}

export default {
  fetch(request, env) {
    return handleRequest(request, env);
  },
};
