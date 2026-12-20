# LIQUID CHROME

Autonomous liquid-metal party music engine built with **Next.js 15, TypeScript, Tailwind CSS v4, Three.js, GSAP, and Supabase**.

## Architecture & Features

- **Futuristic Liquid-Metal Visual Engine (`Three.js` + `GSAP`)**: Real-time custom GLSL ray-perturbed liquid mercury ferrofluid sphere with Fresnel iridescence, orbital chrome droplets, pointer magnetic attraction, audio-energy pulse scaling, and crossfade surge ripples (`src/components/chrome/LiquidChromeCanvas.tsx`).
- **5-Step Party Room Builder + Seasonal/Celebration Modes (`/`)**:
  - Multi-language selector with live song counts, animated `Just dropped` conic badges, and readiness gating.
  - Sub-mood filtering, dynamic artist discovery & live artist search, room energy/time of night (`Only bangers`, `Warming up`, `Peak`, `Winding down`), and crowd sizing (`4–6`, `10–20`, `20+`).
  - **Shaadi Mode** (`Mehendi`, `Haldi`, `Sangeet`, `Cocktail`, `Baraat`, `After-party`) & **Christmas Mode** (`Christmas party`, `Christmas Eve`, `Secret Santa`, `Jingle all the way`) with dynamic theme shifts and ambient particle overlays.
- **Dual-Deck Equal-Power Crossfade Engine (`src/lib/client/player-engine.ts`)**:
  - Two synchronized YouTube IFrame decks (`Deck A` & `Deck B`) with 1.5s trigonometric `sin`/`cos` crossfades, hook `IN`/`OUT` cutting, automatic multi-ID failover, single-deck mobile fallback, Screen Wake Lock, and 3-minute live cut-fix sync.
  - Interactive 88-bar energy heatmap waveform scrubber (`Waveform.tsx`) with pointer drag seeking and learning telemetry.
- **Real Music Search & Playback (`/api/music/search`)**:
  - Searches the persisted 165+ track catalog AND live external music discovery (YouTube search + iTunes Search API for high-res artwork and 30s audio previews), allowing users to audition and queue any song worldwide via `"＋ PLAY NEXT"` or auto-fulfill requests in Admin.
- **AI Party Architect (`/ai`, `/api/ai/party`)**:
  - Natural-language party synthesis with energy-arc planning, cross-language transition notes, and optional `GEMINI_API_KEY` / `OPENAI_API_KEY` LLM integration (with zero-dependency deterministic NLP + harmonic energy-arc fallback).
- **Intelligent Playlists & Song Lists (`/playlists`, `/songs`, `/songs/[slug]`)**:
  - Rule-driven smart playlists (`Chrome Warehouse`, `Diwali & House Party Gold`, `Sangeet & Baraat Nonstop`, `Afterhours Mercury Drift`, `South Mass & Kuthu`, `Regional Heat`) plus custom Smart Playlist Builder.
- **Crowd-Sourced Hook Tuning (`/tune`)**:
  - Two-phase listener verification (`1/2 START` & `2/2 END`) with 6-second audition gating and automatic consensus promotion.
- **Complete Admin Console (`/admin`)**:
  - KPI telemetry overview, backend health diagnostics, full Song Catalog CRUD with live YouTube/iTunes auto-fill & inline audition player, Hook Consensus approval queue, 1-click Auto-Fulfill Song Requests, Smart Playlists manager, User role management, and Engine settings.
- **Dual-Mode Persistence (Supabase Cloud + Node 24 SQLite)**:
  - Automatically uses **Supabase Postgres & Supabase Auth** when `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` are configured (`supabase/migrations/001_initial_schema.sql`, `supabase/seed.sql`).
  - Runs out-of-the-box with zero external setup using Node 24's built-in `node:sqlite` (`data/liquid-chrome.sqlite`) and HMAC-signed HTTP-only session cookies.

## Local Setup & Running

```bash
npm install
npm run dev
```

Visit `http://127.0.0.1:3000` (Admin Console at `http://127.0.0.1:3000/admin`).

### Connecting Supabase Cloud

1. Create a Supabase project and copy `.env.example` to `.env.local` with your `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`.
2. Execute `supabase/migrations/001_initial_schema.sql` and `supabase/seed.sql` in the Supabase SQL Editor.
3. Enable Google OAuth and Email Auth in Supabase Authentication settings pointing to `/api/auth/callback`.
