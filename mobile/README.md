# The MAJH app (iPhone, iPad, Android)

The app is majhevents.com in a native shell (Capacitor 8), plus one thing a browser can't do: **share the whole
phone screen, games included**, into a match room, a friends room or a MAJH Studio stream.

- `capacitor.config.ts` - app id `com.majhevents.app`; loads `https://www.majhevents.com` (so every website change
  reaches the app at once); `www/offline.html` shows when there's no connection.
- `plugins/screen-broadcast/` - the native plugin `ScreenBroadcast` (`start({url, token})`, `stop()`, `status()`,
  event `stateChange`).
  - Android: MediaProjection -> LiveKit screen share (`ScreenBroadcastPlugin.kt`, LiveKit Android 2.32).
  - iOS: a ReplayKit Broadcast Upload Extension (`ios/BroadcastExtension`, `LKSampleHandler`) sharing with the app
    through the app group `group.com.majhevents.app`; the plugin drives it (LiveKit Swift 2.21, broadcast extension
    mode, ScreenCaptureKit off so the share keeps running while the game is in front).
- Website side: `lib/native-screen.ts` (bridge; null in a browser) and `components/mobile/native-screen-share.tsx`
  ("Share my screen" in the Studio and match video). The token route `/api/livekit/token` with `device: "screen"` gives
  a screen-only pass as `<user id>#screen` to anyone `livekit_grant` lets publish in that room; the match video puts that
  screen in its owner's panel.

## Build

CI (`.github/workflows/mobile.yml`) builds an Android debug APK (artifact `majh-android-debug`) and an unsigned iOS
simulator build on every push that touches `mobile/`.

Locally:

```bash
cd mobile
npm ci
npx cap sync
# Android (JDK 21, Android SDK 36)
cd android && ./gradlew assembleDebug
# iOS (Xcode 26): once per fresh checkout, add the broadcast extension target
gem install xcodeproj && ruby scripts/ios-add-broadcast-extension.rb
npx cap open ios
```

## What only the founder can do (accounts, keys, listings)

- **Apple Developer Program** (USD 99/year) in MAJH's name; then in Xcode set the team on the App and
  BroadcastExtension targets, and register the app group `group.com.majhevents.app` and bundle ids
  `com.majhevents.app` and `com.majhevents.app.broadcast`.
- **Google Play Console** (USD 25 once); create the upload key and keep it outside the repo (GitHub secrets for CI
  signing, never committed).
- **Push**: Firebase project for Android (`google-services.json`) and an APNs key for iOS, added by the founder.
- Store listings: screenshots, description, privacy answers (camera, microphone, screen recording only when the
  player starts it), age rating 13+ (the queue's rule).
