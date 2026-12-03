// Copied from api/social.js by scripts/supabase-bundle.mjs. Edit that file, then run the script.
/* Olympus social layer: follows, posts with photos, likes, comments, notifications, private
 * profiles and blocking between the profiles of one instance.
 *
 * Everything lives in one document, DATA_DIR/social.json, written the same durable way as
 * db.json (write a temporary file, then rename). Photos are files under DATA_DIR/social-photos,
 * named by a random id, with their owner and post recorded in the document. The accounts
 * themselves stay in db.json; this file only refers to them by id, so a profile removed from
 * db.json simply stops appearing (and removeUser() takes everything of it out for good).
 *
 * The store is a plain object with no knowledge of HTTP. server.js owns sessions and turns
 * each route into one call here, which keeps the rules (limits, who may see or delete what, what
 * a post may carry) testable without a server.
 *
 * Who sees what:
 *   - A public profile's posts are seen by every signed-in profile on the server.
 *   - A private profile's posts are seen by itself and by the profiles it has accepted as
 *     followers. Following it sends a request instead, which it accepts or declines. Its name,
 *     bio and counts stay findable, so people can ask.
 *   - A block works both ways and is silent: neither side sees the other's posts or comments,
 *     follows between them are removed, and the blocked profile can no longer find, follow or
 *     reach the one that blocked it. The blocker can still open the blocked profile, to unblock.
 */
import fs from 'node:fs';
import { cleanAppleSong, cleanDeezerSong } from './music.js';
import path from 'node:path';
import crypto from 'node:crypto';
import { Buffer } from 'node:buffer';

// The portraits a profile can take without uploading anything (frontend lib/god-avatars.js).
export const GOD_AVATARS = ['apollo', 'achilles', 'artemis', 'hermes', 'poseidon', 'ares', 'perseus', 'nike', 'atalanta', 'hippolyta', 'hephaestus', 'demeter'];

// The reactions a post can get: a heart (the plain like, also what older apps send) or one of
// these. One per person and post; picking another changes it.
export const REACTIONS = Object.freeze(['heart', 'strong', 'fire', 'clap', 'trophy', 'wow']);

export const LIMITS = Object.freeze({
  postText: 1000,
  commentText: 500,
  bio: 160,
  pageSize: 20,
  maxPage: 50,
  maxPosts: 20000,          // the whole instance; past it the oldest posts go
  commentsPerPost: 200,
  postsPerHour: 30,
  commentsPerHour: 120,
  workoutExercises: 20,
  searchResults: 30,
  photosPerPost: 4,
  photoBytes: 2 * 1024 * 1024,
  photosPerHour: 60,
  photosPerUser: 500,
  photoOrphanMs: 24 * 3600 * 1000,   // uploaded but never posted: gone after a day
  notesPerUser: 200,
  // A post's song: a clip the app cuts from a song on the phone, from a few seconds to the whole
  // song, encoded as a mono MP3 (a WAV is still accepted), with a title. The app picks the bit rate
  // so that even six minutes stay under this size.
  songBytes: 2600 * 1024,
  videoBytes: 3 * 1024 * 1024,      // a short clip the phone has already shrunk: about 15 s at 1 Mbit/s is 2 MB
  videoSeconds: 30,
  songTitle: 80,
});

const EMPTY = () => ({ v: 2, follows: {}, posts: [], profiles: {}, requests: {}, blocks: {}, mutes: {}, notes: {}, photos: {} });

const str = (v, max) => (typeof v === 'string' ? v.replace(/\u0000/g, '').trim().slice(0, max) : '');
const num = (v, min, max) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.min(max, Math.max(min, n));
};
const int = (v, min, max) => Math.round(num(v, min, max));
const rid = n => crypto.randomBytes(n).toString('base64url');
const ID_RE = /^[A-Za-z0-9_-]{6,40}$/;
// A logged workout's id, as a post records the workout it publishes; null for anything else.
const widOf = v => (typeof v === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(v) ? v : null);

export class SocialError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}

/**
 * A workout summary as a post may carry it. Built on the client from a logged workout; the
 * server keeps only these fields, each bounded, so a post can never become a copy of someone's
 * whole training document.
 */
export function cleanWorkout(w) {
  if (!w || typeof w !== 'object' || Array.isArray(w)) return null;
  const d = typeof w.d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(w.d) ? w.d : null;
  const exercises = Array.isArray(w.exercises) ? w.exercises.slice(0, LIMITS.workoutExercises)
    .map(e => (e && typeof e === 'object' ? { n: str(e.n, 80), sets: int(e.sets, 0, 99), best: str(e.best, 40) } : null))
    .filter(e => e && e.n) : [];
  const out = {
    name: str(w.name, 80),
    d,
    durMs: int(w.durMs, 0, 24 * 3600 * 1000),
    vol: num(w.vol, 0, 1e7),
    unit: w.unit === 'lb' ? 'lb' : 'kg',
    sets: int(w.sets, 0, 999),
    prs: int(w.prs, 0, 99),
    exercises,
  };
  if (!out.name && !exercises.length && !out.sets) return null;
  return out;
}

/* ---------------- photos ---------------- */

/** Whether `buf` is a WAV file (RIFF....WAVE). */
export const isWav = buf => buf.length > 44 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WAVE';

/** Whether `buf` is an MP3 file: an ID3 tag, or the sync bits of a Layer III frame (MPEG 1, 2 or 2.5). */
export const isMp3 = buf => buf.length > 64 && (buf.toString('latin1', 0, 3) === 'ID3'
  || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0 && ((buf[1] >> 1) & 3) === 1 && ((buf[1] >> 3) & 3) !== 1));

/** The kinds of song clip stored, with the type each is served as. */
const SONG_TYPES = { wav: 'audio/wav', mp3: 'audio/mpeg' };

/** Whether `buf` is an MP4 / MOV file: an 'ftyp' box right after the first four bytes. */
export const isMp4 = buf => buf.length > 64 && buf.toString('latin1', 4, 8) === 'ftyp';

/** Whether `buf` is a WebM file: the EBML header every Matroska-family file starts with. */
export const isWebm = buf => buf.length > 64 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;

/** The kinds of short video stored, with the type each is served as. */
const VIDEO_TYPES = { mp4: 'video/mp4', webm: 'video/webm' };

/** 'jpg' or 'png' from the first bytes, or null: nothing else is stored. */
export function photoType(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  return null;
}

/**
 * A JPEG without its metadata: every APPn segment but the JFIF header (APP0), and comments,
 * are dropped, which is where EXIF (GPS position, camera serial, time) lives. The app already
 * re-encodes photos on the phone, which drops them too; this holds for any other client.
 * Returns null for a file that does not parse as a JPEG.
 */
export function stripJpeg(buf) {
  if (photoType(buf) !== 'jpg') return null;
  const out = [buf.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xff) return null;
    const marker = buf[i + 1];
    if (marker === 0xff) { i += 1; continue; }                    // fill byte
    if (marker === 0xda) { out.push(buf.subarray(i)); return Buffer.concat(out); }   // start of scan: the rest is image data
    if (marker === 0xd9) { out.push(buf.subarray(i, i + 2)); return Buffer.concat(out); }
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { out.push(buf.subarray(i, i + 2)); i += 2; continue; }
    const len = buf.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > buf.length) return null;
    const drop = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!drop) out.push(buf.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  return null;
}

/** A PNG without its text, time and EXIF chunks. Null for a file that does not parse. */
export function stripPng(buf) {
  if (photoType(buf) !== 'png') return null;
  const DROP = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);
  const out = [buf.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.toString('latin1', i + 4, i + 8);
    const end = i + 12 + len;
    if (end > buf.length) return null;
    if (!DROP.has(type)) out.push(buf.subarray(i, end));
    i = end;
    if (type === 'IEND') return Buffer.concat(out);
  }
  return null;
}

/* ---------------- the store ---------------- */

// `io` (optional) replaces the files: { read() -> text or null, save(text), writePhoto(id, type,
// bytes), deletePhoto(id, type) }. Olympus on Supabase keeps the document in Postgres and the
// photos in Storage this way (supabase/functions/olympus). Without it, everything is files in
// `dataDir`, as on the Node server.
export function createSocial({ dataDir = '.', write, users, now = () => Date.now(), onNotify = () => {}, io = null }) {
  const file = path.join(dataDir, 'social.json');
  const photoDir = path.join(dataDir, 'social-photos');
  let doc = load();
  // Per-profile counters for the hourly limits. In memory on purpose: a restart forgives them,
  // and they exist to stop a runaway client, not to meter anyone.
  const recent = new Map();

  function load() {
    let raw;
    if (io) {
      raw = io.read();
      if (raw == null) return EMPTY();
    } else {
      try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
        if (e.code === 'ENOENT') return EMPTY();
        throw e;
      }
    }
    try {
      const v = JSON.parse(raw);
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
      const base = EMPTY();
      // Version 1 documents had only follows, posts and profiles: the rest starts empty.
      for (const k of ['follows', 'profiles', 'requests', 'blocks', 'mutes', 'notes', 'photos']) {
        base[k] = v[k] && typeof v[k] === 'object' && !Array.isArray(v[k]) ? v[k] : {};
      }
      base.posts = Array.isArray(v.posts) ? v.posts : [];
      return base;
    } catch (err) {
      // Kept aside, never overwritten: the next save would otherwise replace every post.
      const aside = `${file}.unreadable-${Date.now()}`;
      if (io) throw err;   // a database copy is never replaced by an empty one: the request fails instead
      try { fs.copyFileSync(file, aside); } catch { /* the original stays where it is */ }
      console.error(`social.json cannot be read (${err.message}); kept a copy as ${path.basename(aside)}, starting empty`);
      return EMPTY();
    }
  }
  const save = () => (io ? io.save(JSON.stringify(doc)) : write(file, JSON.stringify(doc)));

  const userById = id => users().find(u => u.id === id && !u.disabled) || null;
  const followsOf = uid => doc.follows[uid] || [];
  const followersOf = uid => Object.keys(doc.follows).filter(k => doc.follows[k].includes(uid) && userById(k));
  const prof = uid => doc.profiles[uid] || {};
  const isPrivate = uid => prof(uid).private === true;
  const blocked = (a, b) => (doc.blocks[a] || []).includes(b);
  const blockedEither = (a, b) => blocked(a, b) || blocked(b, a);
  // Muted: their posts stay out of your feed and Discover, and nothing else changes. They are not
  // told, you still follow each other, and their profile still shows their posts when you open it.
  const muted = (a, b) => (doc.mutes?.[a] || []).includes(b);
  const requested = (from, to) => (doc.requests[to] || []).includes(from);
  const follows = (a, b) => followsOf(a).includes(b);
  // Whether `viewer` may read `author`'s posts.
  const canSee = (viewerId, authorId) => viewerId === authorId
    || (!blockedEither(viewerId, authorId) && (!isPrivate(authorId) || follows(viewerId, authorId)));
  const postCount = uid => doc.posts.reduce((n, p) => n + (p.uid === uid ? 1 : 0), 0);

  function budget(uid, kind, perHour) {
    const key = kind + '|' + uid;
    const cutoff = now() - 3600000;
    const list = (recent.get(key) || []).filter(t => t > cutoff);
    if (list.length >= perHour) throw new SocialError(429, 'too many in the last hour, try again later', 'rate-limit');
    list.push(now());
    recent.set(key, list);
  }

  const authorOf = uid => {
    const u = userById(uid);
    if (!u) return null;
    const { avatar, portrait } = prof(uid);
    return { id: u.id, name: u.name, ...(avatar ? { avatar } : portrait ? { portrait } : {}), ...(u.founder ? { founder: true } : {}), ...(u.staff ? { staff: true } : {}) };
  };

  // A profile as `viewer` sees it. Null when the viewer may not know it exists: it blocked them.
  function publicUser(u, viewer) {
    if (!u || (viewer && viewer.id !== u.id && blocked(u.id, viewer.id))) return null;
    const me = !!viewer && viewer.id === u.id;
    return {
      id: u.id,
      name: u.name,
      bio: prof(u.id).bio || '',
      avatar: prof(u.id).avatar || null,
      // The portrait a profile with no picture of its own shows (setProfile), a god's id.
      ...(!prof(u.id).avatar && prof(u.id).portrait ? { portrait: prof(u.id).portrait } : {}),
      // The app's founder, shown with a badge and a golden name. Set on the user record by the
      // server (the first profile of a new server), never by a request, and never handed on.
      ...(u.founder ? { founder: true } : {}),
      // An administrator the founder appointed: the same golden name, without the founder's seal.
      ...(u.staff ? { staff: true } : {}),
      private: isPrivate(u.id),
      followers: followersOf(u.id).filter(id => !blockedEither(id, u.id)).length,
      following: followsOf(u.id).filter(userById).length,
      posts: postCount(u.id),
      isFollowing: !!viewer && follows(viewer.id, u.id),
      requested: !!viewer && requested(viewer.id, u.id),
      followsMe: !!viewer && follows(u.id, viewer.id),
      blockedByMe: !!viewer && blocked(viewer.id, u.id),
      mutedByMe: !!viewer && viewer.id !== u.id && muted(viewer.id, u.id),
      canSeePosts: !!viewer && canSee(viewer.id, u.id),
      me,
      ...(me ? { pushSocial: prof(u.id).pushSocial !== false } : {}),
    };
  }

  // A post as a client sees it: the author resolved, likes counted, and only the comments of
  // people the viewer is not in a block with.
  function view(p, viewer) {
    const author = authorOf(p.uid);
    if (!author || !canSee(viewer.id, p.uid)) return null;
    const comments = (p.comments || [])
      .filter(c => !blockedEither(viewer.id, c.uid))
      .map(c => ({ id: c.id, ts: c.ts, text: c.text, author: authorOf(c.uid), mine: c.uid === viewer.id }))
      .filter(c => c.author);
    const likes = (p.likes || []).filter(userById);
    const kindOf = uid => (p.reacts && REACTIONS.includes(p.reacts[uid]) ? p.reacts[uid] : 'heart');
    const reactions = {};
    for (const uid of likes) { const k = kindOf(uid); reactions[k] = (reactions[k] || 0) + 1; }
    const liked = likes.includes(viewer.id);
    return {
      id: p.id, ts: p.ts, text: p.text || '', workout: p.workout || null, photos: p.photos || [], author,
      ...(p.uid === viewer.id && p.wid ? { wid: p.wid } : {}),
      ...(p.song ? { song: p.song.src ? { ...p.song } : { id: p.song.id, title: p.song.title || '' } } : {}),
      ...(p.video ? { video: { id: p.video.id, secs: p.video.secs || 0 } } : {}),
      likes: likes.length, liked, reaction: liked ? kindOf(viewer.id) : null, reactions, comments, mine: p.uid === viewer.id,
    };
  }

  // Newest first, `limit` of them, starting strictly before `before` (a post timestamp).
  function page(filter, viewer, { before, limit } = {}) {
    const n = int(limit || LIMITS.pageSize, 1, LIMITS.maxPage);
    const cut = Number(before) > 0 ? Number(before) : Infinity;
    const out = [];
    for (let i = doc.posts.length - 1; i >= 0 && out.length < n; i--) {
      const p = doc.posts[i];
      if (p.ts >= cut || !filter(p)) continue;
      const v = view(p, viewer);
      if (v) out.push(v);
    }
    return { posts: out, next: out.length === n ? out[out.length - 1].ts : null };
  }

  // A post the viewer may act on, or a 404 that does not say whether it exists.
  const findPost = (viewer, id) => {
    const p = typeof id === 'string' ? doc.posts.find(x => x.id === id) : null;
    if (!p || !authorOf(p.uid) || (viewer && !canSee(viewer.id, p.uid))) throw new SocialError(404, 'post not found', 'no-post');
    return p;
  };
  // A profile the viewer may know about. The one that blocked them reads as not there at all.
  const findUser = (viewer, id) => {
    const u = userById(id);
    if (!u || (u.id !== viewer.id && blocked(u.id, viewer.id))) throw new SocialError(404, 'profile not found', 'no-profile');
    return u;
  };

  /* ---------- notifications ---------- */

  function notify(to, kind, from, extra = {}) {
    if (!to || to === from || !userById(to) || blockedEither(to, from)) return;
    const list = doc.notes[to] || (doc.notes[to] = []);
    // A like that comes back after an unlike, or a second follow, is the same news: refreshed,
    // not repeated.
    const same = list.findIndex(n => n.kind === kind && n.from === from && (n.postId || null) === (extra.postId || null) && (kind === 'like' || kind === 'follow' || kind === 'request'));
    const note = { id: rid(6), kind, from, ts: now(), read: false, ...extra };
    if (same >= 0) list.splice(same, 1);
    list.push(note);
    if (list.length > LIMITS.notesPerUser) list.splice(0, list.length - LIMITS.notesPerUser);
    // Push is best-effort and never holds up the action that caused it.
    if (prof(to).pushSocial !== false) {
      try { onNotify(to, { kind, fromName: authorOf(from)?.name || '', text: extra.text || '' }); } catch { /* push is optional */ }
    }
  }
  const unnotify = (to, kind, from, postId) => {
    const list = doc.notes[to];
    if (!list) return;
    doc.notes[to] = list.filter(n => !(n.kind === kind && n.from === from && (n.postId || null) === (postId || null) && !n.read));
  };

  /* ---------- photos ---------- */

  const photoPath = (id, type) => path.join(photoDir, `${id}.${type}`);
  function dropPhotos(ids) {
    for (const id of ids || []) {
      const meta = doc.photos[id];
      if (!meta) continue;
      if (io) io.deletePhoto(id, meta.type);
      else try { fs.unlinkSync(photoPath(id, meta.type)); } catch { /* already gone */ }
      delete doc.photos[id];
    }
  }
  function sweepOrphans() {
    const cutoff = now() - LIMITS.photoOrphanMs;
    const stale = Object.keys(doc.photos).filter(id => !doc.photos[id].postId && !doc.photos[id].avatar && doc.photos[id].ts < cutoff);
    if (stale.length) { dropPhotos(stale); save(); }
    return stale.length;
  }

  function attachable(viewer, list) {
    if (list == null) return [];
    if (!Array.isArray(list)) throw new SocialError(400, 'photos must be a list', 'bad-photos');
    const ids = [...new Set(list.filter(x => typeof x === 'string'))];
    if (ids.length > LIMITS.photosPerPost) throw new SocialError(400, `at most ${LIMITS.photosPerPost} photos per post`, 'too-many-photos');
    for (const id of ids) {
      const meta = doc.photos[id];
      if (!meta || meta.uid !== viewer.id || meta.postId || meta.avatar || SONG_TYPES[meta.type] || VIDEO_TYPES[meta.type]) throw new SocialError(400, 'unknown photo', 'bad-photos');
    }
    return ids;
  }

  // A song for post `p` from `body.song`: { id, title } of a clip `viewer` uploaded and has not
  // posted (or this post's own), null to take it off, undefined to leave it as it is.
  function songFor(viewer, value, p = null) {
    if (value === undefined) return p?.song;
    if (value === null || value === false) return null;
    // A track of the free music catalogue the app browses (Audius): only which one, its words and
    // cover, and where its 30 seconds start; the phone plays it from the catalogue.
    // A song of Apple's catalogue (api/music.js): which track, its words, cover and the address of
    // its 30-second preview, played by the phone from Apple.
    if (value?.src === 'apple') {
      const song = cleanAppleSong(value, (v, n) => str(v, Math.min(n, LIMITS.songTitle)));
      if (!song) throw new SocialError(400, 'unknown song', 'bad-song');
      return song;
    }
    // A song of Deezer's catalogue: which track, its words and cover; the address of its preview
    // expires, so the phone asks the server for a fresh one when it plays (api/music.js).
    if (value?.src === 'deezer') {
      const song = cleanDeezerSong(value, (v, n) => str(v, Math.min(n, LIMITS.songTitle)));
      if (!song) throw new SocialError(400, 'unknown song', 'bad-song');
      return song;
    }
    if (value?.src === 'audius') {
      const id = typeof value.id === 'string' && /^[A-Za-z0-9]{1,32}$/.test(value.id) ? value.id : null;
      if (!id) throw new SocialError(400, 'unknown song', 'bad-song');
      const art = typeof value.art === 'string' && /^https:\/\/[^\s"<>]{1,290}$/.test(value.art) ? value.art : null;
      return { src: 'audius', id, title: str(value.title, LIMITS.songTitle), artist: str(value.artist, 60), ...(art ? { art } : {}), start: int(value.start, 0, 3600) };
    }
    const id = typeof value?.id === 'string' && ID_RE.test(value.id) ? value.id : null;
    const meta = id ? doc.photos[id] : null;
    if (!meta || !SONG_TYPES[meta.type] || meta.uid !== viewer.id || (meta.postId && meta.postId !== p?.id)) throw new SocialError(400, 'unknown song', 'bad-song');
    return { id, title: str(value.title, LIMITS.songTitle) };
  }

  // A short video for post `p` from `body.video`: { id, secs } of a clip `viewer` uploaded and has
  // not posted (or this post's own), null to take it off, undefined to leave it as it is.
  function videoFor(viewer, value, p = null) {
    if (value === undefined) return p?.video;
    if (value === null || value === false) return null;
    const id = typeof value?.id === 'string' && ID_RE.test(value.id) ? value.id : null;
    const meta = id ? doc.photos[id] : null;
    if (!meta || !VIDEO_TYPES[meta.type] || meta.uid !== viewer.id || (meta.postId && meta.postId !== p?.id)) throw new SocialError(400, 'unknown video', 'bad-video');
    return { id, secs: int(value.secs, 1, LIMITS.videoSeconds) };
  }

  return {
    file,
    photoDir,

    search(viewer, q) {
      const needle = str(q, 40).toLowerCase();
      const all = users().filter(u => !u.disabled && u.id !== viewer.id && !blocked(u.id, viewer.id) && !blocked(viewer.id, u.id));
      const hits = needle ? all.filter(u => String(u.name || '').toLowerCase().includes(needle)) : all;
      // With no query, the people most followed come first: a useful "who is here" list.
      const ranked = hits.map(u => publicUser(u, viewer)).filter(Boolean)
        .sort((a, b) => (needle ? 0 : b.followers - a.followers) || a.name.localeCompare(b.name));
      return ranked.slice(0, LIMITS.searchResults);
    },

    // People to follow: everyone the viewer does not follow yet (nor has asked to), not in a
    // block with them. The founder comes first, so the very first suggestion of a new profile is
    // the person who made the app; then the people followed by those the viewer follows, then the
    // most followed.
    suggested(viewer) {
      const mine = new Set(followsOf(viewer.id));
      const friendsOf = uid => followersOf(uid).filter(id => mine.has(id)).length;
      const all = users().filter(u => !u.disabled && u.id !== viewer.id && !mine.has(u.id)
        && !requested(viewer.id, u.id) && !blocked(u.id, viewer.id) && !blocked(viewer.id, u.id));
      return all.map(u => ({ u, pub: publicUser(u, viewer), mutual: friendsOf(u.id) }))
        .filter(x => x.pub)
        .sort((a, b) => (b.pub.founder ? 1 : 0) - (a.pub.founder ? 1 : 0) || b.mutual - a.mutual
          || b.pub.followers - a.pub.followers || a.pub.name.localeCompare(b.pub.name))
        .slice(0, LIMITS.searchResults)
        .map(x => ({ ...x.pub, ...(x.mutual ? { mutual: x.mutual } : {}) }));
    },

    profile(viewer, id, opts) {
      const u = findUser(viewer, typeof id === 'string' && id ? id : viewer.id);
      const user = publicUser(u, viewer);
      return { user, ...(user.canSeePosts ? page(p => p.uid === u.id, viewer, opts) : { posts: [], next: null }) };
    },

    // Bio, private switch and whether likes, comments and follows send a push.
    setProfile(viewer, body = {}) {
      const cur = { ...prof(viewer.id) };
      if (body.bio !== undefined) cur.bio = str(body.bio, LIMITS.bio);
      if (body.pushSocial !== undefined) cur.pushSocial = body.pushSocial !== false;
      // The profile picture: a photo this profile uploaded and has not posted, or null to remove
      // it. The picture it replaces is deleted.
      if (body.avatar !== undefined && (body.avatar || null) !== (cur.avatar || null)) {
        const id = body.avatar || null;
        // Or one of the app's portraits of the gods, named rather than uploaded ('god:apollo').
        const god = typeof id === 'string' && id.startsWith('god:');
        if (god && !GOD_AVATARS.includes(id.slice(4))) throw new SocialError(400, 'unknown portrait', 'bad-photos');
        if (id !== null && !god) {
          const meta = typeof id === 'string' && ID_RE.test(id) ? doc.photos[id] : null;
          if (!meta || meta.uid !== viewer.id || meta.postId || meta.avatar || SONG_TYPES[meta.type] || VIDEO_TYPES[meta.type]) throw new SocialError(400, 'unknown photo', 'bad-photos');
          meta.avatar = true;
        }
        if (cur.avatar && !String(cur.avatar).startsWith('god:')) dropPhotos([cur.avatar]);
        if (id) cur.avatar = id; else delete cur.avatar;
      }
      // The portrait shown while there is no picture: the app picks one of the gods for the
      // profile (from the sex its owner gave, if any) and sends its id; null clears it.
      if (body.portrait !== undefined) {
        const id = body.portrait || null;
        if (id !== null && !(typeof id === 'string' && GOD_AVATARS.includes(id))) throw new SocialError(400, 'unknown portrait', 'bad-photos');
        if (id) cur.portrait = id; else delete cur.portrait;
      }
      if (body.private !== undefined) {
        const was = cur.private === true;
        cur.private = body.private === true;
        // Going public lets everyone in who was waiting, the way it reads to them.
        if (was && !cur.private) {
          for (const from of doc.requests[viewer.id] || []) {
            if (!userById(from)) continue;
            doc.follows[from] = [...new Set([...followsOf(from), viewer.id])];
            notify(from, 'accepted', viewer.id);
          }
          delete doc.requests[viewer.id];
        }
      }
      doc.profiles[viewer.id] = cur;
      save();
      return publicUser(viewer, viewer);
    },
    setBio(viewer, bio) { return this.setProfile(viewer, { bio }); },

    follow(viewer, id, on = true) {
      if (id === viewer.id) throw new SocialError(400, 'you cannot follow yourself', 'self');
      const u = findUser(viewer, id);
      if (on && blocked(viewer.id, u.id)) throw new SocialError(409, 'unblock this profile first', 'blocked');
      const list = new Set(followsOf(viewer.id));
      if (on) {
        if (!list.has(u.id)) {
          if (isPrivate(u.id)) {
            if (!requested(viewer.id, u.id)) {
              doc.requests[u.id] = [...(doc.requests[u.id] || []), viewer.id];
              notify(u.id, 'request', viewer.id);
            }
          } else {
            list.add(u.id);
            notify(u.id, 'follow', viewer.id);
          }
        }
      } else {
        list.delete(u.id);
        if (doc.requests[u.id]) {
          doc.requests[u.id] = doc.requests[u.id].filter(x => x !== viewer.id);
          if (!doc.requests[u.id].length) delete doc.requests[u.id];
        }
        unnotify(u.id, 'request', viewer.id);
      }
      if (list.size) doc.follows[viewer.id] = [...list]; else delete doc.follows[viewer.id];
      save();
      return publicUser(u, viewer);
    },

    // Remove someone from your followers (a private profile's way of taking access back).
    removeFollower(viewer, id) {
      const u = userById(id);
      if (!u) throw new SocialError(404, 'profile not found', 'no-profile');
      if (doc.follows[u.id]) {
        doc.follows[u.id] = doc.follows[u.id].filter(x => x !== viewer.id);
        if (!doc.follows[u.id].length) delete doc.follows[u.id];
      }
      save();
      return publicUser(u, viewer);
    },

    requests(viewer) {
      return (doc.requests[viewer.id] || []).map(userById).filter(Boolean).map(u => publicUser(u, viewer)).filter(Boolean);
    },

    answerRequest(viewer, id, accept) {
      const pending = doc.requests[viewer.id] || [];
      if (!pending.includes(id)) throw new SocialError(404, 'no such request', 'no-request');
      doc.requests[viewer.id] = pending.filter(x => x !== id);
      if (!doc.requests[viewer.id].length) delete doc.requests[viewer.id];
      unnotify(viewer.id, 'request', id);
      if (accept && userById(id)) {
        doc.follows[id] = [...new Set([...followsOf(id), viewer.id])];
        notify(id, 'accepted', viewer.id);
      }
      save();
      return this.requests(viewer);
    },

    block(viewer, id, on = true) {
      if (id === viewer.id) throw new SocialError(400, 'you cannot block yourself', 'self');
      const u = userById(id);
      if (!u) throw new SocialError(404, 'profile not found', 'no-profile');
      const list = new Set(doc.blocks[viewer.id] || []);
      if (on) {
        list.add(u.id);
        // Nothing stays connected: follows and requests both ways, and what they sent you.
        for (const [a, b] of [[viewer.id, u.id], [u.id, viewer.id]]) {
          if (doc.follows[a]) { doc.follows[a] = doc.follows[a].filter(x => x !== b); if (!doc.follows[a].length) delete doc.follows[a]; }
          if (doc.requests[b]) { doc.requests[b] = doc.requests[b].filter(x => x !== a); if (!doc.requests[b].length) delete doc.requests[b]; }
          if (doc.notes[a]) doc.notes[a] = doc.notes[a].filter(n => n.from !== b);
        }
      } else {
        list.delete(u.id);
      }
      if (list.size) doc.blocks[viewer.id] = [...list]; else delete doc.blocks[viewer.id];
      save();
      return publicUser(u, viewer);
    },

    blockedList(viewer) {
      return (doc.blocks[viewer.id] || []).map(userById).filter(Boolean).map(u => ({ id: u.id, name: u.name }));
    },

    connections(viewer, id, kind) {
      const u = findUser(viewer, typeof id === 'string' && id ? id : viewer.id);
      // A private profile's lists are as private as its posts.
      if (!canSee(viewer.id, u.id)) throw new SocialError(403, 'this profile is private', 'private');
      const ids = kind === 'following' ? followsOf(u.id) : followersOf(u.id);
      return ids.map(userById).filter(Boolean).map(x => publicUser(x, viewer)).filter(Boolean);
    },

    feed(viewer, opts) {
      const mine = new Set([viewer.id, ...followsOf(viewer.id)]);
      return page(p => mine.has(p.uid) && !muted(viewer.id, p.uid), viewer, opts);
    },

    discover(viewer, opts) {
      return page(p => !muted(viewer.id, p.uid), viewer, opts);
    },

    /** Mutes (or, with on = false, unmutes) profile `id` for `viewer`; answers the profile. */
    mute(viewer, id, on = true) {
      if (id === viewer.id) throw new SocialError(400, 'you cannot mute yourself', 'self');
      const u = userById(id);
      if (!u || blocked(u.id, viewer.id)) throw new SocialError(404, 'profile not found', 'no-profile');
      if (!doc.mutes) doc.mutes = {};
      const list = new Set(doc.mutes[viewer.id] || []);
      if (on) list.add(u.id); else list.delete(u.id);
      if (list.size) doc.mutes[viewer.id] = [...list]; else delete doc.mutes[viewer.id];
      save();
      return publicUser(u, viewer);
    },

    mutedList(viewer) {
      return (doc.mutes?.[viewer.id] || []).map(userById).filter(Boolean).map(u => ({ id: u.id, name: u.name }));
    },

    post(viewer, id) {
      return view(findPost(viewer, id), viewer);
    },

    createPost(viewer, body) {
      // `wid`: the logged workout the post is made from (the app posts every finished workout,
      // and retries while offline). A second post of the same workout returns the first one, so a
      // retry whose answer was lost, or a second device posting the same queue, never doubles it.
      const wid = widOf(body?.wid);
      if (wid) {
        const had = doc.posts.find(x => x.uid === viewer.id && x.wid === wid);
        if (had) return view(had, viewer);
      }
      const text = str(body?.text, LIMITS.postText);
      const workout = cleanWorkout(body?.workout);
      const photos = attachable(viewer, body?.photos);
      const song = songFor(viewer, body?.song) || null;
      const video = videoFor(viewer, body?.video) || null;
      if (video && photos.length) throw new SocialError(400, 'a post has photos or a video, not both', 'bad-video');
      if (!text && !workout && !photos.length && !video) throw new SocialError(400, 'a post needs text, a workout, a photo or a video', 'empty');
      budget(viewer.id, 'post', LIMITS.postsPerHour);
      // Strictly increasing timestamps: the feed pages by timestamp, and two posts in the same
      // millisecond would otherwise let one fall between two pages.
      const last = doc.posts.length ? doc.posts[doc.posts.length - 1].ts : 0;
      const p = {
        id: rid(9), uid: viewer.id, ts: Math.max(now(), last + 1), text,
        ...(wid ? { wid } : {}), ...(workout ? { workout } : {}), ...(photos.length ? { photos } : {}), ...(song ? { song } : {}), ...(video ? { video } : {}), likes: [], comments: [],
      };
      for (const id of photos) doc.photos[id].postId = p.id;
      if (song && !song.src) doc.photos[song.id].postId = p.id;
      if (video) doc.photos[video.id].postId = p.id;
      doc.posts.push(p);
      if (doc.posts.length > LIMITS.maxPosts) {
        const gone = doc.posts.splice(0, doc.posts.length - LIMITS.maxPosts);
        dropPhotos(gone.flatMap(x => [...(x.photos || []), ...(x.song && !x.song.src ? [x.song.id] : []), ...(x.video ? [x.video.id] : [])]));
      }
      save();
      return view(p, viewer);
    },

    // The author changes a post: its text, its photos (kept, removed or added; a removed photo is
    // deleted), and the workout summary (a renamed workout). What is not sent stays as it was.
    // `wid` links a post made before every post was a published workout (one written by hand,
    // with a copy of a workout's card) to that logged workout, once: a post already linked keeps
    // its workout, and a workout already published elsewhere is refused, so a workout is never
    // the source of two posts.
    editPost(viewer, body) {
      const p = findPost(viewer, str(body?.id, 40));
      if (p.uid !== viewer.id) throw new SocialError(403, 'only the author can change a post', 'forbidden');
      const link = body?.wid !== undefined ? widOf(body.wid) : null;
      if (body?.wid !== undefined && !link) throw new SocialError(400, 'bad workout id', 'bad-wid');
      if (link && p.wid && p.wid !== link) throw new SocialError(409, 'this post already belongs to another workout', 'linked');
      if (link && doc.posts.some(x => x !== p && x.uid === viewer.id && x.wid === link)) throw new SocialError(409, 'this workout is already published', 'published');
      const text = body?.text !== undefined ? str(body.text, LIMITS.postText) : (p.text || '');
      const workout = body?.workout !== undefined ? cleanWorkout(body.workout) : (p.workout || null);
      let photos = p.photos || [];
      let fresh = [];
      if (body?.photos !== undefined) {
        if (!Array.isArray(body.photos)) throw new SocialError(400, 'photos must be a list', 'bad-photos');
        const list = [...new Set(body.photos.filter(x => typeof x === 'string'))];
        if (list.length > LIMITS.photosPerPost) throw new SocialError(400, `at most ${LIMITS.photosPerPost} photos per post`, 'too-many-photos');
        fresh = attachable(viewer, list.filter(id => !photos.includes(id)));
        photos = list;
      }
      const video = videoFor(viewer, body?.video, p) || null;
      if (video && photos.length) throw new SocialError(400, 'a post has photos or a video, not both', 'bad-video');
      if (!text && !workout && !photos.length && !video) throw new SocialError(400, 'a post needs text, a workout, a photo or a video', 'empty');
      const song = songFor(viewer, body?.song, p) || null;
      const gone = (p.photos || []).filter(id => !photos.includes(id));
      if (p.song && !p.song.src && p.song.id !== song?.id) gone.push(p.song.id);
      if (p.video && p.video.id !== video?.id) gone.push(p.video.id);
      for (const id of fresh) doc.photos[id].postId = p.id;
      if (song && !song.src) doc.photos[song.id].postId = p.id;
      if (video) { doc.photos[video.id].postId = p.id; p.video = video; } else delete p.video;
      if (song) p.song = song; else delete p.song;
      p.text = text;
      if (link) p.wid = link;
      if (workout) p.workout = workout; else delete p.workout;
      if (photos.length) p.photos = photos; else delete p.photos;
      dropPhotos(gone);
      save();
      return view(p, viewer);
    },

    deletePost(viewer, id, { asAdmin = false } = {}) {
      const p = findPost(asAdmin ? null : viewer, id);
      if (p.uid !== viewer.id && !asAdmin) throw new SocialError(403, 'only the author can delete a post', 'forbidden');
      doc.posts = doc.posts.filter(x => x !== p);
      dropPhotos([...(p.photos || []), ...(p.song && !p.song.src ? [p.song.id] : []), ...(p.video ? [p.video.id] : [])]);
      for (const uid of Object.keys(doc.notes)) doc.notes[uid] = doc.notes[uid].filter(n => n.postId !== p.id);
      save();
      return { ok: true };
    },

    // `kind`: one of REACTIONS; a heart by default. A second reaction replaces the first and
    // sends no second notification.
    like(viewer, id, on = true, kind = 'heart') {
      const p = findPost(viewer, id);
      const react = REACTIONS.includes(kind) ? kind : 'heart';
      const set = new Set(p.likes || []);
      if (on && !set.has(viewer.id)) { set.add(viewer.id); notify(p.uid, 'like', viewer.id, { postId: p.id }); }
      if (!on && set.has(viewer.id)) { set.delete(viewer.id); unnotify(p.uid, 'like', viewer.id, p.id); }
      p.likes = [...set];
      const reacts = { ...(p.reacts || {}) };
      if (on && react !== 'heart') reacts[viewer.id] = react; else delete reacts[viewer.id];
      if (Object.keys(reacts).length) p.reacts = reacts; else delete p.reacts;
      save();
      return view(p, viewer);
    },

    comment(viewer, id, text) {
      const p = findPost(viewer, id);
      const body = str(text, LIMITS.commentText);
      if (!body) throw new SocialError(400, 'a comment needs text', 'empty');
      if ((p.comments || []).length >= LIMITS.commentsPerPost) throw new SocialError(409, 'this post has too many comments', 'full');
      budget(viewer.id, 'comment', LIMITS.commentsPerHour);
      p.comments = [...(p.comments || []), { id: rid(6), uid: viewer.id, ts: now(), text: body }];
      notify(p.uid, 'comment', viewer.id, { postId: p.id, text: body.slice(0, 120) });
      save();
      return view(p, viewer);
    },

    deleteComment(viewer, postId, commentId) {
      const p = findPost(viewer, postId);
      const c = (p.comments || []).find(x => x.id === commentId);
      if (!c) throw new SocialError(404, 'comment not found', 'no-comment');
      // The commenter, or the author of the post it is under.
      if (c.uid !== viewer.id && p.uid !== viewer.id) throw new SocialError(403, 'not your comment', 'forbidden');
      p.comments = p.comments.filter(x => x !== c);
      save();
      return view(p, viewer);
    },

    notifications(viewer) {
      const list = (doc.notes[viewer.id] || []).slice().reverse()
        .map(n => ({ id: n.id, kind: n.kind, ts: n.ts, read: !!n.read, postId: n.postId || null, text: n.text || '', from: authorOf(n.from) }))
        .filter(n => n.from && !blockedEither(viewer.id, n.from.id));
      return { items: list, unread: list.filter(n => !n.read).length, requests: (doc.requests[viewer.id] || []).filter(userById).length };
    },

    markRead(viewer) {
      for (const n of doc.notes[viewer.id] || []) n.read = true;
      save();
      return this.notifications(viewer);
    },

    // A photo before it is posted: decoded, checked, stripped of metadata, stored.
    uploadPhoto(viewer, data) {
      const b64 = typeof data === 'string' ? data.replace(/^data:image\/[a-z]+;base64,/, '') : '';
      if (!b64 || !/^[A-Za-z0-9+/=\s]+$/.test(b64)) throw new SocialError(400, 'send the photo as base64', 'bad-photo');
      let buf = Buffer.from(b64, 'base64');
      if (buf.length > LIMITS.photoBytes) throw new SocialError(413, 'photo too large', 'photo-too-large');
      const type = photoType(buf);
      if (!type) throw new SocialError(415, 'only JPEG and PNG photos are accepted', 'photo-type');
      buf = type === 'jpg' ? stripJpeg(buf) : stripPng(buf);
      if (!buf) throw new SocialError(400, 'that file is not a readable image', 'bad-photo');
      const mine = Object.values(doc.photos).filter(m => m.uid === viewer.id).length;
      if (mine >= LIMITS.photosPerUser) throw new SocialError(409, 'photo storage for this profile is full', 'photos-full');
      budget(viewer.id, 'photo', LIMITS.photosPerHour);
      const id = rid(12);
      if (io) io.writePhoto(id, type, buf);
      else {
        fs.mkdirSync(photoDir, { recursive: true, mode: 0o700 });
        write(photoPath(id, type), buf);
      }
      doc.photos[id] = { uid: viewer.id, ts: now(), type, size: buf.length, postId: null };
      save();
      return { id };
    },

    // A song clip before it is posted: a WAV or MP3 the app cut and encoded, checked and stored with
    // the photos (same storage, same clean-up of what is never posted).
    uploadSong(viewer, data) {
      const b64 = typeof data === 'string' ? data.replace(/^data:audio\/[a-z0-9.+-]+;base64,/, '') : '';
      if (!b64 || !/^[A-Za-z0-9+/=\s]+$/.test(b64)) throw new SocialError(400, 'send the song as base64', 'bad-song');
      const buf = Buffer.from(b64, 'base64');
      if (buf.length > LIMITS.songBytes) throw new SocialError(413, 'song too large', 'song-too-large');
      const kind = isWav(buf) ? 'wav' : isMp3(buf) ? 'mp3' : null;
      if (!kind) throw new SocialError(415, 'only WAV or MP3 clips are accepted', 'song-type');
      const mine = Object.values(doc.photos).filter(m => m.uid === viewer.id).length;
      if (mine >= LIMITS.photosPerUser) throw new SocialError(409, 'photo storage for this profile is full', 'photos-full');
      budget(viewer.id, 'photo', LIMITS.photosPerHour);
      const id = rid(12);
      if (io) io.writePhoto(id, kind, buf);
      else {
        fs.mkdirSync(photoDir, { recursive: true, mode: 0o700 });
        write(photoPath(id, kind), buf);
      }
      doc.photos[id] = { uid: viewer.id, ts: now(), type: kind, size: buf.length, postId: null };
      save();
      return { id };
    },

    // A short video before it is posted: an MP4 or WebM the app trimmed and shrank, checked and
    // stored with the photos (same storage, same clean-up of what is never posted).
    uploadVideo(viewer, data) {
      const b64 = typeof data === 'string' ? data.replace(/^data:video\/[a-z0-9.+-]+(?:;[a-z0-9=.,+-]+)*;base64,/i, '') : '';
      if (!b64 || !/^[A-Za-z0-9+/=\s]+$/.test(b64)) throw new SocialError(400, 'send the video as base64', 'bad-video');
      const buf = Buffer.from(b64, 'base64');
      if (buf.length > LIMITS.videoBytes) throw new SocialError(413, 'video too large', 'video-too-large');
      const kind = isMp4(buf) ? 'mp4' : isWebm(buf) ? 'webm' : null;
      if (!kind) throw new SocialError(415, 'only MP4 or WebM videos are accepted', 'video-type');
      const mine = Object.values(doc.photos).filter(m => m.uid === viewer.id).length;
      if (mine >= LIMITS.photosPerUser) throw new SocialError(409, 'photo storage for this profile is full', 'photos-full');
      budget(viewer.id, 'photo', LIMITS.photosPerHour);
      const id = rid(12);
      if (io) io.writePhoto(id, kind, buf);
      else {
        fs.mkdirSync(photoDir, { recursive: true, mode: 0o700 });
        write(photoPath(id, kind), buf);
      }
      doc.photos[id] = { uid: viewer.id, ts: now(), type: kind, size: buf.length, postId: null };
      save();
      return { id };
    },

    // Where a photo's bytes are, if `viewer` may see it: its owner, anyone who can see its post,
    // or, for a profile picture, anyone the profile has not blocked (it shows in search too).
    photo(viewer, id) {
      const meta = typeof id === 'string' && ID_RE.test(id) ? doc.photos[id] : null;
      if (!meta) throw new SocialError(404, 'photo not found', 'no-photo');
      if (meta.uid !== viewer.id && meta.avatar) {
        if (blocked(meta.uid, viewer.id) || !userById(meta.uid)) throw new SocialError(404, 'photo not found', 'no-photo');
      } else if (meta.uid !== viewer.id) {
        const p = meta.postId ? doc.posts.find(x => x.id === meta.postId) : null;
        if (!p || !canSee(viewer.id, p.uid)) throw new SocialError(404, 'photo not found', 'no-photo');
      }
      return { file: photoPath(id, meta.type), name: `${id}.${meta.type}`, type: meta.type === 'png' ? 'image/png' : SONG_TYPES[meta.type] || VIDEO_TYPES[meta.type] || 'image/jpeg', size: meta.size };
    },

    sweepOrphans,

    // For messages (chat.js): the other profile as `viewer` may write to it, or an error. A block
    // either way stops it, and the one who blocked reads as not there at all.
    messageable(viewer, id) {
      const u = findUser(viewer, id);
      if (u.id === viewer.id) throw new SocialError(400, 'that is you', 'chat-self');
      if (blocked(viewer.id, u.id)) throw new SocialError(403, 'you blocked this profile', 'blocked');
      return authorOf(u.id);
    },
    // The profiles of `ids` as `viewer` sees them in a list of conversations: { id: card }, with
    // those that are gone, or blocked either way, left out.
    cards(viewer, ids) {
      const out = {};
      for (const id of ids) {
        const card = authorOf(id);
        if (card && !blockedEither(viewer.id, id)) out[id] = card;
      }
      return out;
    },

    // An account deleted from the instance (admin dashboard): nothing of it stays behind.
    removeUser(uid) {
      delete doc.follows[uid];
      for (const k of Object.keys(doc.follows)) {
        doc.follows[k] = doc.follows[k].filter(x => x !== uid);
        if (!doc.follows[k].length) delete doc.follows[k];
      }
      if (!doc.mutes) doc.mutes = {};
      for (const map of [doc.requests, doc.blocks, doc.mutes]) {
        delete map[uid];
        for (const k of Object.keys(map)) { map[k] = map[k].filter(x => x !== uid); if (!map[k].length) delete map[k]; }
      }
      delete doc.notes[uid];
      for (const k of Object.keys(doc.notes)) doc.notes[k] = doc.notes[k].filter(n => n.from !== uid);
      delete doc.profiles[uid];
      const theirs = doc.posts.filter(p => p.uid === uid);
      doc.posts = doc.posts.filter(p => p.uid !== uid);
      dropPhotos([...theirs.flatMap(p => p.photos || []), ...Object.keys(doc.photos).filter(id => doc.photos[id].uid === uid)]);
      for (const p of doc.posts) {
        p.likes = (p.likes || []).filter(x => x !== uid);
        if (p.reacts && uid in p.reacts) { const r = { ...p.reacts }; delete r[uid]; if (Object.keys(r).length) p.reacts = r; else delete p.reacts; }
        p.comments = (p.comments || []).filter(c => c.uid !== uid);
      }
      save();
    },

    // For tests: the document as stored.
    _doc: () => doc,
  };
}
