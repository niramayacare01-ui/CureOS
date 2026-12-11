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
| P03 | Masters and settings (doctors, schedules, tariffs, wards/beds, GST, number series, print headers, CSV import) | Live |
| P04 | Patient registration (UHID, duplicate check, unknown patients, consents, family links, merge with approval, UHID card with QR) | Live |
| P05 | Appointments and queue (slots, walk-in tokens, check-in, reschedule, no-show, live queue, waiting-room screen) | Live |
| P06 | OPD consultation (vitals, notes, ICD-10, orders, templates/favourites, copy-forward with review, sign and addenda) | Live |
| P07 | Prescriptions (allergy, duplicate, interaction and dose checks from masters, override reasons logged, print with QR) | Live |
| P08 | Billing and cash desk (auto charges, discounts with approval, finalise, GST per line, payments, refunds, credit notes, shift close) | Live |
| P09 | Pharmacy (FEFO dispensing, OTC with schedule block, substitution, GRN, returns, transfers, stock count, H1/NDPS registers) | Live |
| P10 | Laboratory (collect with barcode, receive/reject, result entry with flags and delta, verify, pathologist sign, amend, critical alerts with escalation, TAT) | Live |
| P11 | Radiology | Next |
| P12–P28 | See blueprint | Planned |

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
