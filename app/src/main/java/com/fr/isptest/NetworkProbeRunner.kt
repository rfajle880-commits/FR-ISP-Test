package com.fr.isptest

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.wifi.WifiManager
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
import java.util.concurrent.atomic.AtomicBoolean
import java.util.regex.Pattern

class NetworkProbeRunner(private val context: Context) {

    data class FullTestOutput(
        val detectedIspName: String?,
        val gatewayStats: ProbeStats,
        val wanStats: ProbeStats,
        val speedStats: SpeedStats,
        val linkResetDetected: Boolean,
        val assessment: DiagnosticAssessment
    )

    suspend fun runFullTest(
        wifiNetwork: Network,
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

            onProgress(38, "Measuring WAN packet loss & jitter…")
            val wanStats = probeWanHost(wifiNetwork)

            onProgress(55, "Measuring Download speed…")
            val (dlMbps, dlCv) = measureDownloadSpeed(wifiNetwork, onLiveDownload)

            onProgress(80, "Measuring Upload speed…")
            val ulMbps = measureUploadSpeed(wifiNetwork, onLiveUpload)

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
                linkResetDetected = resetOccurred
            )

            onProgress(100, "Diagnostic complete")
            FullTestOutput(
                detectedIspName = ispName,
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
        // 1. ipwho.is (HTTPS)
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

        // 2. ipinfo.io (HTTPS)
        runCatching {
            val json = httpGetString(wifiNetwork, "https://ipinfo.io/json", 3500)
            if (json != null) {
                val org = JSONObject(json).optString("org").trim()
                if (org.isNotEmpty()) {
                    return org.replace(Regex("^AS\\d+\\s+"), "").trim()
                }
            }
        }

        // 3. ip-api.com (HTTP fallback)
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
        conn.setRequestProperty("User-Agent", "FR-ISP-Test/1.0")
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
        // Attempt native /system/bin/ping first (measures true ICMP RTT & packet loss)
        val icmpStats = runIcmpPing(host, count)
        if (icmpStats != null && icmpStats.received > 0) {
            return icmpStats
        }

        // Fallback to paced TCP connect probes bound explicitly to Wi-Fi network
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
        // Find an open TCP port first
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

    private fun measureDownloadSpeed(
        wifiNetwork: Network,
        onLiveMbps: (Double) -> Unit
    ): Pair<Double?, Double?> {
        val endpoints = listOf(
            "https://speed.cloudflare.com/__down?bytes=25000000",
            "https://sin1-sgp.speedtest.network.ovh.net/files/10Mb.dat",
            "https://bom1-ynm1.speedtest.network.ovh.net/files/10Mb.dat",
            "https://nbg1-speed.hetzner.com/100MB.bin"
        )
        for (urlStr in endpoints) {
            val res = runCatching {
                val conn = openGetWithRedirects(wifiNetwork, urlStr) ?: return@runCatching null
                try {
                    if (conn.responseCode !in 200..299) return@runCatching null
                    val buf = ByteArray(32 * 1024)
                    val input = conn.inputStream
                    val startNs = System.nanoTime()
                    val warmupNs = 300_000_000L
                    val maxDurationNs = 5_200_000_000L

                    var measuredStartNs = 0L
                    var measuredBytes = 0L
                    var bucketStartNs = 0L
                    var bucketBytes = 0L
                    val bucketsMbps = mutableListOf<Double>()

                    while (true) {
                        val read = input.read(buf)
                        if (read <= 0) break
                        val now = System.nanoTime()
                        val sinceStart = now - startNs
                        if (sinceStart < warmupNs) continue

                        if (measuredStartNs == 0L) {
                            measuredStartNs = now
                            bucketStartNs = now
                        }
                        measuredBytes += read
                        bucketBytes += read

                        val bucketElapsedNs = now - bucketStartNs
                        if (bucketElapsedNs >= 500_000_000L) {
                            val mbpsBucket = (bucketBytes * 8.0) / (bucketElapsedNs / 1_000_000_000.0 * 1_000_000.0)
                            bucketsMbps.add(mbpsBucket)
                            val totalElapsedSec = (now - measuredStartNs) / 1_000_000_000.0
                            if (totalElapsedSec > 0.1) {
                                onLiveMbps((measuredBytes * 8.0) / (totalElapsedSec * 1_000_000.0))
                            }
                            bucketStartNs = now
                            bucketBytes = 0L
                        }

                        if (sinceStart >= maxDurationNs) break
                    }

                    if (measuredStartNs == 0L || measuredBytes < 16_384L) return@runCatching null
                    val totalSec = (System.nanoTime() - measuredStartNs) / 1_000_000_000.0
                    if (totalSec <= 0.05) return@runCatching null
                    val finalMbps = (measuredBytes * 8.0) / (totalSec * 1_000_000.0)
                    onLiveMbps(finalMbps)
                    Pair(finalMbps, DiagnosticEngine.computeCvPercent(bucketsMbps))
                } finally {
                    conn.disconnect()
                }
            }.getOrNull()

            if (res != null) return res
        }
        return Pair(null, null)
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

    companion object {
        private const val BROWSER_USER_AGENT =
            "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36"
    }

    private fun measureUploadSpeed(
        wifiNetwork: Network,
        onLiveMbps: (Double) -> Unit
    ): Double? {
        val chunkedMbps = runCatching {
            streamUploadChunked(wifiNetwork, "https://speed.cloudflare.com/__up", onLiveMbps)
        }.getOrNull()
        if (chunkedMbps != null) return chunkedMbps

        // Fallback fixed-length upload (2 MB)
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

    private fun streamUploadChunked(
        wifiNetwork: Network,
        urlStr: String,
        onLiveMbps: (Double) -> Unit
    ): Double? {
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

        val payload = ByteArray(32 * 1024) { (it and 0xFF).toByte() }
        return try {
            val startNs = System.nanoTime()
            val warmupNs = 350_000_000L
            val maxDurationNs = 4_500_000_000L
            var measuredStartNs = 0L
            var measuredBytes = 0L
            var lastUiNs = startNs

            conn.outputStream.use { out ->
                while (true) {
                    out.write(payload)
                    val now = System.nanoTime()
                    val elapsed = now - startNs
                    if (elapsed >= warmupNs) {
                        if (measuredStartNs == 0L) {
                            measuredStartNs = now
                        } else {
                            measuredBytes += payload.size
                        }
                        if (now - lastUiNs >= 400_000_000L && measuredStartNs > 0L) {
                            val sec = (now - measuredStartNs) / 1_000_000_000.0
                            if (sec > 0.1) {
                                onLiveMbps((measuredBytes * 8.0) / (sec * 1_000_000.0))
                            }
                            lastUiNs = now
                        }
                    }
                    if (elapsed >= maxDurationNs) break
                }
                out.flush()
            }

            val code = conn.responseCode
            if (code !in 200..299) return null
            if (measuredStartNs == 0L || measuredBytes < 32 * 1024L) return null
            val totalSec = (System.nanoTime() - measuredStartNs) / 1_000_000_000.0
            if (totalSec <= 0.05) return null
            val finalMbps = (measuredBytes * 8.0) / (totalSec * 1_000_000.0)
            onLiveMbps(finalMbps)
            finalMbps
        } finally {
            conn.disconnect()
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
}
