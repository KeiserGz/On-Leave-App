// staff-admin: lets employer accounts create staff logins, reset passwords
// and switch accounts on or off. It runs on Supabase with the service role
// key, which must never be put in the web page.
//
// Deploy: supabase functions deploy staff-admin
// Optional secret: STAFF_EMAIL_DOMAIN (must match STAFF_EMAIL_DOMAIN in config.js)

import { createClient } from "npm:@supabase/supabase-js@2.119.0";

const DOMAIN = Deno.env.get("STAFF_EMAIL_DOMAIN") ?? "staff.local";
const TEAMS_TABLE = "teams";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const goodPassword = (p: unknown): p is string => typeof p === "string" && p.length >= 8 && p.length <= 72;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Use POST." }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Who is calling? Check their token, then that they are an active employer.
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: auth, error: authErr } = await admin.auth.getUser(token);
  if (authErr || !auth?.user) return reply({ error: "Please sign in again." }, 401);
  const callerId = auth.user.id;
  const { data: me } = await admin.from("profiles").select("role, active").eq("id", callerId).maybeSingle();
  if (!me || me.role !== "Employer" || !me.active) {
    return reply({ error: "Only employer accounts can manage staff." }, 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return reply({ error: "Bad request." }, 400);
  }

  try {
    switch (body.action) {
      case "create": {
        const staffId = String(body.staff_id ?? "").trim().toUpperCase();
        const fullName = String(body.full_name ?? "").trim();
        const team = String(body.team ?? "");
        const role = body.role === "Employer" ? "Employer" : "Employee";
        if (!/^[A-Z0-9_-]{2,20}$/.test(staffId)) {
          return reply({ error: "Staff ID must be 2 to 20 letters, numbers, - or _." }, 400);
        }
        if (!fullName || fullName.length > 80) return reply({ error: "Enter a name (up to 80 characters)." }, 400);
        if (!goodPassword(body.password)) return reply({ error: "Password must be 8 to 72 characters." }, 400);
        const { data: t } = await admin.from(TEAMS_TABLE).select("name").eq("name", team).maybeSingle();
        if (!t) return reply({ error: "Choose a team." }, 400);
        const { data: taken } = await admin.from("profiles").select("id").ilike("staff_id", staffId).maybeSingle();
        if (taken) return reply({ error: `Staff ID ${staffId} is already used.` }, 409);

        const { data: created, error } = await admin.auth.admin.createUser({
          email: `${staffId.toLowerCase()}@${DOMAIN}`,
          password: body.password,
          email_confirm: true,
        });
        if (error || !created.user) return reply({ error: error?.message ?? "Could not create the login." }, 400);

        const { data: profile, error: pErr } = await admin
          .from("profiles")
          .insert({ id: created.user.id, staff_id: staffId, full_name: fullName, team, role, must_change_password: true })
          .select()
          .single();
        if (pErr) {
          await admin.auth.admin.deleteUser(created.user.id);
          return reply({ error: pErr.message }, 400);
        }
        return reply({ profile });
      }

      case "reset_password": {
        const id = String(body.id ?? "");
        if (!goodPassword(body.password)) return reply({ error: "Password must be 8 to 72 characters." }, 400);
        const { error } = await admin.auth.admin.updateUserById(id, { password: body.password });
        if (error) return reply({ error: error.message }, 400);
        await admin.from("profiles").update({ must_change_password: id !== callerId }).eq("id", id);
        return reply({ ok: true });
      }

      case "set_active": {
        const id = String(body.id ?? "");
        const active = body.active === true;
        if (id === callerId && !active) return reply({ error: "You cannot switch off your own account." }, 400);
        const { error } = await admin.auth.admin.updateUserById(id, { ban_duration: active ? "none" : "876000h" });
        if (error) return reply({ error: error.message }, 400);
        const { data: profile, error: pErr } = await admin
          .from("profiles").update({ active }).eq("id", id).select().single();
        if (pErr) return reply({ error: pErr.message }, 400);
        return reply({ profile });
      }

      default:
        return reply({ error: "Unknown action." }, 400);
    }
  } catch (e) {
    return reply({ error: e instanceof Error ? e.message : "Something went wrong." }, 500);
  }
});
