// The development backend must behave like Supabase for the calls this app makes, using the real client.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import ws from "ws";
import { startSynthetic, PASSWORD } from "../scripts/dev/synthetic-supabase.mjs";

let backend, anon, service, student;
const client = (key) => createClient(backend.url, key, { auth: { persistSession: false }, realtime: { transport: ws } });

before(async () => {
  backend = await startSynthetic();
  anon = client(backend.anonKey);
  service = client(backend.serviceKey);
  student = client(backend.anonKey);
  const { error } = await student.auth.signInWithPassword({ email: "student@synthetic.invalid", password: PASSWORD });
  assert.equal(error, null);
}, { timeout: 120_000 });
after(() => backend?.close());

test("wrong password and forged tokens are rejected", async () => {
  assert.ok((await anon.auth.signInWithPassword({ email: "student@synthetic.invalid", password: "nope" })).error);
  const forged = backend.serviceKey.slice(0, -4) + "AAAA";
  const res = await fetch(`${backend.url}/rest/v1/profiles`, { headers: { Authorization: `Bearer ${forged}` } });
  assert.equal(res.status, 401);
});

test("insert, filter, order, update, upsert and delete", async () => {
  const added = await service.from("learning_facilities").insert([{ title: "ห้อง A", sort_order: 2, highlights: ["x", "y"], gallery_images: [{ url: "u" }] }, { title: "ห้อง B", sort_order: 1, is_active: false }]).select();
  assert.equal(added.error, null, added.error?.message);
  const list = await service.from("learning_facilities").select("title,highlights,gallery_images", { count: "exact" }).in("title", ["ห้อง A", "ห้อง B"]).order("sort_order");
  assert.deepEqual(list.data.map((r) => r.title), ["ห้อง B", "ห้อง A"]);
  assert.equal(list.count, 2);
  assert.deepEqual(list.data[1].highlights, ["x", "y"]);
  assert.equal((await service.from("learning_facilities").select("id").contains("highlights", ["x"])).data.length, 1);
  assert.equal((await service.from("learning_facilities").select("id").or("title.ilike.%A,sort_order.eq.1")).data.length, 2);
  const one = await service.from("learning_facilities").update({ location: "ชั้น 2" }).eq("title", "ห้อง A").select().single();
  assert.equal(one.data.location, "ชั้น 2");
  const up = await service.from("learning_facilities").upsert({ id: one.data.id, title: "ห้อง A2" }).select().single();
  assert.equal(up.data.location, "ชั้น 2");
  assert.equal(up.data.title, "ห้อง A2");
  assert.equal((await service.from("learning_facilities").delete().not("is_active", "is", true)).error, null);
  assert.equal((await service.from("learning_facilities").select("id").eq("title", "ห้อง B").maybeSingle()).data, null);
  assert.equal((await service.from("learning_facilities").select("id").eq("title", "none").single()).error.code, "PGRST116");
});

test("row level security applies to browser roles", async () => {
  await service.from("learning_facilities").insert({ title: "ซ่อน", is_active: false });
  assert.equal((await anon.from("learning_facilities").select("id").eq("title", "ซ่อน")).data.length, 0);
  assert.ok((await anon.from("integration_credentials").select("*")).error);
  await student.from("profiles").update({ role: "super_admin" }).eq("email", "student@synthetic.invalid");
  assert.equal((await service.from("profiles").select("role").eq("email", "student@synthetic.invalid").single()).data.role, "student");
  assert.ok((await anon.rpc("activate_ai_prompt_version", { p_id: "00000000-0000-4000-8000-000000000009" })).error);
});

test("hostile identifiers are refused", async () => {
  for (const query of ['select=id;drop table news', 'order=id;--', 'id"=eq.1', "select=*,profiles(*)"]) {
    const res = await fetch(`${backend.url}/rest/v1/news?${query}`, { headers: { Authorization: `Bearer ${backend.serviceKey}` } });
    assert.equal(res.status, 400, query);
  }
});

test("storage upload, public read, traversal and removal", async () => {
  const bucket = service.storage.from("site-media");
  assert.equal((await bucket.upload("a/b.txt", new Blob(["hello"], { type: "text/plain" }))).error, null);
  assert.ok((await bucket.upload("a/b.txt", Buffer.from("again"))).error);
  const { data } = bucket.getPublicUrl("a/b.txt");
  assert.equal(await (await fetch(data.publicUrl)).text(), "hello");
  assert.ok((await anon.storage.from("site-media").upload("x.txt", Buffer.from("x"))).error);
  const escape = await fetch(`${backend.url}/storage/v1/object/site-media/%2e%2e%2f%2e%2e%2fescape`, { method: "POST", headers: { Authorization: `Bearer ${backend.serviceKey}` }, body: "x" });
  assert.equal(escape.status, 400);
  await bucket.remove(["a/b.txt"]);
  assert.equal((await fetch(data.publicUrl)).status, 404);
});
