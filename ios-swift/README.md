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

## Build from Terminal

```bash
cd ios-swift
xcodebuild -scheme CurrentNativeApp -project CurrentNativeApp.xcodeproj -destination 'generic/platform=iOS Simulator' build
```

## Studio Runtime Config

- The native app reads `ios-swift/CurrentNativeApp/Resources/StudioNativeConfig.plist`
- Build identity comes from `ios-swift/CurrentNativeApp/Config/StudioNativeBuild.xcconfig`
- Personal iPhone signing should live in `ios-swift/CurrentNativeApp/Config/LocalSigning.xcconfig`
- Use `ios-swift/CurrentNativeApp/Config/LocalSigning.example.xcconfig` as the template
- `LocalSigning.xcconfig` is gitignored so Apple team/device signing stays local
- Generate it from the shared onboarding manifest with:

```bash
pnpm onboarding:ios-config -- --manifest releases/<studio-subdomain>/studio-onboarding-manifest.json --apply
```

- Materialize the shared icon/splash source assets with:

```bash
pnpm onboarding:app-assets -- --manifest releases/<studio-subdomain>/studio-onboarding-manifest.json
```

- `--apply` copies the generated plist into the live app target resources for the current build
- Or prepare both app variants from one manifest:

```bash
pnpm onboarding:apps -- --manifest releases/<studio-subdomain>/studio-onboarding-manifest.json --apply-ios-config
```

## What currently works

- shared native foundation package
- real iOS app target
- floating translucent root tab bar
- role-aware shell
- public studio bootstrap
- authenticated bootstrap/session loading

The next phase is replacing preview data in the first core tabs with live API-backed state.
