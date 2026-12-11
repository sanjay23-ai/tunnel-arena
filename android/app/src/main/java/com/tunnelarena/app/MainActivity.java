package com.tunnelarena.app;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(NearbyPlugin.class);   // Bluetooth / Wi-Fi Direct mesh (see NearbyPlugin.java)
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
