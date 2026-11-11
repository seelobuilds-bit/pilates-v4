import { createHash } from "crypto"

// Passwords that were never anyone's own password and must never open an account:
//
// - Until November 2026 "Add Client" in the studio dashboard stored the same working password for
//   every member an owner added by hand. Nobody was shown it, but anyone who knew a member's email
//   could sign in with it.
// - The set-up scripts (prisma/seed*.ts, scripts/seed-demo-studio.ts,
//   scripts/seed-reformed-apple-review.ts) write fixed passwords for head-office, demo-studio and
//   review logins. A November 2026 read-only check found head-office and demo logins on the live
//   database still using them.
//
// Every sign-in (staff web, phone app, switch view, member web) refuses these outright, and none can
// be chosen as a new password. Stored as SHA-256 so the list does not add another plain copy of them;
// the plain values live only in the set-up scripts. No database change is needed for the hole to close.
//
// To add one: node -e 'console.log(require("crypto").createHash("sha256").update(process.argv[1]).digest("hex"))' '<password>'
const RETIRED_PASSWORD_SHA256 = new Set([
  "186474c1f2c2f735a54c2cf82ee8e87f2a5cd30940e280029363fecedfc5328c",
  "240be518fabd2724ddb6f04eeb1da5967448d7e831c08c8fa822809f74c720a9",
  "43a0d17178a9d26c9e0fe9a74b0b45e38d32f27aed887a008a54bf6e033bf7b9",
  "cde383eee8ee7a4400adf7a15f716f179a2eb97646b37e089eb8d6d04e663416",
  "d745c75faa42ee6c9878eb0a8647c1f6f0a70f6265c8cfe721db7f6b6301e673",
  "adc3de70ff6df743ec69805dea0ac7abbbde422e33da53ca1673deefc2eddd85",
  "a25b8738f815eaa36621dbe044761a46059d695f75d39cfc2dfb186d27463a1d",
  "00d52fcc1259035e677d7621c363a79a2d2242e4ea54e01fe544bb18cd0d260f",
  "fda45c35f1249d87466fa3d93539b1f8bc219d394f51b9750c0a1e9a0b60188f",
  "0ca0076dcf49cd09a82a2ce0d21cd081918b7e7cfdccbd699f2586344ae26004",
  "094280e7eadc221376df5ec69aa4d0629ea9faef25ece445d67797ea1f9a450d",
])

/** True for a shared or set-up-script password. Never accept it at sign-in or store it as a new one. */
export function isRetiredPassword(password: unknown) {
  if (typeof password !== "string" || password.length === 0) return false
  return RETIRED_PASSWORD_SHA256.has(createHash("sha256").update(password).digest("hex"))
}

/** Member routes call this name; it covers every retired password, not only the old member default. */
export const isRetiredDefaultClientPassword = isRetiredPassword

export const RETIRED_DEFAULT_PASSWORD_MESSAGE = "Please choose a different password."
