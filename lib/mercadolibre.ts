import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const MELI_AUTH_URL = "https://auth.mercadolibre.com.mx/authorization";
export const MELI_API = "https://api.mercadolibre.com";
export const MELI_REDIRECT_URI = "https://www.prospekto.com.mx/api/mercadolibre/callback";

export function meliAdmin(): SupabaseClient {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || "",
    process.env.SUPABASE_SERVICE_ROLE_KEY || ""
  );
}

export type CuentaMeli = {
  id: number;
  business_id: string;
  meli_user_id: number;
  access_token: string;
  refresh_token: string;
  expires_at: string;
  activo: boolean;
};

type TokenResp = {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user_id: number;
};

async function pedirToken(params: Record<string, string>): Promise<TokenResp | null> {
  const res = await fetch(`${MELI_API}/oauth/token`, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.MELI_CLIENT_ID || "",
      client_secret: process.env.MELI_CLIENT_SECRET || "",
      ...params,
    }),
  });
  if (!res.ok) {
    console.error("❌ meli oauth/token:", res.status, await res.text().catch(() => ""));
    return null;
  }
  return (await res.json()) as TokenResp;
}

export function intercambiarCodigo(code: string) {
  return pedirToken({ grant_type: "authorization_code", code, redirect_uri: MELI_REDIRECT_URI });
}

// Devuelve un access_token vigente. El refresh_token es de un solo uso, asi que si dos
// avisos llegan a la vez y uno ya renovo, se relee la cuenta en lugar de renovar de nuevo.
export async function accessTokenVigente(
  db: SupabaseClient,
  cuenta: CuentaMeli
): Promise<string | null> {
  if (new Date(cuenta.expires_at).getTime() - Date.now() > 60_000) return cuenta.access_token;

  const nuevo = await pedirToken({ grant_type: "refresh_token", refresh_token: cuenta.refresh_token });
  if (nuevo) {
    // Guarda el nuevo par solo si nadie lo cambio mientras tanto.
    const { error } = await db
      .from("meli_cuentas")
      .update({
        access_token: nuevo.access_token,
        refresh_token: nuevo.refresh_token,
        expires_at: new Date(Date.now() + nuevo.expires_in * 1000).toISOString(),
      })
      .eq("id", cuenta.id)
      .eq("refresh_token", cuenta.refresh_token);
    if (error) console.error("❌ meli guardar token:", error.message);
    return nuevo.access_token;
  }

  // La renovacion fallo: quiza otra instancia ya renovo. Relee y usa lo que haya.
  const { data } = await db
    .from("meli_cuentas")
    .select("access_token, expires_at")
    .eq("id", cuenta.id)
    .maybeSingle();
  if (data && new Date(data.expires_at).getTime() - Date.now() > 60_000) return data.access_token;
  return null;
}

export async function getMeli<T>(path: string, accessToken: string): Promise<T | null> {
  const res = await fetch(`${MELI_API}${path}`, {
    headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
    cache: "no-store",
  });
  if (!res.ok) {
    console.error(`❌ meli GET ${path}:`, res.status);
    return null;
  }
  return (await res.json()) as T;
}
