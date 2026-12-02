/* "Reset everything" stamps the profile with `resetAt` (and `resetIds`, the names it wiped). The
   stamp only moves forward on the server: a write without it, or with an older one — a client from
   before it, a backup restored over the profile — keeps the stored one, so the devices that saw
   the reset do not take the restored copy for one from before it and wipe it again. Real
   server.js in a child. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const UID = 'u_reset_1';

function mintSession(uid, sv = 0) {
  const payload = `${uid}:${Date.now() + 86400000}:${sv}`;
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
}
const headers = () => ({ Cookie: `gymsid=${mintSession(UID)}`, 'Content-Type': 'application/json' });

async function startServer(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-reset-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({
    users: [{ id: UID, name: 'One', created: new Date().toISOString() }], creds: [], subs: [], invites: []
  }));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost' }
  });
  const h = { log: '', dataDir };
  child.stdout.on('data', d => h.log += d);
  child.stderr.on('data', d => h.log += d);
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  h.port = await boundPort(child, () => h.log);
  h.api = `http://127.0.0.1:${h.port}`;
  return h;
}

test('PUT /api/data keeps the reset stamp when a write lacks it or carries an older one', async t => {
  const h = await startServer(t);
  const put = async body => {
    const r = await fetch(`${h.api}/api/data`, { method: 'PUT', headers: headers(), body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const onDisk = () => JSON.parse(fs.readFileSync(path.join(h.dataDir, `state-${UID}.json`), 'utf8'));
  const ids = { workouts: ['w-old'] };

  // the reset
  let r = await put({ state: { _ts: 100, workouts: [], routines: [], resetAt: 5000, resetIds: ids } });
  assert.equal(r.status, 200);
  assert.equal(onDisk().resetAt, 5000);

  // a backup restored over it, with no stamp: its workouts land, the stamp stays
  r = await put({ state: { _ts: 50, workouts: [{ id: 'w-old', d: '2026-01-01' }], routines: [] } });
  assert.equal(r.status, 200);
  assert.deepEqual(onDisk().workouts.map(w => w.id), ['w-old']);
  assert.equal(onDisk().resetAt, 5000);
  assert.deepEqual(onDisk().resetIds, ids);

  // an older stamp does not take it back either
  r = await put({ state: { _ts: 60, workouts: [], routines: [], resetAt: 10, resetIds: { workouts: ['x'] } }, baseRev: 2 });
  assert.equal(r.status, 200);
  assert.equal(onDisk().resetAt, 5000);
  assert.deepEqual(onDisk().resetIds, ids);

  // a later reset moves it forward
  r = await put({ state: { _ts: 70, workouts: [], routines: [], resetAt: 9000, resetIds: { workouts: ['w-new'] } } });
  assert.equal(r.status, 200);
  assert.equal(onDisk().resetAt, 9000);
  assert.deepEqual(onDisk().resetIds, { workouts: ['w-new'] });
});

test('PUT /api/data: a profile never reset gets no stamp', async t => {
  const h = await startServer(t);
  const r = await fetch(`${h.api}/api/data`, { method: 'PUT', headers: headers(), body: JSON.stringify({ state: { _ts: 1, workouts: [], routines: [] } }) });
  assert.equal(r.status, 200);
  const doc = JSON.parse(fs.readFileSync(path.join(h.dataDir, `state-${UID}.json`), 'utf8'));
  assert.equal('resetAt' in doc, false);
  assert.equal('resetIds' in doc, false);
});

// 2026-12-02: one confirmed "Reset everything" emptied a profile of 445 workouts on a host with no
// database backups, and nothing kept a copy. The write that carries a reset now keeps the profile
// it replaces (prereset-<uid>.json), the app can fetch it to import it back, and a later reset of
// the already empty profile does not overwrite it.
test('a reset keeps the profile it empties, hands it back, and a second reset leaves that copy', async t => {
  const h = await startServer(t);
  const call = async (method, p, body) => {
    const r = await fetch(`${h.api}${p}`, { method, headers: headers(), body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const workouts = [{ id: 'w1', d: '2026-11-01' }, { id: 'w2', d: '2026-11-03' }];
  assert.equal((await call('PUT', '/api/data', { state: { _ts: 10, workouts, routines: [{ id: 'r1', name: 'Push' }] } })).status, 200);
  assert.deepEqual((await call('GET', '/api/data/prereset')).body, { state: null }, 'nothing kept before any reset');

  // An ordinary write that drops a workout keeps nothing: only a newer reset stamp does.
  assert.equal((await call('PUT', '/api/data', { state: { _ts: 11, workouts, routines: [{ id: 'r1', name: 'Push' }] } })).status, 200);
  assert.equal(fs.existsSync(path.join(h.dataDir, `prereset-${UID}.json`)), false);

  // the reset
  assert.equal((await call('PUT', '/api/data', { state: { _ts: 100, workouts: [], routines: [], resetAt: 5000, resetIds: { workouts: ['w1', 'w2'] } } })).status, 200);
  const kept = (await call('GET', '/api/data/prereset')).body;
  assert.equal(kept.workouts, 2);
  assert.equal(kept.routines, 1);
  assert.equal(kept.resetAt, 5000);
  assert.deepEqual(kept.state.workouts.map(w => w.id), ['w1', 'w2']);
  assert.equal('_prior' in kept.state || '_unstamped' in kept.state, false, 'handed over as the client reads a profile');

  // Writes after the reset carry the same stamp and keep nothing new; a second reset of the empty
  // profile does not replace the copy of the first.
  assert.equal((await call('PUT', '/api/data', { state: { _ts: 101, workouts: [], routines: [], resetAt: 5000 } })).status, 200);
  assert.equal((await call('PUT', '/api/data', { state: { _ts: 102, workouts: [], routines: [], resetAt: 9000 } })).status, 200);
  assert.equal((await call('GET', '/api/data/prereset')).body.workouts, 2);

  // Dropped on request.
  assert.equal((await call('DELETE', '/api/data/prereset')).status, 200);
  assert.deepEqual((await call('GET', '/api/data/prereset')).body, { state: null });
});
