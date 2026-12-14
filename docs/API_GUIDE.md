# GLP Buddy API — Build Guide

> GLP Buddy is a companion app for people on GLP-1 medications (semaglutide, tirzepatide, etc.): logging doses, weight, side effects and meals, with reminders and progress over time. Users sign up for an account, and their data is stored on the server against that account. A profile page shows their details and their previous logs. The client is a single PWA (installable web app) that works on phones and desktop.

---

## 1. Scope

### MVP (v1)
- **Accounts** — sign up, sign in, sign out, delete account.
- **Profile** — starting weight, goal weight, timezone, weight unit preference, plus an overview of previous logs.
- **Medications** — the user's medications (several at once, e.g. when switching): name, current dose, frequency (daily or weekly), day of week (weekly only), time of day, start date.
- **Dose history** — every change to a medication's dose (e.g. titrating 0.25 mg → 0.5 mg), with the date it took effect.
- **Dose log** — record each injection/dose taken: date/time, dose, injection site, notes.
- **Weight log** — one weight entry every 2 weeks at most.
- **Side-effect log** — symptom, severity (1–5), date, notes.
- **Summary** — streak, next dose due, weight change since start.

## 2. Stack

| Concern | Choice | Notes |
|---|---|---|
| Framework | NestJS 12 (ESM) | Already scaffolded. Relative imports end in `.js`. |
| Language | TypeScript 6 | |
| HTTP adapter | Express (current) | |
| Database | PostgreSQL + `@nestjs/typeorm` | `synchronize` in development; migrations before production. |
| Validation | Zod via `StandardSchemaValidationPipe` | `@Body({ schema })` |
| Auth | `@nestjs/authentication` | Bearer tokens; global guard + `@Public()`. |
| Permissions | `@nestjs/authorization` | Users only ever see their own data. |
| Config | `@nestjs/config` | Validate env at startup. |
| API docs | `@nestjs/swagger` | Served at `/docs`. |
| Rate limiting | `@nestjs/throttler` | Strict on auth routes. |
| Health checks | `@nestjs/terminus` | `/health` (liveness), `/ready` (DB). |
| Scheduled jobs | `@nestjs/schedule` (+ `@nestjs/locks`) | For reminders in v2. |
| Observability | `@nestjs/observe` | `npx @nestjs/observe link`. |
| Tests | Vitest + `@nestjs/testing` + Supertest | `npm test`, `npm run test:e2e`. |

---

## 3. Project layout

One folder per feature. Controllers handle HTTP only; services hold the rules; repositories hold the queries.

```
src/
  main.ts                  # bootstrap, global pipes, listen on PORT
  app.module.ts            # imports feature modules
  health/                  # /health and /ready
  auth/                    # sign-up / sign-in / sign-out, guard setup
  profile/
  medications/
    medications.module.ts
    medications.controller.ts
    medications.service.ts
    medications.repository.ts
    medication.entity.ts
    medication-dose-change.entity.ts
    medications.schemas.ts # zod schemas for request bodies
    medications.service.spec.ts
  doses/
  weights/
  side-effects/
  summary/
test/
  *.e2e-spec.ts
```

---

## 4. API conventions

- **Base path:** `/v1` (URI versioning).
- **IDs:** UUIDs.
- **Dates:** ISO 8601 in UTC (`2026-12-14T09:30:00Z`). The user's timezone is stored on the profile and used for "next dose due" and streak calculations.
- **Units:** store weight in kg; convert for display based on the profile's unit preference.
- **Lists:** return all of the user's entries, newest first, as `{ items }`. No pagination for now; add it later if lists get large.
- **Status codes:** `201` create, `200` read/update and non-creating POSTs (e.g. sign-in — add `@HttpCode(200)`), `204` delete, `400` validation, `401` not signed in, `404` not found **or not yours** (don't reveal other users' records), `409` conflict (e.g. email already registered), `429` rate-limited.
- **Error body:** Nest's default `{ statusCode, message, error }` for now; add `requestId` with request IDs in Phase 4.

### Endpoints

| Method | Path | Purpose |
|---|---|---|
| POST | `/v1/auth/sign-up` | Create an account (public) |
| POST | `/v1/auth/sign-in` | Get a bearer token (public) |
| POST | `/v1/auth/sign-out` | Revoke the current token |
| DELETE | `/v1/account` | Delete the account and all its data |
| GET / PATCH | `/v1/profile` | Read profile with recent logs / update profile |
| GET / POST | `/v1/medications` | List active medications / add one |
| PATCH / DELETE | `/v1/medications/:id` | Update / remove (soft delete, history kept) |
| GET | `/v1/medications/:id/dose-history` | Every dose change for a medication |
| GET / POST | `/v1/doses` | List / log a dose |
| PATCH / DELETE | `/v1/doses/:id` | Edit / delete a dose |
| GET / POST | `/v1/weights` | List / log weight |
| PATCH / DELETE | `/v1/weights/:id` | Edit / delete a weight entry |
| GET / POST | `/v1/side-effects` | List / log a side effect |
| PATCH / DELETE | `/v1/side-effects/:id` | Edit / delete a side effect |
| GET | `/v1/summary` | Streak, next dose due, weight change |
| GET | `/health`, `/ready` | Health checks (public) |

---

## 5. Data model (draft)

```
users                    id, email (unique), password_hash, created_at, updated_at
profiles                 user_id → users (PK), display_name, timezone, weight_unit (kg|lb),
                         starting_weight_kg, goal_weight_kg, created_at, updated_at
medications              id, user_id → users, name, dose_mg, frequency (daily|weekly),
                         day_of_week (weekly only), dose_time (local time, e.g. 09:00),
                         start_date, deleted_at, created_at, updated_at
medication_dose_changes  id, medication_id → medications, dose_mg, effective_from, created_at
doses                    id, user_id → users, medication_id → medications, taken_at,
                         dose_mg, injection_site, notes, created_at, updated_at
weights                  id, user_id → users, measured_at, weight_kg, notes,
                         created_at, updated_at
side_effects             id, user_id → users, occurred_at, symptom, severity (1–5),
                         notes, created_at, updated_at
```

- Every query filters by `user_id`. Put that in the repository so a service can't forget it.
- For now TypeORM's `synchronize` creates tables from the entities on startup. Before production, turn it off and switch to migrations (Phase 4); after that, never edit a migration that has run.
- `day_of_week` is required when `frequency` is `weekly` and must be empty when it's `daily`.

### Dose history
- Creating a medication writes its first `medication_dose_changes` row (`effective_from` = start date).
- Changing `dose_mg` with `PATCH /v1/medications/:id` writes a new row, in the same transaction as the update. Rows are never edited or deleted.
- Each logged dose also keeps its own `dose_mg`, so past logs stay correct after the dose changes.

### Deleting a medication
- `DELETE /v1/medications/:id` is a soft delete: it sets `deleted_at` and stops the medication counting towards next dose and streak.
- Deleted medications are hidden from `GET /v1/medications`, but their doses and dose history stay, and still show on the profile page.

### Profile
- `GET /v1/profile` returns the profile plus the user's doses, weights and side effects from the **last 6 weeks**, newest first. Doses on soft-deleted medications are included.
- Keep the window in one constant (`PROFILE_HISTORY_DAYS = 42`) so it's easy to change between 4 and 6 weeks.

### Streak
- A scheduled dose counts as **on time** if it's logged at any time on its scheduled day (in the user's timezone): every day for daily medications, the chosen day for weekly ones. `dose_time` is for reminders and doesn't affect the streak.
- `streak` is the number of consecutive scheduled doses taken on time. A missed one resets it to 0.
- With several medications, each active medication has its own streak.
- `GET /v1/summary` returns, for each active medication, `nextDoseDue`, `streak` and `onStreak` (true when the most recent scheduled dose was on time). The app shows the excited emoji when `onStreak` is true; the API doesn't send emoji.

### Weight entries
- At most one weight entry per 14 days: a new or edited entry whose `measured_at` is within 14 days of another of the user's entries is rejected with `409`.
- Check and insert in one transaction, locking the user's row (`SELECT … FOR UPDATE` on `users`), so two requests at once can't both get through.

### Client (PWA)
- One PWA covers phones and desktop, so there's only one client to build. It can be wrapped as a native app later if needed.
- Auth uses bearer tokens in the `Authorization` header. This works whether the PWA and API share a domain or not, and still works if a native app comes later.
- CORS allows only the PWA's origin(s), set by an env variable (`CORS_ORIGINS`).

---

## 6. Security & privacy

This is health data. Treat it that way from the start.

- `.env` stays out of git; commit a `.env.example` with placeholder values.
- Hash passwords (the `@nestjs/authentication` helpers); never store or log them in plain text.
- Never log request bodies, weights, symptoms or emails.
- Account deletion must delete all of the user's data, including soft-deleted medications (`ON DELETE CASCADE`).
- Rate-limit sign-in and sign-up.
- HTTPS only in production; CORS limited to the PWA's origin(s).

---

## 7. Build order

Tick each step off when it's merged with tests.

### Phase 0 — Foundation
- [x] Remove the sample `AppController` / `AppService`.
- [x] `@nestjs/config` loading `.env` (`PORT`, `DATABASE_URL`, `AUTH_SECRET`, `CORS_ORIGINS`); add `.env.example`.
- [x] Global validation pipe, URI versioning (`/v1`).
- [x] `/health` and `/ready` with `@nestjs/terminus`.
- [x] Swagger at `/docs`.
- [x] Local Postgres + TypeORM setup (`synchronize` for development).
- [x] CI: lint, unit tests, e2e tests on every PR.

### Phase 1 — Accounts
- [ ] Sign up, sign in, sign out with `@nestjs/authentication`; global guard, `@Public()` on auth and health routes.
- [ ] Rate limiting on auth routes.
- [ ] Profile: `GET` / `PATCH /v1/profile`.
- [ ] Account deletion.

### Phase 2 — Tracking
- [ ] Medications CRUD (daily/weekly, soft delete).
- [ ] Dose history (written on create and dose change; `GET /v1/medications/:id/dose-history`).
- [ ] Doses CRUD (validates the medication belongs to the user).
- [ ] Weights CRUD.
- [ ] Side effects CRUD.
- [ ] Profile shows the last 6 weeks of logs.

### Phase 3 — Insights
- [ ] `GET /v1/summary`: next dose due (timezone-aware), streak, weight change.
- [ ] Date-range filters (`?from=&to=`) on list endpoints.

### Phase 4 — Production
- [ ] Turn off `synchronize`; add migrations (TypeORM CLI) and run them on deploy.
- [ ] Validate env at startup (Zod schema in `ConfigModule`).
- [ ] Request IDs and a consistent error body `{ statusCode, error, message, requestId }`.
- [ ] Deploy to Railway: the API service plus Railway Postgres. Railway sets `PORT` and `DATABASE_URL`; health check on `/ready`.
- [ ] Link NestJS Observe (`npx @nestjs/observe link`).
- [ ] Graceful shutdown, structured logs (no health data in them).

### Phase 5 — v2 features
- [ ] Dose reminders (`@nestjs/schedule` + `@nestjs/locks`, email/push).
- [ ] CSV export.
- [ ] Meals / water / protein.
- [ ] Pagination on list endpoints, if needed.

---

## 8. Definition of done (per endpoint)

- [ ] Request body validated with a Zod schema; bad input → `400`.
- [ ] Only the signed-in user's data is readable or writable (tested: another user's id → `404`).
- [ ] Correct status code.
- [ ] Unit tests for service rules; an e2e test for the happy path and the auth failure.
- [ ] Shows up correctly in Swagger.
- [ ] `npm run lint` and `npm test` pass.

---

## 9. Decisions

Record choices here as they're made: date, decision, why.

| Date | Decision | Why |
|---|---|---|
| 2026-12-14 | Database: Postgres + TypeORM | First-party Nest integration |
| 2026-12-14 | Validation: Zod *(proposed)* | No decorator metadata; schemas double as types |
| 2026-12-14 | Accounts in v1, data stored on the server | Profile page with previous logs |
| 2026-12-14 | Auth: `@nestjs/authentication` + `@nestjs/authorization` | Built into Nest |
| 2026-12-14 | Frequency is daily or weekly only | Current GLP-1s are one or the other |
| 2026-12-14 | Deleting a medication is a soft delete | Keep dose logs and dose history |
| 2026-12-14 | Dose history table for dose changes | Track titration over time |
| 2026-12-14 | No pagination for now | Lists stay small at first |
| 2026-12-14 | Streak = consecutive on-time doses; app shows an excited emoji | Simple, motivating |
| 2026-12-14 | On time = logged any time on the scheduled day (user's timezone) | Forgiving; `dose_time` is for reminders, not the streak |
| 2026-12-14 | Profile shows the last 6 weeks of logs | Enough to see weekly-dose trends |
| 2026-12-14 | Client: one PWA for phones and desktop; bearer-token auth | One codebase cuts dev time |
| 2026-12-14 | Several medications per user; one streak per medication | Meds change (switching, overlap) |
| 2026-12-14 | At most one weight entry per 14 days | Weight trends matter more than daily changes |
| 2026-12-14 | Hosting: Railway (for now) | Quick and cheap for a showcase |
| 2026-12-14 | Keep Phase 0 minimal: one `.env`, `synchronize` instead of migrations, no env validation or custom error body until Phase 4 | Less to maintain while building features |

## 10. Open questions

- Compliance in Canada and the US (to research before real users sign up). Starting points:
  - Canada: PIPEDA, plus provincial laws such as Quebec's Law 25 (which covers sending data outside Quebec, e.g. to US servers) and Ontario's PHIPA.
  - US: HIPAA probably doesn't apply to a consumer app that doesn't work with doctors or insurers, but the FTC Health Breach Notification Rule and state laws such as Washington's My Health My Data Act do cover health apps.
  - Which region Railway stores the data in, and whether that matters to Canadian users.
