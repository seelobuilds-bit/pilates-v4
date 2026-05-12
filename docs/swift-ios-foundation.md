# Swift iOS Foundation

## Goal

Build a native SwiftUI iPhone app against the existing platform without forking product logic or tenant branding.

The iOS app should be:

- one shared codebase
- many branded studio apps
- one backend/source of truth
- one shared studio config contract

## Source of truth

The iOS app should not invent its own tenant config model.

It should consume:

1. Public pre-login app bootstrap
- `GET /api/public/studios/:subdomain/app-config`

2. Authenticated app bootstrap
- `GET /api/mobile/bootstrap`

Both routes should expose the same core concepts:

- studio identity
- branding foundation
- feature flags
- booking/account/embed links

The authenticated route then adds role-specific metrics and session context.

## Recommended native architecture

### App layers

1. `AppConfigLayer`
- resolves tenant bootstrap before login
- stores:
  - app name
  - colors
  - typography metadata
  - links
  - feature flags

2. `AuthLayer`
- handles studio-subdomain login
- stores token/session
- refreshes authenticated bootstrap after login

3. `RoleWorkspaceLayer`
- maps role to root navigation:
  - owner
  - teacher
  - client

4. `FeatureModules`
- schedule
- inbox
- reports
- vault
- class flows
- clients
- teachers
- locations
- payments
- marketing

These should all depend on the same bootstrap/session services, not create their own tenant logic.

## State model

Recommended shared observable stores:

- `StudioAppConfigStore`
  - public bootstrap
  - authenticated bootstrap
  - tenant theme
  - feature flags

- `SessionStore`
  - access token
  - logged in actor
  - role

- `NavigationStore`
  - selected root tab
  - transient routing state

## Theming model

The SwiftUI app should map backend config into a native theme object:

```swift
struct StudioTheme {
    let primary: Color
    let primaryStrong: Color
    let accentSoft: Color
    let canvas: Color
    let surface: Color
    let subtle: Color
    let textPrimary: Color
    let textMuted: Color
    let logoURL: URL?
    let logoInverseURL: URL?
    let logoScale: Int
}
```

Typography should also map from backend config:

```swift
struct StudioTypography {
    let displayFontKey: String
    let bodyFontKey: String
    let displayFontFamily: String
    let bodyFontFamily: String
    let displayFontSourceURL: URL?
    let bodyFontSourceURL: URL?
}
```

Important rule:

- if the studio changes color/fonts once, all clients should follow the same server config
- build-time iOS branding is only for app icon, bundle id, splash packaging, and store listing

## Build-time vs runtime

### Build-time

Needed for each branded studio app:

- bundle identifier
- app icon
- splash asset
- App Store metadata

This comes from:

- onboarding manifest
- shared studio app config

### Runtime

Loaded from backend:

- colors
- fonts
- logo
- support links
- feature flags

This must remain server-driven so updates do not require per-studio code forks.

Current implementation note:

- `FeatureAvailability` mirrors the full app bootstrap feature payload, including inbox, reports, class flows, community, social, and forms.
- Newly added feature flags decode with backwards-compatible defaults so older cached/bootstrap payloads do not crash the native shell.
- Swift root tabs are feature-aware for owner reports/inbox, teacher Growth Academy/class flows, client vault/inbox, and leaderboard workspace links.
- `swift test` covers legacy feature payload decoding and owner/teacher/client tab hiding for disabled modules.
- Remaining QA: simulator and physical iPhone checks with disabled modules in HQ/studio feature visibility.

## Recommended onboarding/build flow

1. HQ creates studio
2. HQ fills branding + app config + migration state
3. Canonical onboarding manifest is exported
4. Native packaging pipeline reads manifest
5. Swift target/build config is generated from that manifest
6. Runtime app still fetches live tenant config from public/auth bootstrap

## Why this matters

If Swift gets a separate tenant model, the system will drift:

- web will use one config
- React Android another
- Swift iOS another

That becomes unmaintainable once many studios are live.

The contract now being built avoids that.

## Next implementation steps

1. Keep extending the shared bootstrap contract only once
2. Add feature availability to the public bootstrap where useful
3. Add optional font asset handling policy for native apps
4. Begin role-by-role iOS IA and screen design only after that
