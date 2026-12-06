// Fill these in from your Supabase project: Project Settings > API.
// The URL and the anon (or "publishable") key are safe to publish: the
// database's row level security decides what each signed-in person can do.
// Never put the service_role (or "secret") key here.
window.LEAVE_CONFIG = {
  SUPABASE_URL: "https://YOUR-PROJECT.supabase.co",
  SUPABASE_ANON_KEY: "YOUR-ANON-OR-PUBLISHABLE-KEY",
  // Staff sign in with their staff ID. It becomes the login email
  // <staff id>@<this domain>. Must match the STAFF_EMAIL_DOMAIN secret of the
  // staff-admin function (both default to staff.local).
  STAFF_EMAIL_DOMAIN: "staff.local",
  COMPANY_NAME: "Perfectsoft Computer Sdn Bhd",
};
