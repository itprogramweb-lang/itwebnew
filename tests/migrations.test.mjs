// Applies every migration to an embedded PostgreSQL and checks behaviour that only a real engine shows.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyAll, openEmbedded, destructive, inventory } from "../scripts/db/migrate.mjs";

const sql = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const ADMIN = "00000000-0000-4000-8000-000000000001";
const STUDENT = "00000000-0000-4000-8000-000000000002";
let db;

const asRole = async (role, sub, fn) => {
  await db.exec(`set role ${role}; select set_config('request.jwt.claims', '${JSON.stringify(sub ? { sub, role } : {})}', false)`);
  try { return await fn(); } finally { await db.exec("reset role; select set_config('request.jwt.claims', '', false)"); }
};

before(async () => {
  db = await openEmbedded();
  await applyAll((s) => db.exec(s), { seeds: true });
  await db.exec(`insert into auth.users (id, email) values ('${ADMIN}', 'a@synthetic.invalid'), ('${STUDENT}', 's@synthetic.invalid');
    insert into profiles (id, email, role) values ('${ADMIN}', 'a@synthetic.invalid', 'super_admin'), ('${STUDENT}', 's@synthetic.invalid', 'student')
    on conflict (id) do update set role = excluded.role`);
}, { timeout: 120_000 });

test("security invariants hold on a fresh database", async () => { await db.exec(sql("scripts/db/checks.sql")); });

test("new migrations can be run twice", async () => {
  await db.exec(sql("supabase/round50_integration_studio.sql"));
  await db.exec(sql("supabase/round51_learning_facilities.sql"));
});

test("profiles are private: visitors see none, users see themselves, super admins see all", async () => {
  const visible = async () => (await db.query("select id from profiles order by id")).rows.map((r) => r.id);
  await asRole("anon", null, async () => assert.deepEqual(await visible(), []));
  await asRole("authenticated", STUDENT, async () => assert.deepEqual(await visible(), [STUDENT]));
  await asRole("authenticated", ADMIN, async () => assert.ok((await visible()).includes(STUDENT)));
  await db.exec(sql("supabase/round53_profiles_private.sql")); // safe to run twice
});

test("complaints are closed to ordinary accounts, even with the hand-added live policies", async () => {
  await db.exec(`create policy "allow_authenticated_select" on complaints for select to authenticated using (true);
    create policy "allow_authenticated_update" on complaints for update to authenticated using (true);
    create policy "allow_public_insert" on complaints for insert to anon, authenticated with check (true);
    insert into complaints (tracking_code, complaint_type, title, detail) values ('SYN-1', 'other', 'synthetic', 'synthetic')`);
  await db.exec(sql("supabase/round54_complaints_private.sql"));
  await db.exec(sql("supabase/round54_complaints_private.sql")); // safe to run twice
  const count = async () => (await db.query("select count(*)::int as n from complaints")).rows[0].n;
  for (const [role, sub] of [["anon", null], ["authenticated", STUDENT]]) {
    await asRole(role, sub, async () => {
      assert.equal(await count(), 0);
      assert.equal((await db.query("update complaints set title = 'changed' returning id")).rows.length, 0);
      await assert.rejects(db.query("insert into complaints (tracking_code, complaint_type, title, detail) values ('SYN-2', 'other', 'x', 'x')"), /row-level security/);
    });
  }
  await asRole("authenticated", ADMIN, async () => assert.ok(await count() > 0));
});

test("browser roles cannot read or write the integration tables", async () => {
  await db.exec("insert into integration_credentials (id, provider, label, ciphertext, iv, auth_tag, last4) values (gen_random_uuid(), 'gemini', 'x', 'c', 'i', 't', '1234')");
  for (const role of ["anon", "authenticated"]) {
    await asRole(role, role === "anon" ? null : ADMIN, async () => {
      await assert.rejects(db.query("select * from integration_credentials"), /permission denied/);
      await assert.rejects(db.query("select activate_ai_prompt_version(gen_random_uuid())"), /permission denied/);
    });
  }
});

test("a signed-in student cannot make themselves super admin", async () => {
  await asRole("authenticated", STUDENT, () => db.query(`update profiles set role = 'super_admin' where id = '${STUDENT}'`).catch(() => null));
  const { rows } = await db.query(`select role from profiles where id = '${STUDENT}'`);
  assert.equal(rows[0].role, "student");
});

test("prompt activation keeps exactly one active version and supports going back", async () => {
  const add = async (version) => (await db.query(
    "insert into ai_prompt_versions (task, version, instructions) values ('line_news_draft', $1, repeat('x', 30)) returning id", [version])).rows[0].id;
  const first = await add(1), second = await add(2);
  const active = async () => (await db.query("select id from ai_prompt_versions where status = 'active'")).rows.map((r) => r.id);
  for (const id of [first, second, first]) {
    await asRole("service_role", null, () => db.query("select activate_ai_prompt_version($1)", [id]));
    assert.deepEqual(await active(), [id]);
  }
});

test("facilities migration leaves an existing table alone", async () => {
  const other = await openEmbedded();
  await other.exec("create table learning_facilities (id int)");
  await other.exec(sql("supabase/round51_learning_facilities.sql"));
  const { rows } = await other.query("select count(*)::int as n from information_schema.columns where table_name = 'learning_facilities'");
  assert.equal(rows[0].n, 1);
  await other.close();
});

test("data-losing statements need a review marker", () => {
  assert.equal(destructive("drop table x;").length, 1);
  assert.equal(destructive("alter table t drop column c;").length, 1);
  assert.equal(destructive("-- destructive-reviewed: obsolete table\ndrop table x;").length, 0);
  assert.equal(destructive("-- drop table in a comment").length, 0);
  for (const file of inventory().migrations) assert.deepEqual(destructive(sql(`supabase/${file}`)), [], file);
});
