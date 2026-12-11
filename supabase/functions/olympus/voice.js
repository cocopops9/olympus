// Copied from api/voice.js by scripts/supabase-bundle.mjs. Edit that file, then run the script.
// Olympus: the coaches' ears and voice, on the server.
//
// Ears: what the phone recorded (a short clip, webm/opus or mp4/aac) is written out by Whisper on
// Groq, the provider the coaches already use (HERCULES_API_KEY or GROQ_API_KEY): accurate in every
// language and the same on every phone. Android's own recogniser, asked from the app, failed on
// many phones with a bare "client side error".
//
// Voice: Chiron speaks with a deep, gravelly man's voice, Hercules a firm man's, Athena a woman's,
// in the language of the app. Two sources, the first the server has a key for:
//   Google Cloud Text-to-Speech, Chirp 3 HD voices (GOOGLE_TTS_API_KEY, needs a billing account);
//   Gemini speech generation, the same voices (GEMINI_API_KEY, a free key from Google AI Studio,
//   no card, within the free quota).
// With neither, or when they fail, the phone reads with its own voices (lib/voice.js).
//
// Shared by api/server.js and the Supabase function.

export class VoiceError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}

export const VOICE_LIMITS = Object.freeze({ clipBytes: 2_000_000, textChars: 900 });

const MIME = { webm: 'audio/webm', ogg: 'audio/ogg', mp4: 'audio/mp4', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', mpeg: 'audio/mpeg' };
const extOf = type => {
  const t = String(type || '').toLowerCase();
  if (t.includes('webm')) return 'webm';
  if (t.includes('ogg')) return 'ogg';
  if (t.includes('mp4') || t.includes('m4a') || t.includes('aac')) return 'mp4';
  if (t.includes('wav')) return 'wav';
  if (t.includes('mpeg') || t.includes('mp3')) return 'mpeg';
  return null;
};
const langOf = v => (/^[a-z]{2}/i.test(String(v || '')) ? String(v).slice(0, 2).toLowerCase() : null);

function bytesOf(data) {
  const b64 = String(data || '').replace(/^data:[^,]*,/, '');
  if (!b64 || b64.length > VOICE_LIMITS.clipBytes * 1.4) throw new VoiceError(413, 'the recording is too long', 'clip-large');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  if (out.length < 600) throw new VoiceError(400, 'the recording is empty', 'clip-empty');
  return out;
}


/**
 * The text of a verbose Whisper answer without the stretches it made up: Whisper's own signs of an
 * invention are a stretch that is mostly silence yet worded with low confidence, and one whose text
 * compresses far too well (the same words over and over). These are the thresholds Whisper itself
 * uses to decide that a stretch failed (no_speech 0.6 with logprob under -1; compression over 2.4).
 */
export function believable(j) {
  const segs = Array.isArray(j?.segments) ? j.segments : null;
  if (!segs) return String(j?.text || '').trim();
  return segs.filter(s => {
    const silent = Number(s?.no_speech_prob) > 0.6 && Number(s?.avg_logprob) < -1;
    const repeats = Number(s?.compression_ratio) > 2.4;
    const unsure = Number(s?.avg_logprob) < -1.2;
    return !silent && !repeats && !unsure;
  }).map(s => String(s?.text || '').trim()).filter(Boolean).join(' ').trim();
}

/** A transcript that is a loop: one word making up much of a long text ("barbell, barbell, ..."). */
export function looping(text) {
  const w = String(text).toLowerCase().match(/[\p{L}\p{N}']+/gu) || [];
  if (w.length < 8) return false;
  const n = {};
  for (const x of w) n[x] = (n[x] || 0) + 1;
  const top = Math.max(...Object.values(n));
  return top >= 4 && top / w.length > 0.2 || (String(text).match(/,/g) || []).length >= 6;
}

/** The words in a recorded clip ({ data: base64, type, lang }), or '' when nothing was said. */
/**
 * The language Whisper heard (verbose_json gives its English name, "english"), as an app language
 * code, or '' when it is none of the app's. A code ("it") is taken as it is.
 */
export function spokenLang(whisper) {
  const v = String(whisper || '').trim().toLowerCase();
  if (!v) return '';
  if (Object.hasOwn(LANG_NAME, v)) return v;
  return Object.keys(LANG_NAME).find(k => LANG_NAME[k].toLowerCase() === v) || '';
}

/** transcribeWithLang's text only. */
export async function transcribe(input = {}, opts = {}) { return (await transcribeWithLang(input, opts)).text; }

/**
 * What was said in a clip, and the language it was said in: { text, lang }. `lang` is Whisper's
 * finding (spokenLang), '' when Whisper did not answer; the coach is told to answer in it, since
 * the app's own language is not always the one spoken (hercules.js answerIn).
 */
export async function transcribeWithLang({ data, type, lang, hint, draft = false } = {}, { key, baseUrl = 'https://api.groq.com/openai/v1', model = 'whisper-large-v3', fixModel = 'llama-3.3-70b-versatile', geminiKey = '', geminiModel = '', hearGraceMs = HEAR_GRACE_MS, fetchImpl = globalThis.fetch } = {}) {
  if (!key) throw new VoiceError(503, 'voice is not set up on this server', 'voice-off');
  const ext = extOf(type);
  if (!ext) throw new VoiceError(400, 'unknown recording format', 'clip-format');
  const bytes = bytesOf(data);
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: MIME[ext] }), 'clip.' + ext);
  form.append('model', model);
  // verbose_json: each stretch of the clip comes with how sure Whisper was of it.
  form.append('response_format', 'verbose_json');
  form.append('temperature', '0');
  // Whisper finds the language itself: the app's language is not always the one spoken (the app in
  // English, the questions in Italian, 2026-11-22), and told the wrong one Whisper translates or
  // garbles what was said. The app's language stays a hint for Gemini and the correction. No
  // prompt: given a list of words, Whisper fills an unclear clip with that list ("barbell bench
  // press, barbell squat, ..."), so the person's exercises go to the correction below, never to the
  // recogniser.
  const l = langOf(lang);
  const words = String(hint || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 500);
  // Gemini hears the same clip at the same time (it can use what a gym talk is about, which Whisper
  // cannot); its answer is the one used when it comes, Whisper's (corrected) when it does not.
  // A draft (the phone's live transcript while the person is still talking, lib/voice.js) is
  // Whisper's words alone: it is shown and replaced within a second or two, so it spends neither
  // Gemini's quota nor a correction. The clip that ends the question is heard in full.
  const heard = !draft && geminiKey && GEMINI_HEARS.includes(ext) ? geminiHear({ data: String(data || '').replace(/^data:[^,]*,/, ''), mime: MIME[ext], lang: l, words }, { key: geminiKey, model: geminiModel, fetchImpl }).catch(() => null) : Promise.resolve(null);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetchImpl(baseUrl.replace(/\/+$/, '') + '/audio/transcriptions', { method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: form, signal: ctl.signal });
    if (!r.ok) {
      const why = await r.text().catch(() => '');
      console.error('transcribe', r.status, why.slice(0, 300));
      const g = await heard;
      if (g) return { text: g, lang: '' };
      throw new VoiceError(502, 'the transcription service did not answer', 'stt-failed');
    }
    const j = await r.json();
    const text = believable(j);
    const said = spokenLang(j?.language);
    const out = t => ({ text: t, lang: t ? said : '' });
    // Whisper's well-known inventions over silence or noise.
    const invented = /^(\[.*\]|\(.*\)|thank you\.?|thanks for watching!?|grazie(?: a tutti)?\.?|sottotitoli .*|gracias\.?|merci\.?|you)$/i.test(text);
    if (looping(text)) console.error('transcribe: a loop of words dropped', text.slice(0, 120));
    if (draft) return out(text && !invented && !looping(text) ? text : '');
    if (!text || invented || looping(text)) {
      // Whisper kept nothing, but the phone sends a clip only once it has heard a voice: Gemini,
      // hearing the same clip, is waited for (it gives up by itself, geminiHear) rather than the
      // question being dropped as silence. The only session after the streamed voice (2026-11-27
      // 19:46) lost its question this way: Whisper back in 0.37 s with nothing kept, Gemini still
      // hearing, the person left waiting with no answer.
      const g = await within(heard, HEAR_EMPTY_WAIT_MS);
      console.error('transcribe: whisper kept nothing (' + (j?.segments?.length ?? '?') + ' segments, "' + String(j?.text || '').trim().slice(0, 60) + '"); gemini ' + (g ? 'heard it' : g === '' ? 'heard nobody' : 'did not answer'));
      return g ? { text: g, lang: '' } : out('');
    }
    // Gemini gets a short grace after Whisper, not the whole of its own time: a model that is slow or
    // overloaded used to hold every question for 9 s (measured in the server's logs, 2026-11-03).
    // Its answer is used when it is there in time; Whisper's, corrected, when it is not. A model that
    // fails or is late rests (geminiHear), so the clips after it do not wait at all.
    // Gemini already there: no correction asked. Otherwise the correction starts now, beside that
    // grace rather than after it, so a question waits for the longer of the two, not for both one
    // after the other (up to 1.5 s plus a model's answer). The price: a correction asked for
    // nothing when Gemini answers within the grace.
    const ready = await within(heard, 0);
    if (ready != null) { hearOnTime = Date.now(); return out(ready); }
    const fixing = mended(text.slice(0, 600), { lang: l, words }, { key, baseUrl, model: fixModel, fetchImpl });
    // The grace is given only while Gemini has lately been on time: in the function's log
    // (2026-11-22) it answered within the grace on none of 51 clips, and the grace added 1.5 s to
    // 23 of them. Not yet on time here: Whisper's words now, and Gemini's lateness is watched, so a
    // Gemini that answers within the grace earns it for the next clips. A miss takes it away.
    if (Date.now() - hearOnTime > HEAR_TRUST_MS) {
      const t = Date.now();
      heard.then(v => { if (v != null && Date.now() - t <= hearGraceMs) hearOnTime = Date.now(); }, () => {});
      return out(await fixing);
    }
    const g = await within(heard, hearGraceMs);
    if (g != null) { hearOnTime = Date.now(); return out(g); }
    hearOnTime = 0;
    return out(await fixing);
  } finally { clearTimeout(timer); }
}

// How long Gemini may take after Whisper has answered, before Whisper's words are used.
const HEAR_GRACE_MS = 1500;
// How long Gemini is waited for when Whisper kept nothing of a clip with a voice in it: as long as
// geminiHear's own limit (5 s), since the alternative is a question lost.
const HEAR_EMPTY_WAIT_MS = 5000;
// How long an answer on time keeps Gemini trusted with that grace (an assumption: about one
// conversation with a coach), and when it last was on time.
const HEAR_TRUST_MS = 10 * 60 * 1000;
let hearOnTime = 0;
// What a promise gives, or null when it has not given it within `ms`.
const within = (promise, ms) => new Promise(resolve => {
  const timer = setTimeout(() => resolve(null), ms);
  promise.then(v => { clearTimeout(timer); resolve(v); }, () => { clearTimeout(timer); resolve(null); });
});

// Formats Gemini takes as audio: WAV (what the app sends), MP3, Ogg. Not WebM.
const GEMINI_HEARS = ['wav', 'mpeg', 'ogg'];
// The 2.5 models answer 404 ("no longer available to new users"), so they are not asked.
// gemini-3.8-flash-lite answered 404 ("not found") to all 19 clips it was asked about (2026-11-22).
const HEAR_MODELS = ['gemini-3.8-flash'];
const hearResting = new Map();   // model -> time it may be asked again (out of quota, or not there)
export const _clearHearResting = () => { hearResting.clear(); hearOnTime = 0; };

/**
 * What a person said to their coach, heard by Gemini from the audio itself and the context: a gym,
 * training, their own exercises. Returns the text, '' when it heard nobody, or null when it could not
 * (no quota, no model, no answer): the caller then relies on Whisper.
 */
export async function geminiHear({ data, mime = 'audio/wav', lang, words }, { key, model, fetchImpl, now = Date.now() }) {
  const all = [model, ...HEAR_MODELS].filter((m, i, a) => m && a.indexOf(m) === i);
  const ready = all.filter(m => (hearResting.get(m) || 0) <= now);
  const prompt = [
    `A person is speaking to their strength and conditioning coach during a workout, most likely in ${LANG_NAME[lang] || 'their own language'} (they may have an accent, and the room may be noisy or echo). Write down exactly what they said, in the language they spoke, as one line, and nothing else.`,
    'Use what they are likely talking about to choose between words that sound alike: training, exercises, sets, reps, weights, rest, muscles, pain, goals, their past workouts and progress. A sensible question or remark to a coach is far more likely than a strange sentence. Do not answer them, translate, explain or add anything.',
    words ? `Their exercises and words: ${words}` : '',
    'If nobody is speaking, or it is only noise, answer with the single word NOTHING.',
  ].filter(Boolean).join('\n');
  const body = JSON.stringify({
    contents: [{ parts: [{ text: prompt }, { inlineData: { mimeType: mime, data } }] }],
    generationConfig: { temperature: 0, maxOutputTokens: 1024 },
  });
  for (const m of ready) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 5000);
    try {
      const r = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body, signal: ctl.signal,
      });
      if (!r.ok) {
        console.error('gemini hear', m, r.status, (await r.text().catch(() => '')).slice(0, 120));
        if (r.status === 429 || r.status >= 500) hearResting.set(m, now + REST_MS);
        else if (r.status === 404 || r.status === 400) hearResting.set(m, now + 6 * 3600 * 1000);
        continue;
      }
      const j = await r.json();
      const parts = j?.candidates?.[0]?.content?.parts || [];
      let out = parts.filter(p => !p.thought).map(p => String(p.text || '')).join(' ').replace(/\s+/g, ' ').trim().replace(/^["“”']+|["“”']+$/g, '').trim();
      if (!out) continue;
      if (/^NOTHING\.?$/i.test(out)) return '';
      if (out.length > 600) out = out.slice(0, 600);
      return out;
    } catch (e) {
      console.error('gemini hear', m, e?.name || e);
      // No answer in time: left alone for a while, so the next clips do not wait on it too.
      hearResting.set(m, now + REST_MS);
    } finally { clearTimeout(timer); }
  }
  return null;
}

const LANG_NAME = { en: 'English', it: 'Italian', es: 'Spanish', fr: 'French', de: 'German', pt: 'Portuguese', ru: 'Russian', uk: 'Ukrainian', pl: 'Polish', tr: 'Turkish', hu: 'Hungarian', ar: 'Arabic', hi: 'Hindi', bn: 'Bengali', ko: 'Korean', th: 'Thai', zh: 'Chinese' };

/**
 * What was heard, corrected by what is likely to be said: a language model reads the transcript with
 * the person's exercises beside it and fixes the words the recogniser took for others ("pull up
 * squats" said by someone doing full squats). The sentence that makes sense in a gym wins over the
 * one that only sounds like the audio. Anything odd about its answer and the transcript stays as
 * heard.
 */
async function mended(text, { lang, words }, { key, baseUrl, model, fetchImpl }) {
  if (!text || !model || text.split(/\s+/).length < 2) return text;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 7000);
  try {
    const r = await fetchImpl(baseUrl.replace(/\/+$/, '') + '/chat/completions', {
      method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, signal: ctl.signal,
      body: JSON.stringify({
        model, temperature: 0, max_tokens: 300,
        messages: [
          { role: 'system', content: [
            `You fix speech-to-text errors. The text is what a person said to their strength and conditioning coach during a workout, in ${LANG_NAME[lang] || 'their language'}, written by a recogniser that sometimes hears a different word that sounds alike.`,
            'Replace a word or phrase only when the transcript does not make sense as said in a gym, and put what is most likely meant by the sound and by the context (exercises, sets, reps, weights, rest, muscles, pain, goals). Example: "I want to do pull up squats" becomes "I want to do full squats".',
            'The speaker usually asks about their own training: which exercises they are weak at given past workouts, what to train next, rest, weights, reps, technique, progress. Prefer the reading that is a sensible question or remark to a coach, even if it means changing several words that sound alike. Example (Italian): "i quali eserizio sono più carino i dati di unità di passi" becomes "in quali esercizi sono più carente, dati gli allenamenti passati".',
            'Keep the language, the meaning and the length. Do not answer, translate, add, explain or drop anything. If it already makes sense, return it exactly as it is.',
            'Reply with the corrected text only, on one line.',
          ].join(' ') },
          { role: 'user', content: (words ? `Exercises and words of this person: ${words}\n` : '') + `Transcript: ${text}` },
        ],
      }),
    });
    if (!r.ok) return text;
    const out = String((await r.json())?.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim().replace(/^["“”']+|["“”']+$/g, '').replace(/^Transcript:\s*/i, '').trim();
    if (!out || /\n/.test(out) || out.length > text.length * 1.6 + 20 || out.length < text.length * 0.5) return text;
    return out;
  } catch { return text; } finally { clearTimeout(timer); }
}

// Chirp 3 HD speakers: Algenib is a gravelly, deep man's voice; Orus a firm one; Kore a woman's;
// Aoede (named after a muse, as it happens) a warm, bright woman's, for Calliope the guide.
const SPEAKER = { chiron: 'Algenib', hercules: 'Orus', athena: 'Kore', calliope: 'Aoede' };
// The locales Chirp 3 HD speaks, by the app's language.
const LOCALE = {
  en: 'en-US', it: 'it-IT', es: 'es-ES', fr: 'fr-FR', de: 'de-DE', pt: 'pt-BR', ru: 'ru-RU', uk: 'uk-UA', pl: 'pl-PL',
  tr: 'tr-TR', hu: 'hu-HU', ar: 'ar-XA', hi: 'hi-IN', bn: 'bn-IN', ko: 'ko-KR', th: 'th-TH', zh: 'cmn-CN',
};
/** Whose voices this server has: a newer app asks before it lets someone new speak through it. */
export const speakers = () => Object.keys(SPEAKER);
export const canSynthesize = env => !!(String(env?.GOOGLE_TTS_API_KEY || '').trim() || String(env?.GEMINI_API_KEY || '').trim());

// Gemini speech generation. The voices carry the same names as Chirp 3 HD's; how to speak is said in
// words before the text. The audio comes back as raw 24 kHz 16-bit mono, wrapped here as WAV.
// Fastest first (measured: about 2 s for a sentence, streamed), the others if it is retired.
const GEMINI_MODELS = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts', 'gemini-3.1-flash-tts-preview', 'gemini-2.5-flash-preview-tts'];
export function wavOf(pcm, rate = 24000) {
  const head = new Uint8Array(44), v = new DataView(head.buffer);
  const str = (o, t) => { for (let i = 0; i < t.length; i++) head[o + i] = t.charCodeAt(i); };
  str(0, 'RIFF'); v.setUint32(4, 36 + pcm.length, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, pcm.length, true);
  const out = new Uint8Array(44 + pcm.length); out.set(head); out.set(pcm, 44);
  return out;
}
const fromBase64 = b64 => { const bin = atob(b64); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
const toBase64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };

// The PCM samples of one audio part, and their rate: raw L16, or a WAV whose header is taken off.
function pcmOf(part) {
  const bytes = fromBase64(part.data);
  let rate = Number(/rate=(\d+)/.exec(String(part.mimeType || ''))?.[1]) || 24000;
  if (bytes.length > 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF') {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let o = 12; o + 8 <= bytes.length;) {
      const id = String.fromCharCode(...bytes.subarray(o, o + 4)), size = v.getUint32(o + 4, true);
      if (id === 'fmt ') rate = v.getUint32(o + 12, true);
      if (id === 'data') return { pcm: bytes.subarray(o + 8, Math.min(bytes.length, o + 8 + size)), rate };
      o += 8 + size + (size & 1);
    }
    return { pcm: bytes.subarray(44), rate };
  }
  return { pcm: bytes, rate };
}

// Streamed: measured from the server, the whole sentence arrives in about 2 s instead of 3 to 5 s
// for the same request unstreamed.
// A model whose free quota is used up is left alone for a while: each model has a quota of its own,
// so the next one answers meanwhile.
const resting = new Map();
export const _clearResting = () => resting.clear();
const REST_MS = 5 * 60 * 1000;

async function geminiSpeak(words, who, { key, model, fetchImpl, now = Date.now() }) {
  const all = [model, ...GEMINI_MODELS].filter((m, i, a) => m && a.indexOf(m) === i);
  const ready = all.filter(m => (resting.get(m) || 0) <= now);
  const models = ready.length ? ready : all;   // all resting: try them anyway, the quota may be back
  const body = JSON.stringify({
    // Only the words: a style instruction put before them is read aloud as part of the speech.
    contents: [{ parts: [{ text: words }] }],
    generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: SPEAKER[who] || SPEAKER.hercules } } } },
  });
  let quota = false;
  for (const m of models) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 25000);
    const t0 = Date.now();
    try {
      const r = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${m}:streamGenerateContent?alt=sse`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body, signal: ctl.signal,
      });
      if (!r.ok) {
        console.error('gemini voice', m, r.status, (await r.text().catch(() => '')).slice(0, 120));
        if (r.status === 429) { quota = true; resting.set(m, now + REST_MS); }
        continue;   // retired, out of quota or busy: the next model
      }
      const parts = [];
      let rate = 24000;
      const first = Date.now() - t0;
      const sse = await r.text();
      // How long the voice takes, from the server: to its first byte and in all, and in how many
      // audio chunks. Whether streaming the sound on to the phone would start it sooner depends on
      // the gap between the two (function log, read when Chiron was slow to speak, 2026-11-27).
      const chunks = (sse.match(/"inlineData"/g) || []).length;
      console.info(`gemini voice ${m}: ${words.length} chars, first byte ${first} ms, whole ${Date.now() - t0} ms, ${chunks} chunks`);
      for (const line of sse.split('\n')) {
        if (!line.startsWith('data:')) continue;
        let j; try { j = JSON.parse(line.slice(5)); } catch { continue; }
        for (const p of j?.candidates?.[0]?.content?.parts || []) {
          if (!p?.inlineData?.data) continue;
          const x = pcmOf(p.inlineData);
          rate = x.rate; parts.push(x.pcm);
        }
      }
      const size = parts.reduce((n, p) => n + p.length, 0);
      if (!size) { console.error('gemini voice', m, 'no audio'); continue; }
      const pcm = new Uint8Array(size); let at = 0;
      for (const p of parts) { pcm.set(p, at); at += p.length; }
      return { audio: toBase64(wavOf(pcm, rate)), type: 'audio/wav' };
    } catch (e) {
      console.error('gemini voice', m, e?.name || e);
    } finally { clearTimeout(timer); }
  }
  if (quota) throw new VoiceError(429, 'the voice has no quota left for now', 'tts-quota');
  throw new VoiceError(502, 'the voice service did not answer', 'tts-failed');
}

// ---- The voice as it is made: streamed to the phone -------------------------------------------
// Measured on the function (2026-11-27, 26 requests): the voice's first audio comes 0.45 to 0.97 s
// after the request whatever the length, the whole of it about 12 ms a character later (4.0 s for
// 329 characters, 7.8 s for 379), and it comes in hundreds of chunks. Sent whole, a piece is heard
// only once all of it is made: Chiron's answers started 1 to 2.5 s after the text and stopped
// between pieces. Streamed, the first sound follows the first chunk, and since the voice is made
// about five times faster than it is heard, one request carries the whole answer without a gap.

/** Raw PCM chunks out of a Gemini SSE body, as they arrive: an async generator of { pcm, rate }. */
export async function* sseAudio(body) {
  const reader = body.getReader();
  const text = new TextDecoder();
  let rest = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      rest += text.decode(value, { stream: true });
      let nl;
      while ((nl = rest.indexOf('\n')) >= 0) {
        const line = rest.slice(0, nl).trim();
        rest = rest.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        let j; try { j = JSON.parse(line.slice(5)); } catch { continue; }
        for (const p of j?.candidates?.[0]?.content?.parts || []) if (p?.inlineData?.data) yield pcmOf(p.inlineData);
      }
    }
    const line = rest.trim();
    if (line.startsWith('data:')) {
      let j = null; try { j = JSON.parse(line.slice(5)); } catch { /* cut short */ }
      for (const p of j?.candidates?.[0]?.content?.parts || []) if (p?.inlineData?.data) yield pcmOf(p.inlineData);
    }
  } finally { try { reader.releaseLock(); } catch { /* gone */ } }
}

/**
 * `text` read by `who`, as it is made: { rate, type, stream } where `stream` is a ReadableStream
 * of 16-bit little-endian mono PCM at `rate`. Only the Gemini voice streams; otherwise this throws
 * VoiceError 501 ('tts-nostream' or 'tts-off'), and the caller asks for the whole sound (synthesize).
 * The first audio is waited for here, so a model that is out of quota or gives nothing is passed
 * over for the next one before anything is sent.
 */
export async function synthesizeStream({ text, who } = {}, { key, geminiKey, geminiModel, fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
  // The Chirp voice (GOOGLE_TTS_API_KEY) is the one synthesize uses when it is set, and it does not
  // stream: the caller asks for the whole sound, so the coach keeps one voice.
  if (key) throw new VoiceError(501, 'this voice does not stream', 'tts-nostream');
  if (!geminiKey) throw new VoiceError(501, 'no server voice', 'tts-off');
  const words = String(text || '').trim().slice(0, VOICE_LIMITS.textChars);
  if (!words) throw new VoiceError(400, 'nothing to say', 'tts-empty');
  const all = [geminiModel, ...GEMINI_MODELS].filter((m, i, a) => m && a.indexOf(m) === i);
  const ready = all.filter(m => (resting.get(m) || 0) <= now);
  const models = ready.length ? ready : all;
  const body = JSON.stringify({
    contents: [{ parts: [{ text: words }] }],
    generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: SPEAKER[who] || SPEAKER.hercules } } } },
  });
  let quota = false;
  for (const m of models) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 30000);
    const t0 = Date.now();
    let parts = null;
    try {
      const r = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/models/${m}:streamGenerateContent?alt=sse`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey }, body, signal: ctl.signal,
      });
      if (!r.ok || !r.body) {
        console.error('gemini voice', m, r.status, (await r.text().catch(() => '')).slice(0, 120));
        if (r.status === 429) { quota = true; resting.set(m, now + REST_MS); }
        clearTimeout(timer);
        continue;
      }
      parts = sseAudio(r.body);
      const first = await parts.next();
      if (first.done || !first.value?.pcm?.length) { console.error('gemini voice', m, 'no audio'); clearTimeout(timer); continue; }
      const rate = first.value.rate || 24000;
      const firstMs = Date.now() - t0;
      let bytes = 0, chunks = 0;
      let odd = null;   // a byte left over: every chunk sent is whole samples
      const whole = pcm => {
        let b = pcm;
        if (odd) { const j = new Uint8Array(odd.length + b.length); j.set(odd); j.set(b, odd.length); b = j; odd = null; }
        if (b.length % 2) { odd = b.subarray(b.length - 1); b = b.subarray(0, b.length - 1); }
        return b;
      };
      const stream = new ReadableStream({
        start(c) { const b = whole(first.value.pcm); bytes += b.length; chunks++; if (b.length) c.enqueue(b); },
        async pull(c) {
          try {
            const n = await parts.next();
            if (n.done) {
              clearTimeout(timer);
              console.info(`gemini voice ${m} (streamed): ${words.length} chars, first audio ${firstMs} ms, whole ${Date.now() - t0} ms, ${chunks} chunks, ${(bytes / 2 / rate).toFixed(1)} s of sound`);
              c.close();
              return;
            }
            const b = whole(n.value.pcm);
            bytes += b.length; chunks++;
            if (b.length) c.enqueue(b);
          } catch (e) { clearTimeout(timer); console.error('gemini voice', m, 'stream cut', e?.name || e); c.error(e); }
        },
        cancel() { clearTimeout(timer); ctl.abort(); },
      });
      return { rate, type: 'audio/L16;rate=' + rate, stream };
    } catch (e) {
      clearTimeout(timer);
      console.error('gemini voice', m, e?.name || e);
    }
  }
  if (quota) throw new VoiceError(429, 'the voice has no quota left for now', 'tts-quota');
  throw new VoiceError(502, 'the voice service did not answer', 'tts-failed');
}

/** `text` read by `who` in `lang`: { audio: base64 mp3 }. */
export async function synthesize({ text, lang, who } = {}, { key, geminiKey, geminiModel, fetchImpl = globalThis.fetch } = {}) {
  if (!key && !geminiKey) throw new VoiceError(501, 'no server voice', 'tts-off');
  const words = String(text || '').trim().slice(0, VOICE_LIMITS.textChars);
  if (!words) throw new VoiceError(400, 'nothing to say', 'tts-empty');
  if (!key) return geminiSpeak(words, who, { key: geminiKey, model: geminiModel, fetchImpl });
  const tag = String(lang || 'en-US');
  const locale = (tag === 'pt-PT' ? 'pt-PT' : tag === 'zh-TW' ? 'cmn-TW' : null) || LOCALE[langOf(tag)] || 'en-US';
  const speaker = SPEAKER[who] || SPEAKER.hercules;
  const body = {
    input: { text: words },
    voice: { languageCode: locale, name: `${locale}-Chirp3-HD-${speaker}` },
    audioConfig: { audioEncoding: 'MP3', speakingRate: who === 'chiron' ? 0.95 : 1 },
  };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetchImpl('https://texttospeech.googleapis.com/v1/text:synthesize?key=' + encodeURIComponent(key), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal,
    });
    if (!r.ok) {
      const why = await r.text().catch(() => '');
      console.error('synthesize', r.status, why.slice(0, 300));
      throw new VoiceError(502, 'the voice service did not answer', 'tts-failed');
    }
    const j = await r.json();
    if (!j?.audioContent) throw new VoiceError(502, 'the voice service did not answer', 'tts-failed');
    return { audio: j.audioContent, type: 'audio/mpeg' };
  } finally { clearTimeout(timer); }
}

// ---- Lines kept: the guide's fixed lines, read once and served to everyone after ----------------
// Calliope's tour and tips are the same words for every person in a language. The free voice has a
// small daily quota, which a few new profiles a day would use up on those same sentences, so a
// line the app marks as fixed (`keep`) is synthesized once and kept by the caller's store. Only
// hers, only short ones, and only so many: the least recently heard makes room for a new one.
export const KEPT = Object.freeze({ who: ['calliope'], chars: 320, entries: 120 });

/** Whether this request may be kept: one of the guide's fixed lines, short enough. */
export const keepable = ({ text, who, keep } = {}) => !!keep && KEPT.who.includes(who) && String(text || '').trim().length > 0 && String(text || '').trim().length <= KEPT.chars;

/** The name a kept line is stored under: who, the language and a digest of the words. */
export async function keptKey({ text, lang, who } = {}) {
  const bytes = new TextEncoder().encode([who, String(lang || 'en-US'), String(text || '').trim()].join('\n'));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return 'speech:' + [...hash.slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The index of kept lines with `key` heard at `now`: { index, drop }. `index` is { key: time };
 * `drop` the keys to delete, the least recently heard beyond KEPT.entries.
 */
export function keptIndex(index, key, now = Date.now(), max = KEPT.entries) {
  const next = { ...(index && typeof index === 'object' ? index : {}), [key]: now };
  const keys = Object.keys(next).sort((a, b) => next[a] - next[b]);
  const drop = keys.slice(0, Math.max(0, keys.length - max));
  for (const k of drop) delete next[k];
  return { index: next, drop };
}

/**
 * synthesize(), through a store of kept lines. `kept` is { get(key), put(key, value) }, both
 * async; put stores { audio, type } and looks after the index (keptIndex). A line that is not
 * keepable, or a store that fails, is synthesized as always.
 */
export async function synthesizeCached(input, opts, kept) {
  if (!kept || !keepable(input)) return synthesize(input, opts);
  const key = await keptKey(input);
  try {
    const had = await kept.get(key);
    if (had && had.audio) return { audio: had.audio, type: had.type || 'audio/wav' };
  } catch { /* read failed: synthesize */ }
  const made = await synthesize(input, opts);
  try { await kept.put(key, { audio: made.audio, type: made.type }); } catch (e) { console.error('kept voice', e?.message || e); }
  return made;
}
