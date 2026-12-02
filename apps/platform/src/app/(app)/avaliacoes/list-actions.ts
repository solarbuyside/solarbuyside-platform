"use server";

import { revalidatePath } from "next/cache";

import { deleteComparison, renameComparison } from "@/lib/comparisons/repository";

import { requireAppAccess } from "@/lib/auth/current-user";
export async function deleteComparisonAction(comparisonId: string) {
  await requireAppAccess();
  await deleteComparison(comparisonId);
  revalidatePath("/avaliacoes");
  revalidatePath("/dashboard");
}

export async function renameComparisonAction(comparisonId: string, title: string) {
  await requireAppAccess();
  await renameComparison(comparisonId, title);
  revalidatePath("/avaliacoes");
  revalidatePath("/dashboard");
}
