import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { TOO_MANY_MESSAGE, allowRequest } from "@/lib/publicGuard";

export async function POST(request: NextRequest) {
  if (!allowRequest("contact", request.headers, 20, 10 * 60_000)) {
    return NextResponse.json({ error: TOO_MANY_MESSAGE }, { status: 429 });
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim() : null;
  const subject = typeof body.subject === "string" ? body.subject.trim() : null;
  const message = typeof body.message === "string" ? body.message.trim() : "";

  if (!name) {
    return NextResponse.json({ error: "กรุณากรอกชื่อ" }, { status: 400 });
  }
  if (!message) {
    return NextResponse.json({ error: "กรุณากรอกรายละเอียด" }, { status: 400 });
  }

  if (name.length > 200 || (email?.length ?? 0) > 254 || (subject?.length ?? 0) > 300 || message.length > 5000) {
    return NextResponse.json({ error: "ข้อความยาวเกินกำหนด" }, { status: 400 });
  }

  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.from("contact_messages").insert({
    name,
    email: email || null,
    subject: subject || null,
    message,
    status: "new",
  });

  if (error) {
    console.error("Public contact insert failed", { code: error.code });
    return NextResponse.json(
      { error: "ส่งข้อมูลไม่สำเร็จ กรุณาลองใหม่อีกครั้ง" },
      { status: 500 }
    );
  }

  return NextResponse.json({ success: true });
}
