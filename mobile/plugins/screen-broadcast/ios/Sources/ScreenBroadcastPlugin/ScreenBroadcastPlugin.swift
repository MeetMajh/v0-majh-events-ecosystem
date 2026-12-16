import Capacitor
import Foundation
import LiveKit

/// Shares the whole iPhone/iPad screen (any app, games included) into a MAJH LiveKit room.
///
/// The website gets a screen-only pass (/api/livekit/token, device "screen") and calls start({ url, token }). This joins
/// the room as the person's screen participant and turns on screen share; iOS shows its "Screen Broadcast" sheet and,
/// on "Start Broadcast", the MAJH broadcast extension captures the screen and hands frames to this app through the
/// shared app group (group.com.majhevents.app). Broadcast capture is used on every iOS version (ScreenCaptureKit is
/// switched off) so sharing keeps going while the person is in their game.
@objc(ScreenBroadcastPlugin)
public class ScreenBroadcastPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ScreenBroadcastPlugin"
    public let jsName = "ScreenBroadcast"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise)
    ]

    private var room: Room?
    private var observer: BroadcastObserver?
    private var heartbeat: Timer?

    override public func load() {
        let observer = BroadcastObserver { [weak self] isBroadcasting in
            DispatchQueue.main.async { self?.broadcastChanged(isBroadcasting) }
        }
        self.observer = observer
        BroadcastManager.shared.delegate = observer
    }

    @objc func start(_ call: CAPPluginCall) {
        guard let url = call.getString("url"), !url.isEmpty, let token = call.getString("token"), !token.isEmpty else {
            call.reject("A room address and pass are needed.", "bad_request")
            return
        }
        Task { @MainActor in
            do {
                await self.leave()
                let options = RoomOptions(
                    defaultScreenShareCaptureOptions: ScreenShareCaptureOptions(
                        appAudio: true,
                        useBroadcastExtension: true,
                        useScreenCaptureKit: false
                    )
                )
                let room = Room(roomOptions: options)
                self.room = room
                try await room.connect(url: url, token: token)
                _ = try await room.localParticipant.setScreenShare(enabled: true)
                // a Studio stream: keep it live from here while the Studio page is behind the game
                self.startHeartbeat(call.getString("heartbeatUrl"), token: token)
                call.resolve(["sharing": true])
            } catch {
                await self.leave()
                call.reject("Couldn't start screen sharing: \(error.localizedDescription)", "failed", error)
            }
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        Task { @MainActor in
            await self.leave()
            self.notifyListeners("stateChange", data: ["sharing": false, "reason": "stopped"])
            call.resolve(["sharing": false])
        }
    }

    @objc func status(_ call: CAPPluginCall) {
        call.resolve(["sharing": BroadcastManager.shared.isBroadcasting, "platform": "ios"])
    }

    // The broadcast started or stopped (from the sheet, Control Center or the red status pill).
    private func broadcastChanged(_ isBroadcasting: Bool) {
        notifyListeners("stateChange", data: ["sharing": isBroadcasting])
        if !isBroadcasting {
            Task { @MainActor in await self.leave() }
        }
    }

    @MainActor
    private func startHeartbeat(_ url: String?, token: String) {
        heartbeat?.invalidate()
        guard let url, let target = URL(string: url) else { return }
        let beat = {
            var req = URLRequest(url: target)
            req.httpMethod = "POST"
            req.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            URLSession.shared.dataTask(with: req).resume()
        }
        beat()
        heartbeat = Timer.scheduledTimer(withTimeInterval: 30, repeats: true) { _ in beat() }
    }

    @MainActor
    private func leave() async {
        heartbeat?.invalidate()
        heartbeat = nil
        if let room = room {
            await room.disconnect()
        }
        room = nil
    }
}

/// Receives LiveKit's broadcast state (the delegate must be Sendable; the plugin itself is not).
final class BroadcastObserver: NSObject, BroadcastManagerDelegate, @unchecked Sendable {
    private let onChange: @Sendable (Bool) -> Void
    init(onChange: @escaping @Sendable (Bool) -> Void) { self.onChange = onChange }
    func broadcastManager(didChangeState isBroadcasting: Bool) { onChange(isBroadcasting) }
}
