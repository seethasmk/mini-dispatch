# Mini Dispatch

A small dispatch, yard, and asset tool for an autonomous trucking fleet, built to explore how fast-built internal tools become reliable systems.

**Live demo:** https://mini-dispatch.vercel.app

**Stack:** TypeScript, React, Vite, Supabase (PostgreSQL), Vitest, GitHub Actions

## What it does

- **Fleet view:** every truck's status, terminal, inspection date, and technician notes
- **Status updates:** technicians mark a truck `available`, `dispatched`, or `in_maintenance`
- **Booking:** dispatchers assign a truck to a load and time window
- **Live updates:** every open screen updates instantly when anyone changes data
- **Audit log:** every change to trucks and bookings is recorded automatically

Data entered once flows everywhere: marking a truck `in_maintenance` immediately blocks it from new bookings on every dispatcher's screen.

## Reliability: rules live in the database

The UI is not trusted to enforce safety. Postgres does, so no client, script, or future tool can bypass the rules.

| Rule | How it is enforced |
|---|---|
| No double-booking | `EXCLUDE USING gist (truck_id WITH =, time_window WITH &&)` |
| No dispatch if in maintenance | `BEFORE INSERT/UPDATE` trigger |
| No dispatch if inspection is overdue | Same trigger compares `next_inspection_due` to trip start |
| Valid statuses only | `CHECK` constraint |
| Unique truck names | `UNIQUE` constraint |
| Trip must end after it starts | `tstzrange` bounds validation |
| Tamper-proof history | Audit trigger with `SECURITY DEFINER`; clients can read but never write the log |

Database errors are translated into plain messages for dispatchers, for example *"T1 is already booked during that time."*

## Data model

```
trucks (id, name, model, status, terminal, next_inspection_due, notes)
   │
   └──< dispatches (id, truck_id, load_ref, origin, destination, time_window)

audit_log (table_name, action, row_id, old_data, new_data, changed_at)
```

Full schema, triggers, policies, and seed data: [`supabase/schema.sql`](supabase/schema.sql)

## Design decisions

- **Booking time stored as one `tstzrange`** so overlap checks are a single indexed operation.
- **"Dispatched" trucks can still be booked for later windows.** Only overlapping windows conflict, so a truck on a trip today can be scheduled for tomorrow.
- **No capacity column.** All trucks are Class 8 tractors; capacity depends on trailer and load.
- **Inspection rule:** US law requires a full commercial vehicle inspection at least every 12 months plus a driver check before each trip. Seed truck T4 is overdue on purpose to demo the block.
- **No custom backend.** Supabase exposes Postgres through an auto-generated API; business rules sit in the database.

## Security

- Frontend uses only the publishable key; the secret key is never used in the client.
- Row Level Security is enabled on every table. Clients can read data, update truck status, and create bookings. They cannot delete anything or edit the audit log.
- `.env` is git-ignored; CI reads keys from GitHub secrets.
- This demo has no login. In production, policies would be scoped to authenticated dispatcher and technician roles.

## Testing and CI

`src/db.test.ts` runs against the real database and verifies:

1. Overdue trucks cannot be dispatched
2. Overlapping bookings for the same truck are rejected
3. Invalid statuses are rejected
4. A trip cannot end before it starts

Each test attempts an invalid write, so no test data is left behind.

GitHub Actions runs lint, type check, build, and tests on every push.

## Run locally

```bash
npm install
# create .env with VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY
npm run dev
npm test
```

To recreate the database, run `supabase/schema.sql` in the Supabase SQL Editor on a new project.

## Scaling to hundreds of trucks

- **Indexes:** the exclusion constraint already creates a GiST index on `(truck_id, time_window)`; add indexes on `trucks(status)` and `trucks(terminal)` for filtered views.
- **Pagination and filters:** load bookings by date range and terminal instead of all at once.
- **Targeted realtime:** apply single-row changes from realtime payloads instead of refetching full lists.
- **Auth and roles:** separate permissions for dispatchers, technicians, and terminal staff.
- **Monitoring:** alerts on failed bookings, stale truck locations, and upcoming inspection deadlines.

## Future work

- `odometer_miles` for mileage-based maintenance
- `last_location_updated_at` with a stale location warning
- Yard view: bay assignments per terminal
- Flag existing bookings at risk when a truck enters maintenance
- Pre-trip launch checklist required before dispatch