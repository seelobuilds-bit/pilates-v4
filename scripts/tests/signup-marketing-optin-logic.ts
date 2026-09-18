import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { marketingConsentCreateData } from "../../src/lib/marketing/consent"

const readSource = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8")

// Every place a client can create an account shows the two marketing switches and
// starts them ON. The member can switch either off before creating the account.
const webSignupForms = [
  "src/app/(booking)/[subdomain]/book/page.tsx",
  "src/app/(booking)/[subdomain]/embed/page.tsx",
  "src/app/(booking)/[subdomain]/account/page.tsx",
  "src/app/(booking)/[subdomain]/embed/account/page.tsx",
  "src/app/(booking)/[subdomain]/gift/claim/page.tsx",
]
for (const file of webSignupForms) {
  const source = readSource(file)
  assert.match(source, /marketingEmailOptIn: true,\s*\n\s*marketingSmsOptIn: true,/, `${file} should start both marketing opt-ins switched on`)
  assert.match(source, /Studio updates/, `${file} should show the Studio updates box on its sign-up form`)
  assert.match(source, /You can switch these off now, or unsubscribe any time\./, `${file} should tell people they can switch the opt-ins off`)
  assert.match(source, /For SMS updates/, `${file} should offer a phone field, because a text can only be sent once there is a number`)
}

// A form that resets itself after sign-up must reset to the same defaults.
const embedAccount = readSource("src/app/(booking)/[subdomain]/embed/account/page.tsx")
assert.equal((embedAccount.match(/marketingEmailOptIn: true,/g) || []).length, 2, "embed account page resets to opted-in defaults too")

const reactNative = readSource("mobile/app/(auth)/login.tsx")
assert.match(reactNative, /useState\(true\)/, "the React Native sign-up starts the opt-ins on")
assert.doesNotMatch(reactNative, /marketingSmsOptIn: !!phone\.trim\(\) && marketingSmsOptIn/, "the React Native app sends SMS consent as chosen, with or without a phone")

// The server stays strict: consent is only ever saved from an explicit true.
for (const file of ["src/app/api/booking/[subdomain]/register/route.ts", "src/app/api/booking/[subdomain]/gifts/register/route.ts", "src/app/api/mobile/auth/register/route.ts"]) {
  assert.match(readSource(file), /marketingConsentCreateData\(|marketingEmailOptIn/, `${file} should record marketing consent at sign-up`)
}
assert.match(readSource("src/app/api/booking/[subdomain]/gifts/register/route.ts"), /source: "CLIENT_SIGNUP"/, "gift sign-ups record consent like any other sign-up")

const on = marketingConsentCreateData({ emailOptIn: true, smsOptIn: true, phone: "+353 85 000 0000", source: "CLIENT_SIGNUP" })
assert.equal(on.marketingEmailOptIn, true)
assert.equal(on.marketingSmsOptIn, true)
const noPhone = marketingConsentCreateData({ emailOptIn: true, smsOptIn: true, phone: "", source: "CLIENT_SIGNUP" })
assert.equal(noPhone.marketingSmsOptIn, true, "SMS consent is saved as given, even before a phone number is on file")
const switchedOff = marketingConsentCreateData({ emailOptIn: false, smsOptIn: false, phone: "+353 85 000 0000", source: "CLIENT_SIGNUP" })
assert.equal(switchedOff.marketingEmailOptIn, false, "switching the opt-in off is respected")
assert.equal(switchedOff.marketingConsentSource, null)
const missing = marketingConsentCreateData({ emailOptIn: undefined, smsOptIn: undefined, phone: null, source: "CLIENT_SIGNUP" })
assert.equal(missing.marketingEmailOptIn, false, "a request that says nothing about consent is never treated as a yes")

console.log("Sign-up marketing opt-in logic passed")
