# On-Leave-App

An online leave application for staff and management, backed by a shared Supabase database.

- **Staff** sign in with their staff ID, apply for annual, sick, emergency or unpaid leave, and see their balance and request history.
- **Employers** approve or reject requests for every team, manage staff accounts, and set rest days, allowances and public holidays.
- **Teams:** Management, IT Support / Installer, and Berjaya.
- **Printing:** a one-page A4 leave application form for any request, a month-end leave report (summary by type, team and person, with sign-off), a request list and a staff balance sheet.
- **Rest days:** Friday, Saturday and Sunday by default, never counted as leave (changeable in Settings).

Setup takes about 20 minutes: see **[SETUP.md](SETUP.md)**.

## Files

| Path | What it is |
| --- | --- |
| `index.html`, `styles.css`, `app.js` | The web app (no build step) |
| `config.js` | Your Supabase URL and public key |
| `vendor/` | supabase-js 2.119.0 (MIT licence), bundled so the app needs no CDN |
| `supabase/migrations/` | Database tables, rules and server-side checks |
| `supabase/functions/staff-admin/` | Edge Function employers use to create logins and reset passwords |
| `supabase/first_employer.sql` | One-off script to make the first employer |
| `demo/index.html` | Stand-alone demo with sample data saved in the browser (no database), including printing |
