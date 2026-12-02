// Serverless (Vercel) — substitui o /api/newsletter/subscribe do Render.
// Grava o lead no Supabase e adiciona o contato à lista 3 (Newsletter) no Brevo.
const BREVO = "https://api.brevo.com/v3";
const NEWSLETTER_LIST_ID = 3;

/* Limite via public.rate_limit_take (migration 0030 da plataforma). */
async function takeRateLimit(key, windowSeconds, max) {
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !serviceKey) return true;
  try {
    const r = await fetch(`${url}/rest/v1/rpc/rate_limit_take`, {
      method: "POST",
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "content-type": "application/json" },
      body: JSON.stringify({ p_key: key, p_window: `${windowSeconds} seconds`, p_max: max }),
    });
    if (!r.ok) return true;
    return (await r.json()) === true;
  } catch {
    return true;
  }
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ success: false, message: "Método não permitido" });
    return;
  }
  try {
    const email = String(req.body?.email || "").trim().toLowerCase().slice(0, 200);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ success: false, message: "Email inválido" });
      return;
    }
    const ip = (req.headers["x-real-ip"] || req.headers["x-forwarded-for"] || "").toString().split(",")[0].trim();
    const ua = (req.headers["user-agent"] || "").toString().slice(0, 300);

    // Rota pública: limite por IP (estourou = sucesso silencioso, sem gravar).
    if (!(await takeRateLimit(`lp-newsletter:ip:${ip || "unknown"}`, 3600, 10))) {
      res.status(200).json({ success: true });
      return;
    }

    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_KEY;
    if (url && key) {
      await fetch(`${url}/rest/v1/newsletter_subscribers`, {
        method: "POST",
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          "content-type": "application/json",
          Prefer: "resolution=ignore-duplicates,return=minimal",
        },
        body: JSON.stringify({ email, ip_address: ip, user_agent: ua }),
      }).catch((e) => console.error("[newsletter] supabase:", e?.message));
    }

    if (process.env.BREVO_API_KEY) {
      await fetch(`${BREVO}/contacts`, {
        method: "POST",
        headers: {
          "api-key": process.env.BREVO_API_KEY,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({ email, listIds: [NEWSLETTER_LIST_ID], updateEnabled: true }),
      }).catch((e) => console.error("[newsletter] brevo:", e?.message));
    }

    res.status(200).json({ success: true });
  } catch (err) {
    console.error("[newsletter] erro:", err?.message);
    res.status(200).json({ success: true }); // não bloqueia o usuário
  }
}
