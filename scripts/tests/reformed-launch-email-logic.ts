import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"

const repoRoot = process.cwd()

function readSource(file: string) {
  return readFileSync(path.join(repoRoot, file), "utf8")
}

const launchHelper = readSource("src/lib/reformed-launch-emails.ts")
assert.match(launchHelper, /REFORMED_LAUNCH_SUBDOMAIN = "reformed"/, "launch tooling should be scoped to Reformed")
assert.match(launchHelper, /REFORMED_LAUNCH_EMAILS_PROVIDER_SEND_ENABLED/, "provider sending should be behind an explicit env guard")
assert.match(launchHelper, /LAUNCH_LINK_TTL_HOURS = 20 \* 24/, "setup links should expire after 20 days")
assert.match(launchHelper, /sendStudioEmail\(args\.studioId/, "launch sends should pass studioId through the studio email lock")
assert.match(launchHelper, /sendStudioEmailToClient/, "client launch sends should use tracked replies into the Current inbox")
assert.match(launchHelper, /clientId: args\.audience === "CLIENT"/, "client launch sends should attach the client id for reply threading")
assert.match(launchHelper, /background:#111111/, "launch setup button should render black")
assert.match(launchHelper, /Set My Password/, "launch setup email should render a password button")
assert.match(launchHelper, /startsWith\("blocked_"\)/, "blocked Reformed sends should not be counted as sent")
assert.match(launchHelper, /startsWith\("dry_run_"\)/, "provider-disabled dry runs should not be counted as sent")
assert.match(launchHelper, /markLaunchSetupCompleted/, "setup completion should be auditable")
assert.match(launchHelper, /getConfirmationPhrase/, "final send should require a typed confirmation phrase")
assert.match(launchHelper, /getResendConfirmationPhrase/, "individual resend should require a separate typed confirmation phrase")

const apiRoute = readSource("src/app/api/hq/reformed-launch-emails/route.ts")
assert.match(apiRoute, /session\.user\.role !== "HQ_ADMIN"/, "launch API should be HQ-only")
assert.match(apiRoute, /action === "test-send"/, "launch API should expose test-send")
assert.match(apiRoute, /action === "confirm-send"/, "launch API should expose final confirmation")
assert.match(apiRoute, /action === "resend"/, "launch API should expose individual resend")
assert.doesNotMatch(apiRoute, /action === "test-run"/, "launch API should not bypass the explicit test-send action")

const adminPage = readSource("src/app/(dashboard)/hq/reformed-launch/page.tsx")
assert.match(adminPage, /Provider send env disabled/, "admin page should surface the provider-send guard")
assert.match(adminPage, /Build Preview Run/, "admin page should expose a preview run")
assert.match(adminPage, /Send Test Email/, "admin page should require a test-send step")
assert.match(adminPage, /Current preview/, "admin page should show an email preview before sending")
assert.match(adminPage, /Final Confirm/, "admin page should expose final confirmation")
assert.match(adminPage, /RESEND REFORMED CLIENT/, "admin page should guard customer resends")
assert.match(adminPage, /RESEND REFORMED TEACHER/, "admin page should guard teacher resends")

const clientResetRoute = readSource("src/app/api/booking/[subdomain]/reset-password/route.ts")
assert.match(clientResetRoute, /mode === "setup"/, "client reset route should support launch setup mode")
assert.match(clientResetRoute, /createClientToken/, "client setup should create a client session")
assert.match(clientResetRoute, /markLaunchSetupCompleted\(\{ audience: "CLIENT"/, "client setup should update launch audit completion")
assert.match(clientResetRoute, /redirectTo: `\/\$\{studio\.subdomain\}\/account`/, "client setup should land on account dashboard")

const platformResetRoute = readSource("src/app/api/auth/reset-password/route.ts")
assert.match(platformResetRoute, /mode === "setup"/, "platform reset route should support launch setup mode")
assert.match(platformResetRoute, /user\.role === "TEACHER"/, "teacher setup should be scoped to teacher accounts")
assert.match(platformResetRoute, /markLaunchSetupCompleted\(\{ audience: "TEACHER"/, "teacher setup should update launch audit completion")
assert.match(platformResetRoute, /redirectTo: "\/teacher"/, "teacher setup should land on teacher dashboard")

console.log("Reformed launch email logic passed")
