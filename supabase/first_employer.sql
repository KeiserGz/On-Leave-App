-- Make the first employer account (run once, after the migration).
--
-- 1. In Supabase: Authentication > Users > Add user > Create new user.
--    Email:    s001@staff.local   (your staff ID in lower case @ STAFF_EMAIL_DOMAIN)
--    Password: a strong password
--    Tick "Auto Confirm User".
-- 2. Change the staff ID, email, name and team below, then run this in the SQL editor.
--
-- Everyone else is added from the app's Staff page.

insert into public.profiles (id, staff_id, full_name, team, role, must_change_password)
select id, 'S001', 'Your Full Name', 'Management', 'Employer', false
from auth.users
where email = 's001@staff.local';

-- Should show one row:
select staff_id, full_name, team, role from public.profiles;
