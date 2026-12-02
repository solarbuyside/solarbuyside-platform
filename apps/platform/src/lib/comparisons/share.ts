import { randomBytes } from "node:crypto";

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { takeRateLimit } from "@/lib/security/rate-limit";
import {
  technicalDomainToUpdate,
  financialDomainToUpdate,
  technicalRowToDomain,
  financialRowToDomain,
} from "@/lib/comparisons/mappers";
import {
  technicalEvaluationSchema,
  financialEvaluationSchema,
  type TechnicalEvaluation,
  type FinancialEvaluation,
} from "@/domain/comparisons/types";

function newToken() {
  return randomBytes(24).toString("base64url");
}

/** Validade de um link de fornecedor. Gerar de novo depois disso cria outro token. */
const SHARE_TTL_DAYS = 30;

function shareExpiry() {
  return new Date(Date.now() + SHARE_TTL_DAYS * 86_400_000).toISOString();
}

/**
 * Owner-only: ensures the competitor has a share token and returns it. Relies
 * on RLS (the authenticated owner can update their own competitors).
 */
export async function ensureShareToken(comparisonId: string, competitorId: string) {
  const supabase = await createClient();

  const { data: existing, error: readError } = await supabase
    .from("competitors")
    .select("share_token,share_enabled,share_token_expires_at")
    .eq("id", competitorId)
    .eq("comparison_id", comparisonId)
    .maybeSingle();

  if (readError) throw new Error(readError.message);
  if (!existing) throw new Error("Competitor not found.");

  const stillValid =
    existing.share_token &&
    existing.share_enabled &&
    existing.share_token_expires_at &&
    new Date(existing.share_token_expires_at).getTime() > Date.now();
  if (stillValid) return existing.share_token!;

  // Link revogado ou vencido: SEMPRE um token novo (o antigo nunca volta).
  const token = newToken();
  const { error: updateError } = await supabase
    .from("competitors")
    .update({ share_token: token, share_enabled: true, share_token_expires_at: shareExpiry() })
    .eq("id", competitorId)
    .eq("comparison_id", comparisonId);

  if (updateError) throw new Error(updateError.message);
  return token;
}

/** Owner-only: revoga o link do fornecedor (desliga e descarta o token). */
export async function revokeShareToken(comparisonId: string, competitorId: string) {
  const supabase = await createClient();
  const { error } = await supabase
    .from("competitors")
    .update({ share_token: null, share_enabled: false, share_token_expires_at: null })
    .eq("id", competitorId)
    .eq("comparison_id", comparisonId);
  if (error) throw new Error(error.message);
}

export type PublicShareTarget = {
  comparisonId: string;
  competitorId: string;
  companyName: string;
  technical: TechnicalEvaluation;
  financial: FinancialEvaluation;
};

/**
 * Public (no auth): resolves a share token to the competitor it grants access
 * to, using the admin client. Returns null for invalid/disabled tokens.
 */
export async function resolveShareToken(token: string): Promise<PublicShareTarget | null> {
  if (!token || token.length < 10) return null;
  const admin = createAdminClient();

  const { data: competitor, error } = await admin
    .from("competitors")
    .select("id,comparison_id,company_name,share_enabled,share_token_expires_at")
    .eq("share_token", token)
    .maybeSingle();

  if (error || !competitor || !competitor.share_enabled) return null;
  if (
    !competitor.share_token_expires_at ||
    new Date(competitor.share_token_expires_at).getTime() < Date.now()
  ) {
    return null;
  }

  const [tech, fin] = await Promise.all([
    admin.from("technical_evaluations").select("*").eq("competitor_id", competitor.id).maybeSingle(),
    admin.from("financial_evaluations").select("*").eq("competitor_id", competitor.id).maybeSingle(),
  ]);

  return {
    comparisonId: competitor.comparison_id,
    competitorId: competitor.id,
    companyName: competitor.company_name,
    technical: tech.data ? technicalRowToDomain(tech.data) : {},
    financial: fin.data ? financialRowToDomain(fin.data) : {},
  };
}

/**
 * Public (no auth): a vendor saves their technical/financial data via a valid
 * token. Only these two sections are writable — never scores or company data.
 */
export async function submitSharedResponse(
  token: string,
  technical: unknown,
  financial: unknown,
) {
  const target = await resolveShareToken(token);
  if (!target) throw new Error("Link inválido ou expirado.");

  // Avaliação concluída ou dono sem acesso (bloqueado/expirado): o link não
  // grava mais nada.
  const adminCheck = createAdminClient();
  const { data: comp } = await adminCheck
    .from("comparisons")
    .select("status,owner_id")
    .eq("id", target.comparisonId)
    .maybeSingle();
  if (!comp || comp.status === "completed") throw new Error("Esta avaliação já foi encerrada.");
  const { data: owner } = await adminCheck
    .from("profiles")
    .select("blocked_at,access_expires_at")
    .eq("id", comp.owner_id)
    .maybeSingle();
  if (
    owner?.blocked_at ||
    (owner?.access_expires_at && new Date(owner.access_expires_at).getTime() < Date.now())
  ) {
    throw new Error("Link inválido ou expirado.");
  }

  // Formulário público: limite de envios por link.
  if (!(await takeRateLimit(`share-submit:${target.competitorId}`, 3600, 30))) {
    throw new Error("Muitos envios em pouco tempo. Tente novamente mais tarde.");
  }

  const parsedTechnical = technicalEvaluationSchema.parse(technical);
  const parsedFinancial = financialEvaluationSchema.parse(financial);

  // O fornecedor NÃO grava as avaliações que são do comprador (reputação de
  // distribuidor/fabricantes e confiança na viabilidade): elas alimentam a
  // nota automática. Essas colunas saem do update e ficam como estão.
  const {
    distributor_score: _distributorScore,
    module_maker_score: _moduleMakerScore,
    inverter_maker_score: _inverterMakerScore,
    ...techUpdate
  } = technicalDomainToUpdate(parsedTechnical);
  const { viability_confidence: _viabilityConfidence, ...finUpdate } =
    financialDomainToUpdate(parsedFinancial);
  void [_distributorScore, _moduleMakerScore, _inverterMakerScore, _viabilityConfidence];

  const admin = createAdminClient();
  const [techResult, finResult] = await Promise.all([
    admin
      .from("technical_evaluations")
      .update(techUpdate)
      .eq("competitor_id", target.competitorId),
    admin
      .from("financial_evaluations")
      .update(finUpdate)
      .eq("competitor_id", target.competitorId),
  ]);

  if (techResult.error) throw new Error(techResult.error.message);
  if (finResult.error) throw new Error(finResult.error.message);

  // Audit trail: no máximo um evento por link a cada 10 min (o formulário
  // público não pode encher o histórico do comprador).
  if (!(await takeRateLimit(`share-event:${target.competitorId}`, 600, 1))) return;
  await admin.from("comparison_events").insert({
    comparison_id: target.comparisonId,
    event_type: "competitor.shared_response_submitted",
    payload: {
      competitorId: target.competitorId,
      // Quais campos o fornecedor alterou (antes → depois), para auditoria.
      changes: diffFields(
        { ...target.technical, ...target.financial } as Record<string, unknown>,
        { ...parsedTechnical, ...parsedFinancial } as Record<string, unknown>,
      ),
    },
  });
}

/** Campos alterados pelo fornecedor (só os que mudaram), com valor antes/depois. */
function diffFields(before: Record<string, unknown>, after: Record<string, unknown>) {
  const out: Record<string, { antes: unknown; depois: unknown }> = {};
  for (const key of Object.keys(after)) {
    if (/Score$|^viabilityConfidence$/.test(key)) continue;
    const a = before[key] ?? null;
    const b = after[key] ?? null;
    if (JSON.stringify(a) !== JSON.stringify(b)) out[key] = { antes: a, depois: b };
  }
  return JSON.parse(JSON.stringify(out));
}
