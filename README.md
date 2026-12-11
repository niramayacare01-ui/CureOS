# CureOS Hospital OS

Multi-tenant B2B hospital management system for Indian hospitals.
Hierarchy: platform › organisation (hospital group) › branch › department.

- **Live app:** https://cureos-eight.vercel.app
- **ALS information page:** https://cureos-eight.vercel.app/als.html
- **Stack:** React + Vite + Tailwind, Supabase (Postgres, Auth, Edge Functions), Vercel

> Demo data only. Not for live patients until a developer review and an independent security audit are done.

## Build stages

| # | Stage | Status |
|---|-------|--------|
| P01 | Foundation and multi-tenancy | ✅ Done |
| P02 | Roles, permissions, audit | ✅ Done |
| P03 | Masters and settings | Next |
| P04–P28 | See blueprint | Planned |

## Rules every change follows

1. Every tenant table has `org_id` (and `branch_id` where relevant) with row-level security.
2. Permissions are checked on the server, never only in the UI.
3. Clinical and financial records are never hard deleted.
4. Append-only audit log for create, update, view, export and print.
5. Money in paise as integers, INR, Asia/Kolkata, dates DD-MMM-YYYY.
6. AI output is always a labelled draft that a qualified user signs.
7. Invented demo data only.

## Layout

- `supabase/migrations/` – SQL applied in order
- `supabase/functions/admin-users/` – onboarding and invite-only user creation
- `src/` – web app

## Local development

```
cp .env.example .env.local   # add the Supabase anon key
npm install
npm run dev
```
