package com.majhevents.app;

import com.getcapacitor.BridgeActivity;
import com.majhevents.screenbroadcast.ScreenBroadcastPlugin;

public class MainActivity extends BridgeActivity {
    /*
      Leaving MAJH (Home, or switching to the game) while the screen is being shared floats MAJH over the game as a
      small window (picture-in-picture): the room's chat and who's watching stay in view, and the share keeps running.
    */
    @Override
    public void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (ScreenBroadcastPlugin.getSharing()) ScreenBroadcastPlugin.floatOver(this);
    }
}
