"use server";

import { revalidatePath } from "next/cache";

import { markLessonComplete, markLessonIncomplete } from "@/lib/course/progress";

import { requireAppAccess } from "@/lib/auth/current-user";
export async function toggleLessonAction(lessonId: string, completed: boolean) {
  await requireAppAccess();
  if (completed) {
    await markLessonComplete(lessonId);
  } else {
    await markLessonIncomplete(lessonId);
  }
  revalidatePath("/curso");
  revalidatePath(`/curso/${lessonId}`);
}
