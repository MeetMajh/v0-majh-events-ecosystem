package com.majhevents.screenbroadcast

import android.app.Activity
import android.content.Context
import android.media.projection.MediaProjectionManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import com.getcapacitor.BridgeWebViewClient
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import io.livekit.android.LiveKit
import io.livekit.android.RoomOptions
import io.livekit.android.room.participant.VideoTrackPublishDefaults
import io.livekit.android.room.track.LocalVideoTrackOptions
import io.livekit.android.room.track.VideoCaptureParameter
import io.livekit.android.room.track.VideoEncoding
import io.livekit.android.room.Room
import io.livekit.android.room.track.screencapture.ScreenCaptureParams
import android.app.PictureInPictureParams
import android.os.Build
import android.util.Rational
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.net.HttpURLConnection
import java.net.URL

/**
 * Shares the whole screen (any app, games included) into a MAJH LiveKit room.
 *
 * The website asks MAJH for a screen-only pass (/api/livekit/token, device "screen") and calls
 * start({ url, token }). Android shows its "Start recording or casting?" prompt; on yes this joins the room as
 * the person's screen participant and publishes the screen. LiveKit's foreground service keeps a notification up
 * while sharing, as Android requires. Stopping (here, from the notification, or by the system) disconnects and
 * tells the website through the "stateChange" event.
 */
@CapacitorPlugin(name = "ScreenBroadcast")
class ScreenBroadcastPlugin : Plugin() {
    companion object {
        /** true while this phone's screen is being shared; MainActivity floats MAJH over the game while it is */
        @JvmStatic @Volatile var sharing: Boolean = false

        @Volatile private var current: ScreenBroadcastPlugin? = null

        /** MainActivity tells the page when MAJH becomes (or stops being) the small window over another app */
        @JvmStatic fun pipChanged(inPip: Boolean) {
            current?.notifyListeners("pipChange", JSObject().put("pip", inPip))
        }

        /** MAJH as a small window over the game (Android picture-in-picture), showing the room's compact view */
        @JvmStatic fun floatOver(activity: Activity): Boolean {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
            return try {
                activity.enterPictureInPictureMode(PictureInPictureParams.Builder().setAspectRatio(Rational(9, 16)).build())
            } catch (_: Throwable) {
                false
            }
        }
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var room: Room? = null
    private var pendingUrl: String? = null
    private var pendingToken: String? = null
    private var pendingHeartbeat: String? = null
    private var heartbeat: Job? = null

    /*
      What went wrong in the page, for the person and for us: a page that failed to load, an HTTP error on a whole
      page, or the web view's renderer stopping (crash or the system reclaiming memory). The last one is kept on the
      device and the website shows it once (lastProblem). When the renderer stops, the app restarts its screen instead
      of leaving Android's blank "This page couldn't load".
    */
    override fun load() {
        current = this
        bridge.setWebViewClient(object : BridgeWebViewClient(bridge) {
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame) record("load_error", request.url.toString(), error.errorCode, error.description?.toString())
                super.onReceivedError(view, request, error)
            }

            override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
                if (request.isForMainFrame) record("http_error", request.url.toString(), response.statusCode, response.reasonPhrase)
                super.onReceivedHttpError(view, request, response)
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                val url = try { view.url } catch (_: Throwable) { null }
                record(
                    "renderer_gone", url, if (detail.didCrash()) 1 else 0,
                    if (detail.didCrash()) "the page's renderer crashed" else "Android stopped the page to free memory",
                )
                super.onRenderProcessGone(view, detail)
                activity.runOnUiThread { activity.recreate() }
                return true
            }
        })
    }

    private fun record(kind: String, url: String?, code: Int, detail: String?) {
        val p = JSObject()
            .put("kind", kind).put("url", url ?: "").put("code", code).put("detail", detail ?: "")
            .put("at", System.currentTimeMillis())
        context.getSharedPreferences("majh_app", Context.MODE_PRIVATE).edit().putString("last_problem", p.toString()).commit()
    }

    @PluginMethod
    fun lastProblem(call: PluginCall) {
        val prefs = context.getSharedPreferences("majh_app", Context.MODE_PRIVATE)
        val raw = prefs.getString("last_problem", null)
        prefs.edit().remove("last_problem").apply()
        val out = JSObject()
        if (raw != null) out.put("problem", JSObject(raw))
        call.resolve(out)
    }

    @PluginMethod
    fun start(call: PluginCall) {
        val url = call.getString("url")
        val token = call.getString("token")
        if (url.isNullOrBlank() || token.isNullOrBlank()) {
            call.reject("A room address and pass are needed.", "bad_request")
            return
        }
        pendingUrl = url
        pendingToken = token
        // a Studio stream: keep it live from here while the Studio page is behind the game
        pendingHeartbeat = call.getString("heartbeatUrl")
        val manager = context.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        startActivityForResult(call, manager.createScreenCaptureIntent(), "onCapturePermission")
    }

    @ActivityCallback
    private fun onCapturePermission(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val data = result.data
        if (result.resultCode != Activity.RESULT_OK || data == null) {
            call.reject("Screen sharing wasn't allowed.", "cancelled")
            return
        }
        val url = pendingUrl ?: return call.reject("Start again.", "bad_request")
        val token = pendingToken ?: return call.reject("Start again.", "bad_request")
        scope.launch {
            try {
                leave()
                // phone screens are wide and full of small text: send 1080p at a steady 30 fps, one quality layer,
                // so every viewer (and the recording) gets the sharp picture rather than a small simulcast layer
                val r = LiveKit.create(
                    context.applicationContext,
                    RoomOptions(
                        screenShareTrackCaptureDefaults = LocalVideoTrackOptions(
                            isScreencast = true,
                            captureParams = VideoCaptureParameter(1920, 1080, 30),
                        ),
                        screenShareTrackPublishDefaults = VideoTrackPublishDefaults(
                            videoEncoding = VideoEncoding(3_500_000, 30),
                            simulcast = false,
                        ),
                    ),
                )
                room = r
                r.connect(url, token)
                r.localParticipant.setScreenShareEnabled(
                    true,
                    ScreenCaptureParams(data, onStop = {
                        scope.launch {
                            leave()
                            emit(false, "stopped")
                        }
                    }),
                )
                sharing = true
                startHeartbeat(pendingHeartbeat, token)
                emit(true, null)
                call.resolve(JSObject().put("sharing", true))
            } catch (e: Exception) {
                leave()
                call.reject(e.message ?: "Couldn't start screen sharing.", "failed", e)
            }
        }
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        scope.launch {
            leave()
            emit(false, "stopped")
            call.resolve(JSObject().put("sharing", false))
        }
    }

    /** float MAJH over other apps now (the app also does this by itself when you leave it while sharing) */
    @PluginMethod
    fun floatNow(call: PluginCall) {
        activity.runOnUiThread { call.resolve(JSObject().put("floating", floatOver(activity))) }
    }

    private fun startHeartbeat(url: String?, token: String) {
        heartbeat?.cancel()
        if (url.isNullOrBlank()) return
        heartbeat = scope.launch(Dispatchers.IO) {
            while (isActive) {
                try {
                    val c = URL(url).openConnection() as HttpURLConnection
                    c.requestMethod = "POST"
                    c.setRequestProperty("Authorization", "Bearer $token")
                    c.connectTimeout = 10_000
                    c.readTimeout = 10_000
                    c.responseCode
                    c.disconnect()
                } catch (_: Throwable) {
                    // no network for a moment: the next beat tries again; the stream ends only after 3 silent minutes
                }
                delay(30_000)
            }
        }
    }

    @PluginMethod
    fun status(call: PluginCall) {
        call.resolve(JSObject().put("sharing", room != null).put("platform", "android"))
    }

    private fun emit(sharing: Boolean, reason: String?) {
        val e = JSObject().put("sharing", sharing)
        if (reason != null) e.put("reason", reason)
        notifyListeners("stateChange", e)
    }

    private fun leave() {
        sharing = false
        heartbeat?.cancel()
        heartbeat = null
        room?.let {
            it.disconnect()
            it.release()
        }
        room = null
    }

    override fun handleOnDestroy() {
        leave()
        scope.cancel()
        super.handleOnDestroy()
    }
}
