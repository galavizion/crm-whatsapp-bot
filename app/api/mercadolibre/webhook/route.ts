import { NextRequest, NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import {
  accessTokenVigente,
  getMeli,
  meliAdmin,
  type CuentaMeli,
} from "@/lib/mercadolibre";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const db = meliAdmin();

// Mercado Libre avisa de cambios, no de "ventas nuevas": se ignora lo viejo para no anunciar historial.
const VENTANA_MS = 48 * 3600_000;

type Aviso = { resource?: string; user_id?: number | string; topic?: string; application_id?: number | string };

type Orden = {
  status?: string;
  date_created?: string;
  total_amount?: number;
  currency_id?: string;
  seller?: { id?: number };
};

type Pregunta = { status?: string; date_created?: string; seller_id?: number };

function reciente(fecha?: string): boolean {
  const t = fecha ? new Date(fecha).getTime() : NaN;
  return Number.isFinite(t) && Date.now() - t < VENTANA_MS;
}

async function registrar(cuenta: CuentaMeli, tipo: string, titulo: string, ref: string) {
  const { error } = await db
    .from("lola_eventos")
    .upsert(
      { business_id: cuenta.business_id, tipo, titulo, ref },
      { onConflict: "business_id,ref", ignoreDuplicates: true }
    );
  if (error) console.error("❌ lola_eventos (meli):", error.message);
}

async function procesar(aviso: Aviso, cuenta: CuentaMeli) {
  const resource = aviso.resource || "";
  const accessToken = await accessTokenVigente(db, cuenta);
  if (!accessToken) {
    console.error("❌ meli: sin access_token para negocio", cuenta.business_id);
    return;
  }

  if (aviso.topic === "orders_v2") {
    const m = /^\/orders\/(\d+)$/.exec(resource);
    if (!m) return;
    const orden = await getMeli<Orden>(`/orders/${m[1]}`, accessToken);
    // Solo ventas pagadas, de este vendedor y recientes.
    if (!orden || orden.status !== "paid" || orden.seller?.id !== cuenta.meli_user_id) return;
    if (!reciente(orden.date_created)) return;

    await db.from("meli_cuentas").update({ ultima_orden_at: new Date().toISOString() }).eq("id", cuenta.id);

    const total = Number(orden.total_amount);
    const monto =
      Number.isFinite(total) && total > 0
        ? `: $${total.toFixed(2)}${orden.currency_id && orden.currency_id !== "MXN" ? ` ${orden.currency_id}` : ""}`
        : "";
    await registrar(cuenta, "venta", `Venta en Mercado Libre${monto}`, `meli:orden:${m[1]}`);
    return;
  }

  if (aviso.topic === "questions") {
    const m = /^\/questions\/(\d+)$/.exec(resource);
    if (!m) return;
    const pregunta = await getMeli<Pregunta>(`/questions/${m[1]}`, accessToken);
    // Solo preguntas nuevas sin responder, de este vendedor.
    if (!pregunta || pregunta.status !== "UNANSWERED" || pregunta.seller_id !== cuenta.meli_user_id) return;
    if (!reciente(pregunta.date_created)) return;

    await registrar(cuenta, "mensaje", "Nueva pregunta en Mercado Libre", `meli:pregunta:${m[1]}`);
  }
}

// Mercado Libre no firma sus avisos. Por eso: se valida application_id, el vendedor debe ser una
// cuenta conectada, y los datos reales se piden a la API con el token del vendedor (el aviso solo
// trae la ruta, que ademas se restringe con una regex).
export async function POST(req: NextRequest) {
  let aviso: Aviso;
  try {
    aviso = await req.json();
  } catch {
    return NextResponse.json({ ok: true, ignorado: "body no json" });
  }

  const appId = process.env.MELI_CLIENT_ID || "";
  if (!appId || String(aviso.application_id ?? "") !== appId) {
    return NextResponse.json({ ok: true, ignorado: "application_id" });
  }
  if (aviso.topic !== "orders_v2" && aviso.topic !== "questions") {
    return NextResponse.json({ ok: true, ignorado: aviso.topic ?? "sin topic" });
  }

  const userId = Number(aviso.user_id);
  if (!Number.isFinite(userId)) return NextResponse.json({ ok: true, ignorado: "user_id" });

  const { data: cuenta, error } = await db
    .from("meli_cuentas")
    .select("id, business_id, meli_user_id, access_token, refresh_token, expires_at, activo")
    .eq("meli_user_id", userId)
    .maybeSingle();
  if (error) {
    console.error("❌ meli_cuentas:", error.message);
    return NextResponse.json({ error: "error interno" }, { status: 500 });
  }
  if (!cuenta || !cuenta.activo) return NextResponse.json({ ok: true, ignorado: "cuenta no activa" });

  // Responde de inmediato (Mercado Libre espera 200 rapido) y procesa despues.
  waitUntil(
    procesar(aviso, cuenta as CuentaMeli).catch((e) => console.error("❌ meli procesar:", e))
  );
  return NextResponse.json({ ok: true });
}
