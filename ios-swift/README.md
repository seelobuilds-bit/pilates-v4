# Swift iOS App Workspace

This folder is the native iPhone foundation for CURRENT.

## What is here

- `CurrentNativeFoundation/`
  - Swift package containing shared native bootstrap, theming, and navigation contracts.
- `spec/`
  - product and navigation specs for the iPhone app.

## Why it exists

The iPhone app will be:
- one shared codebase
- many branded studio apps
- one backend/source of truth
- one shared studio branding/app config contract

## Where you will see it while we build

Once Xcode is available for use on this machine, you will be able to:
1. open the future Xcode project/workspace inside `ios-swift/`
2. run the app in iPhone Simulator
3. use SwiftUI previews for individual screens

## Open it now

1. Open Xcode
2. `File` -> `Open...`
3. Select:
   - `ios-swift/CurrentNativeApp.xcodeproj` to run the app in Simulator
   - or `ios-swift/CurrentNativeFoundation/Package.swift` to inspect package previews

## Production targets

- `ReformedNativeApp` — `com.reformedpilates.app`, locked to production studio `reformed`
- `RiverflowNativeApp` — `com.riverflowpilates.app`, locked to production studio `riverflow`

Both targets compile the same sources and shared `CurrentNativeFoundation` package. Their bundle identity, runtime studio configuration, URL scheme, AppIcon, and App Store version remain separate.

## Build from Terminal

```bash
cd ios-swift
xcodebuild -scheme ReformedNativeApp -project CurrentNativeApp.xcodeproj -configuration Release -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
xcodebuild -scheme RiverflowNativeApp -project CurrentNativeApp.xcodeproj -configuration Release -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
```

## Studio Runtime Config

- The authoritative release identities are recorded in `ios-swift/release-catalog.json`
- Reformed runtime/build files live under `ios-swift/CurrentNativeApp`
- Riverflow runtime/build files live under `ios-swift/RiverflowNativeApp`
- Personal iPhone signing should live in `ios-swift/CurrentNativeApp/Config/LocalSigning.xcconfig`
- Riverflow uses the equivalent ignored file under `ios-swift/RiverflowNativeApp/Config`
- `LocalSigning.xcconfig` is gitignored so Apple team/device signing stays local
- Generate it from the shared onboarding manifest with:

```bash
pnpm onboarding:ios-config -- --manifest releases/<studio-subdomain>/studio-onboarding-manifest.json --apply
```

- Materialize the shared icon/splash source assets with:

```bash
pnpm onboarding:app-assets -- --manifest releases/<studio-subdomain>/studio-onboarding-manifest.json
```

- Applying generated configuration must name the exact studio target. Production release preflight rejects staging/review URLs, mismatched studio subdomains, bundle IDs, version/build values, and URL schemes.
- Or prepare both app variants from one manifest:

```bash
pnpm onboarding:apps -- --manifest releases/<studio-subdomain>/studio-onboarding-manifest.json --apply-ios-config
```

## What currently works

- shared native foundation package
- separate Reformed and Riverflow production targets
- floating translucent root tab bar
- role-aware shell
- public studio bootstrap
- authenticated bootstrap/session loading

Run `pnpm qa:ios-app-store-preflight` from the repository root before every archive. It compiles and inspects both production app bundles.

## App Store release commands

The checked release identities, screenshot requirements, and App Store app IDs live in `release-catalog.json`; store copy and reviewer notes live in `app-store-metadata.json`. Keep API credentials in environment variables and signing material only in ignored local paths.

```bash
pnpm qa:ios-app-store-preflight
pnpm release:ios:archive:reformed
pnpm release:ios:archive:riverflow
pnpm release:ios:upload -- --studio reformed --apply
pnpm release:ios:upload -- --studio riverflow --apply
pnpm qa:app-store-release:prepare -- --studio reformed --screenshots --review --refresh-age-rating --attach-build --apply
pnpm qa:app-store-release:prepare -- --studio riverflow --screenshots --review --refresh-age-rating --copy-age-rating --attach-build --apply
```

`release:ios:upload` verifies the IPA bundle/version/build against the catalog, resumes only an exact Apple reservation, uploads Apple-specified byte ranges, and commits the full-file checksum before waiting for processing. Use `--commit-only` only when a prior run reported success for every part but its authenticated commit call was interrupted.

Apple does not allow creating a new app record through the App Store Connect API. Create the record in App Store Connect first, then put its numeric ID in `release-catalog.json`. App Privacy publication and the final review submission also remain confirmed website actions.
