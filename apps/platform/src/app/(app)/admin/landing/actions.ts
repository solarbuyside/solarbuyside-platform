"use server";

import { revalidatePath } from "next/cache";

import { getAppAccessStatus, getCurrentUser } from "@/lib/auth/current-user";
import { sanitizeCmsHtml } from "@/lib/landing/field-schema";
import {
  saveLandingSection,
  saveLandingGlobalValue,
  publishLanding,
  triggerLandingDeploy,
} from "@/lib/landing/content-admin";

async function assertAdmin() {
  const user = await getCurrentUser();
  if (!user?.isAdmin || (await getAppAccessStatus()) !== "ok") throw new Error("Não autorizado.");
}

/*
 * Validação NO SERVIDOR do que o editor manda (a server action pode ser
 * chamada direto, sem passar pelo editor). Todo texto passa pelo
 * sanitizeCmsHtml: só sobrevivem <br> e <span> com classe permitida, o resto
 * das tags some e `<`/`>` soltos viram texto. Assim nenhum campo — rich ou
 * não — leva script para a landing ou para o editor de outro admin.
 */
const ID_RE = /^[A-Za-z0-9_.-]{1,80}$/;
const MAX_VALUE = 20_000;

function cleanMap(input: Record<string, string>, kind: "text" | "image"): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, raw] of Object.entries(input ?? {})) {
    if (!ID_RE.test(key)) throw new Error(`Campo inválido: ${key.slice(0, 40)}`);
    const value = String(raw ?? "").slice(0, MAX_VALUE);
    if (kind === "image") {
      if (value && !/^(https:\/\/|\/)/.test(value)) throw new Error(`Imagem inválida em ${key}`);
      out[key] = value;
    } else {
      out[key] = sanitizeCmsHtml(value);
    }
  }
  return out;
}

export async function saveLandingSectionAction(
  sectionId: string,
  texts: Record<string, string>,
  images: Record<string, string>,
) {
  await assertAdmin();
  if (!ID_RE.test(sectionId)) throw new Error("Seção inválida.");
  await saveLandingSection(sectionId, cleanMap(texts, "text"), cleanMap(images, "image"));
}

export async function saveLandingGlobalAction(key: string, value: string) {
  await assertAdmin();
  if (!ID_RE.test(key)) throw new Error("Chave inválida.");
  await saveLandingGlobalValue(key, sanitizeCmsHtml(String(value ?? "").slice(0, MAX_VALUE)));
}

export async function publishLandingAction(): Promise<{ deployTriggered: boolean }> {
  await assertAdmin();
  await publishLanding();
  // O HTML da LP é pré-renderizado no build; sem rebuild, crawlers leem o
  // conteúdo anterior mesmo com o banco já atualizado.
  const deployTriggered = await triggerLandingDeploy();
  revalidatePath("/admin/landing");
  return { deployTriggered };
}
