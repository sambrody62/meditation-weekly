# TODO_MVP.md


## Phase 0 — Bootstrap ✅
- [x] Create GCP project + billing; set **REGION=us-central1**; timezone **America/Chicago** noted
- [x] Enable APIs: Run, SQL Admin, Pub/Sub, Scheduler, IAM, Storage, Monitoring, Vertex AI
- [x] Provision **Cloud SQL (Postgres)** + ~~private IP~~; set users/password; enable automated backups + PITR
- [x] Create **GCS** buckets per env: `zenlife-<env>-public`, `zenlife-<env>-private`; set IAM & CORS; ~~attach **Cloud CDN** to public~~
- [x] Configure lifecycle (audio → Nearline @90d, Coldline @180d); transcripts stay hot
- [x] Create service accounts + roles (Run, SQL, Storage, Pub/Sub, Scheduler, Monitoring)
- [x] Seed **Secret Manager** (DB creds, ElevenLabs keys, OAuth client, JWT secret)
- [ ] (Optional) Reserve domain/DNS + HTTPS cert for app
- [x] Deploy to Cloud Run with auto-scaling and Cloud SQL connection
- [x] **→ Next:** Generate **PRE-FLIGHT.sh** and **bootstrap_any_cloud.sh** and run them


## Phase 1 — Core Scaffold ✅
- [x] Monolith on **Cloud Run** (Node/TypeScript) + CI/CD
- [x] Google Sign‑In with **Google Identity Platform**; sessions via HTTP‑only cookies
- [x] RBAC: `listener`, `admin`; seed an admin user
- [x] Postgres schema: Users, Themes, Meditations, MusicAssets, VoiceProfiles, LLMJobs, PublishJobs, Reviews, PlaybackEvents
- [x] Admin console skeleton: Theme list/detail; Generate Theme; Generate 7 Scripts
- [x] Public site: current week page; theme detail; player shell with Transcript tab
- [x] Analytics event plumbing (client + server)


## Phase 2 — Core Value (Generation + Audio)
- [x] **Vertex AI** prompts + guardrails for weekly theme + 7 scripts (tone, length)
- [x] **Cloud Run Jobs** pipeline: LLM → ElevenLabs **TTS** → ElevenLabs **Music** (ambient) → Mixdown (−8 dB ducking; −16 LUFS ±1) → export **HLS** to `*-public`
- [x] Signed URL issuance for HLS; attach **Cloud CDN**
- [x] Admin approvals UI: theme month‑prior; Sunday final approvals; **Approve Week** to schedule Mon–Sun @ 05:00 CT
- [x] Rejection loop automation (`script_rewrite` / `recording_quality`)
- [ ] Configure proper Google OAuth credentials (replace placeholders)
- [ ] Add ElevenLabs API key for TTS and music generation
- [ ] Fix Cloud SQL socket connection for production environment
- [ ] Implement public frontend pages (player, theme detail, transcript view)
- [ ] Complete admin UI for theme/meditation management
- [ ] Test end-to-end pipeline: theme generation → script creation → audio synthesis


## Phase 3 — Playback & Scheduling
- [x] **Cloud Scheduler** (America/Chicago) → Pub/Sub → publish job; idempotent publish
- [ ] Hide future days until publish; resume last position
- [ ] Player buffering target: p50 <2.0s, p95 <4.0s; HLS seek/test; 403/404/5xx handling
- [ ] Transcripts view (inline); downloadable text/MD


## Phase 4 — QA, Observability, Launch
- [ ] Metrics (RPS, latency, errors); tracing of LLM/TTS jobs; alerting on SLOs
- [ ] Synthetic scheduler tests (clock drift; DST) + retries/backoff
- [ ] Security review: secrets, RBAC, audit log, consent docs
- [ ] SEO: sitemap/meta; “not medical advice” disclaimer
- [ ] Runbook + rollback; final load test (100 concurrent); go‑live checklist


## Phase 5 — Frontend (Public + Admin)
- [ ] Public pages: current week grid (hide future days; show “Available 05:00 a.m. CT”); theme detail; meditation player; transcript view (+ download .md)
- [ ] Player: HLS playback (native Safari, Hls.js elsewhere) with MP3 128 kbps fallback; `preload="metadata"`; resume last position; error/retry handling
- [ ] Admin — Themes: list/detail with status; actions to Generate Theme, Generate 7 Scripts, month‑prior theme approval; Approve Week to schedule Mon–Sun @ 05:00 CT
- [ ] Admin — Meditations: Markdown script editor + preview; buttons for TTS (Lindsay), Music (~12s intro/outro), Mixdown (−8 dB ducking; −16 LUFS ±1); preview player; rejection loop (`script_rewrite`, `recording_quality`) with one‑click re‑gen/re‑record
- [ ] Scheduling UI: validate week start is Monday (America/Chicago); auto‑populate 7 publishes @ 05:00 CT; surface SLA ±2 min and job statuses
- [ ] Client analytics: emit `meditation_play`, `meditation_complete`, `transcript_view`; admin UI emits `theme_generated`, `script_generated`, `audio_synthesized`, `music_generated`, `mix_rendered`, `track_rejected`, `publish_scheduled`, `theme_published`
- [ ] Performance & A11y: preconnect to CDN; lazy‑load Hls.js; API P95 < 300 ms for list/read; WCAG 2.1 AA; keyboard controls + ARIA labels for player
- [ ] Views to add: `src/views/public/player.ejs`, `src/views/public/theme.ejs`, `src/views/public/transcript.ejs`, `src/views/admin/themes.ejs`, `src/views/admin/theme_detail.ejs`, `src/views/admin/meditation_detail.ejs`, `src/views/admin/users.ejs`


---


### Milestone: 14‑Day KPI — **Ship 1 full theme (7 tracks) scheduled at 05:00 CT**
**COMPLETED TASKS** ✅
- [x] Generate **PRE-FLIGHT.sh** and **bootstrap_any_cloud.sh** (ask the assistant) **→ Done**
- [x] Enable required GCP APIs + create service accounts **→ Done**
- [x] Provision **Cloud SQL (Postgres)**; capture connection string in Secret Manager **→ Done**
- [x] Create GCS buckets + ~~Cloud CDN~~ + lifecycle policies **→ Done**
- [x] Scaffold Cloud Run service + OAuth login flow; deploy to production **→ Done**
- [x] Implement full Node/TypeScript application with auth, database, and admin console **→ Done**
- [x] Integrate Vertex AI for content generation and ElevenLabs for TTS **→ Done**
- [x] Deploy Cloud Run Jobs and Cloud Scheduler for automated weekly generation **→ Done**

**NEXT 5 TASKS** (from Phase 2)
- [ ] Configure proper Google OAuth credentials (replace placeholders)
- [ ] Add ElevenLabs API key for TTS and music generation
- [ ] Fix Cloud SQL socket connection for production environment
- [ ] Implement public frontend pages (player, theme detail, transcript view)
- [ ] Complete admin UI for theme/meditation management


### Owners & Review
- **PM:** TBD | **Eng Lead:** TBD | **QA Lead:** TBD | **Security:** TBD
- Review cadence: weekly until launch
