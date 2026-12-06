# Setting up the leave app

This takes about 20 minutes. You need a free [Supabase](https://supabase.com) account (the database and logins) and somewhere to host three static files (the app itself).

## 1. Create the Supabase project

1. Sign in at supabase.com and choose **New project**.
2. Pick a name (for example `on-leave`), set a database password and keep it somewhere safe.
3. Choose the region closest to your staff (for Malaysia, **Southeast Asia (Singapore)**).

## Shortcut: Supabase's GitHub integration

If you connected this repository to the project (**Project Settings > Integrations > GitHub**), check these settings:

- **Supabase directory:** `.` (the repository root, which holds the `supabase` folder)
- **Production branch:** `main`
- **Deploy to production:** on

With these settings, merging into `main` runs the migration (step 2) and deploys `staff-admin` (step 5) for you. It also applies `supabase/config.jsonc`, which already switches off public sign-up (step 3). Afterwards, check that **Table Editor** lists `leave_requests` and `profiles`, that **Edge Functions** lists `staff-admin`, and that sign-up is off under **Authentication**. Do any step that didn't happen by hand, then continue with step 4.

## 2. Create the database

1. In the project, open **SQL Editor** and choose **New query**.
2. Paste the whole of [`supabase/migrations/20261206000000_leave_app.sql`](supabase/migrations/20261206000000_leave_app.sql) and press **Run**.

This creates the tables, the three teams (Management, IT Support / Installer, Berjaya) and the rules for who can see and change what. Default settings: Friday, Saturday and Sunday are rest days; the yearly allowance is 14 annual, 14 sick and 3 emergency days; the time zone is Asia/Kuala_Lumpur. Employers can change the days and allowances later in the app. To change the time zone, run `update settings set timezone = 'Asia/Jakarta';` (any IANA zone name).

## 3. Turn off public sign-up

Staff accounts are created only by employers, from the app's Staff page.

1. Open **Authentication > Sign In / Providers** (on older dashboards: **Authentication > Providers > Email**).
2. Switch off **Allow new users to sign up** and save.

Even if this is left on, a stranger who signs up sees nothing, because every rule also needs an active staff profile. Switching it off keeps your user list clean.

## 4. Make the first employer account

1. Open **Authentication > Users > Add user > Create new user**.
2. For the email, use your staff ID in lower case followed by `@staff.local`, for example `s001@staff.local`. Choose a strong password and tick **Auto Confirm User**.
3. Open [`supabase/first_employer.sql`](supabase/first_employer.sql), change the staff ID, email, name and team, paste it into the SQL Editor and run it. It should show one row.

You now sign in to the app with staff ID `S001` and that password. Add everyone else from the app.

## 5. Deploy the staff-admin function

Employers use this function to create staff logins, reset passwords and switch accounts off. It runs on Supabase, where your secret key stays safe.

**From the dashboard:**
1. Open **Edge Functions > Deploy a new function > Via Editor**.
2. Name it exactly `staff-admin`.
3. Replace the sample code with the whole of [`supabase/functions/staff-admin/index.ts`](supabase/functions/staff-admin/index.ts) and choose **Deploy**.
4. Leave **Verify JWT** switched on.

**Or with the Supabase CLI:** `supabase login`, `supabase link --project-ref <your-ref>`, then `supabase functions deploy staff-admin`.

## 6. Connect the app

1. In Supabase, open **Project Settings > API Keys** (or **Settings > API**) and copy the **Project URL** and the **anon** or **publishable** key.
2. Put them in [`config.js`](config.js). Optionally, set `COMPANY_NAME` too.

The URL and the anon or publishable key are meant to be public: the database rules decide what each person can do. **Never** put the `service_role` or secret key in `config.js`.

## 7. Put the app online

The app is static files: `index.html`, `styles.css`, `app.js`, `config.js` and the `vendor` folder. Any static host works. Choose one:

- **GitHub Pages:** in this repo, open **Settings > Pages**, set Source to **Deploy from a branch**, choose your branch and the `/ (root)` folder, and save. The app appears at `https://<user>.github.io/On-Leave-App/`. Pages on a private repo needs a paid GitHub plan.
- **Netlify or Cloudflare Pages:** free for private repos. Connect the repo with no build command and the publish directory set to the repo root. Or drag the folder onto Netlify Drop.

Share the link with staff. On a phone they can use **Add to Home Screen** to open it like an app.

## 8. First things to do in the app

Sign in as the employer, then:

1. **Settings:** check the rest days and allowances, and add your public holidays for the year (national holidays plus your state's).
2. **Staff:** choose **Add staff** for each person, with a staff ID (for example `S101`), their team, their access and a temporary password. Give them their staff ID and temporary password privately. On first sign-in they must choose their own password.
3. Give a second person employer access, so employers' own leave can be approved (nobody can approve their own request).

## How it works

| Who | What they can do |
| --- | --- |
| Employee | Apply for leave, see their own balance and requests, cancel a pending request or approved leave that hasn't started |
| Employer | Everything above, plus approve or reject anyone's leave (except their own), see every team, add and edit staff, reset passwords, switch accounts off, change rest days, allowances and holidays |

Rules checked on the server, so they can't be bypassed from the browser:
- **Working days:** leave days exclude rest days and public holidays.
- **Balance:** a request can't be more than the balance left, and pending requests count against it.
- **Overlaps:** a request can't overlap the person's own pending or approved leave.
- **Backdating:** only sick leave can be backdated.
- **New year:** one request can't cross into a new year.

### Printing

- **Leave application form:** the **Print** button next to any request (employees on **My leave**, employers under **Approvals > All requests**) prints a one-page A4 form with the employee's details, the dates and working days, the balance, the decision, and signature lines for the employee and the approver.
- **Request list:** **Approvals > Print list** prints all requests for the chosen team and year, with totals.
- **Balance sheet:** **Staff > Print balances** prints every active person's taken, pending and remaining days, grouped by team.
- **Monthly report:** the **Monthly report** page (employers only) shows a summary for any month and team. It includes working days in the month, leave days taken, attendance, totals by leave type, team and person, a register of approved leave, requests still waiting, the month's public holidays, and Prepared by / Reviewed by signature lines. Choose a month and press **Print report**. In the last days of each month and the first days of the next, the Approvals page shows a reminder to print it.
- **Any page:** printing with the browser's own Print or Ctrl+P hides buttons and menus.

To get a PDF instead of paper, choose **Save as PDF** in the print dialog. Set `COMPANY_NAME` in `config.js` so it appears at the top of every printout.

### Changing the teams

The three teams are in the `teams` table. In the SQL Editor:

```sql
insert into teams (name, sort) values ('Sales', 4);                 -- add a team
update teams set name = 'Installers' where name = 'IT Support / Installer'; -- rename (staff move with it)
```

### Good to know

- **Free projects pause:** Supabase pauses a free project after about a week with no activity. Daily use keeps it awake. If it pauses, restore it from the dashboard. The paid plan never pauses and includes daily backups.
- **Forgotten passwords:** an employer resets them from **Staff > Edit > Reset password**. No email is involved.
- **Leavers:** switch their account off (**Staff > Edit**) instead of deleting it, so their leave history stays.
- **Login domain:** staff IDs sign in as `<id>@staff.local`. If you ever change the domain, change it in both `config.js` (`STAFF_EMAIL_DOMAIN`) and the function's `STAFF_EMAIL_DOMAIN` secret (**Edge Functions > Secrets**).

## Local development (optional)

With Docker and the [Supabase CLI](https://supabase.com/docs/guides/local-development):

```sh
supabase start                     # local database, auth and API; runs the migration
supabase functions serve           # runs staff-admin locally
```

Point `config.js` at `http://127.0.0.1:54321` with the local publishable key that `supabase start` prints. Create the first employer as in step 4 (local dashboard at http://127.0.0.1:54323), then serve the folder with any static server.
