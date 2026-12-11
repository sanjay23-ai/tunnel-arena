package com.tunnelarena.app;

import android.Manifest;
import android.os.Build;
import androidx.annotation.NonNull;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.nearby.Nearby;
import com.google.android.gms.nearby.connection.AdvertisingOptions;
import com.google.android.gms.nearby.connection.ConnectionInfo;
import com.google.android.gms.nearby.connection.ConnectionLifecycleCallback;
import com.google.android.gms.nearby.connection.ConnectionResolution;
import com.google.android.gms.nearby.connection.ConnectionsClient;
import com.google.android.gms.nearby.connection.ConnectionsStatusCodes;
import com.google.android.gms.nearby.connection.DiscoveredEndpointInfo;
import com.google.android.gms.nearby.connection.DiscoveryOptions;
import com.google.android.gms.nearby.connection.EndpointDiscoveryCallback;
import com.google.android.gms.nearby.connection.Payload;
import com.google.android.gms.nearby.connection.PayloadCallback;
import com.google.android.gms.nearby.connection.PayloadTransferUpdate;
import com.google.android.gms.nearby.connection.Strategy;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Bluetooth / Wi-Fi Direct mesh for the train, using Google Nearby Connections.
 * Works with no internet and no hotspot. Every phone advertises and discovers at
 * the same time (P2P_CLUSTER), so anyone can connect to anyone around them.
 *
 * JS events: found {id,name} · lost {id} · connected {id,name} · disconnected {id}
 *            failed {id,reason} · message {id,data} · state {running,error?}
 */
@CapacitorPlugin(
    name = "Nearby",
    permissions = {
        @Permission(alias = "bt", strings = {
            Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_ADVERTISE, Manifest.permission.BLUETOOTH_CONNECT }),
        @Permission(alias = "wifi", strings = { Manifest.permission.NEARBY_WIFI_DEVICES }),
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
    }
)
public class NearbyPlugin extends Plugin {
    private static final String SERVICE_ID = "com.tunnelarena.mesh";
    private static final Strategy STRATEGY = Strategy.P2P_CLUSTER;

    private ConnectionsClient client;
    private String myName = "";
    private boolean running = false;
    private final Map<String, String> names = new HashMap<>();   // endpoint id → advertised name

    @Override
    public void load() {
        client = Nearby.getConnectionsClient(getContext());
    }

    // Which permission groups this Android version needs for Nearby Connections.
    private String[] neededAliases() {
        if (Build.VERSION.SDK_INT >= 33) return new String[] { "bt", "wifi" };
        if (Build.VERSION.SDK_INT >= 31) return new String[] { "bt", "location" };
        return new String[] { "location" };
    }

    private boolean allGranted() {
        for (String a : neededAliases()) if (getPermissionState(a) != PermissionState.GRANTED) return false;
        return true;
    }

    @PluginMethod
    public void start(PluginCall call) {
        myName = call.getString("name", "Player");
        if (allGranted()) begin(call);
        else requestPermissionForAliases(neededAliases(), call, "permsDone");
    }

    @PermissionCallback
    private void permsDone(PluginCall call) {
        if (allGranted()) begin(call);
        else call.reject("Nearby devices permission is needed to find people around you.", "PERMISSION");
    }

    private void begin(PluginCall call) {
        client.stopAdvertising();
        client.stopDiscovery();
        AdvertisingOptions adv = new AdvertisingOptions.Builder().setStrategy(STRATEGY).build();
        DiscoveryOptions disc = new DiscoveryOptions.Builder().setStrategy(STRATEGY).build();
        client.startAdvertising(myName, SERVICE_ID, lifecycle, adv)
            .addOnSuccessListener(a -> client.startDiscovery(SERVICE_ID, discovery, disc)
                .addOnSuccessListener(b -> {
                    running = true;
                    emitState(null);
                    JSObject r = new JSObject(); r.put("running", true); call.resolve(r);
                })
                .addOnFailureListener(e -> { emitState(reason(e)); call.reject(reason(e), "DISCOVERY"); }))
            .addOnFailureListener(e -> { emitState(reason(e)); call.reject(reason(e), "ADVERTISING"); });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        client.stopAdvertising();
        client.stopDiscovery();
        client.stopAllEndpoints();
        names.clear();
        running = false;
        emitState(null);
        call.resolve();
    }

    @PluginMethod
    public void connect(PluginCall call) {
        String id = call.getString("id");
        if (id == null) { call.reject("id missing"); return; }
        client.requestConnection(myName, id, lifecycle)
            .addOnSuccessListener(v -> call.resolve())
            .addOnFailureListener(e -> {
                // Both phones asked at once: the other request wins, that's fine.
                if (code(e) == ConnectionsStatusCodes.STATUS_ALREADY_CONNECTED_TO_ENDPOINT) call.resolve();
                else call.reject(reason(e));
            });
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        String id = call.getString("id");
        if (id != null) client.disconnectFromEndpoint(id);
        call.resolve();
    }

    /** send({ ids: [...], data: "text" }) — reliable, in order, per endpoint. */
    @PluginMethod
    public void send(PluginCall call) {
        String data = call.getString("data", "");
        JSArray arr = call.getArray("ids");
        List<String> ids = new ArrayList<>();
        try { if (arr != null) ids = arr.toList(); } catch (Exception ignored) {}
        if (ids.isEmpty()) { call.resolve(); return; }
        client.sendPayload(ids, Payload.fromBytes(data.getBytes(StandardCharsets.UTF_8)))
            .addOnSuccessListener(v -> call.resolve())
            .addOnFailureListener(e -> call.reject(reason(e)));
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("running", running);
        r.put("permission", allGranted());
        call.resolve(r);
    }

    // ---------------------------------------------------------------- callbacks
    private final EndpointDiscoveryCallback discovery = new EndpointDiscoveryCallback() {
        @Override
        public void onEndpointFound(@NonNull String id, @NonNull DiscoveredEndpointInfo info) {
            JSObject o = new JSObject(); o.put("id", id); o.put("name", info.getEndpointName());
            notifyListeners("found", o);
        }
        @Override
        public void onEndpointLost(@NonNull String id) {
            JSObject o = new JSObject(); o.put("id", id);
            notifyListeners("lost", o);
        }
    };

    private final ConnectionLifecycleCallback lifecycle = new ConnectionLifecycleCallback() {
        @Override
        public void onConnectionInitiated(@NonNull String id, @NonNull ConnectionInfo info) {
            // Everyone in the app is welcome on the mesh; game joins are approved in the app.
            names.put(id, info.getEndpointName());
            client.acceptConnection(id, payloads);
        }
        @Override
        public void onConnectionResult(@NonNull String id, @NonNull ConnectionResolution result) {
            JSObject o = new JSObject(); o.put("id", id);
            if (result.getStatus().isSuccess()) {
                o.put("name", names.containsKey(id) ? names.get(id) : "");
                notifyListeners("connected", o);
            } else {
                o.put("reason", result.getStatus().getStatusMessage() + " (" + result.getStatus().getStatusCode() + ")");
                notifyListeners("failed", o);
            }
        }
        @Override
        public void onDisconnected(@NonNull String id) {
            names.remove(id);
            JSObject o = new JSObject(); o.put("id", id);
            notifyListeners("disconnected", o);
        }
    };

    private final PayloadCallback payloads = new PayloadCallback() {
        @Override
        public void onPayloadReceived(@NonNull String id, @NonNull Payload payload) {
            if (payload.getType() != Payload.Type.BYTES || payload.asBytes() == null) return;
            JSObject o = new JSObject();
            o.put("id", id);
            o.put("data", new String(payload.asBytes(), StandardCharsets.UTF_8));
            notifyListeners("message", o);
        }
        @Override
        public void onPayloadTransferUpdate(@NonNull String id, @NonNull PayloadTransferUpdate update) { }
    };

    // ---------------------------------------------------------------- helpers
    private void emitState(String error) {
        JSObject o = new JSObject();
        o.put("running", running);
        if (error != null) o.put("error", error);
        notifyListeners("state", o);
    }

    private static int code(Exception e) {
        return e instanceof ApiException ? ((ApiException) e).getStatusCode() : -1;
    }

    private static String reason(Exception e) {
        int c = code(e);
        if (c == ConnectionsStatusCodes.STATUS_BLUETOOTH_ERROR) return "BLUETOOTH_OFF";
        if (c == ConnectionsStatusCodes.STATUS_ALREADY_ADVERTISING || c == ConnectionsStatusCodes.STATUS_ALREADY_DISCOVERING) return "ALREADY_RUNNING";
        String m = e.getMessage();
        return m == null ? ("ERROR_" + c) : m;
    }
}
