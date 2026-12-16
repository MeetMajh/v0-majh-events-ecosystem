package com.majhevents.screenbroadcast

import android.app.Activity
import android.content.Context
import android.media.projection.MediaProjectionManager
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import io.livekit.android.LiveKit
import io.livekit.android.room.Room
import io.livekit.android.room.track.screencapture.ScreenCaptureParams
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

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
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var room: Room? = null
    private var pendingUrl: String? = null
    private var pendingToken: String? = null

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
                val r = LiveKit.create(context.applicationContext)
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
