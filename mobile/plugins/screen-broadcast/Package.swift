// swift-tools-version: 5.9
import PackageDescription

// The MAJH app's screen sharing on iPhone/iPad: the main-app side (LiveKit room + screen share) as a Capacitor plugin.
// The capture itself runs in the Broadcast Upload Extension (ios/BroadcastExtension), added to the Xcode project by
// mobile/scripts/ios-add-broadcast-extension.rb.
let package = Package(
    name: "MajhScreenBroadcast",
    platforms: [.iOS(.v15)],
    products: [
        .library(name: "MajhScreenBroadcast", targets: ["ScreenBroadcastPlugin"])
    ],
    dependencies: [
        .package(url: "https://github.com/ionic-team/capacitor-swift-pm.git", from: "8.0.0"),
        .package(url: "https://github.com/livekit/client-sdk-swift.git", from: "2.21.0")
    ],
    targets: [
        .target(
            name: "ScreenBroadcastPlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-swift-pm"),
                .product(name: "Cordova", package: "capacitor-swift-pm"),
                .product(name: "LiveKit", package: "client-sdk-swift")
            ],
            path: "ios/Sources/ScreenBroadcastPlugin")
    ]
)
