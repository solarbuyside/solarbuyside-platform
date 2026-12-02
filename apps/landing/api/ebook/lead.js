// Serverless (Vercel) — substitui o /api/ebook/lead do Render.
// Grava o lead no Supabase, adiciona à lista 4 (Ebook) no Brevo com atributos
// e envia o e-mail com o link do teaser (PDF).
const BREVO = "https://api.brevo.com/v3";
const EBOOK_LIST_ID = 4;
// Teaser oficial (2026-06): "Teaser do Código do Vendedor Consultivo". Os
// arquivos antigos (V2_/v1) foram sobrescritos com o mesmo conteúdo para que
// links já enviados por e-mail continuem servindo o documento oficial.
const PDF_URL =
  process.env.BREVO_PDF_URL ||
  "https://solarbuyside.com.br/assets/Teaser_Codigo_Vendedor_Consultivo.pdf";

/* Espelha `OrigemLead` em src/v4/captura.ts. Só o "teaser" recebe e-mail. */
const ORIGENS = ["teaser", "belenergy-credenciamento", "live-lancamento"];

/* Limite de uso via função SQL public.rate_limit_take (migration 0030 da
   plataforma). true = pode seguir. Sem Supabase configurado, segue. */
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
    const nome = String(req.body?.nome || "").trim().slice(0, 80);
    const sobrenome = String(req.body?.sobrenome || "").trim().slice(0, 80);
    const celular = String(req.body?.celular || "").slice(0, 30);
    const email = String(req.body?.email || "").trim().toLowerCase().slice(0, 200);
    /* `origem` separa o lead do teaser do credenciamento Belenergy e da
       inscrição na live de lançamento (pré-lançamento, Francis 29/10).
       Lista fechada: o campo vem do navegador e vai para o banco e para o
       Brevo, então não se aceita string livre de quem chamar a rota. */
    const origem = ORIGENS.includes(req.body?.origem) ? req.body.origem : "teaser";
    /* Sobrenome deixou de ser obrigatório: o modal de credenciamento pede
       "Nome completo" num campo só (pedido do Francis), e quem só tem um nome
       não pode ficar de fora do cadastro por causa disso. O teaser continua
       mandando os dois campos, então nada muda para ele. */
    if (!nome || !email || !celular) {
      res.status(400).json({ success: false, message: "Todos os campos são obrigatórios" });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ success: false, message: "Email inválido" });
      return;
    }
    const sms = String(celular).replace(/\D/g, "");
    if (sms.length < 10 || sms.length > 11) {
      res.status(400).json({ success: false, message: "Celular inválido (10 ou 11 dígitos)" });
      return;
    }
    const ip = (req.headers["x-real-ip"] || req.headers["x-forwarded-for"] || "").toString().split(",")[0].trim();
    const ua = (req.headers["user-agent"] || "").toString().slice(0, 300);

    /* Rota pública: limite por IP (cadastros) e por e-mail (envio do teaser).
       Estourou = responde sucesso sem fazer nada (não ensina o limite a quem
       abusa) e sem gastar cota da Brevo nem encher o banco. */
    if (!(await takeRateLimit(`lp-lead:ip:${ip || "unknown"}`, 3600, 10))) {
      res.status(200).json({ success: true });
      return;
    }

    const url = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_KEY;
    if (url && key) {
      await fetch(`${url}/rest/v1/ebook_leads`, {
        method: "POST",
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          "content-type": "application/json",
          Prefer: "return=minimal",
        },
        body: JSON.stringify({ nome, sobrenome, email, celular: sms, origem, ip_address: ip, user_agent: ua }),
      }).catch((e) => console.error("[ebook] supabase:", e?.message));
    }

    const apiKey = process.env.BREVO_API_KEY;
    if (apiKey) {
      await fetch(`${BREVO}/contacts`, {
        method: "POST",
        headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({
          email,
          listIds: [EBOOK_LIST_ID],
          updateEnabled: true,
          attributes: { NOME: nome, SOBRENOME: sobrenome, SMS: sms, ORIGEM: origem },
        }),
      }).catch((e) => console.error("[ebook] brevo contact:", e?.message));

      /* O e-mail do teaser só sai para quem pediu o teaser. Quem veio do modal
         de credenciamento está indo para o cadastro da Belenergy e receberia
         um PDF que não pediu; a comunicação dele (aprovação + link com
         desconto) depende da Belenergy responder, e ainda não existe. Quem se
         inscreveu na live também não recebe nada daqui: confirmação e
         lembrete, se houver, são decisão do Francis e saem pelo Brevo, nunca
         disparados sem autorização. */
      if (origem === "teaser" && (await takeRateLimit(`lp-teaser:email:${email}`, 86400, 1))) {
        await fetch(`${BREVO}/smtp/email`, {
          method: "POST",
          headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({
            sender: {
              name: process.env.BREVO_SENDER_NAME || "Solar Buy-Side",
              email: process.env.BREVO_SENDER_EMAIL || "contato@solarbuyside.com.br",
            },
            to: [{ email, name: `${nome} ${sobrenome}`.trim() }],
            subject: "Seu teaser do Código do Vendedor Consultivo",
            htmlContent: `<p>Olá, ${escapeHtml(nome)}!</p><p>Aqui está o seu teaser gratuito do <strong>Código do Vendedor Consultivo</strong>:</p><p><a href="${PDF_URL}">Baixar o teaser (PDF)</a></p><p>Equipe Solar Buy-Side</p>`,
          }),
        }).catch((e) => console.error("[ebook] brevo email:", e?.message));
      }
    }

    res.status(200).json({ success: true });
  } catch (err) {
    console.error("[ebook] erro:", err?.message);
    res.status(200).json({ success: true });
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}
