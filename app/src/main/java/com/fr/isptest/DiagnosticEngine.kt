package com.fr.isptest

import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.sqrt

object DiagnosticEngine {

    fun computeJitter(rtts: List<Double>): Double? {
        if (rtts.size < 2) return null
        var sumDiff = 0.0
        for (i in 1 until rtts.size) {
            sumDiff += abs(rtts[i] - rtts[i - 1])
        }
        return sumDiff / (rtts.size - 1)
    }

    fun computeMaxConsecutiveDrops(outcomes: List<Boolean>): Int {
        var maxStreak = 0
        var current = 0
        for (ok in outcomes) {
            if (!ok) {
                current++
                if (current > maxStreak) maxStreak = current
            } else {
                current = 0
            }
        }
        return maxStreak
    }

    fun computeSpikeCount(rtts: List<Double>): Int {
        if (rtts.size < 3) return 0
        val sorted = rtts.sorted()
        val median = sorted[sorted.size / 2]
        val threshold = maxOf(median * 3.0, median + 80.0)
        return rtts.count { it > threshold }
    }

    fun computeCvPercent(samples: List<Double>): Double? {
        if (samples.size < 3) return null
        val mean = samples.average()
        if (mean <= 0.001) return null
        val variance = samples.sumOf { (it - mean) * (it - mean) } / samples.size
        return (sqrt(variance) / mean) * 100.0
    }

    fun buildProbeStats(
        host: String,
        outcomes: List<Boolean>,
        rtts: List<Double>,
        method: String
    ): ProbeStats {
        val sent = outcomes.size
        val received = outcomes.count { it }
        val lossPct = if (sent > 0) ((sent - received).toDouble() / sent) * 100.0 else 100.0
        return ProbeStats(
            host = host,
            sent = sent,
            received = received,
            lossPercent = lossPct,
            avgRttMs = if (rtts.isNotEmpty()) rtts.average() else null,
            minRttMs = rtts.minOrNull(),
            maxRttMs = rtts.maxOrNull(),
            jitterMs = computeJitter(rtts),
            maxConsecutiveDrops = computeMaxConsecutiveDrops(outcomes),
            spikeCount = computeSpikeCount(rtts),
            method = method
        )
    }

    fun evaluate(
        gateway: ProbeStats,
        wan: ProbeStats,
        speed: SpeedStats,
        linkResetDetected: Boolean
    ): DiagnosticAssessment {
        val routerItem = evaluateRouterHealth(gateway)
        val lossItem = evaluatePacketLossAndJitter(wan, gateway)
        val bwItem = evaluateBandwidthStability(wan, speed)
        val powerItem = evaluatePowerChargerInferred(gateway, wan, linkResetDetected)

        val faultCategory = determineFaultCategory(
            routerItem = routerItem,
            lossItem = lossItem,
            bwItem = bwItem,
            powerItem = powerItem,
            gateway = gateway,
            wan = wan,
            speed = speed,
            linkResetDetected = linkResetDetected
        )

        return DiagnosticAssessment(
            bandwidthStability = bwItem,
            packetLossAndJitter = lossItem,
            routerLanHealth = routerItem,
            powerChargerStability = powerItem,
            faultCategory = faultCategory
        )
    }

    private fun evaluateRouterHealth(gateway: ProbeStats): DiagnosticItem {
        if (gateway.received == 0 || gateway.avgRttMs == null) {
            return DiagnosticItem(
                HealthStatus.ISSUE,
                "Gateway ${gateway.host} unreachable (100% loss)"
            )
        }
        val avg = gateway.avgRttMs
        val jitter = gateway.jitterMs ?: 0.0
        val loss = gateway.lossPercent

        return when {
            loss >= 5.0 || avg >= 40.0 -> DiagnosticItem(
                HealthStatus.ISSUE,
                "Gateway ${gateway.host}: ${fmt1(avg)} ms avg, ${fmt1(loss)}% loss (${gateway.method})"
            )
            loss > 0.0 || avg >= 15.0 || jitter >= 10.0 -> DiagnosticItem(
                HealthStatus.WARNING,
                "Gateway ${gateway.host}: ${fmt1(avg)} ms avg, ${fmt1(jitter)} ms jitter, ${fmt1(loss)}% loss"
            )
            else -> DiagnosticItem(
                HealthStatus.OK,
                "Gateway ${gateway.host}: ${fmt1(avg)} ms avg, 0% loss (${gateway.method})"
            )
        }
    }

    private fun evaluatePacketLossAndJitter(wan: ProbeStats, gateway: ProbeStats): DiagnosticItem {
        if (wan.received == 0) {
            return DiagnosticItem(
                HealthStatus.ISSUE,
                "WAN unreachable (100% packet loss to ${wan.host})"
            )
        }
        val loss = maxOf(wan.lossPercent, gateway.lossPercent)
        val jitter = wan.jitterMs ?: 0.0

        return when {
            loss >= 3.0 || jitter >= 25.0 -> DiagnosticItem(
                HealthStatus.ISSUE,
                "Loss ${fmt1(loss)}%, WAN jitter ${fmt1(jitter)} ms — cable or ONU signal degradation likely"
            )
            loss > 0.0 || jitter >= 10.0 -> DiagnosticItem(
                HealthStatus.WARNING,
                "Loss ${fmt1(loss)}%, WAN jitter ${fmt1(jitter)} ms — minor line/cable fluctuation"
            )
            else -> DiagnosticItem(
                HealthStatus.OK,
                "0% packet loss, WAN jitter ${fmt1(jitter)} ms"
            )
        }
    }

    private fun evaluateBandwidthStability(wan: ProbeStats, speed: SpeedStats): DiagnosticItem {
        if (wan.received == 0 || wan.avgRttMs == null) {
            return DiagnosticItem(
                HealthStatus.ISSUE,
                "No stable WAN route to ISP edge"
            )
        }
        val spread = if (wan.maxRttMs != null && wan.minRttMs != null) {
            wan.maxRttMs - wan.minRttMs
        } else 0.0
        val jitter = wan.jitterMs ?: 0.0
        val cv = speed.downloadCvPercent

        return when {
            wan.lossPercent >= 5.0 || jitter >= 25.0 || wan.spikeCount >= 3 || speed.downloadMbps == null -> DiagnosticItem(
                HealthStatus.ISSUE,
                "Unstable path: WAN ping ${fmt1(wan.avgRttMs)} ms, jitter ${fmt1(jitter)} ms, ${wan.spikeCount} spikes"
            )
            jitter >= 10.0 || spread >= 60.0 || (cv != null && cv >= 40.0) -> DiagnosticItem(
                HealthStatus.WARNING,
                "Moderate variance: WAN ping ${fmt1(wan.avgRttMs)} ms (spread ${fmt1(spread)} ms)"
            )
            else -> DiagnosticItem(
                HealthStatus.OK,
                "Stable path: WAN ping ${fmt1(wan.avgRttMs)} ms, jitter ${fmt1(jitter)} ms"
            )
        }
    }

    /**
     * Strictly hardware-inferred without fabricating voltage or electrical readings.
     * Flags adapter/power instability ONLY when mid-test link resets or erratic consecutive burst drops occur.
     */
    private fun evaluatePowerChargerInferred(
        gateway: ProbeStats,
        wan: ProbeStats,
        linkResetDetected: Boolean
    ): DiagnosticItem {
        if (linkResetDetected) {
            return DiagnosticItem(
                HealthStatus.ISSUE,
                "Hardware-inferred: Wi-Fi/router link reset occurred during test; check router/ONU power adapter"
            )
        }
        val erraticGatewayBurst = gateway.maxConsecutiveDrops >= 2 ||
            (gateway.lossPercent >= 15.0 && gateway.spikeCount >= 2)
        val erraticWanBurst = wan.maxConsecutiveDrops >= 3 && wan.lossPercent >= 15.0 && wan.spikeCount >= 2

        return when {
            erraticGatewayBurst -> DiagnosticItem(
                HealthStatus.ISSUE,
                "Hardware-inferred: Erratic consecutive gateway drops (${gateway.maxConsecutiveDrops}x); possible router adapter instability"
            )
            erraticWanBurst -> DiagnosticItem(
                HealthStatus.WARNING,
                "Hardware-inferred: Burst drops (${wan.maxConsecutiveDrops}x consecutive) with latency spikes; inspect ONU/router adapter"
            )
            else -> DiagnosticItem(
                HealthStatus.OK,
                "Hardware-inferred: No erratic packet drops or link resets detected"
            )
        }
    }

    private fun determineFaultCategory(
        routerItem: DiagnosticItem,
        lossItem: DiagnosticItem,
        bwItem: DiagnosticItem,
        powerItem: DiagnosticItem,
        gateway: ProbeStats,
        wan: ProbeStats,
        speed: SpeedStats,
        linkResetDetected: Boolean
    ): FaultCategory {
        // 1. All healthy
        if (routerItem.status == HealthStatus.OK &&
            lossItem.status == HealthStatus.OK &&
            bwItem.status == HealthStatus.OK &&
            powerItem.status == HealthStatus.OK &&
            speed.downloadMbps != null
        ) {
            return FaultCategory.NONE
        }

        // 2. Local router or its power adapter issue
        if (routerItem.status != HealthStatus.OK ||
            (linkResetDetected && gateway.lossPercent > 0.0) ||
            (powerItem.status == HealthStatus.ISSUE && gateway.lossPercent > 0.0)
        ) {
            return FaultCategory.ROUTER_OR_CHARGER
        }

        // 3. Hardware-inferred ONU / adapter instability (router healthy, erratic bursts/reset on WAN/ONU path)
        if (powerItem.status != HealthStatus.OK) {
            return FaultCategory.ONU_OR_CHARGER
        }

        // 4. Local cable / fiber patch / ONU signal issue (packet loss present while router LAN is clean)
        if (wan.lossPercent > 0.0 || lossItem.status == HealthStatus.ISSUE) {
            return FaultCategory.LOCAL_CABLE
        }

        // 5. Upstream ISP server / bandwidth stability issue
        return FaultCategory.ISP_SERVER
    }

    fun formatBengaliReport(
        ispName: String,
        downloadMbps: Double?,
        uploadMbps: Double?,
        packetLossPercent: Double?,
        faultCategory: FaultCategory
    ): String {
        val cleanIsp = ispName.trim().ifEmpty { "অজানা ISP" }
        val dlText = downloadMbps?.let { "${fmt1(it)} Mbps" } ?: "পরিমাপ ব্যর্থ"
        val ulText = uploadMbps?.let { "${fmt1(it)} Mbps" } ?: "পরিমাপ ব্যর্থ"
        val lossText = packetLossPercent?.let { "${fmt1(it)}%" } ?: "--"

        return buildString {
            appendLine("FR ISP Test রিপোর্ট")
            appendLine("আইএসপি সেন্টারের নাম: $cleanIsp")
            appendLine("ডাউনলোড স্পিড: $dlText")
            appendLine("আপলোড স্পিড: $ulText")
            appendLine("প্যাকেট লস: $lossText")
            append("সম্ভাব্য সমস্যার ধরন: ${faultCategory.bengaliLabel}")
        }
    }

    fun fmt1(value: Double): String {
        val rounded = (value * 10.0).roundToInt() / 10.0
        return if (rounded % 1.0 == 0.0) {
            rounded.toInt().toString()
        } else {
            String.format(java.util.Locale.US, "%.1f", rounded)
        }
    }
}
