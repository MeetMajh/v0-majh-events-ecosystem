# The MAJH app (iPhone, iPad, Android)

The app is majhevents.com in a native shell (Capacitor 8), plus one thing a browser can't do: **share the whole
phone screen, games included**, into a match room, a friends room or a MAJH Studio stream.

- `capacitor.config.ts` - app id `com.majhevents.app`; loads `https://www.majhevents.com` (so every website change
  reaches the app at once). A page that fails or crashes is recorded natively and shown once by `<AppProblemNotice>`.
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
- **Google Play Console** (USD 25 once), then the **upload key** (MAJH's own; never committed):
  1. On a computer with Java (or Android Studio's `jbr/bin`):
     `keytool -genkeypair -v -keystore majh-upload.jks -alias majh-upload -keyalg RSA -keysize 2048 -validity 10000`
     (it asks for a password and a name; keep the file and the password somewhere safe, e.g. a password manager).
  2. `base64 -i majh-upload.jks | pbcopy` (Mac) or `base64 -w0 majh-upload.jks` (Linux) and add GitHub repository
     secrets (Settings > Secrets and variables > Actions): `ANDROID_UPLOAD_KEYSTORE_BASE64` (that text),
     `ANDROID_UPLOAD_KEYSTORE_PASSWORD`, `ANDROID_UPLOAD_KEY_ALIAS` (`majh-upload`), `ANDROID_UPLOAD_KEY_PASSWORD`
     (same password unless a different one was given for the key).
  3. Run the `mobile` workflow (Actions > mobile > Run workflow). The artifact `majh-android-release` is the signed
     `.aab` to upload in Play Console (Test and release > Testing > Internal testing). Play App Signing keeps the app
     signing key; the package `com.majhevents.app` is registered with the first upload.
- **Push**: Firebase project for Android (`google-services.json`) and an APNs key for iOS, added by the founder.
- Store listings: screenshots, description, privacy answers (camera, microphone, screen recording only when the
  player starts it), age rating 13+ (the queue's rule).
