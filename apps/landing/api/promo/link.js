// Serverless (Vercel). Devolve o link do checkout com cupom da promoção de
// lançamento SÓ dentro da janela da promoção, conferida no relógio do
// SERVIDOR. O link não fica em tabela de leitura pública (mora em
// landing_secrets, gravado pelo Publicar do /admin), então ninguém o pega
// antes da hora lendo o banco ou o HTML.
const BRASILIA_UTC = -3;

/* Espelha lerDataHoraBrasilia (src/v4/live-tempo.ts). */
function lerDataHoraBrasilia(valor) {
  const v = String(valor ?? "").trim();
  if (!v) return null;
  let partes = null;
  const br = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s*(?:,|às|as|a)?\s*(\d{1,2})(?:\s*[:h]\s*(\d{2})?)?)?/i);
  if (br) {
    partes = [Number(br[3]), Number(br[2]), Number(br[1]), Number(br[4] ?? 0), Number(br[5] ?? 0)];
  } else {
    const iso = v.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T\s](\d{1,2}):(\d{2}))?/);
    if (iso) partes = [Number(iso[1]), Number(iso[2]), Number(iso[3]), Number(iso[4] ?? 0), Number(iso[5] ?? 0)];
  }
  if (!partes) return null;
  const [ano, mes, dia, hora, minuto] = partes;
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31 || hora > 23 || minuto > 59) return null;
  return Date.UTC(ano, mes - 1, dia, hora - BRASILIA_UTC, minuto);
}

/* Espelha lerHoras (src/v4/promocao-tempo.ts). */
function lerHoras(valor) {
  const n = Number(String(valor ?? "").replace(",", ".").replace(/[^\d.]/g, ""));
  return n > 0 && n <= 24 * 30 ? n : 48;
}

export default async function handler(req, res) {
  res.setHeader("cache-control", "no-store");
  if (req.method !== "GET") {
    res.status(405).json({ url: null });
    return;
  }
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_KEY;
  if (!url || !key) {
    res.status(200).json({ url: null });
    return;
  }
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  try {
    const [secRes, linkRes] = await Promise.all([
      fetch(`${url}/rest/v1/landing_sections?select=texts&section_id=eq.promocao`, { headers }),
      fetch(`${url}/rest/v1/landing_secrets?select=value&key=eq.promocao.checkoutUrl`, { headers }),
    ]);
    const [sec] = secRes.ok ? await secRes.json() : [];
    const [link] = linkRes.ok ? await linkRes.json() : [];
    const texts = sec?.texts ?? {};
    const inicio = lerDataHoraBrasilia(texts.startsAt);
    const agora = Date.now();
    const ativa = inicio !== null && agora >= inicio && agora < inicio + lerHoras(texts.durationHours) * 3_600_000;
    res.status(200).json({ url: ativa && link?.value ? link.value : null });
  } catch (e) {
    console.error("[promo] erro:", e?.message);
    res.status(200).json({ url: null });
  }
}
