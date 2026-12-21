# VYBE

Autonomous audio-only party DJ and music discovery engine built with **Next.js 15, React 19, TypeScript, Tailwind CSS v4, Three.js, GSAP, and Supabase**.

---

## Tools & Technologies Used

| Category | Tool / Library | Purpose |
| --- | --- | --- |
| **Framework** | Next.js 15 (`App Router`) | Full-stack SSR/SSG pages and serverless API routes |
| **UI Library** | React 19 | Interactive client state, player UI, and modular components |
| **Styling** | Tailwind CSS v4 (`@tailwindcss/postcss`) | Utility-first dark chrome design system and responsive layout |
| **3D Graphics** | Three.js | Custom GLSL liquid-metal ferrofluid background canvas |
| **Animations** | GSAP | Smooth staggered entrance and UI transitions |
| **Database & Auth** | Supabase (`@supabase/supabase-js`, `@supabase/ssr`) | Cloud PostgreSQL database and authentication |
| **Local / Fallback Storage** | Node.js `node:sqlite` + In-Memory Repository | Zero-config local persistence and serverless fallback |
| **Validation** | Zod | Runtime schema validation for API request payloads |
| **Icons** | Lucide React | Crisp vector iconography across the interface |
| **Music & Audio** | YouTube IFrame API & iTunes Search API | Dual-deck equal-power crossfade audio playback and metadata/artwork enrichment |
| **AI Generation** | Gemini / OpenAI API *(optional)* | Natural-language party arc generation with deterministic NLP fallback |
| **Deployment** | Vercel | Production hosting and serverless API execution |

---

## Languages Used & Where Each Is Used

### Programming & Styling Languages

| Language | Where It Is Used |
| --- | --- |
| **TypeScript (`.ts`, `.tsx`)** | Application logic, React components, App Router pages, API routes (`src/app/**`), database adapters (`src/lib/db/**`), party/recommendation engine (`src/lib/db/party-engine.ts`), audio player engine (`src/lib/client/player-engine.ts`), and authentication/validation |
| **CSS (`.css`)** | Design tokens, Carbon Noir / Warm Pearl / Lavender-Chrome theme, glassmorphism surfaces, animated conic badges, disc spin, and equalizer keyframes (`src/app/globals.css`) |
| **SQL (`.sql`)** | Supabase PostgreSQL table schemas, indexes, and initial catalog seed data (`supabase/migrations/001_initial_schema.sql`, `supabase/seed.sql`) |
| **GLSL (Shaders)** | Custom vertex and fragment shaders for the interactive liquid-metal sphere and iridescence inside `src/components/chrome/LiquidChromeCanvas.tsx` |
| **JSON** | Project configuration, dependencies, and TypeScript compiler settings (`package.json`, `tsconfig.json`) |
| **Markdown (`.md`)** | Project documentation (`README.md`) |

### Supported Music Languages & Categories

VYBE ships with multi-language party curation across:
- **Hindi**, **Punjabi**, **English**, **Marathi**, **Haryanvi**, **Bhojpuri**, **Tamil**, **Telugu**, **Gujarati / Garba**, **Rajasthani**, **Bengali**, **Kannada**, and **Malayalam**
- Categories and moods can be mixed together in the setup wizard, AI Studio (`/ai`), and Smart Playlists (`/playlists`).

---

## Core Features

- **Autonomous Audio-Only DJ Engine**: Dual-deck equal-power crossfade playback (`Deck A` & `Deck B`) with hook `IN`/`OUT` cutting, animated spinning disc & equalizer visualizers, and mobile single-deck fallback.
- **Party Room Wizard (`/`)**: Pick categories, refine moods/subtypes, select favorite artists, and choose the energy curve of the night (`Only bangers`, `Warming up`, `Peak`, `Winding down`).
- **Relatable Next-Track Engine**: Learns from previously played tracks to queue relatable songs next with weighted affinity scoring.
- **AI Party Architect (`/ai`)**: Describe your vibe in plain English to generate a tailored multi-language energy arc.
- **Intelligent Playlists (`/playlists`)**: Browse curated and rule-driven smart playlists or build custom rotations filtered by language, energy range, time vibe, and ordering strategy.
- **Song Lists & Hook Tuning (`/songs`, `/tune`)**: Explore the catalog by category and help crowd-verify song start/end hooks.

---

## Guide: How to Request Songs

If a song you want is missing from a generated set, you can request it directly from the app:

1. Build any party set from the home wizard (`/`) or **AI Studio** (`/ai`).
2. On the **Tonight's set** review screen, click the **`＋ Missing a song? Request it`** button near the top-right stats bar.
3. Enter the **song title and artist** (for example: `Tauba Tauba, Karan Aujla`).
4. Press **Enter** or click **SEND**.
5. Once submitted, you'll see a confirmation message: *"Got it! Added to our live DJ request queue."*

> Requests are submitted to the `POST /api/requests` endpoint and queued for review so missing tracks can be added to the catalog.

---

## Local Setup & Running

```bash
npm install
npm run dev
```

Open `http://localhost:3000` in your browser.

### Optional Environment Variables

Copy `.env.example` to `.env.local` to connect **Supabase Cloud** or optional AI providers:

- `NEXT_PUBLIC_SUPABASE_URL` — Supabase project URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` — Supabase publishable/anon key
- `SUPABASE_SERVICE_ROLE_KEY` — Supabase service role key (server-side only; never expose publicly)
- `GEMINI_API_KEY` / `OPENAI_API_KEY` — Optional keys for LLM-powered AI Party generation

When Supabase keys are configured, run `supabase/migrations/001_initial_schema.sql` and `supabase/seed.sql` in the Supabase SQL Editor. Without Supabase keys, the app runs out of the box using the built-in local SQLite / in-memory fallback.
