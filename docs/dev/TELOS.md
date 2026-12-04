# Telos — the premium rebrand

Branch: `claude/glassmorphism-premium-gym-rebrand-l3u3mu`. Design canvas (private): the
"Telos · Pearl" page of the *Glass Gym Directions* artifact. This file is the plan the code follows.

## Decisions

| | |
|---|---|
| Name | **Telos** (Greek: the end a thing is for). The only Greek left in the brand. |
| Look | **Pearl**: light liquid glass over soft sky / lilac / peach light, ink type, cobalt accent. **Pearl Night** for the dark theme. |
| Theme default | Automatic (follows the phone). Existing users keep the theme they stored. |
| Accent | Cobalt `#2546F0` (night `#3F5EFF`). A copy still on the old default gold moves to cobalt once (`accentCobalt` marks it done), as green → gold did. Every other preset stays pickable. |
| Type | Plus Jakarta Sans, self-hosted (OFL), falling back to the system stack per glyph — scripts it lacks (Arabic, Cyrillic, Greek, CJK, Indic, Thai) render in the system font. |
| Android app ID | Unchanged, so installs update in place. |
| Kept that the first proposal cut | Songs on posts, direct-message Chats. |

## Principles (from the brand board)

1. One primary action per screen.
2. Glass for chrome (bars, widgets, sheets); solid enough ground under numbers and text that
   every label keeps 4.5:1.
3. Prefilled, not typed: a set is one tap.
4. Calm by default. Only records celebrate.

## Information architecture

Four tabs and a Start bubble that is always there:

| Tab | Route | Was |
|---|---|---|
| Today | `/home` | `/today` (buried under Profile); `/home` was the feed |
| Plan | `/plan`, `/plan/r/:id` | under Profile |
| Progress | `/stats`, `/history`, `/muscles`, `/structural-balance`, `/medals` | under Profile |
| Club | `/club`, `/u/:id`, `/post/:id`, `/notifications`, `/chats` | `/home` (feed) |
| ▶ Start | `/workout` | middle tab |

**You** (`/profile`) opens from the avatar at the top right of every main screen, and holds Body,
Library, History, Coach, Settings and Invite. `/today` redirects to `/home`.

## Design tokens

Pearl (light): `--bg #EEF1F6`, glass fill `rgba(255,255,255,.58)` with a white hairline and a
soft cobalt-grey shadow, `--label #0B0D12`, `--label-2 rgba(11,13,18,.62)`, accent cobalt.
Night: `--bg #0A0C12`, glass `rgba(255,255,255,.07)`, `--label #F2F4F8`, accent `#3F5EFF`.
Meaning colours: done `#1E9E5A`, effort `#E5600F`, record `#B07A00`.
Radii grow: cards 24, sheets 32, buttons pill. Ambient light is one fixed layer behind the app,
painted once (no animated blur), and goes away where backdrop-filter is unsupported or the user
asks for reduced transparency.

## Phases

1. **Foundation** — tokens, glass material, ambient light, font, cobalt, theme default.
2. **Name** — user-facing "Olympus" → "Telos" in every language, titles, manifest, logo, icons.
   *Not* renamed, because data depends on them: the `Documents/Olympus` backup folder, file-format
   markers (`app: 'Olympus'` in exports, plan-file and backup checks, the FIT product string),
   storage keys, the `OlympusSheet` history marker, server/API names and the Android app ID.
3. **Navigation** — the four tabs, Start bubble, avatar → You, routes above.
4. **Screens** — Today widgets, Start sheet, Workout (list), Finish, Plan, Progress, Exercise,
   Body, Club, Coach, You, Settings, Welcome — each to its artboard.
5. **Retire** (code removed; the user's stored data is left untouched, so nothing is lost):
   - Hercules & Athena portraits, daily speech bubble, Chiron triple-tap → one Coach.
   - Kronos, Atlas, Greek month banners, Greek-key strips, Mount Olympus gym drawings.
   - Calliope's guided tour → a three-screen first run.
   - Medal bursts and fanfare → quiet gold records.
   - Cards/List/Compact workout layouts and the "Fine-tuning" toggles → one layout, good defaults.
   - Seven timer sounds, Greek lyre, nudge tones → three sounds, one friendly reminder.
   - Eleven settings pages → one searchable page.
6. **Native and site** — Android/iOS app name, icons and splash; `website/`; docs and README.

Every phase keeps `npm test`, `check-locales` and `check-source-strings` green; behaviour that
decides what you lift is untouched by this work.

## Onboarding (views/Onboarding.jsx, lib/onboarding.js)

A new profile (nothing planned, nothing logged, never welcomed) opens on a first run instead of
Today. Hello → five questions → "Building your plan…" → the plan → **Start your first workout**.

| Screen | Asks | Default |
|---|---|---|
| 1 | Goal: build muscle, get stronger, get fit and healthy, lose fat | Build muscle |
| 2 | Experience: just starting, a year or two, several years | Just starting |
| 3 | The weekdays they can train | Mon, Wed, Fri |
| 4 | Where: a full gym, home with dumbbells, body weight only | A full gym |
| 5 | Reminder: morning, midday, evening, none | Evening |

The plan is one of the four starter plans (lib/starter.js), chosen from the answers (four days or
more: Upper / Lower; outside a gym or on one or two days: full body; three gym days: 5×5 for
strength, Push / Pull / Legs for muscle past the start, full body otherwise), fitted to the
equipment of the place (an equipment profile is made and switched on outside a gym) and put on the
days picked. The answers are kept in `S.onboarding` for the coach. "I already have a plan" and
Skip leave at once and change nothing but never asking again.

Why it is built this way, each a well-replicated finding rather than a guess:

- **Value before anything is asked.** No account, no permission until the plan exists; a guest's
  plan screen offers an account *below* the first workout, never in front of it.
- **One question a screen, three or four answers, a default already picked, a bar that fills.**
  Short steps and little to weigh keep people moving (choice overload: Iyengar & Lepper 2000);
  effort rises as the end gets close (goal-gradient effect: Kivetz, Urminsky & Zheng 2006).
- **Days and a reminder time chosen ahead.** Deciding *when* to act ("implementation
  intentions": Gollwitzer 1999; Gollwitzer & Sheeran 2006) is one of the most reliable ways to
  turn an intention into the act.
- **The plan seen being made, and called theirs.** A short visible build raises the value put on
  the result (labour illusion: Buell & Norton 2011); a thing people helped shape is valued more
  (IKEA effect: Norton, Mochon & Ariely 2012).
- **One action at the end: a workout today.** The first session is the moment that decides
  whether an app is kept; everything else (exploring, the account) is one quiet tap away.

What to measure once it ships, with the app's own opt-in usage statistics: the share of new
profiles that finish the first run, that start the first workout from it, that log a second
workout within 7 days, and (for guests) that create an account within 14 days.

## Telos as its own app

Telos installs and updates on its own, beside Olympus, and never touches it. Olympus stays on
`main`; Telos is built from `claude/glassmorphism-premium-gym-rebrand-l3u3mu`.

| | Olympus (`main`) | Telos (this branch) |
|---|---|---|
| Android / iOS id | `app.olympus.gym` | `app.telos.gym` (the Java namespace stays `app.olympus.gym`) |
| Built by | `.github/workflows/android-apk.yml`, `main` only | `.github/workflows/telos-apk.yml`, this branch only |
| Release | `android`, marked latest | `telos-android`, never latest |
| Download | `releases/latest/download/olympus.apk` | `releases/download/telos-android/telos.apk` |
| Updater reads | `releases/latest` | `releases/tags/telos-android` (`UPDATE_TAG`, lib/app-info.js) |
| Auto-backups | `Documents/Olympus`, `olympus-backup-*` | `Documents/Telos`, `telos-backup-*` |
| Signing | `OLYMPUS_*` secrets | `TELOS_*` secrets, else the public keystore in frontend/android |
| Server | the Olympus server | the same server, unless the variable `TELOS_SERVER` names another |

- The website and offline-voices workflows only run for `main`, so nothing started by hand on this
  branch can publish over Olympus. Docker images, Pages and the GitLab mirror already run only on
  the upstream openGym repository.
- Signing starts with the public keystore (fine for now, but anyone with the code can sign an APK
  a phone accepts as a Telos update). To move to a private key, add `TELOS_KEYSTORE_B64`,
  `TELOS_KEYSTORE_PASSWORD`, `TELOS_KEY_ALIAS` and `TELOS_KEY_PASSWORD`; phones then install Telos
  afresh once, since Android only accepts updates signed like the first install.
- The server is shared with Olympus: the same accounts and Club. Its Coach prompts are Olympus's
  until that server runs this branch's api/, so the Coach may still call itself Hercules there.
- Google sign-in on Android needs an Android OAuth client for `app.telos.gym` with the signing
  certificate's SHA-1, in the Google Cloud project that holds the server's `GOOGLE_CLIENT_ID`. With
  the public keystore that SHA-1 is `BE:E4:4E:A6:9F:27:00:9F:E1:86:F9:55:49:11:EB:F7:34:0F:50:B7`.
  Until then the Google button fails on Telos; e-mail sign-in is unaffected.
- `src/lib/telos-identity.test.js` pins the id, the release tag and the backup folder.

## Status (3 December 2026, updated)

Done: phases 1–3, phase 6 (native shells, README), and the retirements of phase 5 in part:

- Retired: Calliope's welcome, screen tours and moments; the floating Hercules/Athena portrait;
  Chiron asleep in the workout (his sheet is the workout menu's Coach row); Kronos, Atlas, the
  Greek month banners and Greek-key strips; god portraits as default avatars; medal pops,
  confetti, stages and fanfare (one calm banner); the lyre and the cymbals as defaults; the
  Guilt-trip and Drill-sergeant nudge tones (kept for whoever had picked one).
- Kept, on reflection: the four workout layouts (each is real, tested behaviour people rely on,
  and in Pearl the picker is one tidy row in the ⋯ menu), and the Settings hub (already grouped,
  searchable and summarised per row — rebuilding it as one page would not improve it).
- Onboarding: done (see above). The first-run Calliope introduction is gone; a new person
  answers five questions and lands on a plan built for them.
- One Coach: done. Hercules, Athena and Chiron are now "the Coach", and Calliope is "the App
  guide". All of them wear the Telos mark (components/CoachMark.jsx), not a portrait. Their ids
  stay as they are, because conversations, daily quotas, memories and the server's env vars are
  keyed by them: `hercules` is the Coach; `athena` is the same Coach on another model and takes
  over only when `hercules` is off (`theCoach()` in lib/hercules.js); `chiron` is the Coach
  between sets (workout menu → Coach, and voice mode); `calliope` is the App guide. The server
  prompts (api/hercules.js) say "the Coach inside Telos" and "the App guide inside Telos". The
  Coach opens from Today (a wide widget under the grid, signed in only), You → AI coach, and the
  workout menu. The floating button is gone. Your own coaches (own-coach.js) are unchanged.
- Polish of Plan, Progress and Club: done. Grouped glass lists (the week on Plan, recent
  workouts on Progress) instead of stacks of separate cards; screen headers carry a small
  eyebrow over the title, as Today does; rest days are just "Rest day"; the old "moved to Stats"
  link is gone from Plan; Progress has one navigation (Overview / Strength / Muscles, the inner
  "Progress" renamed so it no longer repeats the screen), with Simple / Detailed small beside the
  chapter's question; PR pills use the record colour and read in both themes; the calendar marks
  today in the accent; Club's avatars are soft tints with initials and its day tile a calendar page.
- Left for later: retired code that nothing mounts any more (lib/calliope-moments.js, the asleep
  ChironFigure stage) and locale keys only that code used; a handful of strings that still say
  "coaches" where your own coaches are included too (CoachGoals, app-guide).
