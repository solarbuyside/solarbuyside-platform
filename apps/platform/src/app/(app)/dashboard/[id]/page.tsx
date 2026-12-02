import { notFound } from "next/navigation";

import { loadComparisonInput } from "@/lib/comparisons/repository";
import { DashboardView } from "../dashboard-view";
import { updateScoreSettingAction, updateSelectedFinalistsAction } from "./actions";

import { requirePageAccess } from "@/lib/auth/current-user";
type DashboardByIdProps = {
  params: Promise<{ id: string }>;
};

export default async function DashboardByIdPage({ params }: DashboardByIdProps) {
  await requirePageAccess();
  const { id } = await params;
  const comparison = await loadComparisonInput(id).catch(() => null);

  if (!comparison) {
    notFound();
  }

  return (
    <DashboardView
      initialComparison={comparison}
      persistence={{
        onScoreSettingChange: updateScoreSettingAction,
        onFinalistsChange: updateSelectedFinalistsAction,
      }}
    />
  );
}
