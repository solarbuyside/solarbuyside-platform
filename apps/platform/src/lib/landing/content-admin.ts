import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/lib/supabase/database.types";
import { getLandingDeployHookUrl } from "@/lib/env";

/**
 * Leitura/escrita do conteúdo da landing (tabelas landing_sections /
 * landing_globals). Server-only — usa o admin client (service role). É a fonte
 * da verdade que a landing lê (anon) e que o /admin edita.
 *
 * Modelo rascunho/publicar: o editor lê e grava nas colunas *_draft; a landing
 * lê as colunas publicadas (texts/images/value). `publishLanding` copia
 * rascunho -> publicado. Ver migration 0019_landing_draft.sql.
 */

export type LandingSection = {
  sectionId: string;
  name: string | null;
  texts: Record<string, string>;
  images: Record<string, string>;
  /** Rascunho difere do publicado? (há mudança não publicada nesta seção) */
  hasUnpublishedChanges: boolean;
};

export type LandingGlobals = Record<string, string>;

function asStringMap(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object") return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
}

const sameMap = (a: Record<string, string>, b: Record<string, string>) => {
  const keysA = Object.keys(a).sort();
  const keysB = Object.keys(b).sort();
  return keysA.length === keysB.length && keysA.every((key, index) => key === keysB[index] && a[key] === b[key]);
};

export async function listLandingSections(): Promise<LandingSection[]> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("landing_sections")
    .select("section_id,name,texts,images,texts_draft,images_draft")
    .order("section_id");
  // Fallback: migration 0019 (colunas *_draft) ainda não aplicada — lê só o publicado.
  if (error) {
    const pub = await admin
      .from("landing_sections")
      .select("section_id,name,texts,images")
      .order("section_id");
    if (pub.error || !pub.data) return [];
    return pub.data.map((r) => ({
      sectionId: r.section_id,
      name: r.name,
      texts: asStringMap(r.texts),
      images: asStringMap(r.images),
      hasUnpublishedChanges: false,
    }));
  }
  if (!data) return [];
  return data.map((r) => {
    const pubTexts = asStringMap(r.texts);
    const pubImages = asStringMap(r.images);
    // Rascunho (editável). Se a coluna draft estiver nula, usa o publicado.
    const draftTexts = r.texts_draft == null ? pubTexts : asStringMap(r.texts_draft);
    const draftImages = r.images_draft == null ? pubImages : asStringMap(r.images_draft);
    return {
      sectionId: r.section_id,
      name: r.name,
      texts: draftTexts,
      images: draftImages,
      hasUnpublishedChanges: !sameMap(draftTexts, pubTexts) || !sameMap(draftImages, pubImages),
    };
  });
}

export async function getLandingGlobals(): Promise<{
  values: LandingGlobals;
  /** O que está NO AR (coluna publicada). O card "Modo da página" compara os dois. */
  published: LandingGlobals;
  hasUnpublishedChanges: boolean;
}> {
  const admin = createAdminClient();
  const { data, error } = await admin.from("landing_globals").select("key,value,value_draft");
  const values: LandingGlobals = {};
  const published: LandingGlobals = {};
  let hasUnpublishedChanges = false;
  // Fallback: migration 0019 (value_draft) ainda não aplicada — lê só o publicado.
  if (error) {
    const pub = await admin.from("landing_globals").select("key,value");
    for (const r of pub.data ?? []) if (r.value != null) values[r.key] = published[r.key] = r.value;
    return { values, published, hasUnpublishedChanges: false };
  }
  for (const r of data ?? []) {
    const pub = r.value ?? "";
    const draft = r.value_draft == null ? pub : r.value_draft;
    values[r.key] = draft;
    published[r.key] = pub;
    if (draft !== pub) hasUnpublishedChanges = true;
  }
  return { values, published, hasUnpublishedChanges };
}

/** Salva no RASCUNHO da seção (não publica). */
export async function saveLandingSection(
  sectionId: string,
  texts: Record<string, string>,
  images: Record<string, string>,
): Promise<void> {
  const admin = createAdminClient();
  const { error } = await admin
    .from("landing_sections")
    .update({ texts_draft: texts, images_draft: images, updated_at: new Date().toISOString() })
    .eq("section_id", sectionId);
  if (error) throw new Error(error.message);
}

/** Salva no RASCUNHO de um global (não publica). */
export async function saveLandingGlobalValue(key: string, value: string): Promise<void> {
  const admin = createAdminClient();
  const { error } = await admin
    .from("landing_globals")
    .upsert({ key, value_draft: value }, { onConflict: "key" });
  if (error) throw new Error(error.message);
}

/**
 * Publica: copia rascunho -> publicado em todas as seções e globais. A partir
 * daqui a landing (que lê as colunas publicadas) reflete as mudanças.
 */
export async function publishLanding(): Promise<void> {
  const admin = createAdminClient();
  const now = new Date().toISOString();

  const { data: secs, error: secErr } = await admin
    .from("landing_sections")
    .select("section_id,texts_draft,images_draft");
  if (secErr) throw new Error(secErr.message);

  const { data: globs, error: globErr } = await admin
    .from("landing_globals")
    .select("key,value_draft");
  if (globErr) throw new Error(globErr.message);

  // O link do checkout com cupom da promoção NÃO vai para a coluna pública:
  // fica em landing_secrets e a LP só o recebe, pelo endpoint
  // /api/promo/link, dentro da janela da promoção (relógio do servidor).
  const promoSecret: { url: string } = { url: "" };
  const publicTexts = (r: { section_id: string; texts_draft: unknown }) => {
    const texts = { ...((r.texts_draft as Record<string, unknown> | null) ?? {}) };
    if (r.section_id !== "promocao") return texts;
    const url = typeof texts.checkoutUrl === "string" ? texts.checkoutUrl.trim() : "";
    delete texts.checkoutUrl;
    promoSecret.url = url;
    if (url) texts.temCheckout = "1";
    else delete texts.temCheckout;
    return texts;
  };

  const results = await Promise.all([
    ...(secs ?? []).map((r) =>
      admin
        .from("landing_sections")
        .update({ texts: publicTexts(r) as Json, images: r.images_draft ?? {}, updated_at: now })
        .eq("section_id", r.section_id),
    ),
    ...(globs ?? []).map((g) =>
      admin.from("landing_globals").update({ value: g.value_draft ?? "" }).eq("key", g.key),
    ),
  ]);
  // O client do Supabase devolve o erro em vez de lançar; sem esta checagem uma
  // publicação parcial passaria como sucesso.
  const failed = results.map((r) => r.error).filter(Boolean);
  if (failed.length > 0) throw new Error(failed[0]!.message);

  const secret = promoSecret.url
    ? await admin
        .from("landing_secrets")
        .upsert({ key: "promocao.checkoutUrl", value: promoSecret.url, updated_at: now })
    : await admin.from("landing_secrets").delete().eq("key", "promocao.checkoutUrl");
  if (secret.error) throw new Error(secret.error.message);
}

/**
 * Dispara o Deploy Hook da landing na Vercel, com novas tentativas. Retorna
 * false em vez de lançar: o conteúdo já foi publicado no banco e isso não deve
 * ser mascarado como erro — o chamador decide como avisar.
 */
export async function triggerLandingDeploy(): Promise<boolean> {
  const url = getLandingDeployHookUrl();
  if (!url) return false;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { method: "POST" });
      if (res.ok) return true;
      // Erro de configuração (401/404/…) não melhora repetindo; 429/5xx sim.
      if (res.status < 500 && res.status !== 429) return false;
    } catch {
      // Falha de rede: tenta de novo.
    }
    if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 1000));
  }
  return false;
}
