import { redirect } from "next/navigation";

import {
  getCurrentUser,
  needsOnboarding,
  getAppAccessStatus,
  getAccessExpiry,
} from "@/lib/auth/current-user";
import { listComparisonSummaries, listRecentEvents } from "@/lib/comparisons/repository";
import { loadManualChapters } from "@/lib/manual/manual-index";
import { AppShell, type SearchItem, type NotificationItem, type ManualChapterItem } from "./app-shell";
import { OnboardingModal } from "./onboarding-modal";
import { AccessBlocked } from "./_components/access-blocked";
import { ExpiryBanner } from "./_components/expiry-banner";

const EXPIRY_WARN_DAYS = 15;

const EVENT_LABELS: Record<string, { title: string; description: string }> = {
  "comparison.created": {
    title: "Nova avaliação criada",
    description: "Uma comparação foi iniciada.",
  },
  "competitor.shared_response_submitted": {
    title: "Fornecedor respondeu",
    description: "Um fornecedor preencheu o formulário compartilhado.",
  },
};

function relativeTime(iso: string) {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const diff = Date.now() - then;
  const min = Math.round(diff / 60000);
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  const hours = Math.round(min / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.round(hours / 24);
  return `há ${days} d`;
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Portão de acesso calculado no banco (mesma regra da RLS): bloqueio,
  // acesso pago, 2FA desta sessão e senha do 1º acesso. O proxy já barra
  // antes de chegar aqui; isto é a segunda camada para o render do layout.
  const status = await getAppAccessStatus();
  if (status === "blocked" || status === "no_access") return <AccessBlocked reason="blocked" />;
  if (status === "expired") return <AccessBlocked reason="expired" />;
  if (status === "needs_2fa") redirect("/verificar");
  if (status === "needs_password") redirect("/update-password");
  if (status === "anon") redirect("/login");

  const user = await getCurrentUser();

  const showOnboarding = await needsOnboarding();
  const expiry = await getAccessExpiry();
  const showExpiryWarning = expiry !== null && expiry.daysLeft <= EXPIRY_WARN_DAYS;

  let searchItems: SearchItem[] = [];
  let notifications: NotificationItem[] = [];
  let manualChapters: ManualChapterItem[] = [];
  try {
    const [summaries, events, chapters] = await Promise.all([
      listComparisonSummaries(),
      listRecentEvents(8),
      loadManualChapters(),
    ]);
    manualChapters = chapters.map((c) => ({ title: c.title, page: c.page }));
    searchItems = summaries.map((s) => ({
      id: s.id,
      title: s.title,
      competitors: s.competitors.map((c) => c.name),
    }));
    notifications = events.map((e) => {
      const label = EVENT_LABELS[e.eventType] ?? {
        title: "Atividade",
        description: e.eventType,
      };
      return {
        id: e.id,
        title: label.title,
        description: label.description,
        at: relativeTime(e.createdAt),
      };
    });
  } catch {
    // ignore — header still renders without these
  }

  return (
    <AppShell
      user={{
        fullName: user?.fullName ?? null,
        email: user?.email ?? null,
        role: user?.role ?? "user",
        isAdmin: user?.isAdmin ?? false,
      }}
      searchItems={searchItems}
      manualChapters={manualChapters}
      notifications={notifications}
    >
      {showExpiryWarning && expiry ? (
        <div className="mb-5">
          <ExpiryBanner daysLeft={expiry.daysLeft} />
        </div>
      ) : null}
      {children}
      <OnboardingModal autoOpen={showOnboarding} />
    </AppShell>
  );
}
