import { NextRequest, NextResponse } from "next/server";
import { uploadToCloudinary } from "@/lib/cloudinary";
import { TOO_MANY_MESSAGE, allowRequest, isImageContent } from "@/lib/publicGuard";

export const runtime = "nodejs";

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_SIZE = 10 * 1024 * 1024;

export async function POST(request: NextRequest) {
  if (!allowRequest("complaint-upload", request.headers, 30, 10 * 60_000)) {
    return NextResponse.json({ error: TOO_MANY_MESSAGE }, { status: 429 });
  }
  // refuse an oversized body before buffering it
  if (Number(request.headers.get("content-length") ?? 0) > MAX_SIZE + 64 * 1024) {
    return NextResponse.json({ error: "รูปภาพแต่ละไฟล์ต้องมีขนาดไม่เกิน 10 MB" }, { status: 413 });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "ไม่สามารถอ่าน form data ได้" },
      { status: 400 }
    );
  }

  const file = formData.get("file") as File | null;

  if (!file) {
    return NextResponse.json({ error: "ไม่พบไฟล์" }, { status: 400 });
  }
  if (!ALLOWED_TYPES.includes(file.type)) {
    return NextResponse.json(
      { error: "กรุณาแนบไฟล์รูปภาพเท่านั้น" },
      { status: 400 }
    );
  }
  if (file.size > MAX_SIZE) {
    return NextResponse.json(
      { error: "รูปภาพแต่ละไฟล์ต้องมีขนาดไม่เกิน 10 MB" },
      { status: 400 }
    );
  }

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    if (!isImageContent(buffer, file.type)) {
      return NextResponse.json({ error: "ไฟล์ไม่ใช่รูปภาพที่ถูกต้อง" }, { status: 400 });
    }
    // folder fixed to "complaints" — not accepted from client
    const result = await uploadToCloudinary(buffer, {
      folder: "complaints",
      contentType: file.type,
    });
    return NextResponse.json({
      secure_url: result.secure_url,
      public_id: result.public_id,
    });
  } catch (err) {
    console.error("Public complaint upload failed", { reason: err instanceof Error ? err.name : "unknown_error" });
    return NextResponse.json({ error: "อัปโหลดไม่สำเร็จ" }, { status: 500 });
  }
}
