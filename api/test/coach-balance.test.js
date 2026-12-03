/* The personal structural balance (hercules.js handleBalance): the catalogue and the model's
   choice made safe, the two steps, the allowance, and the Supabase route with a stand-in provider. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { herculesConfig, handleBalance, parseBalance, cleanCatalogue, BALANCE } from '../hercules.js';
import { createApp, memoryStore, memoryPhotos } from '../../supabase/functions/olympus/core.js';

const fakeFetch = (answers, seen = []) => async (url, init) => {
  const body = JSON.parse(init.body);
  seen.push({ model: body.model, messages: body.messages, temperature: body.temperature });
  const a = answers.shift() || { status: 200, reply: 'ok' };
  return { ok: a.status === 200, status: a.status, statusText: 'x', json: async () => (a.status === 200 ? { choices: [{ message: { content: a.reply } }] } : { error: { message: 'nope' } }) };
};

const CATALOGUE = [
  { id: 'upper', about: 'Pressing and pulling', roles: [{ id: 'upper__bench', label: 'Close-grip bench', anchor: true }, { id: 'upper__dips', label: 'Dips' }, { id: 'upper__curl', label: 'Curl' }] },
  { id: 'legs', about: 'Legs', excludes: ['pl'], roles: [{ id: 'legs__squat', label: 'Squat', anchor: true }, { id: 'legs__clean', label: 'Power clean' }] },
  { id: 'pl', about: 'Powerlifting', excludes: ['legs'], roles: [{ id: 'pl__squat', label: 'Squat', anchor: true }, { id: 'pl__bench', label: 'Bench' }] },
];

test('the catalogue keeps ids, short labels and anchors only', () => {
  const c = cleanCatalogue([...CATALOGUE, { id: '1bad', roles: [{ id: 'x' }] }, { id: 'empty', roles: [] }, { id: 'odd', roles: [{ id: 'a b' }, { id: 'ok', label: 'x'.repeat(200), anchor: 'yes' }] }]);
  assert.deepEqual(c.map(g => g.id), ['upper', 'legs', 'pl', 'odd']);
  assert.deepEqual(c[3].roles, [{ id: 'ok', label: 'x'.repeat(80), anchor: false }]);
  assert.deepEqual(c[1].excludes, ['pl']);
});

test('the choice is checked against the catalogue: unknown ids out, anchors back, exclusions kept', () => {
  const cat = cleanCatalogue(CATALOGUE);
  const r = parseBalance('```json\n' + JSON.stringify({
    summary: 'Bench and legs.',
    groups: [
      { id: 'pl', roles: ['pl__bench'] },
      { id: 'legs', roles: ['legs__clean'] },       // excluded by pl, chosen first
      { id: 'upper', roles: ['upper__dips', 'upper__made_up', 'pl__bench'] },
      { id: 'ghost', roles: ['x'] },
    ],
    reasons: { pl__bench: 'Your competition lift.', legs__clean: 'dropped', upper__dips: ' Lockout\n strength. ', constructor: 'x' },
    targets: { pl__bench: 200 },
  }) + '\n```', cat);
  assert.deepEqual(r.groups, [{ id: 'pl', roles: ['pl__squat', 'pl__bench'] }, { id: 'upper', roles: ['upper__bench', 'upper__dips'] }]);
  assert.deepEqual(r.reasons, { pl__bench: 'Your competition lift.', upper__dips: 'Lockout strength.' });
  assert.equal(r.summary, 'Bench and legs.');
  assert.equal('targets' in r, false);
  // only an anchor, or nothing known, is not a choice
  assert.equal(parseBalance(JSON.stringify({ groups: [{ id: 'pl', roles: ['pl__squat'] }] }), cat), null);
  assert.equal(parseBalance('no json here', cat), null);
  assert.equal(parseBalance('{"groups": "x"}', cat), null);
});

test('describe and build: one use each, the right prompt, nothing counted when the model fails', async () => {
  let doc = null;
  const quota = async fn => { doc = fn(doc); };
  const config = { ...herculesConfig({ HERCULES_API_KEY: 'k' }, 'chiron'), fallback: '' };
  const user = { id: 'u1', name: 'ada' };
  const now = Date.parse('2026-12-03T10:00:00Z');
  const seen = [];
  const d = await handleBalance({ user, body: { mode: 'describe', context: 'How they train: powerlifting.', lang: 'it' }, config, quota, now, fetchImpl: fakeFetch([{ status: 200, reply: 'Ti alleni per il powerlifting.' }], seen) });
  assert.deepEqual(d, { text: 'Ti alleni per il powerlifting.', left: BALANCE.perDay - 1 });
  assert.match(seen[0].messages[0].content, /never invent/);
  assert.match(seen[0].messages[1].content, /Italian/);
  const b = await handleBalance({ user, body: { mode: 'build', text: 'Powerlifting, meet in March.', catalogue: CATALOGUE }, config, quota, now,
    fetchImpl: fakeFetch([{ status: 200, reply: JSON.stringify({ summary: 'S', groups: [{ id: 'pl', roles: ['pl__bench'] }], reasons: {} }) }], seen) });
  assert.deepEqual(b.groups, [{ id: 'pl', roles: ['pl__squat', 'pl__bench'] }]);
  assert.equal(b.left, BALANCE.perDay - 2);
  assert.match(seen[1].messages[1].content, /"pl__bench"/);
  assert.equal(seen[1].temperature, 0.2);
  // an unusable answer is an error, and the use is given back
  await assert.rejects(handleBalance({ user, body: { mode: 'build', text: 'x', catalogue: CATALOGUE }, config, quota, now, fetchImpl: fakeFetch([{ status: 200, reply: 'Sure! Here you go.' }]) }), e => e.code === 'hercules-failed' && e.status === 502);
  await assert.rejects(handleBalance({ user, body: { mode: 'describe', context: 'x' }, config, quota, now, fetchImpl: fakeFetch([{ status: 500 }]) }), e => e.code === 'hercules-failed');
  assert.equal(doc.used.u1, 2);
  // bad requests cost nothing
  await assert.rejects(handleBalance({ user, body: { mode: 'other' }, config, quota, now }), e => e.status === 400);
  await assert.rejects(handleBalance({ user, body: { mode: 'build', text: 'x', catalogue: [] }, config, quota, now }), e => e.status === 400);
  await assert.rejects(handleBalance({ user, body: { mode: 'describe', context: ' ' }, config, quota, now }), e => e.status === 400);
  assert.equal(doc.used.u1, 2);
  await assert.rejects(handleBalance({ user, body: { mode: 'describe', context: 'x' }, config: { ...config, key: '' }, quota, now }), e => e.code === 'hercules-off');
});

test('the allowance runs out at BALANCE.perDay', async () => {
  let doc = null;
  const quota = async fn => { doc = fn(doc); };
  const config = herculesConfig({ HERCULES_API_KEY: 'k' }, 'chiron');
  const now = Date.parse('2026-12-03T10:00:00Z');
  for (let i = 0; i < BALANCE.perDay; i++) await handleBalance({ user: { id: 'u' }, body: { mode: 'describe', context: 'x' }, config, quota, now, fetchImpl: fakeFetch([]) });
  await assert.rejects(handleBalance({ user: { id: 'u' }, body: { mode: 'describe', context: 'x' }, config, quota, now, fetchImpl: fakeFetch([]) }), e => e.status === 429 && e.code === 'hercules-limit');
});

test('Supabase: POST /api/coach/balance is signed in only and answers both steps', async () => {
  const seen = [];
  const app = createApp({ store: memoryStore(), photos: memoryPhotos(), now: () => Date.parse('2026-12-03T10:00:00Z'), env: { HERCULES_API_KEY: 'k' },
    fetchImpl: fakeFetch([{ status: 200, reply: 'You train for powerlifting.' }], seen) });
  const call = async (body, token) => {
    const res = await app.handle(new Request('https://x.supabase.co/functions/v1/olympus/api/coach/balance', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) }));
    return { status: res.status, body: await res.json() };
  };
  assert.equal((await call({ mode: 'describe', context: 'x' })).status, 401);
  const signup = await app.handle(new Request('https://x.supabase.co/functions/v1/olympus/api/app/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'ada_lifts', email: 'ada@example.com', password: 'correct horse battery staple' }) }));
  const { token } = await signup.json();
  const r = await call({ mode: 'describe', context: 'How they train: powerlifting.' }, token);
  assert.equal(r.status, 200);
  assert.equal(r.body.text, 'You train for powerlifting.');
  assert.equal((await call({ mode: 'nope' }, token)).status, 400);
});
