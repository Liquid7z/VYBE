# VYBE Discover Pipeline & Approval Flowchart

This flowchart documents exactly how a song moves from an external discovery source to a user's `/discover` playback queue, including duplicate checks, metadata/artwork verification, and the mandatory Admin approval gate (`pending`, `approved`, `rejected`, `needs_review`).

```mermaid
flowchart TD
    A["Discovery Source<br/>(Permitted APIs: Spotify / iTunes / YouTube oEmbed / Static Playlists / Seed URLs)"] --> B["Track Extraction<br/>(Note: YouTube RD* Radio Mixes are dynamic & inaccessible via static playlist API; seed video IDs extracted safely)"]
    B --> C["Original Recording Verification<br/>(Official label/artist channel, >= 60s, no slowed/reverb/mashup/unofficial uploads; preserve legitimate remixes & live versions)"]
    C --> D["Metadata & Artwork Validation<br/>(Exact title, primary + featured artists, album, year, duration, ISRC when available, official 600x600 artwork)"]
    D --> E["Language & Mood Analysis<br/>(Language, genre, mood tags, energy, BPM, listening context)"]
    E --> F["Duplicate Detection<br/>(Check ISRC, YouTube ID & normalized title+artist vs live catalogue)"]

    F --> G{"Admin Approval Gate<br/>(Admin -> Discover)"}
    G -->|"Missing/uncertain art or metadata"| NR["needs_review<br/>(Hidden from all users)"]
    G -->|"Unofficial / wrong / duplicate"| RJ["rejected<br/>(Blocked permanently from public APIs)"]
    G -->|"Newly staged default"| PD["pending<br/>(Hidden from all users)"]
    NR -->|"Admin edits & re-validates"| G
    PD -->|"Admin approves (or validated Bulk Approve)"| AP["approved<br/>(Promoted to live Supabase songs catalogue)"]
    PD -->|"Admin marks Needs Review"| NR
    PD -->|"Admin rejects"| RJ

    AP --> H["Approved Catalogue<br/>(Server-side guard enforces approval_status = approved & is_active = true)"]
    H --> I["User Language Filter<br/>(MANDATORY — never silently switch language)"]
    I --> J["User Mood Filter<br/>(MANDATORY — never silently switch mood)"]
    J --> K["Listening-History Analysis<br/>(Per-user duration, completion %, skip timestamps, likes, replays & saves)"]
    K --> L["Time / Day Personalization<br/>(User local hour & day + learned time-of-day habits + regional boost)"]
    L --> M["Recommendation Scoring<br/>(Similarity, cooldowns, early-skip suppression, freshness & artist diversity)"]
    M --> N["Next-Song Queue"]
    N --> O["Playback<br/>(Single-track official audio + hook IN/OUT)"]
    O --> P["Listening Event Tracking<br/>(Per-user Supabase history, deduplicated, pause-adjusted)"]
    P --> Q["Updated User Recommendations"]
    Q -.->|"Continuous personalization loop"| K

    style PD fill:#3f3a20,stroke:#facc15,color:#fef08a
    style NR fill:#3f2a1d,stroke:#fb923c,color:#fed7aa
    style RJ fill:#3b1d22,stroke:#f43f5e,color:#fecdd3
    style AP fill:#1d3528,stroke:#34d399,color:#a7f3d0
    style I fill:#261f3d,stroke:#c4b5fd,color:#ede9fe
    style J fill:#261f3d,stroke:#c4b5fd,color:#ede9fe
```

## Key Security & Quality Guarantees
- **Zero unapproved leaks**: Server-side routes (`/api/discover`, `/api/autoplay`, `/api/set`, `/api/playlists`, `/api/cues`) explicitly filter out `pending`, `rejected`, and `needs_review` songs.
- **No silent filter drift**: When a user selects a specific Language or Mood on `/discover`, the recommendation engine **never** silently substitutes another language or mood to pad the queue.
- **RD\* Mix Policy**: YouTube `RD*` playlist URLs are personalized auto-generated Radio Mixes and return `404` on static playlist oEmbed/APIs. VYBE never scrapes them; instead, admins can import the verified underlying seed video IDs, static public playlists, or track lists through **Admin → Discover**.
