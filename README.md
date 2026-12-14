# GLP Buddy API

Backend for GLP Buddy, a companion app for people on GLP-1 medications. See [docs/API_GUIDE.md](docs/API_GUIDE.md) for scope, conventions and build order.

## Setup

Needs Node 22+ and PostgreSQL 17.

```bash
npm install
cp .env.example .env   # then fill in DATABASE_URL's password and AUTH_SECRET
```

## Run

```bash
npm run start:dev   # watch mode, listens on PORT (default 3000)
```

- `GET /health`: the process is up. `GET /ready`: the database is reachable.
- API docs: http://localhost:3000/docs
- API routes are under `/v1`.

Tables are created from the entities on startup (TypeORM `synchronize`). This is for development only: switch to migrations before production.

## Test

```bash
npm test            # unit tests
npm run test:e2e    # end-to-end tests (uses the database in .env)
npm run lint
```
