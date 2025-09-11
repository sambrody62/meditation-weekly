# Project Vision (MVP)
Deliver Muse v1: a self-learning data layer (Muse DB: Postgres + pgvector) and five domain agents coordinated by a Traffic Agent, surfaced via a Chrome Side Panel Operator UI. Operators start from ClickUp; context is auto-resolved and deliverables sync back. MVP prioritizes routing speed, conversation persistence with summarization, inter-agent consult/handoff, and real-time operator visibility.

## Non-goals (v1)
- Multi-region deployment
- ML-based routing
- External customer-facing UI beyond Side Panel
- Full-screen web app outside the Side Panel

## Stack (assumptions for planning)
- Database: Postgres 15+ (Supabase) with pgvector
- Realtime: DB channels (v1)
- Auth/SSO: Provider TBD; maps to roles
- Secrets: Vault TBD; only references stored in DB
- Observability: structured logs + tracing + dashboards
- External: ClickUp (URL resolve + deliverable sync)

## Principles
- MVP ruthlessness: build only what proves value
- Idempotency first: all writes safe to retry
- RLS by default: strict tenant isolation
- Transparent operations: auditability and traceability across components


# important-instruction-reminders
Do what has been asked; nothing more, nothing less.
NEVER create files unless they're absolutely necessary for achieving your goal.
ALWAYS prefer editing an existing file to creating a new one.
NEVER proactively create documentation files (*.md) or README files. Only create documentation files if explicitly requested by the User.