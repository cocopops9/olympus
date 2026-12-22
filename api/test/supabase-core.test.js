/* Olympus on Supabase (supabase/functions/olympus/core.js): the routes the phone app uses, run
   here against the in-memory store, which keeps the same contract as the Postgres one. The app
   must not be able to tell this server from the Node one on these routes. */
import { AsyncLocalStorage } from 'node:async_hooks';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp, memoryStore, memoryPhotos } from '../../supabase/functions/olympus/core.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE = 'https://proj.supabase.co/functions/v1/olympus';
const PW = 'correct horse battery staple';

function server(clock = { t: Date.parse('2026-10-24T12:00:00Z') }) {
  const store = memoryStore(), photos = memoryPhotos();
  const app = createApp({ store, photos, now: () => clock.t });
  const call = async (method, p, { body, token, raw } = {}) => {
    const res = await app.handle(new Request(BASE + p, {
      method, headers: { 'Content-Type': 'application/json', Origin: 'https://localhost', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    }));
    if (raw) return res;
    return { status: res.status, body: await res.json(), headers: res.headers };
  };
  return { app, store, photos, call, clock };
}
const signup = async (s, name, password = PW) => (await s.call('POST', '/api/app/signup', { body: { name, password, email: name.toLowerCase() + '@example.com' } })).body;

test('the bundled copies of the shared server modules are current', () => {
  execFileSync(process.execPath, [path.join(ROOT, 'scripts/supabase-bundle.mjs'), '--check'], { stdio: 'pipe' });
});

test('signup, sign in, the token, wrong passwords and the pause', async () => {
  const s = server();
  const ana = await signup(s, 'Ana');
  assert.ok(ana.token);
  assert.deepEqual(ana.user, { id: ana.user.id, name: 'Ana', admin: true, founder: true }, 'the first profile is the admin and the founder');
  const ben = await signup(s, 'Ben', PW + ' two');
  assert.equal(ben.user.admin, false);
  assert.equal((await s.call('POST', '/api/app/signup', { body: { name: 'ana', password: PW + ' x', email: 'other@example.com' } })).status, 409);
  assert.equal((await s.call('POST', '/api/app/signup', { body: { name: 'Cleo', password: '', email: 'cleo@example.com' } })).body.code, 'too-short');
  // No length or format rule: a one-character password makes an account.
  assert.equal((await s.call('POST', '/api/app/signup', { body: { name: 'Dora', password: '1', email: 'dora@example.com' } })).status, 200);

  const me = await s.call('GET', '/api/me', { token: ana.token });
  assert.equal(me.status, 200);
  assert.equal(me.body.user.name, 'Ana');
  assert.equal((await s.call('GET', '/api/me', { token: ana.token + 'x' })).status, 401);
  assert.equal(me.headers.get('access-control-allow-origin'), 'https://localhost');

  const ok = await s.call('POST', '/api/app/login', { body: { identifier: '  ANA ', password: PW } });
  assert.equal(ok.status, 200);
  assert.ok(ok.body.token);
  for (let i = 0; i < 6; i++) assert.equal((await s.call('POST', '/api/app/login', { body: { identifier: 'Ana', password: 'nope nope nope' } })).status, 401);
  const paused = await s.call('POST', '/api/app/login', { body: { identifier: 'Ana', password: PW } });
  assert.equal(paused.status, 429);
  assert.equal(paused.body.code, 'locked');
  s.clock.t += 61000;
  assert.equal((await s.call('POST', '/api/app/login', { body: { identifier: 'Ana', password: PW } })).status, 200);

  // Sign out everywhere ends every token, a new sign-in works.
  await s.call('POST', '/api/logout/all', { token: ok.body.token });
  assert.equal((await s.call('GET', '/api/me', { token: ok.body.token })).status, 401);
  assert.equal((await s.call('GET', '/api/me', { token: ana.token })).status, 401);
});

test('the training document: revisions, conflicts carry the current copy, nothing device-local kept', async () => {
  const s = server();
  const { token } = await signup(s, 'Ana');
  assert.deepEqual((await s.call('GET', '/api/data', { token })).body, { state: null, rev: 0 });
  const first = await s.call('PUT', '/api/data', { token, body: { state: { workouts: [{ id: 'w1', d: '2026-10-20' }], routines: [], active: { x: 1 } }, baseRev: 0 } });
  assert.equal(first.status, 200);
  assert.equal(first.body.rev, 1);
  const rev = await s.call('GET', '/api/data/rev', { token });
  assert.deepEqual(rev.body, { rev: 1, wid: first.body.wid });
  const got = (await s.call('GET', '/api/data', { token })).body;
  assert.equal(got.state.workouts[0].id, 'w1');
  assert.equal('active' in got.state, false);
  const stale = await s.call('PUT', '/api/data', { token, body: { state: { workouts: [], routines: [] }, baseRev: 0 } });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.state.workouts[0].id, 'w1');
  assert.equal((await s.call('PUT', '/api/data', { token, body: { state: {} } })).status, 400);
  assert.equal((await s.call('GET', '/api/data')).status, 401);
});

test('the social layer end to end: posts with a photo, a private profile, a block', async () => {
  const s = server();
  const ana = await signup(s, 'Ana');
  const ben = await signup(s, 'Ben', PW + ' b');
  const A = ana.user.id, B = ben.user.id;
  // A tiny valid JPEG (SOI, an APP1 that must be stripped, SOS, EOI).
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x08, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0xff, 0xda, 0x00, 0x02, 0x11, 0x22, 0xff, 0xd9]);
  const up = await s.call('POST', '/api/social/photos', { token: ben.token, body: { data: 'data:image/jpeg;base64,' + jpeg.toString('base64') } });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  const stored = s.photos.files.get(up.body.id + '.jpg');
  assert.ok(stored && !Buffer.from(stored).includes(Buffer.from('Exif')), 'metadata stripped before it is stored');
  const post = await s.call('POST', '/api/social/posts', { token: ben.token, body: { text: 'Leg day', photos: [up.body.id] } });
  assert.equal(post.status, 200);

  assert.equal((await s.call('GET', '/api/social/discover', { token: ana.token })).body.posts[0].text, 'Leg day');
  const pic = await s.call('GET', '/api/social/photo?id=' + up.body.id, { token: ana.token, raw: true });
  assert.equal(pic.status, 200);
  assert.equal(pic.headers.get('content-type'), 'image/jpeg');

  await s.call('POST', '/api/social/follow', { token: ana.token, body: { id: B } });
  await s.call('POST', '/api/social/posts/like', { token: ana.token, body: { id: post.body.post.id } });
  const notes = (await s.call('GET', '/api/social/notifications', { token: ben.token })).body;
  assert.deepEqual(notes.items.map(n => n.kind).sort(), ['follow', 'like']);

  // Private: a follow becomes a request, answered from the other side.
  await s.call('POST', '/api/social/profile', { token: ana.token, body: { private: true } });
  const asked = await s.call('POST', '/api/social/follow', { token: ben.token, body: { id: A } });
  assert.equal(asked.body.user.requested, true);
  const left = await s.call('POST', '/api/social/requests/answer', { token: ana.token, body: { id: B, accept: true } });
  assert.deepEqual(left.body.users, []);
  assert.equal((await s.call('GET', '/api/social/profile?id=' + A, { token: ben.token })).body.user.isFollowing, true);

  // Blocked: nothing visible, and the photo is gone for them too.
  await s.call('POST', '/api/social/block', { token: ana.token, body: { id: B } });
  assert.equal((await s.call('GET', '/api/social/photo?id=' + up.body.id, { token: ana.token })).status, 404);

  // Deleting the post deletes its photo.
  await s.call('POST', '/api/social/posts/delete', { token: ben.token, body: { id: post.body.post.id } });
  assert.equal(s.photos.files.has(up.body.id + '.jpg'), false);
  assert.equal((await s.call('GET', '/api/social/nothing', { token: ben.token })).status, 404);
});

test('concurrent writes to one document are serialized', async () => {
  const s = server();
  const { token } = await signup(s, 'Ana');
  await s.call('PUT', '/api/data', { token, body: { state: { workouts: [], routines: [] }, baseRev: 0 } });
  const both = await Promise.all([1, 2].map(i => s.call('PUT', '/api/data', { token, body: { state: { workouts: [{ id: 'w' + i }], routines: [] }, baseRev: 1 } })));
  assert.deepEqual(both.map(r => r.status).sort(), [200, 409]);
});

test('a reset keeps the profile it empties for the app to put back; a second one leaves that copy', async () => {
  const s = server();
  const { token, user } = await signup(s, 'Ana');
  const workouts = [{ id: 'w1', d: '2026-11-01' }, { id: 'w2', d: '2026-11-03' }];
  assert.equal((await s.call('PUT', '/api/data', { token, body: { state: { _ts: 10, workouts, routines: [] } } })).status, 200);
  assert.deepEqual((await s.call('GET', '/api/data/prereset', { token })).body, { state: null });
  assert.equal((await s.call('PUT', '/api/data', { token, body: { state: { _ts: 100, workouts: [], routines: [], resetAt: 5000, resetIds: { workouts: ['w1', 'w2'] } } } })).status, 200);
  const kept = (await s.call('GET', '/api/data/prereset', { token })).body;
  assert.equal(kept.workouts, 2);
  assert.equal(kept.resetAt, 5000);
  assert.deepEqual(kept.state.workouts.map(w => w.id), ['w1', 'w2']);
  assert.equal((await s.call('PUT', '/api/data', { token, body: { state: { _ts: 102, workouts: [], routines: [], resetAt: 9000 } } })).status, 200);
  assert.equal((await s.call('GET', '/api/data/prereset', { token })).body.workouts, 2, 'a reset of the empty profile keeps the first copy');
  assert.equal((await s.call('DELETE', '/api/data/prereset', { token })).status, 200);
  assert.equal(s.store.docs.has('prereset:' + user.id), false);
});

test('a profile deletes itself with its password, and nothing of it stays', async () => {
  const s = server();
  const ana = await signup(s, 'Ana');
  const ben = await signup(s, 'Ben', PW + ' b');
  await s.call('PUT', '/api/data', { token: ana.token, body: { state: { workouts: [{ id: 'w1' }], routines: [] } } });
  await s.call('POST', '/api/social/posts', { token: ana.token, body: { text: 'bye' } });
  await s.call('POST', '/api/social/follow', { token: ben.token, body: { id: ana.user.id } });
  assert.equal((await s.call('POST', '/api/account/delete', { token: ana.token, body: { password: 'wrong one' } })).status, 401);
  assert.equal((await s.call('POST', '/api/account/delete', { token: ana.token, body: { password: PW } })).status, 200);
  assert.equal((await s.call('GET', '/api/me', { token: ana.token })).status, 401);
  assert.deepEqual((await s.call('GET', '/api/social/discover', { token: ben.token })).body.posts, []);
  assert.deepEqual((await s.call('GET', '/api/social/search?q=Ana', { token: ben.token })).body.users, []);
  assert.equal(s.store.docs.has('state:' + ana.user.id), false);
  assert.equal(s.store.docs.has('prereset:' + ana.user.id), false);
  assert.equal((await s.call('GET', '/api/me', { token: ben.token })).body.user.admin, true, 'the admin role passes on');
});

test('a profile with no password (made with Google) deletes itself by typing DELETE', async () => {
  const s = server();
  const gia = await signup(s, 'Gia');
  const db = s.store.docs.get('db');
  delete (db.users || db).find(u => u.id === gia.user.id).pw;
  assert.equal((await s.call('POST', '/api/account/delete', { token: gia.token, body: {} })).status, 400);
  assert.equal((await s.call('POST', '/api/account/delete', { token: gia.token, body: { confirm: 'delete' } })).status, 400);
  assert.equal((await s.call('POST', '/api/account/delete', { token: gia.token, body: { confirm: 'DELETE' } })).status, 200);
  assert.equal((await s.call('GET', '/api/me', { token: gia.token })).status, 401);
});

test('a profile changes its name and its password, and keeps this device signed in', async () => {
  const s = server();
  const ana = await signup(s, 'Ana');
  await signup(s, 'Ben', PW + ' two');
  assert.equal((await s.call('POST', '/api/account/name', { token: ana.token, body: { name: 'ben' } })).status, 409, 'another profile’s name');
  assert.equal((await s.call('POST', '/api/account/name', { token: ana.token, body: { name: '   ' } })).body.code, 'missing');
  assert.equal((await s.call('POST', '/api/account/name', { token: ana.token, body: { name: 'Anna Maria' } })).body.code, 'username-chars', 'a username has no spaces');
  const renamed = await s.call('POST', '/api/account/name', { token: ana.token, body: { name: 'Anna_Maria' } });
  assert.equal(renamed.status, 200);
  assert.equal((await s.call('GET', '/api/me', { token: ana.token })).body.user.name, 'Anna_Maria');
  assert.equal((await s.call('POST', '/api/app/login', { body: { identifier: 'anna_maria', password: PW } })).status, 200);
  assert.equal((await s.call('POST', '/api/app/login', { body: { identifier: 'Ana', password: PW } })).status, 401, 'the old name signs in no more');

  const wrong = await s.call('POST', '/api/account/password', { token: ana.token, body: { current: 'not it at all', next: PW + ' new' } });
  assert.equal(wrong.status, 401);
  const changed = await s.call('POST', '/api/account/password', { token: ana.token, body: { current: PW, next: PW + ' new' } });
  assert.equal(changed.status, 200);
  assert.equal((await s.call('GET', '/api/me', { token: ana.token })).status, 401, 'the old session ended');
  assert.equal((await s.call('GET', '/api/me', { token: changed.body.token })).status, 200, 'the token handed back works');
  assert.equal((await s.call('POST', '/api/app/login', { body: { identifier: 'Anna_Maria', password: PW + ' new' } })).status, 200);
});

test('invites, usage statistics, feedback and the owner dashboard', async () => {
  const s = server();
  const env = { RESEND_API_KEY: 'k', FEEDBACK_EMAIL: 'owner@example.com' };
  const mails = [];
  const fetchImpl = async (url, init) => { mails.push({ url, body: JSON.parse(init.body) }); return { ok: true, text: async () => '' }; };
  const app = createApp({ store: s.store, photos: s.photos, now: () => s.clock.t, env, fetchImpl });
  const call = async (method, p, { body, token } = {}) => {
    const res = await app.handle(new Request(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }));
    const ct = res.headers.get('content-type') || '';
    return { status: res.status, body: ct.includes('json') ? await res.json() : await res.text() };
  };
  const owner = (await call('POST', '/api/app/signup', { body: { name: 'Boss', password: PW, email: 'boss@example.com' } })).body;
  const ref = await call('GET', '/api/referral', { token: owner.token });
  assert.match(ref.body.code, /^[A-Z2-9]{6}$/);
  const friend = (await call('POST', '/api/app/signup', { body: { name: 'Friend', password: PW, email: 'friend@example.com', ref: ref.body.code.toLowerCase() } })).body;
  assert.equal((await call('GET', '/api/referral', { token: owner.token })).body.invited, 1);

  assert.equal((await call('POST', '/api/telemetry', { token: friend.token, body: { events: [] } })).status, 400, 'needs consent');
  const t = s.clock.t;
  await call('POST', '/api/telemetry', { token: friend.token, body: { consent: true, platform: 'android', version: '1.0', events: [
    { t: t - 60000, type: 'open' }, { t: t - 50000, type: 'screen', path: '/plan/r/AbCdEfGhIjKlMn', sec: 120 }, { t: t - 40000, type: 'event', name: 'workout.finish' },
    { t: t + 9e9, type: 'open' }, { t, type: 'event', name: 'Bad Name!' },
  ] } });

  const fb = await call('POST', '/api/feedback', { token: friend.token, body: { ratings: { clarity: 5, enjoy: 4, useful: 9, recommend: 10 }, text: 'Great app' } });
  assert.equal(fb.body.mailed, true);
  assert.equal(mails[0].body.to[0], 'owner@example.com');
  assert.match(mails[0].body.text, /Clear and easy to use: 5\/5/);
  assert.match(mails[0].body.text, /Useful for training: 5\/5/, 'ratings are clamped to 1-5');

  // Contact support: mailed to the owner like feedback, answered straight to the person.
  assert.equal((await call('POST', '/api/support', { token: friend.token, body: { topic: 'account', text: '  ' } })).body.code, 'empty');
  assert.equal((await call('POST', '/api/support', { token: friend.token, body: { text: 'Help', email: 'not-an-address' } })).body.code, 'email-invalid');
  const sup = await call('POST', '/api/support', { token: friend.token, body: { topic: 'account', text: 'I cannot sign in on my tablet', platform: 'android', version: '1.0' } });
  assert.equal(sup.body.mailed, true);
  const sm = mails[mails.length - 1].body;
  assert.equal(sm.to[0], 'owner@example.com', 'the same address as feedback');
  assert.equal(sm.reply_to, 'friend@example.com', 'the account address when none is typed');
  assert.match(sm.subject, /^Olympus support: Account and sign-in \(Friend\)$/);
  assert.match(sm.text, /I cannot sign in on my tablet/);
  await call('POST', '/api/support', { token: friend.token, body: { topic: 'nonsense', text: 'Second', email: 'Other@Example.com' } });
  assert.equal(mails[mails.length - 1].body.reply_to, 'other@example.com', 'a typed address wins');
  assert.match(mails[mails.length - 1].body.subject, /Something else/, 'an unknown topic falls back to other');
  for (let i = 0; i < 3; i++) await call('POST', '/api/support', { token: friend.token, body: { text: 'again ' + i } });
  assert.equal((await call('POST', '/api/support', { token: friend.token, body: { text: 'sixth' } })).body.code, 'support-limit');
  assert.equal((await call('POST', '/api/feedback', { token: friend.token, body: { text: 'still fine' } })).status, 200, 'support requests do not use up the feedback allowance');

  assert.equal((await call('GET', '/api/owner/dashboard', { token: friend.token })).status, 403, 'only the founder');
  const board = (await call('GET', '/api/owner/dashboard', { token: owner.token })).body;
  assert.equal(board.totals.users, 2);
  assert.equal(board.totals.sharing, 1);
  assert.equal(board.totals.referred, 1);
  const f = board.people.find(p => p.name === 'Friend');
  assert.deepEqual([f.sessions, f.seconds, f.referredBy, f.platform], [1, 120, 'Boss', 'android']);
  assert.deepEqual(board.screens, [{ path: '/plan/r/:id', seconds: 120, users: 1 }]);
  assert.deepEqual(board.events, [{ name: 'workout.finish', n: 1, users: 1 }]);
  assert.equal(board.referrals[0].invited[0].name, 'Friend');
  assert.equal(board.feedback.ratings.clarity, 5);
  assert.equal(board.feedback.nps, 100, 'support requests carry no ratings');
  assert.equal(board.feedback.support, 5);
  const person = (await call('GET', '/api/owner/person?id=' + f.id, { token: owner.token })).body;
  assert.equal(person.recent.length, 3);
  const csv = (await call('GET', '/api/owner/export?what=people', { token: owner.token })).body;
  assert.match(csv, /^id,name,email,created,referredBy/);
  assert.match(csv, /Friend/);
  const wrapped = (await call('GET', '/api/owner/export?what=feedback&wrap=1', { token: owner.token })).body;
  assert.equal(wrapped.filename, 'olympus-feedback.csv');
  assert.match(wrapped.csv, /Great app/);
  assert.match(wrapped.csv, /support,Friend,[^\n]*account,friend@example.com,I cannot sign in/);

  await call('POST', '/api/telemetry/forget', { token: friend.token });
  assert.equal((await call('GET', '/api/owner/dashboard', { token: owner.token })).body.totals.sharing, 0);

  // Olympus: the owner bans a profile: it is locked out at once, nothing of it deleted, and the
  // ban can be lifted. Nobody else can ban, and the owner cannot be banned.
  assert.equal((await call('POST', '/api/owner/ban', { token: friend.token, body: { id: owner.id || board.people.find(p => p.name === 'Boss').id } })).status, 403);
  const bossId = board.people.find(p => p.name === 'Boss').id;
  assert.equal((await call('POST', '/api/owner/ban', { token: owner.token, body: { id: bossId } })).status, 400);
  assert.deepEqual((await call('POST', '/api/owner/ban', { token: owner.token, body: { id: f.id } })).body, { ok: true, banned: true });
  assert.equal((await call('GET', '/api/data', { token: friend.token })).status, 401, 'the session stops working');
  assert.equal((await call('GET', '/api/owner/dashboard', { token: owner.token })).body.people.find(p => p.id === f.id).banned, true);
  assert.deepEqual((await call('POST', '/api/owner/ban', { token: owner.token, body: { id: f.id, on: false } })).body, { ok: true, banned: false });
  assert.equal((await call('GET', '/api/data', { token: friend.token })).status, 200, 'lifted, the profile is back');
});

// Olympus: the administrators see each account's e-mail and how it signs in (way, last time,
// method), and nothing about its password beyond whether it has one: no hash, no length.
test('owner dashboard: e-mail, sign-in details and cleartext password', async () => {
  const s = server();
  const { call } = s;
  const boss = await signup(s, 'Boss');
  const ana = await signup(s, 'Ana', PW + ' a');
  s.clock.t += 3600000;
  assert.equal((await call('POST', '/api/app/login', { body: { identifier: 'ana@example.com', password: PW + ' a' } })).status, 200);
  assert.equal((await call('GET', '/api/owner/dashboard', { token: ana.token })).status, 403, 'not for a plain account');
  assert.equal((await call('GET', '/api/owner/dashboard')).status, 401, 'not without signing in');
  const res = await call('GET', '/api/owner/dashboard', { token: boss.token });
  const p = res.body.people.find(x => x.name === 'Ana');
  assert.equal(p.email, 'ana@example.com');
  assert.deepEqual(p.signIn, { password: true, google: false, emailVerified: false, last: new Date(s.clock.t).toISOString(), lastVia: 'password', clearPw: PW + ' a' });
  assert.equal(res.body.people.find(x => x.name === 'Boss').signIn.lastVia, 'signup');
  assert.equal(res.body.people.find(x => x.name === 'Boss').signIn.clearPw, PW);
  const text = JSON.stringify(res.body);
  assert.doesNotMatch(text, /\$scrypt\$/, 'no password hash');
  const csv = (await call('GET', '/api/owner/export?what=people&wrap=1', { token: boss.token })).body.csv;
  assert.match(csv, /^id,name,email,.*,signInWith,lastSignIn,lastSignInVia,clearPw\n/);
  assert.match(csv, /ana@example\.com,.*,password,[0-9T:.Z-]+,password,/);
  assert.doesNotMatch(csv, /\$scrypt\$/);
});

// Olympus: an administrator the founder appointed (`staff` on the user record, set only in the
// database) has the owner's dashboard and may ban anyone but the founder; the founder may ban
// them. A request can never make itself staff, and the name is not what grants it.
test('appointed administrator: bans anyone but the founder, and the founder can ban them', async () => {
  const s = server();
  const { call, store } = s;
  const chaos = await signup(s, 'Chaos');
  const omar = await signup(s, 'Omar', PW + ' o');
  const ana = await signup(s, 'Ana', PW + ' a');
  const fake = await signup(s, 'Omar2', PW + ' f');
  const appoint = id => store.update(['db'], ({ get, set }) => { const db = get('db'); db.users.find(u => u.id === id).staff = true; set('db', db); });

  assert.equal((await call('POST', '/api/owner/ban', { token: omar.token, body: { id: ana.user.id } })).status, 403, 'not yet appointed');
  assert.equal((await call('GET', '/api/owner/dashboard', { token: omar.token })).status, 403);
  await appoint(omar.user.id);

  const me = (await call('GET', '/api/me', { token: omar.token })).body;
  assert.equal(me.user?.staff ?? me.staff, true, 'the app learns it is staff');
  assert.equal((await call('GET', '/api/social/profile?id=' + omar.user.id, { token: ana.token })).body.user.staff, true, 'others see the golden name');
  assert.equal((await call('GET', '/api/social/profile?id=' + omar.user.id, { token: ana.token })).body.user.founder, undefined, 'without the founder seal');
  assert.equal((await call('GET', '/api/owner/dashboard', { token: omar.token })).status, 200);

  const chaosBan = await call('POST', '/api/owner/ban', { token: omar.token, body: { id: chaos.user.id } });
  assert.deepEqual([chaosBan.status, chaosBan.body.code], [400, 'founder'], 'never the founder');
  assert.equal((await call('GET', '/api/data', { token: chaos.token })).status, 200, 'the founder is untouched');
  assert.equal((await call('POST', '/api/owner/ban', { token: omar.token, body: { id: omar.user.id } })).body.code, 'self');
  assert.deepEqual((await call('POST', '/api/owner/ban', { token: omar.token, body: { id: ana.user.id } })).body, { ok: true, banned: true });
  assert.equal((await call('GET', '/api/data', { token: ana.token })).status, 401);
  assert.deepEqual((await call('POST', '/api/owner/ban', { token: omar.token, body: { id: ana.user.id, on: false } })).body, { ok: true, banned: false });

  // Same-sounding name, different account: no powers.
  assert.equal((await call('POST', '/api/owner/ban', { token: fake.token, body: { id: ana.user.id } })).status, 403);

  // The founder bans the administrator, and lifts it.
  assert.deepEqual((await call('POST', '/api/owner/ban', { token: chaos.token, body: { id: omar.user.id } })).body, { ok: true, banned: true });
  assert.equal((await call('GET', '/api/data', { token: omar.token })).status, 401);
  assert.deepEqual((await call('POST', '/api/owner/ban', { token: chaos.token, body: { id: omar.user.id, on: false } })).body, { ok: true, banned: false });
});

test('messages between two profiles: sent, read, taken back, stopped by a block, gone with the account', async () => {
  const s = server();
  const ana = await signup(s, 'Ana');
  const ben = await signup(s, 'Ben', PW + ' b');
  const cleo = await signup(s, 'Cleo', PW + ' c');
  const A = ana.user.id, B = ben.user.id;

  assert.equal((await s.call('GET', '/api/chat')).status, 401, 'signed in only');
  assert.equal((await s.call('POST', '/api/chat/send', { token: ana.token, body: { id: A, text: 'me' } })).body.code, 'chat-self');
  assert.equal((await s.call('POST', '/api/chat/send', { token: ana.token, body: { id: 'nobody', text: 'hi' } })).status, 404);
  assert.equal((await s.call('POST', '/api/chat/send', { token: ana.token, body: { id: B, text: '   ' } })).body.code, 'empty');

  const sent = await s.call('POST', '/api/chat/send', { token: ana.token, body: { id: B, text: 'Gym at six?' } });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.deepEqual([sent.body.message.mine, sent.body.message.text], [true, 'Gym at six?']);
  assert.equal((await s.call('GET', '/api/chat/unread', { token: ben.token })).body.unread, 1);
  const inbox = (await s.call('GET', '/api/chat', { token: ben.token })).body.chats;
  assert.deepEqual(inbox.map(c => [c.id, c.user.name, c.text, c.mine, c.unread]), [[A, 'Ana', 'Gym at six?', false, 1]]);

  // Ben opens it: he sees it as hers, marks it read, and she is told it was seen.
  const open = (await s.call('GET', '/api/chat/thread?id=' + A, { token: ben.token })).body;
  assert.equal(open.user.name, 'Ana');
  assert.deepEqual(open.messages.map(m => [m.mine, m.text]), [[false, 'Gym at six?']]);
  await s.call('POST', '/api/chat/read', { token: ben.token, body: { id: A } });
  assert.equal((await s.call('GET', '/api/chat/unread', { token: ben.token })).body.unread, 0);
  assert.equal((await s.call('GET', '/api/chat/thread?id=' + B, { token: ana.token })).body.seen, sent.body.message.id);

  // Nobody else can open the conversation: Cleo's thread with Ana is her own, and empty.
  assert.deepEqual((await s.call('GET', '/api/chat/thread?id=' + A, { token: cleo.token })).body.messages, []);

  // Only the writer takes a message back.
  const reply = (await s.call('POST', '/api/chat/send', { token: ben.token, body: { id: A, text: 'I am in' } })).body.message;
  assert.equal((await s.call('POST', '/api/chat/delete', { token: ana.token, body: { id: B, message: reply.id } })).status, 404);
  assert.equal((await s.call('POST', '/api/chat/delete', { token: ben.token, body: { id: A, message: reply.id } })).status, 200);
  assert.deepEqual((await s.call('GET', '/api/chat/thread?id=' + B, { token: ana.token })).body.messages.map(m => m.text), ['Gym at six?']);

  // A block stops messages both ways.
  await s.call('POST', '/api/social/block', { token: ben.token, body: { id: A } });
  assert.equal((await s.call('POST', '/api/chat/send', { token: ana.token, body: { id: B, text: 'Hello?' } })).status, 404, 'she cannot reach him');
  assert.equal((await s.call('POST', '/api/chat/send', { token: ben.token, body: { id: A, text: 'Hello?' } })).body.code, 'blocked');
  await s.call('POST', '/api/social/unblock', { token: ben.token, body: { id: A } });

  // The owner is told how many conversations someone has, and nothing of what they say.
  const person = await s.call('GET', '/api/owner/person?id=' + B, { token: ana.token });
  assert.equal(person.body.conversations, 1);
  assert.ok(!JSON.stringify(person.body).includes('Gym at six'));
  assert.ok(!JSON.stringify((await s.call('GET', '/api/owner/export?format=json', { token: ana.token })).body).includes('Gym at six'));

  // An account that is deleted takes its conversations with it.
  assert.equal((await s.call('POST', '/api/account/delete', { token: ben.token, body: { password: PW + ' b' } })).status, 200);
  assert.deepEqual((await s.call('GET', '/api/chat', { token: ana.token })).body.chats, []);
  assert.equal(await s.store.read('chat:' + [A, B].sort().join('|')), null);
});

test('the owner looks at one profile and at the posts, within what people were told', async () => {
  const s = server();
  const boss = await signup(s, 'Boss');
  const ann = await signup(s, 'Ann', PW + ' a');
  const pri = await signup(s, 'Pri', PW + ' p');
  const t = s.clock.t;
  // Ann shares statistics and trains; her training document holds what must never be shown.
  await s.call('POST', '/api/telemetry', { token: ann.token, body: { consent: true, platform: 'android', version: '1.0', events: [
    { t: t - 60000, type: 'event', name: 'workout.start' }, { t: t - 50000, type: 'event', name: 'workout.finish' }, { t: t - 40000, type: 'event', name: 'routine.create' },
  ] } });
  await s.store.update(['state:' + ann.user.id], ({ set }) => set('state:' + ann.user.id, { rev: 1, state: { workouts: [{ d: '2026-10-24', name: 'Secret Leg Day', entries: [] }] } }));
  await s.call('POST', '/api/social/posts', { token: ann.token, body: { text: 'Public words' } });
  await s.call('POST', '/api/social/profile', { token: pri.token, body: { private: true } });
  await s.call('POST', '/api/social/posts', { token: pri.token, body: { text: 'For my followers only' } });

  assert.equal((await s.call('GET', '/api/owner/posts', { token: ann.token })).status, 403, 'only the founder');
  const board = (await s.call('GET', '/api/owner/dashboard', { token: boss.token })).body;
  assert.equal(board.community.posts, 2);
  assert.equal(board.community.privateProfiles, 1);
  assert.equal(board.people.find(p => p.name === 'Ann').posts, 1);

  const one = (await s.call('GET', '/api/owner/person?id=' + ann.user.id, { token: boss.token })).body;
  assert.deepEqual([one.training.finished, one.training.started, one.training.routines], [1, 1, 1]);
  assert.equal(one.training.weeks[7], 1);
  assert.equal(one.social.latest[0].text, 'Public words');
  assert.equal(one.conversations, 0);
  assert.deepEqual(Object.keys(one.coachesToday).sort(), ['athena', 'calliope', 'chiron', 'hercules']);
  assert.ok(!JSON.stringify(one).includes('Secret Leg Day'), 'the training document is never read');

  // Pri shares nothing and is private: an account, counts, and no more.
  const two = (await s.call('GET', '/api/owner/person?id=' + pri.user.id, { token: boss.token })).body;
  assert.equal(two.training, null);
  assert.equal(two.social.posts, 1);
  assert.deepEqual(two.social.latest, []);

  const posts = (await s.call('GET', '/api/owner/posts', { token: boss.token })).body;
  assert.deepEqual(posts.posts.map(p => [p.name, p.text]), [['Ann', 'Public words']]);
  assert.equal(posts.hidden, 1);
  // The owner removes a post; someone else cannot.
  assert.notEqual((await s.call('POST', '/api/social/posts/delete', { token: pri.token, body: { id: posts.posts[0].id } })).status, 200);
  assert.equal((await s.call('POST', '/api/social/posts/delete', { token: boss.token, body: { id: posts.posts[0].id } })).status, 200);
  assert.deepEqual((await s.call('GET', '/api/owner/posts', { token: boss.token })).body.posts, []);
});

test('accounts: usernames, a required e-mail, the reset code by e-mail, Google sign-in', async () => {
  const mails = [];
  const tokens = {
    good: { aud: 'web.apps.googleusercontent.com', iss: 'https://accounts.google.com', exp: String(Date.parse('2026-10-24T13:00:00Z') / 1000), sub: 'g-1', email: 'Gia@Example.com', email_verified: 'true', name: 'Gia Rossi' },
    ana: { aud: 'web.apps.googleusercontent.com', iss: 'accounts.google.com', exp: String(Date.parse('2026-10-24T13:00:00Z') / 1000), sub: 'g-2', email: 'ana@example.com', email_verified: true, name: 'Ana' },
    other: { aud: 'someone-else', iss: 'accounts.google.com', exp: '9999999999', sub: 'g-3', email: 'x@example.com', email_verified: 'true' },
  };
  const fetchImpl = async (url, init) => {
    if (String(url).startsWith('https://oauth2.googleapis.com/tokeninfo')) {
      const t = tokens[decodeURIComponent(String(url).split('id_token=')[1]).replace(/^tok-/, '')];
      return t ? new Response(JSON.stringify(t), { status: 200 }) : new Response('{}', { status: 400 });
    }
    mails.push({ url, body: JSON.parse(init.body) });
    return new Response('{}', { status: 200 });
  };
  const clock = { t: Date.parse('2026-10-24T12:00:00Z') };
  const store = memoryStore();
  const app = createApp({ store, photos: memoryPhotos(), now: () => clock.t, env: { RESEND_API_KEY: 'k', MAIL_FROM: 'Olympus <no-reply@olympus.app>', GOOGLE_CLIENT_ID: 'web.apps.googleusercontent.com' }, fetchImpl });
  const call = async (method, p, body) => {
    const res = await app.handle(new Request(BASE + p, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }));
    return { status: res.status, body: await res.json() };
  };
  const cfg = (await call('GET', '/api/config')).body;
  assert.equal(cfg.google_client_id, 'web.apps.googleusercontent.com');
  assert.equal(cfg.password_reset, true);

  assert.equal((await call('POST', '/api/app/signup', { name: 'ana', password: PW })).body.code, 'email-missing');
  assert.equal((await call('POST', '/api/app/signup', { name: 'a b', password: PW, email: 'a@example.com' })).body.code, 'username-chars');
  assert.equal((await call('POST', '/api/app/signup', { name: 'admin', password: PW, email: 'a@example.com' })).body.code, 'username-reserved');
  assert.equal((await call('GET', '/api/app/username?name=Ana')).body.available, true);
  const ana = (await call('POST', '/api/app/signup', { name: 'Ana', password: PW, email: 'Ana@Example.com' })).body;
  assert.ok(ana.token);
  assert.deepEqual((await call('GET', '/api/app/username?name=ANA')).body, { available: false, code: 'name-taken', error: 'that username is taken' });
  assert.equal((await call('GET', '/api/app/username?name=x')).body.code, 'username-too-short');
  assert.equal((await call('POST', '/api/app/signup', { name: 'Ana2', password: PW, email: 'ana@example.com' })).body.code, 'email-taken');
  assert.equal((await call('POST', '/api/app/login', { identifier: 'ANA@example.com', password: PW })).status, 200, 'sign in with the e-mail');

  // Forgotten password: the same answer for an address nobody has, a code by e-mail for Ana.
  assert.deepEqual((await call('POST', '/api/app/password/forgot', { email: 'nobody@example.com' })).body, { ok: true });
  assert.equal(mails.length, 0);
  await call('POST', '/api/app/password/forgot', { email: 'ana@example.com' });
  assert.equal(mails.length, 1);
  assert.equal(mails[0].body.to[0], 'ana@example.com');
  assert.equal(mails[0].body.from, 'Olympus <no-reply@olympus.app>');
  const code = /code is: (\d{6})/.exec(mails[0].body.text)[1];
  await call('POST', '/api/app/password/forgot', { email: 'ana@example.com' });
  assert.equal(mails.length, 1, 'one e-mail a minute');
  assert.equal((await call('POST', '/api/app/password/reset', { email: 'ana@example.com', code: '000000' === code ? '111111' : '000000', password: PW + ' new' })).body.code, 'reset-invalid');
  const done = await call('POST', '/api/app/password/reset', { email: 'ana@example.com', code, password: PW + ' new' });
  assert.equal(done.status, 200);
  assert.ok(done.body.token);
  assert.equal((await call('POST', '/api/app/login', { identifier: 'Ana', password: PW })).status, 401, 'the old password is gone');
  assert.equal((await call('POST', '/api/app/login', { identifier: 'Ana', password: PW + ' new' })).status, 200);
  assert.equal((await call('POST', '/api/app/password/reset', { email: 'ana@example.com', code, password: PW + ' again' })).status, 400, 'a code works once');

  // Google: a new profile with a username made from the e-mail; the same Google id signs in to it.
  assert.equal((await call('POST', '/api/app/google', { idToken: 'tok-other-xxxxxxxxxxxxxxxx' })).body.code, 'google-invalid', 'a token for another app');
  const gia = await call('POST', '/api/app/google', { idToken: 'tok-good', ref: '' });
  assert.equal(gia.status, 401, 'too short to be a token');
  tokens['good-xxxxxxxxxxxxxxxxxxxx'] = tokens.good;
  const g1 = await call('POST', '/api/app/google', { idToken: 'tok-good-xxxxxxxxxxxxxxxxxxxx' });
  assert.equal(g1.status, 200);
  assert.equal(g1.body.created, true);
  assert.equal(g1.body.user.name, 'gia', 'from the e-mail');
  const g2 = await call('POST', '/api/app/google', { idToken: 'tok-good-xxxxxxxxxxxxxxxxxxxx' });
  assert.equal(g2.body.user.id, g1.body.user.id);
  assert.equal(g2.body.created, false);
  // Ana's e-mail was proved by the reset: Google links to her profile and her password stays.
  tokens['ana-xxxxxxxxxxxxxxxxxxxxx'] = tokens.ana;
  const g3 = await call('POST', '/api/app/google', { idToken: 'tok-ana-xxxxxxxxxxxxxxxxxxxxx' });
  assert.equal(g3.body.user.id, ana.user.id);
  assert.equal((await call('POST', '/api/app/login', { identifier: 'Ana', password: PW + ' new' })).status, 200);
  // A name made from a taken e-mail gets digits.
  assert.equal((await call('GET', '/api/app/username?name=gia')).body.available, false);
});

test('accounts: Google on a profile whose e-mail nobody proved takes its password away', async () => {
  const s = server();
  await signup(s, 'Mia');
  const env = { GOOGLE_CLIENT_ID: 'web' };
  const fetchImpl = async () => new Response(JSON.stringify({ aud: 'web', iss: 'accounts.google.com', exp: '9999999999', sub: 'g-9', email: 'mia@example.com', email_verified: 'true' }), { status: 200 });
  const app = createApp({ store: s.store, photos: s.photos, now: () => s.clock.t, env, fetchImpl });
  const res = await app.handle(new Request(BASE + '/api/app/google', { method: 'POST', body: JSON.stringify({ idToken: 'x'.repeat(40) }) }));
  assert.equal(res.status, 200);
  assert.equal((await s.call('POST', '/api/app/login', { body: { identifier: 'Mia', password: PW } })).status, 401);
});

test('account: a new e-mail address takes effect only with the code sent to it', async () => {
  const mails = [];
  const fetchImpl = async (url, init) => { mails.push(JSON.parse(init.body)); return new Response('{}', { status: 200 }); };
  const clock = { t: Date.parse('2026-10-24T12:00:00Z') };
  const app = createApp({ store: memoryStore(), photos: memoryPhotos(), now: () => clock.t, env: { RESEND_API_KEY: 'k', MAIL_FROM: 'Olympus <no-reply@olympus.app>' }, fetchImpl });
  const call = async (method, p, body, token) => {
    const res = await app.handle(new Request(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }));
    return { status: res.status, body: await res.json() };
  };
  const ana = (await call('POST', '/api/app/signup', { name: 'Ana', password: PW, email: 'ana@example.com' })).body;
  await call('POST', '/api/app/signup', { name: 'Ben', password: PW + ' b', email: 'ben@example.com' });
  const change = body => call('POST', '/api/account/email', body, ana.token);

  assert.equal((await change({ email: 'not an address', current: PW })).body.code, 'email-invalid');
  assert.equal((await change({ email: 'new@example.com' })).body.code, 'current-required');
  assert.equal((await change({ email: 'new@example.com', current: 'wrong wrong wrong' })).body.code, 'current-wrong');
  assert.equal((await change({ email: 'Ben@Example.com', current: PW })).body.code, 'email-taken');
  assert.equal(mails.length, 0, 'nothing is sent before the checks pass');

  const asked = await change({ email: 'New@Example.com', current: PW });
  assert.deepEqual(asked.body, { ok: true, pending: true, email: 'new@example.com' });
  assert.equal(mails.length, 1);
  assert.equal(mails[0].to[0], 'new@example.com', 'the code goes to the new address');
  const code = /address is: (\d{6})/.exec(mails[0].text)[1];
  const status = (await call('GET', '/api/account/password', undefined, ana.token)).body;
  assert.equal(status.email, 'ana@example.com', 'nothing changes before the code comes back');
  assert.equal(status.emailPending, 'new@example.com');
  assert.equal(status.emailCodes, true);
  assert.equal((await change({ email: 'new@example.com', current: PW })).body.code, 'wait', 'one e-mail a minute');

  const wrong = code === '000000' ? '111111' : '000000';
  assert.equal((await call('POST', '/api/account/email/confirm', { code: wrong }, ana.token)).body.code, 'code-wrong');
  const done = await call('POST', '/api/account/email/confirm', { code }, ana.token);
  assert.deepEqual(done.body, { ok: true, email: 'new@example.com' });
  assert.equal(mails.length, 2);
  assert.equal(mails[1].to[0], 'ana@example.com', 'the old address is told');
  assert.match(mails[1].text, /now new@example\.com/);
  assert.equal((await call('POST', '/api/account/email/confirm', { code }, ana.token)).body.code, 'code-none', 'a code works once');
  assert.equal((await call('POST', '/api/app/login', { identifier: 'new@example.com', password: PW })).status, 200, 'sign in with the new address');
  assert.equal((await call('POST', '/api/app/login', { identifier: 'ana@example.com', password: PW })).status, 401, 'the old one no longer signs in');

  // A code expires after 15 minutes.
  clock.t += 61000;
  await change({ email: 'third@example.com', current: PW });
  const code2 = /address is: (\d{6})/.exec(mails.at(-1).text)[1];
  clock.t += 15 * 60000 + 1;
  assert.equal((await call('POST', '/api/account/email/confirm', { code: code2 }, ana.token)).body.code, 'code-expired');
  assert.equal((await call('GET', '/api/account/password', undefined, ana.token)).body.email, 'new@example.com');

  // Wrong current passwords count towards the sign-in pause.
  for (let i = 0; i < 6; i++) await change({ email: 'x@example.com', current: 'nope nope nope' });
  assert.equal((await change({ email: 'x@example.com', current: PW })).body.code, 'locked');
});

test('account: without a mail service a new e-mail address is saved at once, unverified', async () => {
  const s = server();
  const ana = await signup(s, 'Ana');
  const r = await s.call('POST', '/api/account/email', { token: ana.token, body: { email: 'other@example.com', current: PW } });
  assert.deepEqual(r.body, { ok: true, email: 'other@example.com' });
  const st = (await s.call('GET', '/api/account/password', { token: ana.token })).body;
  assert.equal(st.email, 'other@example.com');
  assert.equal(st.emailCodes, false);
});

// Bug audit 2026-12-21, finding 1. The Postgres pool has three connections, so a request holding a
// document's lock must do all its work over that one connection (store.js). Asking for another while
// two requests queue on the same lock stopped the whole function until the statement timeout.
test('nothing asks for a second connection while it holds a lock, and looking at the feed takes none', async () => {
  const inside = new AsyncLocalStorage(), tx = { held: true }, bad = [], locked = [];
  const base = memoryStore(), files = memoryPhotos();
  const outside = what => { if (inside.getStore()) bad.push(what); };
  const store = {
    read: k => { outside('read ' + k); return base.read(k); },
    update: (keys, fn) => {
      outside('update ' + keys); locked.push(...keys);
      return base.update(keys, h => inside.run(true, () => fn({ ...h, tx })));
    },
  };
  let overTx = 0;
  const photos = {
    put: (name, bytes, type, t) => { if (t === tx) overTx++; else outside('photo put ' + name); return files.put(name, bytes); },
    get: name => { outside('photo get ' + name); return files.get(name); },
    del: name => { outside('photo del ' + name); return files.del(name); },
  };
  const app = createApp({ store, photos });
  const call = async (method, p, token, body) => {
    const res = await app.handle(new Request(BASE + p, { method, headers: token ? { Authorization: 'Bearer ' + token } : {}, body: body && JSON.stringify(body) }));
    return { status: res.status, body: res.headers.get('content-type')?.includes('json') ? await res.json() : null };
  };
  const ana = (await call('POST', '/api/app/signup', null, { name: 'Ana', password: PW, email: 'ana@example.com' })).body;
  const ben = (await call('POST', '/api/app/signup', null, { name: 'Ben', password: PW, email: 'ben@example.com' })).body;
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const up = await call('POST', '/api/social/photos', ana.token, { data: png });
  assert.equal(up.status, 200);
  assert.equal(overTx, 1, 'the photo is written over the connection already held');
  const post = await call('POST', '/api/social/posts', ana.token, { text: 'hi', photos: [up.body.id] });
  assert.equal(post.status, 200);
  assert.equal((await call('POST', '/api/chat/send', ben.token, { id: ana.user.id, text: 'hey' })).status, 200);

  locked.length = 0;
  for (const p of ['feed', 'discover', 'suggested', 'notifications', 'requests', 'blocked', 'muted', 'search?q=an', 'profile?id=' + ana.user.id, 'post?id=' + post.body.post.id, 'photo?id=' + up.body.id, 'connections?kind=followers&id=' + ana.user.id]) {
    assert.equal((await call('GET', '/api/social/' + p, ana.token)).status, 200, p);
  }
  assert.equal((await call('GET', '/api/chat', ana.token)).status, 200);
  assert.deepEqual(locked, [], 'reading takes no lock');
  assert.equal((await call('POST', '/api/social/posts/delete', ana.token, { id: post.body.post.id })).status, 200);
  assert.deepEqual(bad, []);
});
