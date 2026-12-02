import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { createClient } from "@/lib/supabase/server";
import { MELI_AUTH_URL, MELI_REDIRECT_URI } from "@/lib/mercadolibre";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Inicia el OAuth: solo el admin de un negocio. El "state" viaja en una cookie para validarlo al volver.
export async function GET() {
  const base = "https://www.prospekto.com.mx";
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(`${base}/login`);

  const { data: bu } = await supabase
    .from("business_users")
    .select("business_id, role")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!bu?.business_id || (bu.role || "").toLowerCase() !== "admin") {
    return NextResponse.redirect(`${base}/dashboard`);
  }

  const clientId = process.env.MELI_CLIENT_ID;
  if (!clientId) {
    console.error("❌ falta MELI_CLIENT_ID");
    return NextResponse.redirect(`${base}/mi-negocio/integraciones?meli=error`);
  }

  const state = randomBytes(24).toString("hex");
  const url = new URL(MELI_AUTH_URL);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", MELI_REDIRECT_URI);
  url.searchParams.set("state", state);

  const res = NextResponse.redirect(url.toString());
  res.cookies.set("meli_state", state, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    maxAge: 600,
    path: "/api/mercadolibre",
  });
  return res;
}
