import type { CapacitorConfig } from "@capacitor/cli"

/*
  The MAJH app is majhevents.com in a native shell (server.url), so every page and fix reaches the app when the site
  deploys, with no store update. `www/` is only what shows when the phone is offline. The native parts: screen sharing
  (plugins/ScreenBroadcast, Android + iOS broadcast extension), push notifications, haptics, share sheet.
*/
const config: CapacitorConfig = {
  appId: "com.majhevents.app",
  appName: "MAJH EVENTS",
  webDir: "www",
  server: {
    url: "https://www.majhevents.com",
    androidScheme: "https",
    errorPath: "offline.html",
    // both spellings of the site stay inside the app (any other site opens in the phone's browser)
    allowNavigation: ["majhevents.com", "www.majhevents.com"],
  },
  plugins: {
    SplashScreen: { launchShowDuration: 1500, launchAutoHide: true, backgroundColor: "#0a0a0a", showSpinner: false },
    StatusBar: { style: "DARK", backgroundColor: "#0a0a0a" },
    Keyboard: { resize: "body", resizeOnFullScreen: true },
    PushNotifications: { presentationOptions: ["badge", "sound", "alert"] },
  },
  ios: { contentInset: "automatic", scheme: "majhevents" },
  android: { allowMixedContent: false, captureInput: true, webContentsDebuggingEnabled: false },
}

export default config
