// Olympus on Supabase: the Claude, ChatGPT and Gemini connector. A remote MCP server (Streamable HTTP)
// that lets Claude, ChatGPT, Gemini or any MCP client read one profile's training: routines, workouts, body weight,
// estimated 1RMs, muscle balance; and change it the way the athlete does in the app (log and
// correct workouts and weigh-ins, routines, the week plan: mcp/src/write-tools.js). The read tools
// are the stdio server's (mcp/src/tools.js), spoken over HTTP by mcp/src/remote.js.
//
// A change is saved the way the app's own push is (core.js PUT /api/data): under the document's
// lock, stamped as an updated app stamps (stampChange, then stampPut for a writer that stamps),
// with a new revision and write id. A phone sees the revision move, merges, and keeps both.
//
// It runs as its own Edge Function (supabase/functions/olympus-mcp), so the app's function does
// not load the exercise library and the tools on every cold start, and a fault here cannot take
// the app's sign-in or sync down with it.
//
// Which profile: the connector address the app hands out (core.js, /api/connector) ends in a
// random token, and the account keeps only its SHA-256; Claude, ChatGPT and Gemini get one address each.
// Claude's custom connectors and ChatGPT's custom MCP servers ("No authentication") take an
// address and, without OAuth, nothing else, so the address is the credential, the same way a
// calendar's private feed address is. Settings shows when it was last used and replaces or
// removes it in one tap; "Sign out everywhere" removes it too. A client that can send headers
// may send the token as "Authorization: Bearer <token>" to the bare address instead.
import crypto from 'node:crypto';
import { answerBody } from '../../../mcp/src/remote.js';
import { commitChange } from '../../../mcp/src/write-tools.js';
import { TOKEN_RE, tokenHash, CONNECTOR_SLOTS } from './connector-token.js';
import { stampPut } from './sync-stamps.js';

const MAX_BODY = 1024 * 1024;
const USED_EVERY_MS = 3600000;      // "last used" is written at most once an hour per profile
const WID_KEEP = 50;                // core.js WID_KEEP

const usersOf = db => (Array.isArray(db?.users) ? db.users : []);
// The training document without the sync bookkeeping that only the server reads.
const training = doc => {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return null;
  const { _unstamped, _prior, _wids, ...rest } = doc;
  return rest;
};

function tokenOf(req, url) {
  const auth = req.headers.get('authorization') || '';
  if (auth.startsWith('Bearer ')) {
    const t = auth.slice(7).trim();
    if (TOKEN_RE.test(t)) return t;
  }
  const last = url.pathname.split('/').filter(Boolean).pop() || '';
  return TOKEN_RE.test(last) ? last : null;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID',
  'Access-Control-Expose-Headers': 'Mcp-Session-Id',
};
const json = (status, body, extra = {}) => new Response(body == null ? null : JSON.stringify(body), {
  status,
  headers: { ...CORS, ...(body == null ? {} : { 'Content-Type': 'application/json; charset=utf-8' }), 'Cache-Control': 'no-store', ...extra },
});

export function createConnector({ store, now = () => Date.now() }) {
  // The profile and which of its addresses (Claude's, ChatGPT's or Gemini's) the token is.
  async function profileOf(token) {
    const h = tokenHash(token);
    const slots = Object.values(CONNECTOR_SLOTS);
    for (const user of usersOf(await store.read('db'))) {
      const slot = slots.find(s => user[s]?.h === h);
      if (slot) return user.disabled ? null : { user, slot };
    }
    return null;
  }

  async function markUsed(user, slot) {
    if (now() - (user[slot].used || 0) < USED_EVERY_MS) return;
    await store.update(['db'], ({ get, set }) => {
      const db = get('db');
      const u = usersOf(db).find(x => x.id === user.id);
      // Only the token this request came with: a replaced or removed one is not revived.
      if (!u || u[slot]?.h !== user[slot].h) return;
      u[slot].used = now();
      set('db', db);
    });
  }

  async function handle(req) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'Access-Control-Max-Age': '86400' } });

    const token = tokenOf(req, url);
    // An unknown address answers 404, not 401: a 401 sends MCP clients looking for an OAuth
    // server, and there is none to find. Replaced and removed addresses land here too.
    const found = token ? await profileOf(token) : null;
    if (!found) return json(404, { error: 'this Olympus connector address is not active. Make a new one in the app: Settings, Connected apps.' });
    const { user, slot } = found;

    // No server-to-client stream and no session to end (mcp/src/remote.js).
    if (req.method === 'GET' || req.method === 'DELETE') return json(405, { error: 'method not allowed' }, { Allow: 'POST' });
    if (req.method !== 'POST') return json(405, { error: 'method not allowed' }, { Allow: 'POST' });

    const text = await req.text();
    if (text.length > MAX_BODY) return json(413, { error: 'request too large' });

    const load = async () => ({
      state: training(await store.read('state:' + user.id)),
      user: { id: user.id, name: user.name, created: user.created || null },
    });
    const change = async (tool, args) => {
      const docKey = 'state:' + user.id;
      let result;
      await store.update([docKey], ({ get, set }) => {
        const cur = get(docKey);
        const at = now();
        const made = commitChange(cur, tool, args, at);
        const next = made.next;
        stampPut(cur, next, { stamped: true, now: at });
        next._rev = (cur?._rev || 0) + 1;
        next._wids = [...(Array.isArray(cur?._wids) ? cur._wids : []), ...(cur?._wid ? [cur._wid] : [])]
          .filter(x => typeof x === 'string').slice(-WID_KEEP);
        next._wid = crypto.randomBytes(8).toString('hex');
        set(docKey, next);
        result = made.result;
      });
      return result;
    };
    const { status, body } = await answerBody(text, { load, change });
    try { await markUsed(user, slot); } catch (e) { console.error('connector: last used', e); }
    return json(status, body);
  }

  return { handle };
}
