package com.fr.isptest

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.wifi.WifiManager
import android.os.Build
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.URL
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.regex.Pattern

class NetworkProbeRunner(private val context: Context) {

    data class FullTestOutput(
        val detectedIspName: String?,
        val wifiSignal: WifiSignalInfo,
        val gatewayStats: ProbeStats,
        val wanStats: ProbeStats,
        val speedStats: SpeedStats,
        val linkResetDetected: Boolean,
        val assessment: DiagnosticAssessment
    )

    suspend fun runFullTest(
        wifiNetwork: Network,
        lang: AppLanguage,
        onProgress: (percent: Int, phaseText: String) -> Unit,
        onLiveDownload: (Double) -> Unit,
        onLiveUpload: (Double) -> Unit
    ): FullTestOutput = withContext(Dispatchers.IO) {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val linkLostFlag = AtomicBoolean(false)

        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onLost(network: Network) {
                if (network == wifiNetwork) {
                    linkLostFlag.set(true)
                }
            }

            override fun onCapabilitiesChanged(
                network: Network,
                networkCapabilities: NetworkCapabilities
            ) {
                if (network == wifiNetwork &&
                    !networkCapabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                ) {
                    linkLostFlag.set(true)
                }
            }
        }

        val request = NetworkRequest.Builder()
            .addTransportType(NetworkCapabilities.TRANSPORT_WIFI)
            .build()
        runCatching { cm.registerNetworkCallback(request, callback) }

        try {
            onProgress(8, "Detecting router gateway & ISP…")
            val wifiSignal = readWifiSignalInfo(cm, wifiNetwork)
            val gatewayIp = detectGatewayIp(cm, wifiNetwork)
            val ispName = detectIspName(wifiNetwork)

            onProgress(20, "Checking Router / LAN health ($gatewayIp)…")
            val gatewayStats = if (gatewayIp != null) {
                probeHost(
                    host = gatewayIp,
                    count = 10,
                    wifiNetwork = wifiNetwork,
                    fallbackPorts = listOf(80, 443, 53)
                )
            } else {
                DiagnosticEngine.buildProbeStats("Gateway", listOf(false), emptyList(), "none")
            }

            onProgress(36, "Measuring WAN packet loss & jitter…")
            val wanStats = probeWanHost(wifiNetwork)

            onProgress(52, "Measuring Download speed…")
            val (dlMbps, dlCv) = measureDownloadSpeedMultiStream(wifiNetwork, onLiveDownload)

            onProgress(78, "Measuring Upload speed…")
            val ulMbps = measureUploadSpeedMultiStream(wifiNetwork, onLiveUpload)

            onProgress(96, "Analyzing ISP-to-router health…")
            val speedStats = SpeedStats(
                downloadMbps = dlMbps,
                uploadMbps = ulMbps,
                downloadCvPercent = dlCv
            )
            val resetOccurred = linkLostFlag.get()
            val assessment = DiagnosticEngine.evaluate(
                gateway = gatewayStats,
                wan = wanStats,
                speed = speedStats,
                linkResetDetected = resetOccurred,
                wifiSignal = wifiSignal,
                lang = lang
            )

            onProgress(100, "Diagnostic complete")
            FullTestOutput(
                detectedIspName = ispName,
                wifiSignal = wifiSignal,
                gatewayStats = gatewayStats,
                wanStats = wanStats,
                speedStats = speedStats,
                linkResetDetected = resetOccurred,
                assessment = assessment
            )
        } finally {
            runCatching { cm.unregisterNetworkCallback(callback) }
        }
    }

    private fun readWifiSignalInfo(cm: ConnectivityManager, wifiNetwork: Network): WifiSignalInfo {
        var rssi: Int? = null
        var linkSpeed: Int? = null

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val sig = cm.getNetworkCapabilities(wifiNetwork)?.signalStrength
            if (sig != null && sig in -110..-10) {
                rssi = sig
            }
        }

        @Suppress("DEPRECATION")
        val wifiMgr = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        @Suppress("DEPRECATION")
        val info = wifiMgr?.connectionInfo
        if (info != null) {
            @Suppress("DEPRECATION")
            val legacyRssi = info.rssi
            if (rssi == null && legacyRssi in -110..-10) {
                rssi = legacyRssi
            }
            @Suppress("DEPRECATION")
            val speed = info.linkSpeed
            if (speed > 0) {
                linkSpeed = speed
            }
        }

        return WifiSignalInfo(rssiDbm = rssi, linkSpeedMbps = linkSpeed)
    }

    private fun detectGatewayIp(cm: ConnectivityManager, wifiNetwork: Network): String? {
        val lp = cm.getLinkProperties(wifiNetwork)
        if (lp != null) {
            for (route in lp.routes) {
                val gw = route.gateway
                if (gw is Inet4Address && !gw.isAnyLocalAddress &&
                    (route.isDefaultRoute || route.destination.prefixLength == 0)
                ) {
                    return gw.hostAddress
                }
            }
        }

        @Suppress("DEPRECATION")
        val wifiMgr = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        @Suppress("DEPRECATION")
        val gwInt = wifiMgr?.dhcpInfo?.gateway ?: 0
        if (gwInt != 0) {
            return String.format(
                java.util.Locale.US,
                "%d.%d.%d.%d",
                gwInt and 0xff,
                (gwInt shr 8) and 0xff,
                (gwInt shr 16) and 0xff,
                (gwInt shr 24) and 0xff
            )
        }
        return null
    }

    private fun detectIspName(wifiNetwork: Network): String? {
        runCatching {
            val json = httpGetString(wifiNetwork, "https://ipwho.is/", 3500)
            if (json != null) {
                val obj = JSONObject(json)
                if (obj.optBoolean("success", true)) {
                    val conn = obj.optJSONObject("connection")
                    val isp = conn?.optString("isp")?.trim().orEmpty()
                    val org = conn?.optString("org")?.trim().orEmpty()
                    if (isp.isNotEmpty()) return isp
                    if (org.isNotEmpty()) return org
                }
            }
        }

        runCatching {
            val json = httpGetString(wifiNetwork, "https://ipinfo.io/json", 3500)
            if (json != null) {
                val org = JSONObject(json).optString("org").trim()
                if (org.isNotEmpty()) {
                    return org.replace(Regex("^AS\\d+\\s+"), "").trim()
                }
            }
        }

        runCatching {
            val json = httpGetString(
                wifiNetwork,
                "http://ip-api.com/json/?fields=status,isp,org",
                3500
            )
            if (json != null) {
                val obj = JSONObject(json)
                if (obj.optString("status") == "success") {
                    val isp = obj.optString("isp").trim()
                    if (isp.isNotEmpty()) return isp
                }
            }
        }
        return null
    }

    private fun httpGetString(network: Network, urlString: String, timeoutMs: Int): String? {
        val conn = network.openConnection(URL(urlString)) as HttpURLConnection
        conn.connectTimeout = timeoutMs
        conn.readTimeout = timeoutMs
        conn.requestMethod = "GET"
        conn.setRequestProperty("User-Agent", BROWSER_USER_AGENT)
        return try {
            if (conn.responseCode in 200..299) {
                conn.inputStream.bufferedReader().use { it.readText() }
            } else null
        } finally {
            conn.disconnect()
        }
    }

    private suspend fun probeWanHost(wifiNetwork: Network): ProbeStats {
        val targets = listOf("1.1.1.1", "8.8.8.8")
        var best: ProbeStats? = null
        for (host in targets) {
            val stats = probeHost(
                host = host,
                count = 15,
                wifiNetwork = wifiNetwork,
                fallbackPorts = listOf(443, 53)
            )
            if (best == null || stats.received > best.received) {
                best = stats
            }
            if (stats.received > 0) return stats
        }
        return best ?: DiagnosticEngine.buildProbeStats("1.1.1.1", List(15) { false }, emptyList(), "none")
    }

    private suspend fun probeHost(
        host: String,
        count: Int,
        wifiNetwork: Network,
        fallbackPorts: List<Int>
    ): ProbeStats {
        val icmpStats = runIcmpPing(host, count)
        if (icmpStats != null && icmpStats.received > 0) {
            return icmpStats
        }
        return runTcpConnectProbes(host, count, wifiNetwork, fallbackPorts)
    }

    private fun runIcmpPing(host: String, count: Int): ProbeStats? {
        return runCatching {
            val pb = ProcessBuilder(
                "/system/bin/ping",
                "-c", count.toString(),
                "-W", "1",
                "-i", "0.15",
                host
            )
            pb.redirectErrorStream(true)
            val proc = pb.start()
            val output = BufferedReader(InputStreamReader(proc.inputStream)).use { it.readText() }
            proc.waitFor()

            val linePattern = Pattern.compile("icmp_seq=(\\d+).*?time=([0-9.]+)\\s*ms")
            val seqRtts = mutableMapOf<Int, Double>()
            val matcher = linePattern.matcher(output)
            while (matcher.find()) {
                val seq = matcher.group(1)?.toIntOrNull()
                val rtt = matcher.group(2)?.toDoubleOrNull()
                if (seq != null && rtt != null) {
                    seqRtts[seq] = rtt
                }
            }

            if (seqRtts.isEmpty()) return null

            val maxSeq = maxOf(count, seqRtts.keys.maxOrNull() ?: count)
            val outcomes = ArrayList<Boolean>(maxSeq)
            val rtts = ArrayList<Double>(seqRtts.size)
            for (seq in 1..maxSeq) {
                val rtt = seqRtts[seq]
                if (rtt != null) {
                    outcomes.add(true)
                    rtts.add(rtt)
                } else {
                    outcomes.add(false)
                }
            }

            DiagnosticEngine.buildProbeStats(host, outcomes, rtts, "ICMP")
        }.getOrNull()
    }

    private suspend fun runTcpConnectProbes(
        host: String,
        count: Int,
        wifiNetwork: Network,
        ports: List<Int>
    ): ProbeStats {
        val targetPort = ports.firstOrNull { port ->
            runCatching {
                wifiNetwork.socketFactory.createSocket().use { s ->
                    s.connect(InetSocketAddress(host, port), 900)
                }
                true
            }.getOrDefault(false)
        } ?: ports.first()

        val outcomes = ArrayList<Boolean>(count)
        val rtts = ArrayList<Double>(count)
        for (i in 0 until count) {
            val t0 = System.nanoTime()
            val ok = runCatching {
                wifiNetwork.socketFactory.createSocket().use { s ->
                    s.tcpNoDelay = true
                    s.connect(InetSocketAddress(host, targetPort), 1000)
                }
                true
            }.getOrDefault(false)
            val elapsedMs = (System.nanoTime() - t0) / 1_000_000.0
            outcomes.add(ok)
            if (ok) rtts.add(elapsedMs)
            if (i < count - 1) delay(90L)
        }
        return DiagnosticEngine.buildProbeStats(host, outcomes, rtts, "TCP:$targetPort")
    }

    /**
     * Uses 3 concurrent HTTPS streams with TCP slow-start warm-up discard (800 ms)
     * to saturate and measure the user's real ISP package speed accurately.
     */
    private fun measureDownloadSpeedMultiStream(
        wifiNetwork: Network,
        onLiveMbps: (Double) -> Unit
    ): Pair<Double?, Double?> {
        val endpoints = listOf(
            "https://speed.cloudflare.com/__down?bytes=15000000",
            "https://sin1-sgp.speedtest.network.ovh.net/files/10Mb.dat",
            "https://bom1-ynm1.speedtest.network.ovh.net/files/10Mb.dat",
            "https://nbg1-speed.hetzner.com/100MB.bin"
        )

        for (urlStr in endpoints) {
            val result = runDownloadStreams(wifiNetwork, urlStr, streamCount = 3, onLiveMbps = onLiveMbps)
            if (result != null) return result
        }
        return Pair(null, null)
    }

    private fun runDownloadStreams(
        wifiNetwork: Network,
        urlStr: String,
        streamCount: Int,
        onLiveMbps: (Double) -> Unit
    ): Pair<Double?, Double?>? {
        val warmupNs = 800_000_000L
        val activeWindowNs = 5_200_000_000L
        val totalLimitNs = warmupNs + activeWindowNs

        val startNs = System.nanoTime()
        val measuredBytes = AtomicLong(0L)
        val stopFlag = AtomicBoolean(false)
        val activeConnections = java.util.Collections.synchronizedList(mutableListOf<HttpURLConnection>())

        val pool = Executors.newFixedThreadPool(streamCount)
        try {
            val tasks = (0 until streamCount).map {
                Callable<Boolean> {
                    var anyRead = false
                    while (!stopFlag.get() && (System.nanoTime() - startNs) < totalLimitNs) {
                        val conn = openGetWithRedirects(wifiNetwork, urlStr) ?: break
                        activeConnections.add(conn)
                        try {
                            if (conn.responseCode !in 200..299) break
                            val buf = ByteArray(32 * 1024)
                            val input = conn.inputStream
                            while (!stopFlag.get()) {
                                val read = input.read(buf)
                                if (read <= 0) break
                                anyRead = true
                                val elapsed = System.nanoTime() - startNs
                                if (elapsed >= totalLimitNs) {
                                    stopFlag.set(true)
                                    break
                                }
                                if (elapsed >= warmupNs) {
                                    measuredBytes.addAndGet(read.toLong())
                                }
                            }
                        } catch (_: Throwable) {
                            break
                        } finally {
                            activeConnections.remove(conn)
                            runCatching { conn.disconnect() }
                        }
                        if (!anyRead) break
                    }
                    anyRead
                }
            }

            val futures = tasks.map { pool.submit(it) }

            // Sampler loop on caller thread for live Mbps & bucket CV%
            val bucketMbps = mutableListOf<Double>()
            var lastSampleNs = startNs + warmupNs
            var lastSampleBytes = 0L

            while (!stopFlag.get()) {
                val now = System.nanoTime()
                val elapsed = now - startNs
                if (elapsed >= totalLimitNs || futures.all { it.isDone }) {
                    stopFlag.set(true)
                    break
                }
                if (elapsed > warmupNs + 400_000_000L && (now - lastSampleNs) >= 500_000_000L) {
                    val totalNow = measuredBytes.get()
                    val dtBucketSec = (now - lastSampleNs) / 1_000_000_000.0
                    val deltaBytes = totalNow - lastSampleBytes
                    if (dtBucketSec > 0.1 && deltaBytes > 0) {
                        bucketMbps.add((deltaBytes * 8.0) / (dtBucketSec * 1_000_000.0))
                    }
                    val activeSec = (now - (startNs + warmupNs)) / 1_000_000_000.0
                    if (activeSec > 0.15 && totalNow > 0) {
                        onLiveMbps((totalNow * 8.0) / (activeSec * 1_000_000.0))
                    }
                    lastSampleNs = now
                    lastSampleBytes = totalNow
                }
                Thread.sleep(100L)
            }

            stopFlag.set(true)
            synchronized(activeConnections) {
                activeConnections.forEach { runCatching { it.disconnect() } }
            }
            val anySuccess = futures.any { runCatching { it.get() }.getOrDefault(false) }
            if (!anySuccess) return null

            val totalBytes = measuredBytes.get()
            val endNs = System.nanoTime()
            val activeDurationSec = ((minOf(endNs, startNs + totalLimitNs)) - (startNs + warmupNs)) / 1_000_000_000.0
            if (totalBytes < 16_384L || activeDurationSec <= 0.1) return null

            val finalMbps = (totalBytes * 8.0) / (activeDurationSec * 1_000_000.0)
            onLiveMbps(finalMbps)
            return Pair(finalMbps, DiagnosticEngine.computeCvPercent(bucketMbps))
        } finally {
            pool.shutdownNow()
        }
    }

    private fun openGetWithRedirects(wifiNetwork: Network, initialUrl: String): HttpURLConnection? {
        var currentUrl = initialUrl
        for (hop in 0..3) {
            val conn = wifiNetwork.openConnection(URL(currentUrl)) as HttpURLConnection
            conn.instanceFollowRedirects = false
            conn.connectTimeout = 5000
            conn.readTimeout = 6000
            conn.useCaches = false
            conn.requestMethod = "GET"
            conn.setRequestProperty("User-Agent", BROWSER_USER_AGENT)
            conn.setRequestProperty("Accept", "*/*")
            if (currentUrl.contains("cloudflare.com")) {
                conn.setRequestProperty("Referer", "https://speed.cloudflare.com/")
                conn.setRequestProperty("Origin", "https://speed.cloudflare.com")
            }

            val code = conn.responseCode
            if (code in 300..399) {
                val location = conn.getHeaderField("Location")
                conn.disconnect()
                if (location.isNullOrBlank()) return null
                currentUrl = URL(URL(currentUrl), location).toString()
                continue
            }
            return conn
        }
        return null
    }

    /**
     * Uses 2 concurrent chunked upload streams to saturate upload bandwidth,
     * with fixed-length fallback if chunked is rejected.
     */
    private fun measureUploadSpeedMultiStream(
        wifiNetwork: Network,
        onLiveMbps: (Double) -> Unit
    ): Double? {
        val multi = runCatching {
            streamUploadMultiChunked(
                wifiNetwork = wifiNetwork,
                urlStr = "https://speed.cloudflare.com/__up",
                streamCount = 2,
                onLiveMbps = onLiveMbps
            )
        }.getOrNull()
        if (multi != null) return multi

        val fallbackUrls = listOf(
            "https://speed.cloudflare.com/__up",
            "https://httpbin.org/post"
        )
        for (urlStr in fallbackUrls) {
            val fixedMbps = runCatching {
                streamUploadFixed(wifiNetwork, urlStr, 2 * 1024 * 1024, onLiveMbps)
            }.getOrNull()
            if (fixedMbps != null) return fixedMbps
        }
        return null
    }

    private fun streamUploadMultiChunked(
        wifiNetwork: Network,
        urlStr: String,
        streamCount: Int,
        onLiveMbps: (Double) -> Unit
    ): Double? {
        val warmupNs = 600_000_000L
        val activeWindowNs = 4_200_000_000L
        val totalLimitNs = warmupNs + activeWindowNs

        val startNs = System.nanoTime()
        val measuredBytes = AtomicLong(0L)
        val stopFlag = AtomicBoolean(false)
        val payload = ByteArray(32 * 1024) { (it and 0xFF).toByte() }
        val pool = Executors.newFixedThreadPool(streamCount)

        try {
            val tasks = (0 until streamCount).map {
                Callable<Boolean> {
                    val conn = wifiNetwork.openConnection(URL(urlStr)) as HttpURLConnection
                    conn.connectTimeout = 5000
                    conn.readTimeout = 6000
                    conn.doOutput = true
                    conn.requestMethod = "POST"
                    conn.setChunkedStreamingMode(32 * 1024)
                    conn.setRequestProperty("Content-Type", "application/octet-stream")
                    conn.setRequestProperty("User-Agent", BROWSER_USER_AGENT)
                    if (urlStr.contains("cloudflare.com")) {
                        conn.setRequestProperty("Referer", "https://speed.cloudflare.com/")
                        conn.setRequestProperty("Origin", "https://speed.cloudflare.com")
                    }
                    try {
                        conn.outputStream.use { out ->
                            while (!stopFlag.get()) {
                                out.write(payload)
                                val elapsed = System.nanoTime() - startNs
                                if (elapsed >= totalLimitNs) {
                                    stopFlag.set(true)
                                    break
                                }
                                if (elapsed >= warmupNs) {
                                    measuredBytes.addAndGet(payload.size.toLong())
                                }
                            }
                            out.flush()
                        }
                        conn.responseCode in 200..299
                    } catch (_: Throwable) {
                        false
                    } finally {
                        conn.disconnect()
                    }
                }
            }

            val futures = tasks.map { pool.submit(it) }
            while (!stopFlag.get()) {
                val now = System.nanoTime()
                val elapsed = now - startNs
                if (elapsed >= totalLimitNs || futures.all { it.isDone }) {
                    stopFlag.set(true)
                    break
                }
                if (elapsed > warmupNs + 300_000_000L) {
                    val totalNow = measuredBytes.get()
                    val activeSec = (now - (startNs + warmupNs)) / 1_000_000_000.0
                    if (activeSec > 0.15 && totalNow > 0) {
                        onLiveMbps((totalNow * 8.0) / (activeSec * 1_000_000.0))
                    }
                }
                Thread.sleep(150L)
            }

            stopFlag.set(true)
            val anySuccess = futures.any { runCatching { it.get() }.getOrDefault(false) }
            if (!anySuccess) return null

            val totalBytes = measuredBytes.get()
            val endNs = System.nanoTime()
            val activeDurationSec = ((minOf(endNs, startNs + totalLimitNs)) - (startNs + warmupNs)) / 1_000_000_000.0
            if (totalBytes < 32 * 1024L || activeDurationSec <= 0.1) return null

            val finalMbps = (totalBytes * 8.0) / (activeDurationSec * 1_000_000.0)
            onLiveMbps(finalMbps)
            return finalMbps
        } finally {
            pool.shutdownNow()
        }
    }

    private fun streamUploadFixed(
        wifiNetwork: Network,
        urlStr: String,
        totalBytes: Int,
        onLiveMbps: (Double) -> Unit
    ): Double? {
        val conn = wifiNetwork.openConnection(URL(urlStr)) as HttpURLConnection
        conn.connectTimeout = 5000
        conn.readTimeout = 8000
        conn.doOutput = true
        conn.requestMethod = "POST"
        conn.setFixedLengthStreamingMode(totalBytes)
        conn.setRequestProperty("Content-Type", "application/octet-stream")
        conn.setRequestProperty("User-Agent", BROWSER_USER_AGENT)
        if (urlStr.contains("cloudflare.com")) {
            conn.setRequestProperty("Referer", "https://speed.cloudflare.com/")
            conn.setRequestProperty("Origin", "https://speed.cloudflare.com")
        }

        val chunk = ByteArray(32 * 1024) { (it and 0xFF).toByte() }
        return try {
            val startNs = System.nanoTime()
            var written = 0
            conn.outputStream.use { out ->
                while (written < totalBytes) {
                    val toWrite = minOf(chunk.size, totalBytes - written)
                    out.write(chunk, 0, toWrite)
                    written += toWrite
                }
                out.flush()
            }
            val code = conn.responseCode
            if (code !in 200..299) return null
            val totalSec = (System.nanoTime() - startNs) / 1_000_000_000.0
            if (totalSec <= 0.05) return null
            val mbps = (written * 8.0) / (totalSec * 1_000_000.0)
            onLiveMbps(mbps)
            mbps
        } finally {
            conn.disconnect()
        }
    }

    companion object {
        private const val BROWSER_USER_AGENT =
            "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36"
    }
}
