# ZenLife — Frontend Specification

Version: 0.1
Status: Draft
Author: You
Date: 2025-09-11

## 1. Purpose
- Describe a natural, light, beautiful web frontend aligned to the PRD.
- Provide implementation-ready guidance for Express + EJS + minimal JS.
- Keep `TODO_MVP.md` lean; this file is what Claude/code will follow.

## 2. Information Architecture
- Public
  - `/` Home (Current Week): weekly theme hero + 7-day grid; future days locked with calm copy.
  - `/theme/:id` Theme Detail: title, short intention, list of published tracks.
  - `/meditation/:id` Player: HLS/MP3 player, resume position, transcript toggle.
  - `/meditations/:id/transcript` Transcript: searchable, downloadable (.md).
  - `/archive` Archive: last 52 published themes.
- Admin
  - `/admin/themes` Themes List: status chips, counts, actions.
  - `/admin/themes/:id` Theme Detail: generate theme/scripts, approvals timeline, Approve Week (Mon–Sun @ 05:00 CT).
  - `/admin/meditations/:id` Meditation Detail: Markdown editor, TTS, music, mix, preview, reject with reason.
  - `/admin/users` Users list: roles management.

## 3. Design Narrative (Natural, Light, Beautiful)
- Quiet morning ritual: air, breath, gentle light; nothing shouts.
- Content is the hero: one weekly theme and seven calm moments.
- Feels handcrafted yet effortless; every element earns its place.

## 4. Visual System
- Principles: calm first, grounded clarity, effortless flow.
- Palette: dawn gradient (indigo → violet) with white cards; accents sparingly.
- Typography: system UI stack; 32/24/20/16/14 px sizes; 600/400 weights; 1.4–1.6 line-height.
- Shape: 12px radii, light borders, soft shadows (barely there).
- Spacing: 8px scale; generous outer margins and card padding.
- Imagery: abstract/ambient shapes; no stock photos.

### 4.1 Design Tokens (CSS variables)
```
:root {
  --c-bg-grad-start: #667EEA; /* Indigo 500 */
  --c-bg-grad-end:   #764BA2; /* Purple 500 */
  --c-text:          #333333;
  --c-card:          #FFFFFF;
  --c-muted:         #64748B; /* Slate 500 */
  --c-border:        #E5E7EB; /* Gray 200 */
  --c-accent:        #2EC5B6; /* Teal */
  --c-warn:          #F6C667; /* Amber */
  --c-error:         #E57373; /* Rose */

  --r-card: 12px; --r-btn: 10px;
  --e-1: 0 2px 8px rgba(0,0,0,.08); --e-2: 0 6px 16px rgba(0,0,0,.12);
  --s-1: 8px; --s-2: 16px; --s-3: 24px; --s-4: 32px;
  --fz-h1: 32px; --fz-h2: 24px; --fz-h3: 20px; --fz-body: 16px; --fz-small: 14px;
}
```

### 4.2 Motion & Feedback
- Transitions 150–200ms ease; micro-interactions subtle; respect “reduce motion”.
- Skeletons for lists/cards; toasts for success/error; never dead-ends.

## 5. Components
- DayCard: states today/available/locked; shows day label, optional title, minutes badge, Listen CTA; locked text “Available 05:00 a.m. CT”. Classes `.day-card`, modifiers `.today`, `.available`, `.locked`.
- PlayerBar: play/pause, seek, current/total time, ±15s, speed (0.8–1.5x), volume, loop, transcript toggle. HLS first (native Safari), Hls.js elsewhere; MP3 128 kbps fallback; `preload="metadata"`. Data-testids for `play`, `seek`, `speed`, `time`.
- StatusChip: `draft`, `review`, `approved`, `scheduled`, `published` using accent colors.
- Timeline + JobBadge: steps generation → approvals → TTS → music → mix → scheduled → published; statuses `pending|running|completed|failed`.
- MarkdownEditor: textarea + preview; version note.

## 6. Pages & Acceptance Criteria
- Home `/`
  - Behavior: future days locked; today highlighted; available days show duration and Listen.
  - Acceptance: with N published tracks, cards 1..N are available, N+1..7 locked; Tuesday renders `.today` on Tuesday.
- Theme Detail `/theme/:id`
  - Show theme hero + list of published meditations only; locked others display calm copy.
- Player `/meditation/:id`
  - Audio: HLS/MP3 fallback; `preload="metadata"`.
  - Resume: if localStorage `zenlife:pos:<id>` > 10s, prompt to resume or start over.
  - Analytics: `meditation_play` on start; `meditation_complete` on end; seek/pause events include `position_seconds`.
  - A11y: keyboard operable; aria labels; focus-visible rings.
  - Acceptance: HLS unsupported → MP3 path plays; resume prompt appears when data exists.
- Transcript `/meditations/:id/transcript`
  - Render Markdown; search filter; download `.md`. 100% coverage at launch.
- Archive `/archive`
  - List last 52 published themes with week start date and link.
- Admin — Themes `/admin/themes`
  - Table of themes: title, week_start_date, status chip, actions.
- Admin — Theme Detail `/admin/themes/:id`
  - Panels: info, Generate Theme, Generate 7 Scripts, approvals timeline, Approve Week with Monday (CT) validator; preview schedule Mon–Sun @ 05:00 CT; blockers if not all tracks approved by Sunday.
- Admin — Meditation Detail `/admin/meditations/:id`
  - Editor: Markdown + preview; actions TTS (Lindsay), Music (~12s intro/outro), Mix (−8 dB, −16 LUFS ±1); preview mixed track; reject with reasons `script_rewrite`, `recording_quality` triggers re‑gen/re‑record.
- Admin — Users `/admin/users`
  - Table with role toggle listener/admin.

## 7. Analytics (client → server)
- Public
  - `meditation_play` { meditation_id, theme_id, day_number, position_seconds, tz }
  - `meditation_complete` { meditation_id, duration_seconds }
  - `transcript_view` { meditation_id }
- Admin
  - `theme_generated`, `theme_approved`, `script_generated`, `audio_synthesized`, `music_generated`, `mix_rendered`, `track_rejected`, `publish_scheduled`, `theme_published` { ids + status }

## 8. Performance & Accessibility
- Performance targets: LCP < 2.5s (mid-tier mobile); audio start P50 < 2.0s, P95 < 4.0s.
- Techniques: preconnect to CDN; lazy-load Hls.js; defer non-critical JS; `preload="metadata"`.
- Accessibility: WCAG 2.1 AA; keyboard operable player; aria labels; focus-visible; transcripts for 100% tracks.

## 9. Implementation Notes
- Tech: EJS views + minimal ES modules per page (no SPA framework for MVP).
- CSS: one global stylesheet with tokens; allow per-view CSS blocks initially.
- Date/time: validate Monday (America/Chicago) for schedules; show local + CT where relevant.
- Testing hooks: prefer `data-testid` attributes for critical controls.

## 10. View Files To Add
- Public: `src/views/public/player.ejs`, `src/views/public/theme.ejs`, `src/views/public/transcript.ejs`.
- Admin: `src/views/admin/themes.ejs`, `src/views/admin/theme_detail.ejs`, `src/views/admin/meditation_detail.ejs`, `src/views/admin/users.ejs`.

## 11. Open Questions
1. Load transcript inline on player or separate route only (SEO vs payload)?
2. Speed presets beyond 0.8/1.0/1.25/1.5x needed?
3. Pagination for archive beyond last 52 weeks?

