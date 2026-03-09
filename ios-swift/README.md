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

## Current blocker

Full Xcode is installed, but the machine is still using Command Line Tools and the Xcode license has not been accepted yet.

To fully run SwiftUI previews / Simulator locally, the Mac needs:

```bash
sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
sudo xcodebuild -license
```

I can continue scaffolding the native app foundation without that, but real SwiftUI preview/runtime work depends on it.
