// Who may create, change or switch on a "Fill quiet classes" automation: only studios with CURRENT's
// "marketing.fillQuietClasses" switch on (off for everyone by default). Shared by the automation API routes.

import { isStudioFeatureOn } from "@/lib/studio-features/store"
import { FILL_QUIET_CLASSES_SWITCH, FILL_QUIET_CLASSES_TRIGGER } from "./fill-quiet-classes"

export const FILL_QUIET_CLASSES_OFF_ERROR =
  "Fill quiet classes isn't switched on for your studio yet. Ask CURRENT to turn it on."

export async function isFillQuietClassesAvailable(studioId: string) {
  return isStudioFeatureOn(studioId, FILL_QUIET_CLASSES_SWITCH).catch(() => false)
}

/** An error to show, or null. Only looks at automations of this kind. */
export async function fillQuietClassesSaveError(params: {
  studioId: string
  trigger: string
  steps: ReadonlyArray<{ channel: string }>
}) {
  if (params.trigger !== FILL_QUIET_CLASSES_TRIGGER) return null
  if (!(await isFillQuietClassesAvailable(params.studioId))) return FILL_QUIET_CLASSES_OFF_ERROR
  if (params.steps.length !== 1 || params.steps[0]?.channel !== "EMAIL") {
    return "Fill quiet classes sends one email. Keep a single email step."
  }
  return null
}
