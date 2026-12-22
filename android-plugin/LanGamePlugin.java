package com.iamxaos.minigames;

import android.content.Context;
import android.net.wifi.WifiManager;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/* LAN-режим без интернета: хост открывает TCP-сервер на 42800 и отвечает на
   UDP-поиск "MGLAN?" на 42801; гость сканирует сеть или подключается по IP.
   Протокол поверх TCP — строки JSON (по одной на сообщение), см. mgs-lan.js.
   JS забирает входящие события через poll(), чтобы не зависеть от событий моста. */
@CapacitorPlugin(name = "LanGame")
public class LanGamePlugin extends Plugin {
    private static final int DEFAULT_PORT = 42800;
    private static final int DISCOVERY_PORT = 42801;
    private static final String DISCOVERY_REQ = "MGLAN?";
    private static final String DISCOVERY_PREFIX = "MGLAN:";
    private static final int MAX_LINE = 256 * 1024;
    private static final int MAX_EVENTS = 1000;

    private final Object lock = new Object();
    private final Object writeLock = new Object();
    private final ArrayDeque<JSObject> events = new ArrayDeque<JSObject>();

    private volatile ServerSocket serverSocket;
    private volatile DatagramSocket discoverySocket;
    private volatile Socket peer;
    private volatile boolean serverRunning = false;
    private volatile boolean discoveryRunning = false;
    private volatile int generation = 0;

    /* ---------- методы для JS ---------- */

    @PluginMethod
    public void startServer(PluginCall call) {
        String name = call.getString("name", "Игрок");
        int wantPort = call.getInt("port", DEFAULT_PORT);
        shutdown();
        int myGen = generation;
        try {
            ServerSocket ss = null;
            int port = wantPort;
            for (int i = 0; i < 12 && ss == null; i++, port++) {
                try {
                    ServerSocket cand = new ServerSocket();
                    cand.setReuseAddress(true);
                    cand.bind(new InetSocketAddress(port), 4);
                    ss = cand;
                } catch (Exception ignored) {
                }
            }
            if (ss == null) {
                call.reject("Не удалось открыть порт " + wantPort);
                return;
            }
            serverSocket = ss;
            serverRunning = true;
            startAcceptThread(ss, myGen);
            startDiscovery(port, name, myGen);
            JSObject ret = new JSObject();
            ret.put("port", port);
            JSArray arr = new JSArray();
            for (String ip : localAddresses()) arr.put(ip);
            ret.put("addrs", arr);
            call.resolve(ret);
        } catch (Exception e) {
            shutdown();
            call.reject("Не удалось запустить сервер: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stopServer(PluginCall call) {
        shutdown();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void connect(final PluginCall call) {
        final String host = call.getString("host", "");
        final int port = call.getInt("port", DEFAULT_PORT);
        if (host == null || host.length() == 0) {
            call.reject("Не указан адрес хоста");
            return;
        }
        final int myGen = generation;
        Thread t = new Thread(new Runnable() {
            public void run() {
                try {
                    Socket s = new Socket();
                    s.connect(new InetSocketAddress(host, port), 6000);
                    s.setTcpNoDelay(true);
                    if (generation != myGen) {
                        try { s.close(); } catch (Exception ignored) {}
                        call.reject("Соединение отменено");
                        return;
                    }
                    peer = s;
                    pushEvent(evt("connected"));
                    startReader(s, myGen);
                    JSObject ret = new JSObject();
                    ret.put("ok", true);
                    call.resolve(ret);
                } catch (Exception e) {
                    String m = e.getMessage();
                    call.reject("Не удалось подключиться" + (m != null && m.length() > 0 ? ": " + m : ""));
                }
            }
        }, "LanGame-connect");
        t.setDaemon(true);
        t.start();
    }

    @PluginMethod
    public void send(PluginCall call) {
        String data = call.getString("data", "");
        if (data == null) data = "";
        String line = data.replace("\n", " ").replace("\r", " ");
        if (line.length() > MAX_LINE) line = line.substring(0, MAX_LINE);
        Socket s = peer;
        if (s == null || s.isClosed() || !s.isConnected()) {
            call.reject("Нет соединения");
            return;
        }
        try {
            byte[] bytes = (line + "\n").getBytes(StandardCharsets.UTF_8);
            synchronized (writeLock) {
                s.getOutputStream().write(bytes);
                s.getOutputStream().flush();
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            try { s.close(); } catch (Exception ignored) {}
            call.reject("Не удалось отправить: " + e.getMessage());
        }
    }

    @PluginMethod
    public void poll(PluginCall call) {
        JSArray arr = new JSArray();
        synchronized (lock) {
            while (!events.isEmpty()) arr.put(events.pollFirst());
        }
        JSObject ret = new JSObject();
        ret.put("events", arr);
        Socket s = peer;
        ret.put("connected", s != null && s.isConnected() && !s.isClosed());
        call.resolve(ret);
    }

    @PluginMethod
    public void close(PluginCall call) {
        shutdown();
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void scan(final PluginCall call) {
        int timeoutMs = call.getInt("timeoutMs", 1800);
        if (timeoutMs < 400) timeoutMs = 400;
        if (timeoutMs > 5000) timeoutMs = 5000;
        final int wait = timeoutMs;
        Thread t = new Thread(new Runnable() {
            public void run() {
                Map<String, JSObject> found = new LinkedHashMap<String, JSObject>();
                DatagramSocket ds = null;
                WifiManager.MulticastLock ml = null;
                try {
                    ml = acquireMulticastLock("mg_lan_scan");
                    ds = new DatagramSocket();
                    ds.setBroadcast(true);
                    ds.setSoTimeout(150);
                    List<InetAddress> targets = new ArrayList<InetAddress>();
                    targets.add(InetAddress.getByName("255.255.255.255"));
                    try {
                        Enumeration<NetworkInterface> nis = NetworkInterface.getNetworkInterfaces();
                        while (nis != null && nis.hasMoreElements()) {
                            NetworkInterface ni = nis.nextElement();
                            if (!ni.isUp() || ni.isLoopback()) continue;
                            for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                                InetAddress b = ia.getBroadcast();
                                if (b != null && !targets.contains(b)) targets.add(b);
                            }
                        }
                    } catch (Exception ignored) {}
                    byte[] req = DISCOVERY_REQ.getBytes(StandardCharsets.UTF_8);
                    byte[] buf = new byte[512];
                    long deadline = System.currentTimeMillis() + wait;
                    while (System.currentTimeMillis() < deadline) {
                        for (InetAddress addr : targets) {
                            try {
                                ds.send(new DatagramPacket(req, req.length, addr, DISCOVERY_PORT));
                            } catch (Exception ignored) {}
                        }
                        long burstEnd = Math.min(deadline, System.currentTimeMillis() + 500);
                        while (System.currentTimeMillis() < burstEnd) {
                            DatagramPacket p = new DatagramPacket(buf, buf.length);
                            try {
                                ds.receive(p);
                                String s = new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8).trim();
                                if (!s.startsWith(DISCOVERY_PREFIX)) continue;
                                String[] parts = s.split(":", 3);
                                if (parts.length < 3) continue;
                                int port;
                                try {
                                    port = Integer.parseInt(parts[2].trim());
                                } catch (Exception e) {
                                    continue;
                                }
                                if (port <= 0 || port > 65535) continue;
                                String host = p.getAddress().getHostAddress();
                                String key = host + ":" + port;
                                if (found.containsKey(key)) continue;
                                JSObject item = new JSObject();
                                item.put("name", parts[1]);
                                item.put("host", host);
                                item.put("port", port);
                                found.put(key, item);
                            } catch (SocketTimeoutException te) {
                                break;
                            } catch (Exception ignored) {}
                        }
                    }
                } catch (Exception ignored) {
                } finally {
                    if (ml != null) {
                        try { ml.release(); } catch (Exception ignored) {}
                    }
                    if (ds != null) {
                        try { ds.close(); } catch (Exception ignored) {}
                    }
                }
                JSArray arr = new JSArray();
                for (JSObject o : found.values()) arr.put(o);
                JSObject ret = new JSObject();
                ret.put("found", arr);
                call.resolve(ret);
            }
        }, "LanGame-scan");
        t.setDaemon(true);
        t.start();
    }

    /* ---------- сервер и приём строк ---------- */

    private void startAcceptThread(final ServerSocket ss, final int myGen) {
        Thread t = new Thread(new Runnable() {
            public void run() {
                while (serverRunning && generation == myGen) {
                    try {
                        Socket s = ss.accept();
                        s.setTcpNoDelay(true);
                        Socket cur = peer;
                        if (cur != null && cur.isConnected() && !cur.isClosed()) {
                            /* В комнате уже есть соперник — третьего не пускаем. */
                            try { s.close(); } catch (Exception ignored) {}
                            continue;
                        }
                        peer = s;
                        pushEvent(evt("connected"));
                        startReader(s, myGen);
                    } catch (Exception e) {
                        if (!serverRunning || generation != myGen || ss.isClosed()) break;
                    }
                }
            }
        }, "LanGame-accept");
        t.setDaemon(true);
        t.start();
    }

    private void startReader(final Socket s, final int myGen) {
        Thread t = new Thread(new Runnable() {
            public void run() {
                try {
                    BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8));
                    while (generation == myGen) {
                        String line = in.readLine();
                        if (line == null) break;
                        if (line.length() == 0 || line.length() > MAX_LINE) continue;
                        pushEvent(evtMsg(line));
                    }
                } catch (Exception ignored) {
                } finally {
                    try { s.close(); } catch (Exception ignored) {}
                    boolean mine = false;
                    synchronized (lock) {
                        if (peer == s) {
                            peer = null;
                            mine = true;
                        }
                    }
                    if (mine && generation == myGen) pushEvent(evt("disconnected"));
                }
            }
        }, "LanGame-read");
        t.setDaemon(true);
        t.start();
    }

    /* ---------- UDP-обнаружение ---------- */

    private void startDiscovery(final int tcpPort, String name, final int myGen) {
        final String safeName = (name == null || name.trim().length() == 0 ? "Игрок" : name)
                .replace(":", " ").replace("\n", " ").replace("\r", " ").trim();
        discoveryRunning = true;
        Thread t = new Thread(new Runnable() {
            public void run() {
                DatagramSocket ds = null;
                WifiManager.MulticastLock ml = null;
                try {
                    ml = acquireMulticastLock("mg_lan_host");
                    ds = new DatagramSocket(null);
                    ds.setReuseAddress(true);
                    ds.setBroadcast(true);
                    ds.bind(new InetSocketAddress(DISCOVERY_PORT));
                    ds.setSoTimeout(800);
                    discoverySocket = ds;
                    byte[] buf = new byte[512];
                    final String reply = DISCOVERY_PREFIX + safeName + ":" + tcpPort;
                    while (discoveryRunning && generation == myGen) {
                        DatagramPacket p = new DatagramPacket(buf, buf.length);
                        try {
                            ds.receive(p);
                        } catch (SocketTimeoutException te) {
                            continue;
                        } catch (Exception e) {
                            if (!discoveryRunning || generation != myGen || ds.isClosed()) break;
                            continue;
                        }
                        try {
                            String req = new String(p.getData(), 0, p.getLength(), StandardCharsets.UTF_8).trim();
                            if (!DISCOVERY_REQ.equals(req)) continue;
                            byte[] out = reply.getBytes(StandardCharsets.UTF_8);
                            ds.send(new DatagramPacket(out, out.length, p.getAddress(), p.getPort()));
                        } catch (Exception ignored) {}
                    }
                } catch (Exception ignored) {
                } finally {
                    if (ml != null) {
                        try { ml.release(); } catch (Exception ignored) {}
                    }
                    if (ds != null) {
                        try { ds.close(); } catch (Exception ignored) {}
                    }
                    if (discoverySocket == ds) discoverySocket = null;
                }
            }
        }, "LanGame-discovery");
        t.setDaemon(true);
        t.start();
    }

    /* ---------- служебное ---------- */

    private WifiManager.MulticastLock acquireMulticastLock(String tag) {
        try {
            Context ctx = getContext();
            if (ctx == null) return null;
            WifiManager wm = (WifiManager) ctx.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm == null) return null;
            WifiManager.MulticastLock ml = wm.createMulticastLock(tag);
            ml.setReferenceCounted(false);
            ml.acquire();
            return ml;
        } catch (Exception e) {
            return null;
        }
    }

    private List<String> localAddresses() {
        List<String> out = new ArrayList<String>();
        try {
            Enumeration<NetworkInterface> nis = NetworkInterface.getNetworkInterfaces();
            while (nis != null && nis.hasMoreElements()) {
                NetworkInterface ni = nis.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                Enumeration<InetAddress> ea = ni.getInetAddresses();
                while (ea.hasMoreElements()) {
                    InetAddress a = ea.nextElement();
                    if (!(a instanceof Inet4Address)) continue;
                    if (a.isLoopbackAddress() || a.isLinkLocalAddress()) continue;
                    String ip = a.getHostAddress();
                    if (ip == null || out.contains(ip)) continue;
                    if (a.isSiteLocalAddress()) out.add(0, ip);
                    else out.add(ip);
                }
            }
        } catch (Exception ignored) {}
        return out;
    }

    private JSObject evt(String type) {
        JSObject o = new JSObject();
        o.put("type", type);
        return o;
    }

    private JSObject evtMsg(String data) {
        JSObject o = new JSObject();
        o.put("type", "message");
        o.put("data", data);
        return o;
    }

    private void pushEvent(JSObject ev) {
        synchronized (lock) {
            if (events.size() >= MAX_EVENTS) events.pollFirst();
            events.addLast(ev);
        }
    }

    private void shutdown() {
        generation++;
        serverRunning = false;
        discoveryRunning = false;
        Socket s = peer;
        peer = null;
        if (s != null) {
            try { s.close(); } catch (Exception ignored) {}
        }
        ServerSocket ss = serverSocket;
        serverSocket = null;
        if (ss != null) {
            try { ss.close(); } catch (Exception ignored) {}
        }
        DatagramSocket ds = discoverySocket;
        discoverySocket = null;
        if (ds != null) {
            try { ds.close(); } catch (Exception ignored) {}
        }
        synchronized (lock) {
            events.clear();
        }
    }

    @Override
    public void handleOnDestroy() {
        try { shutdown(); } catch (Exception ignored) {}
        super.handleOnDestroy();
    }
}
