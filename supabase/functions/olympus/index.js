// Olympus on Supabase: the Edge Function's entry point. Deployed with JWT verification off,
// because the app carries Olympus's own session token, not a Supabase one (core.js checks it).
import { createApp } from './core.js';
import { store, photos } from './store.js';

// Hercules reads its provider key and model from the function's secrets (HERCULES_API_KEY, ...).
// GOOGLE_CLIENT_ID is the Web client ID of Google Cloud project olympus-516118: public by design
// (it ships inside every Google sign-in request), so it has a default here; a function secret of
// the same name overrides it.
const GOOGLE_WEB_CLIENT_ID = '1025743200967-iec7j43d18u3n12fv87t495avekqahsh.apps.googleusercontent.com';
const app = createApp({ store, photos, env: { GOOGLE_CLIENT_ID: GOOGLE_WEB_CLIENT_ID, ...Deno.env.toObject() } });
Deno.serve(req => app.handle(req));
