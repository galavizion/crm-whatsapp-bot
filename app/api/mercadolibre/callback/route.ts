import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { intercambiarCodigo, meliAdmin } from "@/lib/mercadolibre";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BASE = "https://www.prospekto.com.mx";

function volver(estado: "ok" | "error" | "ocupada") {
  const res = NextResponse.redirect(`${BASE}/mi-negocio/integraciones?meli=${estado}`);
  res.cookies.delete({ name: "meli_state", path: "/api/mercadolibre" });
  return res;
}

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const guardado = req.cookies.get("meli_state")?.value;

  if (!code || !state || !guardado || state !== guardado) return volver("error");

  // El negocio sale de la sesion, no de la URL.
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(`${BASE}/login`);

  const { data: bu } = await supabase
    .from("business_users")
    .select("business_id, role")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!bu?.business_id || (bu.role || "").toLowerCase() !== "admin") return volver("error");

  const token = await intercambiarCodigo(code);
  if (!token?.user_id) return volver("error");

  const db = meliAdmin();

  // Una cuenta de Mercado Libre solo puede estar ligada a un negocio.
  const { data: dueno } = await db
    .from("meli_cuentas")
    .select("business_id")
    .eq("meli_user_id", token.user_id)
    .maybeSingle();
  if (dueno && dueno.business_id !== bu.business_id) return volver("ocupada");

  const { error } = await db.from("meli_cuentas").upsert(
    {
      business_id: bu.business_id,
      meli_user_id: token.user_id,
      access_token: token.access_token,
      refresh_token: token.refresh_token,
      expires_at: new Date(Date.now() + token.expires_in * 1000).toISOString(),
      activo: true,
    },
    { onConflict: "business_id" }
  );
  if (error) {
    console.error("❌ meli_cuentas upsert:", error.message);
    return volver("error");
  }
  return volver("ok");
}
