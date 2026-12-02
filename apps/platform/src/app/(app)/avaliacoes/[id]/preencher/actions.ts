"use server";

import { revalidatePath } from "next/cache";

import {
  companyEvaluationSchema,
  financialEvaluationSchema,
  technicalEvaluationSchema,
} from "@/domain/comparisons/types";
import {
  addCompetitor,
  removeCompetitor,
  renameCompetitor,
  saveCompanyEvaluation,
  saveFinancialEvaluation,
  saveScoreEntry,
  saveScoreSetting,
  saveSelectedFinalists,
  saveTechnicalEvaluation,
} from "@/lib/comparisons/repository";
import { ensureShareToken, revokeShareToken } from "@/lib/comparisons/share";
import { saveCompanyToLibrary } from "@/lib/comparisons/saved-companies";
import { getAppUrl } from "@/lib/env";

import { requireAppAccess } from "@/lib/auth/current-user";
/**
 * Server actions consumed by the step wizard. Each one validates the incoming
 * domain object with the same zod schemas the engine uses, then persists it.
 * Saving is per-competitor (one row each) so the wizard can auto-save fields
 * as the buyer fills them in.
 */

export async function saveCompanyEvaluationAction(
  comparisonId: string,
  competitorId: string,
  evaluation: unknown,
) {
  await requireAppAccess();
  const parsed = companyEvaluationSchema.parse(evaluation);
  await saveCompanyEvaluation(comparisonId, competitorId, parsed);
  revalidatePath(`/avaliacoes/${comparisonId}/preencher`);
}

export async function saveTechnicalEvaluationAction(
  comparisonId: string,
  competitorId: string,
  evaluation: unknown,
) {
  await requireAppAccess();
  const parsed = technicalEvaluationSchema.parse(evaluation);
  await saveTechnicalEvaluation(comparisonId, competitorId, parsed);
  revalidatePath(`/avaliacoes/${comparisonId}/preencher`);
}

export async function saveFinancialEvaluationAction(
  comparisonId: string,
  competitorId: string,
  evaluation: unknown,
) {
  await requireAppAccess();
  const parsed = financialEvaluationSchema.parse(evaluation);
  await saveFinancialEvaluation(comparisonId, competitorId, parsed);
  revalidatePath(`/avaliacoes/${comparisonId}/preencher`);
}

export async function saveScoreEntryAction(
  comparisonId: string,
  competitorId: string,
  criterionKey: string,
  category: "company" | "technical",
  score: number | null,
) {
  await requireAppAccess();
  const normalized =
    typeof score === "number" && Number.isFinite(score)
      ? Math.min(10, Math.max(0, score))
      : null;
  await saveScoreEntry(comparisonId, competitorId, criterionKey, category, normalized);
  revalidatePath(`/avaliacoes/${comparisonId}/preencher`);
}

export async function saveScoreSettingAction(
  comparisonId: string,
  criterionKey: string,
  enabled: boolean,
  weight: number,
) {
  await requireAppAccess();
  const safeWeight = Math.min(10, Math.max(1, Math.round(weight)));
  await saveScoreSetting(comparisonId, criterionKey, enabled, safeWeight);
  revalidatePath(`/avaliacoes/${comparisonId}/preencher`);
}

export async function saveSelectedFinalistsAction(comparisonId: string, finalistIds: string[]) {
  await requireAppAccess();
  await saveSelectedFinalists(comparisonId, finalistIds);
  revalidatePath(`/avaliacoes/${comparisonId}/preencher`);
  revalidatePath(`/dashboard/${comparisonId}`);
}

/** Gestão de empresas numa avaliação já criada (acrescentar/renomear/remover). */
export async function addCompetitorAction(comparisonId: string, companyName: string) {
  await requireAppAccess();
  const created = await addCompetitor(comparisonId, companyName);
  revalidatePath(`/avaliacoes/${comparisonId}/preencher`);
  revalidatePath(`/avaliacoes/${comparisonId}/comparativo`);
  return created;
}

export async function renameCompetitorAction(
  comparisonId: string,
  competitorId: string,
  newName: string,
) {
  await requireAppAccess();
  const updated = await renameCompetitor(comparisonId, competitorId, newName);
  revalidatePath(`/avaliacoes/${comparisonId}/preencher`);
  revalidatePath(`/avaliacoes/${comparisonId}/comparativo`);
  return updated;
}

export async function removeCompetitorAction(comparisonId: string, competitorId: string) {
  await requireAppAccess();
  const result = await removeCompetitor(comparisonId, competitorId);
  revalidatePath(`/avaliacoes/${comparisonId}/preencher`);
  revalidatePath(`/avaliacoes/${comparisonId}/comparativo`);
  return result;
}

/** Generates (or reuses) a public share link for a competitor's interview. */
export async function createShareLinkAction(comparisonId: string, competitorId: string) {
  await requireAppAccess();
  const token = await ensureShareToken(comparisonId, competitorId);
  return `${getAppUrl()}/responder/${token}`;
}

/** Revoga o link público do fornecedor (o próximo gerado será outro). */
export async function revokeShareLinkAction(comparisonId: string, competitorId: string) {
  await requireAppAccess();
  await revokeShareToken(comparisonId, competitorId);
}

/** Saves a competitor's company + technical data to the reusable library. */
export async function saveCompanyToLibraryAction(input: {
  companyName: string;
  sellerName?: string | null;
  company: unknown;
  technical: unknown;
}) {
  await requireAppAccess();
  await saveCompanyToLibrary({
    companyName: input.companyName,
    sellerName: input.sellerName ?? null,
    company: companyEvaluationSchema.parse(input.company),
    technical: technicalEvaluationSchema.parse(input.technical),
  });
}
