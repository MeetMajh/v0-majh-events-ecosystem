import LiveKit

#if os(iOS)
/// The MAJH broadcast extension: captures the screen while the person plays and hands the frames to the MAJH app
/// (LiveKit's handler, through the app group group.com.majhevents.app).
@available(macCatalyst 13.1, *)
class SampleHandler: LKSampleHandler {
    override var enableLogging: Bool { true }
}
#endif
