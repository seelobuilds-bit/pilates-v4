import type { MobileBootstrapResponse, MobileRole } from "@/src/types/mobile"
import { isStaffRole, resolveStaffAppSettings, type StaffAppSettings } from "./staff-logic"

// The new team look shares the member look's palette, type and haptics (same family).
export { haptic, memberShadow as staffShadow, memberType as staffType, rgba, useMemberTheme as useStaffTheme, type MemberTheme as StaffTheme } from "../member/member-theme"
export { classPhoto, photoFor } from "../member/member-theme"

/** The one switch for the new team look. Off or missing = owners and instructors see today's screens. */
export function isStaffNewLook(role: MobileRole | string | null | undefined, bootstrap: MobileBootstrapResponse | null | undefined) {
  return isStaffRole(role) && staffAppSettings(bootstrap).newLook === true
}

/**
 * The team settings the server sent. Development builds only can force the new look with
 * EXPO_PUBLIC_STAFF_NEW_LOOK=1 (and EXPO_PUBLIC_STAFF_PHOTOS, comma separated) to try it
 * against a server that doesn't send the switch yet. Store builds never read these.
 */
export function staffAppSettings(bootstrap: MobileBootstrapResponse | null | undefined): StaffAppSettings {
  const override = __DEV__
    ? { newLook: process.env.EXPO_PUBLIC_STAFF_NEW_LOOK ?? null, photos: process.env.EXPO_PUBLIC_STAFF_PHOTOS ?? null }
    : null
  return resolveStaffAppSettings(bootstrap, override)
}

export const STAFF_TAB_BAR_HEIGHT = 68

export function staffTabBarBottom(bottomInset: number) {
  return Math.max(bottomInset, 8) + 10
}

/** Space a screen leaves at the bottom so nothing hides under the floating tab bar. */
export function staffTabBarSpace(bottomInset: number) {
  return staffTabBarBottom(bottomInset) + STAFF_TAB_BAR_HEIGHT + 24
}

export const staffColors = {
  success: "#15803D",
  successSoft: "#DCFCE7",
  warnSoft: "#FDEFD9",
  warnBar: "#C2410C",
}
