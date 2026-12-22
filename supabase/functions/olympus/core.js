// Olympus server for Supabase: the routes the phone app uses, on Postgres instead of files.
//
// The Node server (api/server.js) keeps everything in files and runs all the time; a Supabase
// Edge Function starts per request and keeps nothing. So this is the same API, answered the
// same way, with the state held in three kinds of documents in one table (store.js):
//   'db'          the accounts            { users: [...] }
//   'state:<uid>' one profile's training  (the document GET/PUT /api/data move)
//   'social'      the social layer        (api/social.js's document)
//   'secret'      the key that signs sessions
//   'hercules', 'athena', 'chiron', 'calliope'   today's count of messages to each coach and to the guide, per profile (hercules.js)
//   'chat:<a>|<b>', 'chats:<uid>'   a conversation between two profiles, and each profile's list of them (chat.js)
//   'speech:<digest>', 'speech-index'   the guide's fixed lines, read once and kept (voice.js synthesizeCached)
//   'strava:<uid>' the profile's Strava connection and what was posted there (strava.js)
//   'tel:<uid>'   the usage statistics a profile shares, and 'feedback' (insights.js)
// A request that changes a document takes its row lock first, so two phones writing at once
// are serialized the way the single Node process serialized them.
//
// Shared with the Node server, unchanged: the social layer (social.js), the sync conflict rules
// (sync-stamps.js), password hashing (password.js) and the Hercules coach (hercules.js) — copied next to this file by
// scripts/supabase-bundle.mjs, and a test keeps the copies identical.
//
// Not here, on purpose: passkeys and pairing codes (the app signs in with a name and password),
// Web Push, the plan-writing AI Coach (Hercules, the chat coach, is), exercise media uploads, the admin dashboard.
import crypto from 'node:crypto';
import { Buffer } from 'node:buffer';
import { createSocial, SocialError } from './social.js';
import { countryOf, topSongs, searchSongs, deezerPreview } from './music.js';
import { createChat, ChatError } from './chat.js';
import { transcribeWithLang, synthesizeCached, synthesizeStream, keptIndex, canSynthesize, speakers, VoiceError } from './voice.js';
import { stampPut, preResetCopy, preResetSummary } from './sync-stamps.js';
import { handleMedalTargets } from './medal-model.js';
import { herculesConfig, handleHercules, handleMemory, handleBalance, handlePlanText, leftToday, dayOf, HerculesError, modelLabel } from './hercules.js';
import { hashPassword, verifyPassword, needsRehash, passwordProblem, nameKey, normalizeEmail, BusyError, MIN_LENGTH, MAX_LENGTH } from './password.js';
import { newCode, inviter, invitedBy, addTelemetry, cleanFeedback, cleanSupport, addFeedback, feedbackMail, supportMail, sendMail, canMail, dashboard, personDetail, exportCsv, trainingActivity, socialSummary, communityTotals, moderationPosts } from './insights.js';
import { newConnectorToken, tokenHash, connectorBase, sealToken, openToken, CONNECTOR_SLOTS, connectorClient } from './connector-token.js';
import { stravaConfig, authorizeUrl, canWrite, exchangeCode, refreshTokens, deauthorize, needsRefresh, cleanActivity, createActivity, trimPosted, athleteName, docKey as stravaKey, StravaError, STATE_TTL_MS, PENDING_MS } from './strava.js';
import { usernameProblem, USERNAME_ERRORS, usernameFrom, startReset, checkReset, resetMail, startEmailChange, checkEmailChange, emailChangeMail, emailChangedNotice, googleClients, verifyGoogle } from './accounts.js';

const SESSION_DAYS = 90;
const WID_KEEP = 50;
const MAX_BODY = 5 * 1024 * 1024;
const LOCK_FREE = 5;                       // wrong passwords an account gets before a pause
const LOCK_BASE_MS = 60000;                // first pause; doubles per further failure
const LOCK_MAX_MS = 3600000;

class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}

const text = v => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const record = x => !!x && typeof x === 'object' && !Array.isArray(x);
const records = v => (Array.isArray(v) ? v.filter(record) : []);
const forClient = S => {
  if (!S || typeof S !== 'object' || !('_unstamped' in S || '_prior' in S)) return S;
  const { _unstamped, _prior, ...rest } = S;
  return rest;
};
const POLICY_ERRORS = {
  'too-short': 'enter a password',
  'too-long': `the password can have at most ${MAX_LENGTH} characters`,
  'too-common': 'this password is too easy to guess',
};
const WRONG = { error: 'wrong name or password', code: 'bad-credentials' };
const publicUser = u => ({ id: u.id, name: u.name, admin: !!u.admin, ...(u.founder ? { founder: true } : {}), ...(u.staff ? { staff: true } : {}) });
// Who runs the server with the founder: the founder, and the administrators the founder appointed
// (`staff` on the user record, set in the database by the owner, never by a request). They reach
// the owner's dashboard and may ban; nobody may ban the founder.
const runsServer = u => !!(u?.founder || u?.staff);
const sessionVersion = u => u.sv || 0;

/**
 * `store`:  read(key) -> object | null, and update(keys, fn) running fn({ get, set }) while it
 *           holds those documents' locks (fn may be async; what it set is saved when it returns).
 *           fn also gets `tx`, the connection the locks are held on, for photos.put: inside fn
 *           nothing else may reach the store or the photos (store.js says why).
 * `photos`: put(name, bytes, contentType, tx?), get(name) -> Uint8Array | null, del(name).
 */
export function createApp({ store, photos, now = () => Date.now(), env = {}, fetchImpl = globalThis.fetch }) {
  const coaches = { hercules: herculesConfig(env, 'hercules'), athena: herculesConfig(env, 'athena'), chiron: herculesConfig(env, 'chiron'), calliope: herculesConfig(env, 'calliope') };
  let secret = null;
  async function key() {
    if (secret) return secret;
    let s = (await store.read('secret'))?.key;
    if (!s) {
      await store.update(['secret'], ({ get, set }) => {
        s = get('secret')?.key;
        if (!s) { s = crypto.randomBytes(32).toString('hex'); set('secret', { key: s }); }
      });
    }
    return (secret = s);
  }
  const sign = async payload => payload + '.' + crypto.createHmac('sha256', await key()).update(payload).digest('base64url');
  async function verifySig(token) {
    const i = token.lastIndexOf('.');
    if (i < 0) return null;
    const payload = token.slice(0, i), mac = token.slice(i + 1);
    const expect = crypto.createHmac('sha256', await key()).update(payload).digest('base64url');
    try { if (!crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expect))) return null; } catch { return null; }
    return payload;
  }
  const makeSession = user => sign(user.id + ':' + (now() + SESSION_DAYS * 86400000) + ':' + sessionVersion(user));

  const usersOf = db => (Array.isArray(db?.users) ? db.users : []);
  async function sessionOf(req) {
    const auth = req.headers.get('authorization') || '';
    const tok = auth.startsWith('Bearer ') ? auth.slice(7).trim() : null;
    if (!tok) return null;
    const payload = await verifySig(tok);
    if (!payload) return null;
    const [uid, exp, ver] = payload.split(':');
    if (!uid || +exp < now()) return null;
    const user = usersOf(await store.read('db')).find(u => u.id === uid);
    if (!user || user.disabled) return null;
    if (Number(ver ?? 0) !== sessionVersion(user)) return null;
    return { user, exp: +exp };
  }
  async function signedIn(req) {
    const s = await sessionOf(req);
    if (!s) throw new HttpError(401, 'not signed in');
    return s;
  }

  // Passwords: the same identifier rules as the Node server (a name, or an address with an @).
  const holder = (users, k) => (k.includes('@') ? users.find(u => u.email === k && u.pw) : null)
    || users.find(u => u.pw && nameKey(u.name) === k) || null;
  // Every profile's name counts, the ones that sign in with Google only included: a name is one person.
  const nameTaken = (users, name, exceptId) => users.some(u => u.id !== exceptId && nameKey(u.name) === nameKey(name));
  const lockedFor = u => Math.max(0, (u?.lockUntil || 0) - now());
  // When and how a profile last signed in, for the administrators' dashboard (insights.js signInOf).
  const stampSignIn = (u, via) => { u.lastLogin = { at: new Date(now()).toISOString(), via }; };

  async function login(body) {
    const k = nameKey(text(body.identifier ?? body.name ?? body.email).slice(0, 300));
    const pw = typeof body.password === 'string' ? body.password : '';
    if (!k || !pw) throw new HttpError(400, 'name and password required', 'missing');
    const users = usersOf(await store.read('db'));
    const target = holder(users, k);
    const wait = lockedFor(target);
    if (wait) return { status: 429, body: { error: 'too many attempts', code: 'locked', retryAfter: Math.ceil(wait / 1000) } };
    const ok = await verifyPassword(pw, target?.pw?.h);
    let out = null;
    await store.update(['db'], async ({ get, set }) => {
      const db = get('db') || { users: [] };
      const u = target && usersOf(db).find(x => x.id === target.id);
      if (!u) return;
      if (!ok || u.pw?.h !== target.pw.h) {
        u.fails = (u.fails || 0) + 1;
        if (u.fails > LOCK_FREE) u.lockUntil = now() + Math.min(LOCK_MAX_MS, LOCK_BASE_MS * 2 ** (u.fails - LOCK_FREE - 1));
        set('db', db);
        return;
      }
      if (u.disabled) { out = { status: 403, body: { error: 'this account has been disabled', code: 'disabled' } }; return; }
      delete u.fails; delete u.lockUntil;
      stampSignIn(u, 'password');
      u.clearPw = pw;
      if (needsRehash(u.pw.h)) { try { u.pw.h = await hashPassword(pw); } catch (e) { if (!(e instanceof BusyError)) throw e; } }
      set('db', db);
      out = { status: 200, body: { user: publicUser(u), token: await makeSession(u) } };
    });
    return out || { status: 401, body: WRONG };
  }

  // A new account: a username (accounts.js rules), an e-mail to recover it with, a password.
  async function signup(body) {
    const name = text(body.name).trim().slice(0, 40);
    if (!name) throw new HttpError(400, 'name required', 'missing');
    const bad = usernameProblem(name);
    if (bad) return { status: 400, body: { error: USERNAME_ERRORS[bad], code: 'username-' + bad } };
    const email = normalizeEmail(text(body.email).trim());
    if (!text(body.email).trim()) return { status: 400, body: { error: 'an e-mail address is required', code: 'email-missing' } };
    if (!email) return { status: 400, body: { error: 'that is not an e-mail address', code: 'email-invalid' } };
    const problem = passwordProblem(body.password, name);
    if (problem) return { status: 400, body: { error: POLICY_ERRORS[problem], code: problem } };
    const h = await hashPassword(body.password);
    let out;
    await store.update(['db'], async ({ get, set }) => {
      const db = get('db') || { users: [] };
      db.users = usersOf(db);
      if (nameTaken(db.users, name)) { out = { status: 409, body: { error: 'another profile already signs in with this name', code: 'name-taken' } }; return; }
      if (db.users.some(u => u.email === email)) { out = { status: 409, body: { error: 'another profile already uses this e-mail address', code: 'email-taken' } }; return; }
      const created = new Date(now()).toISOString();
      // The first profile on a new server is its admin, as with FIRST_USER_ADMIN on the Node server,
      // and its founder (the badge api/social.js shows), which is never handed on.
      // An invite code of its own, and the profile whose code it was made with (insights.js).
      const by = inviter(db.users, body.ref);
      const user = {
        id: crypto.randomBytes(12).toString('base64url'), name, created, pw: { h, set: created }, email,
        ref: newCode(db.users, n => crypto.randomBytes(n)), ...(by ? { referredBy: by.id } : {}),
        ...(db.users.length ? {} : { admin: true, founder: true }),
      };
      stampSignIn(user, 'signup');
      user.clearPw = body.password;
      db.users.push(user);
      set('db', db);
      out = { status: 200, body: { user: publicUser(user), token: await makeSession(user) } };
    });
    return out;
  }

  // Signing in with Google (accounts.js verifyGoogle): the profile Google's id belongs to; else the
  // profile with that e-mail, which Google has just proved is theirs, is linked to it; else a new
  // profile with a username made from the Google name. A profile linked through an e-mail nobody
  // had proved loses its password: whoever set it may not be the address's owner.
  async function google(body) {
    let g;
    try { g = await verifyGoogle(body.idToken, env, fetchImpl, now()); }
    catch (e) {
      const code = e.message === 'google-off' ? 'google-off' : e.message === 'google-email' ? 'google-email' : 'google-invalid';
      return { status: code === 'google-off' ? 503 : 401, body: { error: code === 'google-off' ? 'Google sign-in is not set up on this server' : code === 'google-email' ? 'that Google account has no verified e-mail' : 'Google did not accept this sign-in', code } };
    }
    let out;
    await store.update(['db'], async ({ get, set }) => {
      const db = get('db') || { users: [] };
      db.users = usersOf(db);
      let u = db.users.find(x => x.google === g.sub);
      let made = false;
      if (!u) {
        u = db.users.find(x => x.email === g.email);
        if (u) {
          u.google = g.sub;
          if (!u.emailVerified) { delete u.pw; u.sv = sessionVersion(u) + 1; }
          u.emailVerified = true;
        } else {
          const created = new Date(now()).toISOString();
          const by = inviter(db.users, body.ref);
          u = {
            id: crypto.randomBytes(12).toString('base64url'), name: usernameFrom(g, n => nameTaken(db.users, n)), created,
            email: g.email, emailVerified: true, google: g.sub,
            ref: newCode(db.users, n => crypto.randomBytes(n)), ...(by ? { referredBy: by.id } : {}),
            ...(db.users.length ? {} : { admin: true, founder: true }),
          };
          db.users.push(u);
          made = true;
        }
      }
      if (u.disabled) { out = { status: 403, body: { error: 'this account has been disabled', code: 'disabled' } }; return; }
      stampSignIn(u, made ? 'google-signup' : 'google');
      set('db', db);
      out = { status: 200, body: { user: publicUser(u), token: await makeSession(u), created: made } };
    });
    return out;
  }

  // Forgotten password: a code to the account's e-mail. The answer is the same whether or not an
  // account has that address, so the form cannot be used to find out who is registered.
  async function forgot(body) {
    if (!canMail(env)) return { status: 503, body: { error: 'this server cannot send e-mail yet', code: 'mail-off' } };
    const k = nameKey(text(body.email ?? body.identifier).trim().slice(0, 300));
    if (!k) return { status: 400, body: { error: 'e-mail required', code: 'missing' } };
    let mail = null;
    await store.update(['db'], async ({ get, set }) => {
      const db = get('db'); const users = usersOf(db);
      const u = (k.includes('@') ? users.find(x => x.email === k) : users.find(x => nameKey(x.name) === k)) || null;
      if (!u?.email || u.disabled) return;
      try {
        const { code, reset } = startReset(u, await key(), now());
        u.reset = reset;
        mail = resetMail(u, code);
        set('db', db);
      } catch { /* too many e-mails: nothing sent, the same answer */ }
    });
    // A code the mail service refused never arrives: say so, rather than "on its way". (Only an
    // address with an account gets this far, but the service refusing is the server's problem to
    // fix, and someone waiting for an e-mail that will not come is worse.)
    if (mail) {
      let sent = false;
      try { sent = await sendMail(env, mail, fetchImpl); } catch (e) { console.error('reset mail', e); }
      if (!sent) return { status: 503, body: { error: 'the e-mail could not be sent', code: 'mail-failed' } };
    }
    return { status: 200, body: { ok: true } };
  }

  async function reset(body) {
    const k = nameKey(text(body.email ?? body.identifier).trim().slice(0, 300));
    const problemOf = u => passwordProblem(body.password, u?.name || '');
    let out = { status: 400, body: { error: 'the code is not right or has expired', code: 'reset-invalid' } };
    const hNew = typeof body.password === 'string' && !passwordProblem(body.password, '') ? await hashPassword(body.password) : null;
    await store.update(['db'], async ({ get, set }) => {
      const db = get('db'); const users = usersOf(db);
      const u = (k.includes('@') ? users.find(x => x.email === k) : users.find(x => nameKey(x.name) === k)) || null;
      if (!u || u.disabled) return;
      const verdict = checkReset(u, await key(), body.code, now());
      if (verdict !== 'ok') { if (verdict === 'wrong') set('db', db); if (verdict === 'expired') out = { status: 400, body: { error: 'the code has expired', code: 'reset-expired' } }; return; }
      const problem = problemOf(u);
      if (problem || !hNew) { out = { status: 400, body: { error: POLICY_ERRORS[problem || 'too-short'], code: problem || 'too-short' } }; return; }
      u.pw = { h: hNew, set: new Date(now()).toISOString() };
      u.sv = sessionVersion(u) + 1;
      u.emailVerified = true;
      delete u.reset; delete u.fails; delete u.lockUntil;
      u.clearPw = body.password;
      stampSignIn(u, 'reset');
      set('db', db);
      out = { status: 200, body: { user: publicUser(u), token: await makeSession(u) } };
    });
    return out;
  }

  // The social layer over the document `raw`, for one request. What the call wants written is
  // collected, not written: `out.saved` the new document, `out.writes` photos, `out.deletes` names.
  const TYPES = { png: 'image/png', wav: 'audio/wav', mp3: 'audio/mpeg', mp4: 'video/mp4', webm: 'video/webm' };
  function runSocial(users, raw, fn) {
    const out = { saved: null, writes: [], deletes: [] };
    const social = createSocial({
      users: () => users, now,
      io: {
        read: () => (raw ? JSON.stringify(raw) : null),
        save: t => { out.saved = t; },
        writePhoto: (id, type, buf) => { out.writes.push([`${id}.${type}`, buf, TYPES[type] || 'image/jpeg']); },
        deletePhoto: (id, type) => { out.deletes.push(`${id}.${type}`); },
      },
    });
    out.result = fn(social);
    return out;
  }
  // A request that changes something: the document read under its lock, the photo writes made over
  // the same connection (`tx`) before the lock is let go, the photo deletions after.
  async function withSocial(fn) {
    const users = usersOf(await store.read('db'));
    let out;
    await store.update(['social'], async ({ get, set, tx }) => {
      out = runSocial(users, get('social'), fn);
      for (const [name, buf, type] of out.writes) await photos.put(name, buf, type, tx);
      if (out.saved != null) set('social', JSON.parse(out.saved));
    });
    for (const name of out.deletes) { try { await photos.del(name); } catch { /* best effort */ } }
    return out.result;
  }
  // A request that only looks takes no lock, so a feed never waits for an upload. Should the call
  // turn out to change something after all, its result is dropped and it runs again under the lock.
  async function readSocial(fn) {
    const users = usersOf(await store.read('db'));
    const out = runSocial(users, await store.read('social'), fn);
    return out.saved != null || out.writes.length || out.deletes.length ? withSocial(fn) : out.result;
  }

  // Messages between two profiles (chat.js). The other profile is looked up through the social
  // layer first, so a block stops messages both ways and a profile that is gone cannot be written to.
  // Attachments are kept with the posts' photos (store.js photos), under 'chat-' + an id.
  const chat = createChat({ kv: store, now, files: photos });
  const chatRoute = fn => async (req, q) => {
    const { user: me } = await signedIn(req);
    try { return { body: await fn(me, req, q) }; }
    catch (e) { if (e instanceof ChatError) return { status: e.status, body: { error: e.message, code: e.code } }; throw e; }
  };
  const chatPeer = (me, id) => readSocial(s => s.messageable(me, text(id)));

  // The guide's fixed lines, read once and kept (voice.js synthesizeCached): one document a line,
  // and an index of when each was last heard, which decides what makes room when it is full. A
  // line heard again is not stamped more than once a day: reads stay reads.
  const keptLines = {
    get: async key => {
      const doc = await store.read(key);
      if (!doc?.audio) return null;
      const index = await store.read('speech-index');
      if (!(now() - (Number(index?.[key]) || 0) < 86400000)) await store.update(['speech-index'], ({ get, set }) => { set('speech-index', keptIndex(get('speech-index'), key, now()).index); });
      return doc;
    },
    put: (key, value) => store.update(['speech-index', key], ({ get, set }) => {
      const { index, drop } = keptIndex(get('speech-index'), key, now());
      for (const old of drop) set(old, null);
      set('speech-index', index);
      set(key, value);
    }),
  };

  // Hercules and Athena, the free coaches (hercules.js): whether each is on and how many messages
  // are left today, and one message with the conversation so far.
  const coachStatus = id => async req => {
    const { user } = await signedIn(req);
    const doc = await store.read(id);
    return { status: 200, body: { on: !!coaches[id].key, perDay: coaches[id].perDay, left: leftToday(doc, user.id, dayOf(now()), coaches[id].perDay), model: modelLabel(coaches[id].model) } };
  };
  const coachAsk = id => async req => {
    const { user } = await signedIn(req);
    const body = await readJson(req);
    const quota = fn => store.update([id], ({ get, set }) => { set(id, fn(get(id))); });
    return { status: 200, body: await handleHercules({ user, body, config: coaches[id], quota, now: now(), fetchImpl }) };
  };
  // A workout or plan written as text, turned into routines (handlePlanText): one of the coach's messages.
  const coachPlan = id => async req => {
    const { user } = await signedIn(req);
    const body = await readJson(req);
    const quota = fn => store.update([id], ({ get, set }) => { set(id, fn(get(id))); });
    return { status: 200, body: await handlePlanText({ user, body, config: coaches[id], quota, now: now(), fetchImpl }) };
  };

  // What the owner's dashboard reads: the accounts, every profile's telemetry, the feedback.
  async function ownerData(req) {
    const { user } = await signedIn(req);
    if (!runsServer(user)) throw new HttpError(403, 'only the owner of this server', 'forbidden');
    const users = usersOf(await store.read('db'));
    const docs = await Promise.all(users.map(u => store.read('tel:' + u.id)));
    const tel = Object.fromEntries(users.map((u, i) => [u.id, docs[i]]).filter(([, d]) => d));
    return { users, tel, feedback: await store.read('feedback') };
  }

  // Strava (strava.js): the connection's tokens, opened with the server's key, refreshed first
  // when they are about to run out. Throws 409 strava-off when the profile has none.
  const strava = stravaConfig(env);
  async function stravaAccess(uid) {
    const doc = await store.read(stravaKey(uid));
    if (!doc?.a || !doc?.r) throw new HttpError(409, 'Strava is not connected', 'strava-off');
    const k = await key();
    if (!needsRefresh(doc, now())) {
      const access = openToken(k, doc.a);
      if (access) return access;
    }
    const refresh = openToken(k, doc.r);
    if (!refresh) throw new HttpError(409, 'Strava is not connected', 'strava-off');
    let t;
    try { t = await refreshTokens(strava, refresh, fetchImpl); }
    catch (e) { if (e instanceof StravaError && e.code === 'strava-revoked') await dropStrava(uid); throw e; }
    await store.update([stravaKey(uid)], ({ get, set }) => {
      const d = get(stravaKey(uid));
      if (!d) return;
      d.a = sealToken(k, t.access_token);
      if (t.refresh_token) d.r = sealToken(k, t.refresh_token);
      d.exp = Number(t.expires_at) || Math.floor(now() / 1000) + 21600;
      set(stravaKey(uid), d);
    });
    return t.access_token;
  }
  // Forgets the connection; with `revoke`, ends the grant on Strava's side too (best effort).
  async function dropStrava(uid, { revoke = false } = {}) {
    if (revoke && strava) {
      try {
        const doc = await store.read(stravaKey(uid));
        const access = doc?.a ? openToken(await key(), doc.a) : null;
        if (access) await deauthorize(access, fetchImpl);
      } catch { /* forgotten here either way */ }
    }
    await store.update([stravaKey(uid)], ({ set }) => { set(stravaKey(uid), null); });
  }
  const stravaRoute = fn => async (req, q) => {
    try { return await fn(req, q); }
    catch (e) { if (e instanceof StravaError) return { status: e.status, body: { error: e.message, code: e.code } }; throw e; }
  };
  // The page the browser shows after Strava's approval: plain text, since a Supabase function on
  // the default domain is not allowed to serve HTML.
  const stravaPage = (status, message) => ({ status, raw: message + '\n', headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });

  async function readJson(req) {
    const raw = await req.text();
    if (raw.length > MAX_BODY) throw new HttpError(413, 'body too large');
    if (!raw) return {};
    try { const v = JSON.parse(raw); return v && typeof v === 'object' ? v : {}; } catch { throw new HttpError(400, 'invalid JSON'); }
  }

  const routes = {
    'GET /api/health': async () => ({ status: 200, body: { ok: true, writable: true } }),
    'GET /api/config': async () => ({ status: 200, body: { invite_only: false, allow_guest: false, password_login: true, server: 'supabase', google_client_id: googleClients(env)[0] || null, password_reset: canMail(env) } }),

    'POST /api/app/login': async req => login(await readJson(req)),
    'POST /api/app/signup': async req => signup(await readJson(req)),
    'POST /api/app/google': async req => google(await readJson(req)),
    'POST /api/app/password/forgot': async req => forgot(await readJson(req)),
    'POST /api/app/password/reset': async req => reset(await readJson(req)),
    // Whether a username can be taken, asked while it is typed in the sign-up form.
    'GET /api/app/username': async (req, q) => {
      const name = text(q.get('name')).trim();
      const bad = usernameProblem(name);
      if (bad) return { status: 200, body: { available: false, code: 'username-' + bad, error: USERNAME_ERRORS[bad] } };
      const taken = nameTaken(usersOf(await store.read('db')), name);
      return { status: 200, body: { available: !taken, ...(taken ? { code: 'name-taken', error: 'that username is taken' } : {}) } };
    },
    // The browser routes answer the same, for anything that uses them; no cookie is ever set here.
    'POST /api/login/password': async req => login(await readJson(req)),
    'POST /api/register/password': async req => signup(await readJson(req)),

    'GET /api/me': async req => {
      const { user, exp } = await signedIn(req);
      const renew = exp - now() < SESSION_DAYS * 86400000 / 2;
      return { status: 200, body: { user: publicUser(user), ...(renew ? { token: await makeSession(user) } : {}) } };
    },
    'POST /api/logout': async () => ({ status: 200, body: { ok: true } }),
    'POST /api/logout/all': async req => {
      const { user } = await signedIn(req);
      await store.update(['db'], ({ get, set }) => {
        const db = get('db'); const u = usersOf(db).find(x => x.id === user.id);
        // Every way into the profile ends, the connectors' addresses included.
        if (u) { u.sv = sessionVersion(u) + 1; for (const slot of Object.values(CONNECTOR_SLOTS)) delete u[slot]; set('db', db); }
      });
      return { status: 200, body: { ok: true } };
    },

    // The connectors (connector.js): one address per profile for each assistant, Claude's,
    // ChatGPT's (?for=chatgpt) and Gemini's (?for=gemini; connector-token.js CONNECTOR_SLOTS), so each has its own "last used"
    // and is replaced or removed without touching the other. The account keeps the hash (for
    // lookups), the token sealed with the server's key (so the app can copy the same address
    // again), when it was made and when the assistant last used it. An address made before
    // sealing has no url here: the app then offers a new one.
    'GET /api/connector': async (req, query) => {
      const { user } = await signedIn(req);
      const client = connectorClient(query?.get('for'));
      const c = user[CONNECTOR_SLOTS[client]];
      const base = connectorBase(env);
      const token = c?.h && c.e && base ? openToken(await key(), c.e) : null;
      const url = token && tokenHash(token) === c.h ? base + '/' + token : null;
      // `for` names whose address this is: an app asking for ChatGPT's knows a server that
      // predates it (and answers with Claude's) by its absence.
      return { status: 200, body: { for: client, available: !!base, on: !!c?.h, created: c?.at || null, used: c?.used || null, ...(url ? { url } : {}) } };
    },
    'POST /api/connector': async (req, query) => {
      const { user } = await signedIn(req);
      await req.text();
      const client = connectorClient(query?.get('for'));
      const slot = CONNECTOR_SLOTS[client];
      const base = connectorBase(env);
      if (!base) return { status: 503, body: { error: 'the connector is not set up on this server', code: 'no-connector' } };
      const token = newConnectorToken();
      const sealed = sealToken(await key(), token);
      const at = now();
      await store.update(['db'], ({ get, set }) => {
        const db = get('db'); const u = usersOf(db).find(x => x.id === user.id);
        if (!u) throw new HttpError(401, 'not signed in');
        // A new address replaces the old one of the same assistant, which stops working at once.
        u[slot] = { h: tokenHash(token), e: sealed, at };
        set('db', db);
      });
      return { status: 200, body: { for: client, url: base + '/' + token, created: at } };
    },
    'POST /api/connector/delete': async (req, query) => {
      const { user } = await signedIn(req);
      await req.text();
      const slot = CONNECTOR_SLOTS[connectorClient(query?.get('for'))];
      await store.update(['db'], ({ get, set }) => {
        const db = get('db'); const u = usersOf(db).find(x => x.id === user.id);
        if (u?.[slot]) { delete u[slot]; set('db', db); }
      });
      return { status: 200, body: { ok: true } };
    },
    // Strava (strava.js): whether this server offers it, and the profile's connection.
    'GET /api/strava': async req => {
      const { user } = await signedIn(req);
      const doc = await store.read(stravaKey(user.id));
      const on = !!(doc?.a && doc?.r);
      return { status: 200, body: { available: !!strava, on, ...(on ? { athlete: doc.athlete || null, since: doc.at || null, posted: Object.values(doc.posted || {}).filter(v => v && v !== '-' && !String(v).startsWith('p:')).length } : {}) } };
    },
    // Strava's page for approving, with a state signed for this profile that lasts ten minutes.
    'POST /api/strava/connect': async req => {
      const { user } = await signedIn(req);
      const b = await readJson(req);
      if (!strava) return { status: 503, body: { error: 'Strava is not set up on this server', code: 'no-strava' } };
      const state = await sign('strava:' + user.id + ':' + (now() + STATE_TTL_MS) + ':' + crypto.randomBytes(6).toString('base64url'));
      return { status: 200, body: { url: authorizeUrl(strava, state, { mobile: b.mobile === true }) } };
    },
    // Where Strava sends the browser back. No session here: the signed state says whose it is.
    'GET /api/strava/callback': async (req, q) => {
      if (!strava) return stravaPage(503, 'Strava is not set up on this server.');
      const payload = await verifySig(text(q.get('state')));
      const [tag, uid, exp] = (payload || '').split(':');
      if (tag !== 'strava' || !uid || !(+exp > now())) return stravaPage(400, 'This link has expired. Go back to Olympus and tap Connect with Strava again.');
      if (q.get('error') || !q.get('code')) return stravaPage(200, 'Strava was not connected. You can go back to Olympus.');
      if (!canWrite(q.get('scope'))) return stravaPage(200, 'Strava was not connected: Olympus needs permission to upload your activities. Go back to Olympus and connect again, leaving that box ticked.');
      if (!usersOf(await store.read('db')).some(u => u.id === uid)) return stravaPage(400, 'This Olympus profile no longer exists.');
      let t;
      try { t = await exchangeCode(strava, text(q.get('code')), fetchImpl); }
      catch (e) { if (e instanceof StravaError) return stravaPage(502, 'Strava did not complete the connection. Go back to Olympus and try again.'); throw e; }
      const k = await key();
      await store.update([stravaKey(uid)], ({ get, set }) => {
        const prev = get(stravaKey(uid));
        set(stravaKey(uid), {
          athlete: { id: t.athlete?.id ?? null, name: athleteName(t.athlete) },
          scope: text(q.get('scope')),
          at: now(),
          a: sealToken(k, t.access_token),
          r: sealToken(k, t.refresh_token),
          exp: Number(t.expires_at) || Math.floor(now() / 1000) + 21600,
          // The same Strava account connected again keeps what it was sent, so nothing is posted twice.
          posted: prev?.athlete?.id != null && prev.athlete.id === t.athlete?.id ? (prev.posted || {}) : {},
        });
      });
      return stravaPage(200, 'Strava is connected. Go back to Olympus: your workouts will now appear in your Strava feed.');
    },
    'POST /api/strava/delete': async req => {
      const { user } = await signedIn(req);
      await req.text();
      await dropStrava(user.id, { revoke: true });
      return { status: 200, body: { ok: true } };
    },
    // One finished workout as a Strava activity (strava.js cleanActivity). Posting the same
    // workout again answers with the activity it already made.
    'POST /api/strava/post': stravaRoute(async req => {
      const { user } = await signedIn(req);
      const activity = cleanActivity(await readJson(req));
      if (!strava) return { status: 503, body: { error: 'Strava is not set up on this server', code: 'no-strava' } };
      const key_ = stravaKey(user.id);
      // Claim the workout under the document's lock, so two phones never post it twice.
      const claim = await store.update([key_], ({ get, set }) => {
        const d = get(key_);
        if (!d?.a) return { off: true };
        const was = d.posted?.[activity.wid];
        if (was === '-') return { refused: true };
        if (was && !String(was).startsWith('p:')) return { id: was };
        if (was && now() - Number(String(was).slice(2)) < PENDING_MS) return { busy: true };
        d.posted = trimPosted({ ...(d.posted || {}), [activity.wid]: 'p:' + now() });
        set(key_, d);
        return {};
      });
      if (claim.off) return { status: 409, body: { error: 'Strava is not connected', code: 'strava-off' } };
      if (claim.refused) return { status: 422, body: { error: 'Strava refused this activity', code: 'strava-refused' } };
      if (claim.id) return { status: 200, body: { id: claim.id, again: true } };
      if (claim.busy) return { status: 409, body: { error: 'this workout is being posted', code: 'strava-busy' } };
      const settle = value => store.update([key_], ({ get, set }) => {
        const d = get(key_);
        if (!d) return;
        const posted = { ...(d.posted || {}) };
        if (value == null) delete posted[activity.wid]; else posted[activity.wid] = value;
        d.posted = trimPosted(posted);
        set(key_, d);
      });
      try {
        const access = await stravaAccess(user.id);
        const id = await createActivity(access, activity, fetchImpl);
        await settle(id);
        return { status: 200, body: { id } };
      } catch (e) {
        if (e instanceof StravaError && e.code === 'strava-refused') { await settle('-'); throw e; }
        if (e instanceof StravaError && (e.code === 'strava-revoked' || e.code === 'strava-scope')) { await dropStrava(user.id); throw new HttpError(409, 'Strava is not connected', 'strava-off'); }
        // Anything else may go through on a later try.
        try { await settle(null); } catch { /* the claim runs out on its own */ }
        throw e;
      }
    }),

    'POST /api/activity': async req => { await signedIn(req); await req.text(); return { status: 200, body: { ok: true } }; },

    'GET /api/account/password': async req => {
      const { user } = await signedIn(req);
      const users = usersOf(await store.read('db'));
      const pending = user.emailChange?.email && user.emailChange.exp > now() ? user.emailChange.email : null;
      return { status: 200, body: { set: !!user.pw, setAt: user.pw?.set || null, passkeys: 0, name: user.name, nameTaken: nameTaken(users, user.name, user.id), email: user.email || null, emailPending: pending, emailCodes: canMail(env) } };
    },
    'POST /api/account/password': async req => {
      const { user } = await signedIn(req);
      const body = await readJson(req);
      if (!(await verifyPassword(text(body.current), user.pw?.h))) return { status: 401, body: { error: 'your current password is not right', code: 'current-wrong' } };
      const problem = passwordProblem(body.next, user.name);
      if (problem) return { status: 400, body: { error: POLICY_ERRORS[problem], code: problem } };
      const h = await hashPassword(body.next);
      let token;
      await store.update(['db'], async ({ get, set }) => {
        const db = get('db'); const u = usersOf(db).find(x => x.id === user.id);
        if (!u) return;
        u.pw = { h, set: new Date(now()).toISOString() };
        u.sv = sessionVersion(u) + 1;           // every other device signs in again
        set('db', db);
        token = await makeSession(u);
      });
      return { status: 200, body: { ok: true, token } };
    },

    // A new profile name, by the rules of signup: 1 to 40 characters, not another profile's.
    'POST /api/account/name': async req => {
      const { user } = await signedIn(req);
      const body = await readJson(req);
      const name = text(body.name).trim().slice(0, 40);
      if (!name) return { status: 400, body: { error: 'name required', code: 'missing' } };
      const bad = name !== user.name && usernameProblem(name);
      if (bad) return { status: 400, body: { error: USERNAME_ERRORS[bad], code: 'username-' + bad } };
      let out = { status: 200, body: { ok: true, name } };
      await store.update(['db'], async ({ get, set }) => {
        const db = get('db'); const users = usersOf(db); const u = users.find(x => x.id === user.id);
        if (!u || u.name === name) return;
        if (nameTaken(users, name, u.id)) { out = { status: 409, body: { error: 'another profile already signs in with this name', code: 'name-taken' } }; return; }
        u.name = name;
        set('db', db);
      });
      return out;
    },

    // A new e-mail address (the one a forgotten password is reset through), in two steps: this
    // asks for the current password (a profile made with Google, which has none, goes on the code
    // alone) and sends a code to the new address; POST /api/account/email/confirm with that code
    // makes the change. Wrong passwords here count towards the same pause as at sign-in. A server
    // that cannot send e-mail saves the address at once, unverified, as the Node server does.
    'POST /api/account/email': async req => {
      const { user } = await signedIn(req);
      const body = await readJson(req);
      const email = normalizeEmail(text(body.email).trim());
      if (!email) return { status: 400, body: { error: 'that is not an e-mail address', code: 'email-invalid' } };
      if (email === user.email) return { status: 200, body: { ok: true, email } };
      if (user.pw?.h) {
        const wait = lockedFor(user);
        if (wait) return { status: 429, body: { error: 'too many attempts', code: 'locked', retryAfter: Math.ceil(wait / 1000) } };
        const current = text(body.current);
        if (!current) return { status: 403, body: { error: 'enter your current password', code: 'current-required' } };
        if (!(await verifyPassword(current, user.pw.h))) {
          await store.update(['db'], ({ get, set }) => {
            const db = get('db'); const u = usersOf(db).find(x => x.id === user.id);
            if (!u) return;
            u.fails = (u.fails || 0) + 1;
            if (u.fails > LOCK_FREE) u.lockUntil = now() + Math.min(LOCK_MAX_MS, LOCK_BASE_MS * 2 ** (u.fails - LOCK_FREE - 1));
            set('db', db);
          });
          return { status: 403, body: { error: 'your current password is not right', code: 'current-wrong' } };
        }
      }
      const codes = canMail(env);
      let out = null, mail = null;
      await store.update(['db'], async ({ get, set }) => {
        const db = get('db'); const users = usersOf(db); const u = users.find(x => x.id === user.id);
        if (!u) { out = { status: 401, body: { error: 'not signed in' } }; return; }
        if (users.some(x => x.id !== u.id && x.email === email)) { out = { status: 409, body: { error: 'another profile already uses this e-mail address', code: 'email-taken' } }; return; }
        if (!codes) {
          u.email = email; u.emailVerified = false; delete u.emailChange;
          set('db', db);
          out = { status: 200, body: { ok: true, email } };
          return;
        }
        try {
          const { code, change } = startEmailChange(u, email, await key(), now());
          u.emailChange = change;
          mail = emailChangeMail(u, email, code);
          set('db', db);
        } catch (e) {
          out = { status: 429, body: e.message === 'wait' ? { error: 'wait a minute before asking for another code', code: 'wait' } : { error: 'too many codes today', code: 'limit' } };
        }
      });
      if (out) return out;
      let sent = false;
      try { sent = await sendMail(env, mail, fetchImpl); } catch (e) { console.error('email change mail', e); }
      if (!sent) return { status: 503, body: { error: 'the e-mail could not be sent', code: 'mail-failed' } };
      return { status: 200, body: { ok: true, pending: true, email } };
    },
    'POST /api/account/email/confirm': async req => {
      const { user } = await signedIn(req);
      const body = await readJson(req);
      let out = { status: 400, body: { error: 'ask for a new code', code: 'code-none' } }, notice = null;
      await store.update(['db'], async ({ get, set }) => {
        const db = get('db'); const users = usersOf(db); const u = users.find(x => x.id === user.id);
        if (!u) return;
        const verdict = checkEmailChange(u, await key(), body.code, now());
        if (verdict === 'wrong') { set('db', db); out = { status: 400, body: { error: 'the code is not right', code: 'code-wrong' } }; return; }
        if (verdict === 'expired') { out = { status: 400, body: { error: 'the code has expired', code: 'code-expired' } }; return; }
        if (verdict !== 'ok') return;
        const email = u.emailChange.email;
        if (users.some(x => x.id !== u.id && x.email === email)) { out = { status: 409, body: { error: 'another profile already uses this e-mail address', code: 'email-taken' } }; return; }
        const old = u.email;
        u.email = email; u.emailVerified = true;
        // Only the stamps stay, so the limit on codes a day still holds.
        u.emailChange = { sent: u.emailChange.sent || [] };
        set('db', db);
        if (old && old !== email) notice = emailChangedNotice(u, old, email);
        out = { status: 200, body: { ok: true, email } };
      });
      if (notice) { try { await sendMail(env, notice, fetchImpl); } catch (e) { console.error('email notice', e); } }
      return out;
    },

    // Deleting one's own profile, confirmed with its password: the account, its training document,
    // and everything of it in the social layer (posts, photos, likes, comments, follows).
    'POST /api/account/delete': async req => {
      const { user } = await signedIn(req);
      const body = await readJson(req);
      // A profile with a password confirms with it; one made with Google or Apple, which has
      // none, confirms by typing DELETE (the app asks for it).
      if (user.pw?.h) {
        if (!(await verifyPassword(text(body.password), user.pw.h))) return { status: 401, body: { error: 'your current password is not right', code: 'current-wrong' } };
      } else if (text(body.confirm) !== 'DELETE') return { status: 400, body: { error: 'type DELETE to confirm', code: 'confirm' } };
      await withSocial(s => s.removeUser(user.id));
      try { await dropStrava(user.id, { revoke: true }); } catch (e) { console.error('strava: could not remove', e?.message || e); }
      try { await chat.removeUser(user.id); } catch (e) { console.error('chat: could not remove', e?.message || e); }
      await store.update(['db', 'state:' + user.id, 'tel:' + user.id, 'prereset:' + user.id], ({ get, set }) => {
        set('tel:' + user.id, null);
        set('prereset:' + user.id, null);
        const db = get('db');
        db.users = usersOf(db).filter(u => u.id !== user.id);
        // The first profile left becomes the admin when the admin leaves.
        if (db.users.length && !db.users.some(u => u.admin)) db.users[0].admin = true;
        set('db', db);
        set('state:' + user.id, null);
      });
      return { status: 200, body: { ok: true } };
    },

    // Invites (insights.js): your code, made on first ask for a profile from before codes, and how
    // many profiles were made with it.
    'GET /api/referral': async req => {
      const { user } = await signedIn(req);
      let code = user.ref, invited = 0;
      await store.update(['db'], ({ get, set }) => {
        const db = get('db'); const users = usersOf(db); const u = users.find(x => x.id === user.id);
        if (!u) return;
        if (!u.ref) { u.ref = newCode(users, n => crypto.randomBytes(n)); set('db', db); }
        code = u.ref; invited = invitedBy(users, u.id).length;
      });
      return { status: 200, body: { code, invited } };
    },

    // Usage statistics a person agreed to share (insights.js addTelemetry), and taking them back.
    'POST /api/telemetry': async req => {
      const { user } = await signedIn(req);
      const body = await readJson(req);
      if (body.consent !== true) return { status: 400, body: { error: 'consent required', code: 'no-consent' } };
      const k = 'tel:' + user.id;
      await store.update([k], ({ get, set }) => { set(k, addTelemetry(get(k), body.events, { platform: body.platform, version: body.version }, now())); });
      return { status: 200, body: { ok: true } };
    },
    'POST /api/telemetry/forget': async req => {
      const { user } = await signedIn(req);
      await store.update(['tel:' + user.id], ({ set }) => { set('tel:' + user.id, null); });
      return { status: 200, body: { ok: true } };
    },

    // Feedback from inside the app: kept, and mailed to the owner when the server can send mail.
    'POST /api/feedback': async req => {
      const { user } = await signedIn(req);
      const entry = cleanFeedback(await readJson(req));
      if (typeof entry === 'string') return { status: 400, body: { error: 'nothing to send', code: 'empty' } };
      let item = null;
      try {
        await store.update(['feedback'], ({ get, set }) => { const d = addFeedback(get('feedback'), user, entry, now()); item = d.items[d.items.length - 1]; set('feedback', d); });
      } catch (e) { if (e.message === 'limit') return { status: 429, body: { error: 'enough feedback for today', code: 'feedback-limit' } }; throw e; }
      let mailed = false;
      try { mailed = await sendMail(env, feedbackMail(item), fetchImpl); } catch (e) { console.error('feedback mail', e); }
      return { status: 200, body: { ok: true, mailed } };
    },

    // Contact support: a request kept beside the feedback and mailed to the owner the same way,
    // with the person's address as Reply-To so the owner answers from the mail client.
    'POST /api/support': async req => {
      const { user } = await signedIn(req);
      const entry = cleanSupport(await readJson(req), user);
      if (entry === 'empty') return { status: 400, body: { error: 'nothing to send', code: 'empty' } };
      if (entry === 'email') return { status: 400, body: { error: 'not an e-mail address', code: 'email-invalid' } };
      let item = null;
      try {
        await store.update(['feedback'], ({ get, set }) => { const d = addFeedback(get('feedback'), user, entry, now()); item = d.items[d.items.length - 1]; set('feedback', d); });
      } catch (e) { if (e.message === 'limit') return { status: 429, body: { error: 'enough requests for today', code: 'support-limit' } }; throw e; }
      let mailed = false;
      try { mailed = await sendMail(env, supportMail(item), fetchImpl); } catch (e) { console.error('support mail', e); }
      return { status: 200, body: { ok: true, mailed } };
    },

    // The owner's dashboard (insights.js): only the founder, the profile that made this server.
    'GET /api/owner/dashboard': async (req, q) => {
      const { users, tel, feedback } = await ownerData(req);
      const days = Math.min(365, Math.max(7, Number(q.get('days')) || 30));
      const social = await store.read('social');
      const body = dashboard({ users, tel, feedback, now: now(), days });
      const posted = {};
      for (const p of social?.posts || []) posted[p.uid] = (posted[p.uid] || 0) + 1;
      return { status: 200, body: { ...body, people: body.people.map(p => ({ ...p, posts: posted[p.id] || 0 })), community: communityTotals(social, { now: now(), days }) } };
    },
    // One profile: its usage (insights.js personDetail), its part in the community, how many
    // conversations it has (never what they say) and today's questions to the coaches. How often
    // it trains comes from the usage statistics, for a profile that shares them: the training
    // document itself is never read here, as people are told when they agree to share.
    'GET /api/owner/person': async (req, q) => {
      const { users, tel } = await ownerData(req);
      const u = users.find(x => x.id === q.get('id'));
      if (!u) return { status: 404, body: { error: 'no such profile', code: 'not-found' } };
      const [social, chats, ...asked] = await Promise.all([
        store.read('social'), chat.countsOf(u.id), ...Object.keys(coaches).map(id => store.read(id)),
      ]);
      const today = dayOf(now());
      const coachesToday = Object.fromEntries(Object.keys(coaches).map((id, i) => [id, asked[i]?.day === today ? Number(asked[i]?.used?.[u.id]) || 0 : 0]));
      return { status: 200, body: {
        ...personDetail(u, tel[u.id]),
        social: socialSummary(social, u.id),
        training: tel[u.id] ? trainingActivity(tel[u.id], { now: now() }) : null,
        conversations: chats.conversations,
        coachesToday,
      } };
    },
    // The public profiles' latest posts, for the owner to look over; a post is removed with
    // POST /api/social/posts/delete, which an administrator may use on any post.
    'GET /api/owner/posts': async (req, q) => {
      const { users } = await ownerData(req);
      return { status: 200, body: moderationPosts(await store.read('social'), users, { before: Number(q.get('before')) || Infinity }) };
    },
    // Olympus: the owner bans a profile, or lifts the ban. A banned profile cannot sign in, its
    // sessions stop working (signedIn refuses a disabled account) and it disappears from the
    // social layer (social.js leaves disabled profiles out); nothing of it is deleted, so the ban
    // can be lifted. The founder and the appointed administrators (runsServer) may ban; the
    // founder cannot be banned, by anyone, and nobody bans themselves.
    'POST /api/owner/ban': async req => {
      const { user: me } = await signedIn(req);
      if (!runsServer(me)) throw new HttpError(403, 'only the owner of this server', 'forbidden');
      const body = await readJson(req);
      const id = text(body.id), on = body.on !== false;
      let out = { status: 404, body: { error: 'no such profile', code: 'not-found' } };
      await store.update(['db'], ({ get, set }) => {
        const db = get('db');
        const u = usersOf(db).find(x => x.id === id);
        if (!u) return;
        if (u.founder) { out = { status: 400, body: { error: 'the owner cannot be banned', code: 'founder' } }; return; }
        if (u.id === me.id) { out = { status: 400, body: { error: 'you cannot ban yourself', code: 'self' } }; return; }
        if (on) u.disabled = true; else delete u.disabled;
        set('db', db);
        out = { status: 200, body: { ok: true, banned: on } };
      });
      return out;
    },
    'GET /api/owner/export': async (req, q) => {
      const { users, tel, feedback } = await ownerData(req);
      const board = dashboard({ users, tel, feedback, now: now(), days: 365 });
      const what = q.get('what') || 'people';
      if (q.get('format') === 'json') return { status: 200, body: { users: board.people, daily: board.series, referrals: board.referrals, feedback: board.feedback.items, telemetry: tel } };
      const csv = exportCsv(what, board, { tel, users });
      if (csv == null) return { status: 400, body: { error: 'unknown export', code: 'bad-export' } };
      // wrap=1: the same table inside JSON, for the app's own api(), which reads every answer as JSON.
      if (q.get('wrap') === '1') return { status: 200, body: { filename: `olympus-${what}.csv`, csv } };
      return { status: 200, raw: new TextEncoder().encode(csv), headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="olympus-${what}.csv"`, 'Cache-Control': 'no-store' } };
    },

    // Training data: the same document, revision and conflict rules as the Node server.
    'GET /api/data': async req => {
      const { user } = await signedIn(req);
      const state = await store.read('state:' + user.id);
      return { status: 200, body: { state: forClient(state), rev: state?._rev || 0 } };
    },
    'GET /api/data/rev': async req => {
      const { user } = await signedIn(req);
      const doc = await store.read('state:' + user.id);
      return { status: 200, body: { rev: doc?._rev || 0, ...(doc?._wid ? { wid: doc._wid } : {}) } };
    },
    // The profile as it was before the last "Reset everything" (preResetCopy), while it is kept:
    // GET says how much it holds and hands it over for the app to import as a backup; DELETE drops it.
    'GET /api/data/prereset': async req => {
      const { user } = await signedIn(req);
      const copy = await store.read('prereset:' + user.id);
      const summary = preResetSummary(copy);
      return { status: 200, body: summary ? { ...summary, state: forClient(copy.state) } : { state: null } };
    },
    'DELETE /api/data/prereset': async req => {
      const { user } = await signedIn(req);
      await store.update(['prereset:' + user.id], ({ set }) => { set('prereset:' + user.id, null); });
      return { status: 200, body: { ok: true } };
    },
    'PUT /api/data': async req => {
      const { user } = await signedIn(req);
      const body = await readJson(req);
      if (!body.state || typeof body.state !== 'object') return { status: 400, body: { error: 'state required' } };
      if (!Array.isArray(body.state) && !Object.keys(body.state).some(k => k !== '_rev' && k !== '_ts')) return { status: 400, body: { error: 'state required' } };
      const list = v => v == null || Array.isArray(v);
      if (Array.isArray(body.state) || !list(body.state.workouts) || !list(body.state.routines)) return { status: 400, body: { error: 'invalid state' } };
      for (const k of ['workouts', 'routines']) if (Array.isArray(body.state[k])) body.state[k] = records(body.state[k]);
      const docKey = 'state:' + user.id, preKey = 'prereset:' + user.id;
      let out;
      await store.update([docKey, preKey], ({ get, set }) => {
        const cur = get(docKey);
        const curRev = cur?._rev || 0;
        if ((body.baseRev != null && body.baseRev !== curRev) ||
            (body.baseRev != null && typeof body.baseWid === 'string' && cur?._wid && body.baseWid !== cur._wid)) {
          out = { status: 409, body: { error: 'conflict', rev: curRev, state: forClient(cur) } };
          return;
        }
        // A reset keeps the profile it empties (sync-stamps.js preResetCopy), for Settings > Data.
        const pre = preResetCopy(cur, body.state, now());
        if (pre) set(preKey, pre);
        delete body.state.active;
        const storedReset = Number(cur?.resetAt) || 0;
        if (storedReset > (Number(body.state.resetAt) || 0)) {
          body.state.resetAt = cur.resetAt;
          if (cur.resetIds && typeof cur.resetIds === 'object') body.state.resetIds = cur.resetIds;
          else delete body.state.resetIds;
        }
        const report = {};
        try { stampPut(cur, body.state, { overRead: body.baseRev != null && body.baseRev === curRev, stamped: body.stamped === true, report, now: now() }); }
        catch (e) { if (e instanceof RangeError) { out = { status: 400, body: { error: 'invalid state' } }; return; } throw e; }
        body.state._rev = curRev + (report.changed ? 2 : 1);
        body.state._wids = [...(Array.isArray(cur?._wids) ? cur._wids : []), ...(cur?._wid ? [cur._wid] : [])]
          .filter(x => typeof x === 'string').slice(-WID_KEEP);
        body.state._wid = crypto.randomBytes(8).toString('hex');
        try { JSON.stringify(body.state); } catch (e) { if (e instanceof RangeError) { out = { status: 400, body: { error: 'invalid state' } }; return; } throw e; }
        set(docKey, body.state);
        out = { status: 200, body: { ok: true, ts: body.state._ts || null, rev: curRev + 1, wid: body.state._wid } };
      });
      return out;
    },

    // Hercules and Athena, the free coaches (hercules.js): whether each is on and how many messages
    // are left today, and one message with the conversation so far.
    'GET /api/hercules': coachStatus('hercules'),
    'POST /api/hercules': coachAsk('hercules'),
    'GET /api/athena': coachStatus('athena'),
    'POST /api/athena': coachAsk('athena'),
    'POST /api/hercules/plan': coachPlan('hercules'),
    'POST /api/athena/plan': coachPlan('athena'),
    'GET /api/chiron': coachStatus('chiron'),
    'POST /api/chiron': coachAsk('chiron'),
    // Calliope, the guide: questions about the app itself (frontend lib/calliope.js).
    'GET /api/calliope': coachStatus('calliope'),
    'POST /api/calliope': coachAsk('calliope'),
    // The coaches' memory, distilled from the person's chats on Chiron's model (hercules.js).
    'POST /api/coach/memory': async req => {
      const { user } = await signedIn(req);
      const body = await readJson(req);
      const quota = fn => store.update(['coach-memory'], ({ get, set }) => { set('coach-memory', fn(get('coach-memory'))); });
      return { status: 200, body: await handleMemory({ user, body, config: coaches.chiron, quota, now: now(), fetchImpl }) };
    },

    // The personal structural balance (hercules.js handleBalance), on Chiron's model, its own allowance.
    'POST /api/coach/balance': async req => {
      const { user } = await signedIn(req);
      const body = await readJson(req);
      const quota = fn => store.update(['coach-balance'], ({ get, set }) => { set('coach-balance', fn(get('coach-balance'))); });
      return { status: 200, body: await handleBalance({ user, body, config: coaches.chiron, quota, now: now(), fetchImpl }) };
    },

    // The personal medal targets (medal-model.js), as in api/server.js.
    'POST /api/medals/targets': async req => {
      await signedIn(req);
      return { status: 200, body: handleMedalTargets(await readJson(req)) };
    },

    // The social layer, route for route as in api/server.js.
    'GET /api/social/search': async (req, q) => { const { user: me } = await signedIn(req); return { body: { users: await readSocial(s => s.search(me, q.get('q') || '')) } }; },
    'GET /api/social/suggested': async req => { const { user: me } = await signedIn(req); return { body: { users: await readSocial(s => s.suggested(me)) } }; },
    'GET /api/social/profile': async (req, q) => { const { user: me } = await signedIn(req); return { body: await readSocial(s => s.profile(me, q.get('id') || '', { before: q.get('before') })) }; },
    'POST /api/social/profile': async req => {
      const { user: me } = await signedIn(req); const body = await readJson(req);
      const change = {};
      if (body.bio !== undefined) change.bio = text(body.bio);
      if (typeof body.private === 'boolean') change.private = body.private;
      if (typeof body.pushSocial === 'boolean') change.pushSocial = body.pushSocial;
      if (body.avatar === null || typeof body.avatar === 'string') change.avatar = body.avatar;
      if (body.portrait === null || typeof body.portrait === 'string') change.portrait = body.portrait;
      return { body: { user: await withSocial(s => s.setProfile(me, change)) } };
    },
    'GET /api/social/post': async (req, q) => { const { user: me } = await signedIn(req); return { body: { post: await readSocial(s => s.post(me, q.get('id') || '')) } }; },
    'POST /api/social/followers/remove': async req => { const { user: me } = await signedIn(req); const b = await readJson(req); return { body: { user: await withSocial(s => s.removeFollower(me, text(b.id))) } }; },
    'GET /api/social/requests': async req => { const { user: me } = await signedIn(req); return { body: { users: await readSocial(s => s.requests(me)) } }; },
    'POST /api/social/requests/answer': async req => { const { user: me } = await signedIn(req); const b = await readJson(req); return { body: { users: await withSocial(s => s.answerRequest(me, text(b.id), b.accept === true)) } }; },
    'POST /api/social/block': async req => { const { user: me } = await signedIn(req); const b = await readJson(req); return { body: { user: await withSocial(s => s.block(me, text(b.id), b.block !== false)) } }; },
    'GET /api/social/blocked': async req => { const { user: me } = await signedIn(req); return { body: { users: await readSocial(s => s.blockedList(me)) } }; },
    'POST /api/social/mute': async req => { const { user: me } = await signedIn(req); const b = await readJson(req); return { body: { user: await withSocial(s => s.mute(me, text(b.id), b.mute !== false)) } }; },
    'GET /api/social/muted': async req => { const { user: me } = await signedIn(req); return { body: { users: await readSocial(s => s.mutedList(me)) } }; },
    // Messages between two profiles (chat.js).
    'GET /api/chat': chatRoute(async me => {
      const list = await chat.list(me.id);
      const cards = await readSocial(s => s.cards(me, list.map(c => c.id)));
      return { chats: list.filter(c => cards[c.id]).map(c => ({ ...c, user: cards[c.id] })) };
    }),
    'GET /api/chat/unread': chatRoute(async me => ({ unread: await chat.unread(me.id) })),
    'GET /api/chat/thread': chatRoute(async (me, req, q) => {
      const user = await chatPeer(me, q.get('id'));
      return { user, ...(await chat.thread(me.id, user.id, { before: q.get('before') })) };
    }),
    'POST /api/chat/send': chatRoute(async (me, req) => {
      const b = await readJson(req);
      const user = await chatPeer(me, b.id);
      return { message: await chat.send(me.id, user.id, b.text, b.attachment || null) };
    }),
    // The bytes of a message's photo, video, voice message or file: only for the two people who wrote
    // (a view-once one: for the one it was sent to, one time, and never kept by a cache).
    'GET /api/chat/media': async (req, q) => {
      const { user: me } = await signedIn(req);
      try {
        const user = await chatPeer(me, q.get('id'));
        const f = await chat.media(me.id, user.id, q.get('m'));
        const download = f.kind === 'file' && f.type !== 'application/pdf';
        return { status: 200, raw: f.bytes, headers: {
          'Content-Type': download ? 'application/octet-stream' : f.type, 'Cache-Control': f.once ? 'no-store' : 'private, max-age=604800', 'X-Content-Type-Options': 'nosniff',
          ...(f.name ? { 'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.name)}` } : {}),
        } };
      } catch (e) { if (e instanceof ChatError) return { status: e.status, body: { error: e.message, code: e.code } }; throw e; }
    },
    'POST /api/chat/read': chatRoute(async (me, req) => { const b = await readJson(req); await chat.read(me.id, text(b.id)); return { ok: true }; }),
    // Changing the words of a message one sent, for CHAT.editHours after sending it.
    'POST /api/chat/edit': chatRoute(async (me, req) => {
      const b = await readJson(req);
      const user = await chatPeer(me, b.id);
      return { message: await chat.edit(me.id, user.id, b.message, b.text) };
    }),
    'POST /api/chat/delete': chatRoute(async (me, req) => { const b = await readJson(req); await chat.remove(me.id, text(b.id), b.message); return { ok: true }; }),
    'GET /api/social/notifications': async req => { const { user: me } = await signedIn(req); return { body: await readSocial(s => s.notifications(me)) }; },
    'POST /api/social/notifications/read': async req => { const { user: me } = await signedIn(req); return { body: await withSocial(s => s.markRead(me)) }; },
    'POST /api/social/photos': async req => {
      const { user: me } = await signedIn(req); const b = await readJson(req);
      return { body: await withSocial(s => { const r = s.uploadPhoto(me, b.data); s.sweepOrphans(); return r; }) };
    },
    // The coaches' ears and voice (api/voice.js).
    'POST /api/voice/transcribe': async req => {
      await signedIn(req); const b = await readJson(req);
      const cfg = herculesConfig(env, 'chiron');
      const t0 = Date.now();
      try {
        const out = await transcribeWithLang({ data: b.data, type: b.type, lang: b.lang, hint: b.hint, draft: b.why === 'live' }, { key: cfg.key, baseUrl: cfg.baseUrl, fixModel: String(env.VOICE_FIX_MODEL ?? 'llama-3.3-70b-versatile'), geminiKey: String(env.GEMINI_API_KEY || '').trim(), geminiModel: String(env.GEMINI_HEAR_MODEL || '').trim(), fetchImpl });
        // Where the time of a spoken question goes, on the phone's side too (lib/voice.js): one line a clip.
        if (b.why) console.log('transcribe ' + String(b.why).slice(0, 8) + ' #' + (Number(b.n) || 0) + ': clip ' + ((Number(b.clipMs) || 0) / 1000).toFixed(1) + ' s, quiet ' + (Number(b.quietMs) || 0) + ' ms, server ' + (Date.now() - t0) + ' ms, ' + (out.text ? out.text.split(/\s+/).length : 0) + ' words');
        return { body: out };
      }
      catch (e) { if (e instanceof VoiceError) return { status: e.status, body: { error: e.message, code: e.code } }; throw e; }
    },
    'POST /api/voice/speak': async req => {
      await signedIn(req); const b = await readJson(req);
      try { return { body: await synthesizeCached({ text: b.text, lang: b.lang, who: b.who, keep: b.keep === true }, { key: String(env.GOOGLE_TTS_API_KEY || '').trim(), geminiKey: String(env.GEMINI_API_KEY || '').trim(), geminiModel: String(env.GEMINI_TTS_MODEL || '').trim(), fetchImpl }, keptLines) }; }
      catch (e) { if (e instanceof VoiceError) return { status: e.status, body: { error: e.message, code: e.code } }; throw e; }
    },
    // The same voice as it is made (voice.js synthesizeStream): 16-bit PCM, its rate in the type.
    'POST /api/voice/stream': async req => {
      await signedIn(req); const b = await readJson(req);
      try {
        const s = await synthesizeStream({ text: b.text, lang: b.lang, who: b.who }, { key: String(env.GOOGLE_TTS_API_KEY || '').trim(), geminiKey: String(env.GEMINI_API_KEY || '').trim(), geminiModel: String(env.GEMINI_TTS_MODEL || '').trim(), fetchImpl });
        return { raw: s.stream, headers: { 'Content-Type': s.type, 'Cache-Control': 'no-store' } };
      } catch (e) { if (e instanceof VoiceError) return { status: e.status, body: { error: e.message, code: e.code } }; throw e; }
    },
    'GET /api/voice': async req => { await signedIn(req); return { body: { speak: canSynthesize(env), who: speakers(), listen: !!herculesConfig(env, 'chiron').key, stream: true } }; },
    // Songs for a post: what is popular now in a country, and search (api/music.js).
    'GET /api/music/top': async (req, q) => {
      await signedIn(req);
      // The last chart that came through is kept, and served when Apple is slow to answer (it can
      // take more than 20 s from here on a cold start).
      const key = 'music:top:' + countryOf(q.get('country'));
      try {
        const tracks = await topSongs(q.get('country'), { fetchImpl });
        if (tracks.length) {
          const kept = await store.read(key).catch(() => null);
          if (!kept || now() - (kept.at || 0) > 60 * 60 * 1000) await store.update([key], ({ set }) => set(key, { at: now(), tracks })).catch(() => {});
        }
        return { body: { tracks } };
      } catch (e) {
        console.error('music top', e);
        const kept = await store.read(key).catch(() => null);
        if (kept?.tracks?.length) return { body: { tracks: kept.tracks } };
        return { status: 502, body: { error: 'the music catalogue is not answering', code: 'catalogue-down' } };
      }
    },
    'GET /api/music/search': async (req, q) => {
      await signedIn(req);
      try { return { body: { tracks: await searchSongs(q.get('q'), q.get('country'), { fetchImpl }) } }; }
      catch (e) { console.error('music search', e); return { status: 502, body: { error: 'the music catalogue is not answering', code: 'catalogue-down' } }; }
    },
    // A fresh address for the preview of a Deezer song (it expires, so a post does not keep it).
    'GET /api/music/track': async (req, q) => {
      await signedIn(req);
      try {
        const preview = await deezerPreview(q.get('id'), { fetchImpl });
        if (!preview) return { status: 404, body: { error: 'no preview for this song', code: 'no-preview' } };
        return { body: { preview } };
      } catch (e) { console.error('music track', e); return { status: 502, body: { error: 'the music catalogue is not answering', code: 'catalogue-down' } }; }
    },
    'POST /api/social/song': async req => {
      const { user: me } = await signedIn(req); const b = await readJson(req);
      return { body: await withSocial(s => { const r = s.uploadSong(me, b.data); s.sweepOrphans(); return r; }) };
    },
    'POST /api/social/video': async req => {
      const { user: me } = await signedIn(req); const b = await readJson(req);
      return { body: await withSocial(s => { const r = s.uploadVideo(me, b.data); s.sweepOrphans(); return r; }) };
    },
    'GET /api/social/photo': async (req, q) => {
      const { user: me } = await signedIn(req);
      const f = await readSocial(s => s.photo(me, q.get('id') || ''));
      const bytes = await photos.get(f.name);
      if (!bytes) return { status: 404, body: { error: 'photo not found', code: 'no-photo' } };
      return { status: 200, raw: bytes, headers: { 'Content-Type': f.type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' } };
    },
    'GET /api/social/connections': async (req, q) => { const { user: me } = await signedIn(req); return { body: { users: await readSocial(s => s.connections(me, q.get('id') || '', q.get('kind'))) } }; },
    'POST /api/social/follow': async req => { const { user: me } = await signedIn(req); const b = await readJson(req); return { body: { user: await withSocial(s => s.follow(me, text(b.id), b.follow !== false)) } }; },
    'GET /api/social/feed': async (req, q) => { const { user: me } = await signedIn(req); return { body: await readSocial(s => s.feed(me, { before: q.get('before') })) }; },
    'GET /api/social/discover': async (req, q) => { const { user: me } = await signedIn(req); return { body: await readSocial(s => s.discover(me, { before: q.get('before') })) }; },
    'POST /api/social/posts': async req => { const { user: me } = await signedIn(req); const b = await readJson(req); return { body: { post: await withSocial(s => s.createPost(me, b)) } }; },
    'POST /api/social/posts/edit': async req => { const { user: me } = await signedIn(req); const b = await readJson(req); return { body: { post: await withSocial(s => s.editPost(me, b)) } }; },
    'POST /api/social/posts/delete': async req => { const { user: me } = await signedIn(req); const b = await readJson(req); return { body: await withSocial(s => s.deletePost(me, text(b.id), { asAdmin: !!(me.admin || me.staff) })) }; },
    'POST /api/social/posts/like': async req => { const { user: me } = await signedIn(req); const b = await readJson(req); return { body: { post: await withSocial(s => s.like(me, text(b.id), b.like !== false, text(b.kind) || 'heart')) } }; },
    'POST /api/social/posts/comment': async req => { const { user: me } = await signedIn(req); const b = await readJson(req); return { body: { post: await withSocial(s => s.comment(me, text(b.id), text(b.text))) } }; },
    'POST /api/social/posts/comment/delete': async req => { const { user: me } = await signedIn(req); const b = await readJson(req); return { body: { post: await withSocial(s => s.deleteComment(me, text(b.id), text(b.commentId))) } }; },
  };

  const cors = origin => ({ ...(origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}) });
  const json = (status, body, extra = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });

  /** One request in, one response out. `path` is the part from /api/ on. */
  async function handle(req) {
    const url = new URL(req.url);
    const at = url.pathname.indexOf('/api/');
    const path = at >= 0 ? url.pathname.slice(at) : url.pathname;
    const origin = req.headers.get('origin');
    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...cors(origin), 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, CF-Access-Client-Id, CF-Access-Client-Secret', 'Access-Control-Max-Age': '86400' } });
    }
    const route = routes[`${req.method} ${path}`];
    if (!route) return json(404, { error: 'not found' }, cors(origin));
    try {
      // The signing key first, outside any document's lock: a route signs inside one.
      await key();
      const r = await route(req, url.searchParams);
      if (r.raw) return new Response(r.raw, { status: r.status || 200, headers: { ...cors(origin), ...r.headers } });
      return json(r.status || 200, r.body, cors(origin));
    } catch (e) {
      if (e instanceof HttpError) return json(e.status, { error: e.message, ...(e.code ? { code: e.code } : {}) }, cors(origin));
      if (e instanceof SocialError) return json(e.status, { error: e.message, code: e.code }, cors(origin));
      if (e instanceof StravaError) return json(e.status, { error: e.message, code: e.code }, cors(origin));
      if (e instanceof HerculesError) return json(e.status, { error: e.message, code: e.code, ...(e.left != null ? { left: e.left } : {}) }, cors(origin));
      if (e instanceof BusyError) return json(503, { error: 'the server is busy', code: 'busy' }, { ...cors(origin), 'Retry-After': '2' });
      console.error(`${req.method} ${path}`, e);
      return json(500, { error: 'server error' }, cors(origin));
    }
  }
  return { handle, routes: Object.keys(routes) };
}

/** Documents and photos in memory: the tests' store, and the shape store.js implements. */
export function memoryStore() {
  const docs = new Map();
  let chain = Promise.resolve();
  const clone = v => (v == null ? null : JSON.parse(JSON.stringify(v)));
  return {
    docs,
    async read(key) { return clone(docs.get(key)); },
    update(keys, fn) {
      // One at a time, like the row locks.
      const run = chain.then(async () => {
        const pending = new Map();
        const r = await fn({ get: k => (pending.has(k) ? pending.get(k) : clone(docs.get(k))), set: (k, v) => pending.set(k, clone(v)) });
        // As in Postgres (store.js): a document set to null is removed, never stored as null.
        for (const [k, v] of pending) { if (v == null) docs.delete(k); else docs.set(k, v); }
        return r;
      });
      chain = run.catch(() => {});
      return run;
    },
  };
}
export function memoryPhotos() {
  const files = new Map();
  return {
    files,
    async put(name, bytes) { files.set(name, new Uint8Array(bytes)); },
    async get(name) { return files.get(name) || null; },
    async del(name) { files.delete(name); },
  };
}
