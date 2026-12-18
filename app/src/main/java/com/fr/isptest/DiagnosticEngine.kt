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
        linkResetDetected: Boolean,
        wifiSignal: WifiSignalInfo = WifiSignalInfo(null, null),
        lang: AppLanguage = AppLanguage.BN
    ): DiagnosticAssessment {
        val localLine = evaluateLocalLine(wan, gateway, lang)
        val onuHealth = evaluateOnuHealth(gateway, wan, linkResetDetected, lang)
        val routerSignalHealth = evaluateRouterSignalAndHealth(gateway, wifiSignal, lang)
        val bandwidthStatus = evaluateBandwidthStatus(wan, speed, lang)

        val faultCategory = determineFaultCategory(
            localLine = localLine,
            onuHealth = onuHealth,
            routerSignalHealth = routerSignalHealth,
            bandwidthStatus = bandwidthStatus,
            gateway = gateway,
            wan = wan,
            speed = speed,
            linkResetDetected = linkResetDetected
        )

        val detailedBreakdown = buildDetailedBreakdown(
            gateway = gateway,
            wan = wan,
            speed = speed,
            wifiSignal = wifiSignal,
            localLine = localLine,
            onuHealth = onuHealth,
            routerSignalHealth = routerSignalHealth,
            bandwidthStatus = bandwidthStatus,
            faultCategory = faultCategory,
            linkResetDetected = linkResetDetected,
            lang = lang
        )

        return DiagnosticAssessment(
            localLine = localLine,
            onuHealth = onuHealth,
            routerSignalHealth = routerSignalHealth,
            bandwidthStatus = bandwidthStatus,
            faultCategory = faultCategory,
            detailedBreakdown = detailedBreakdown
        )
    }

    // 1. লোকাল লাইন: ভালো আছে / চাপে আছে / সমস্যা আছে
    private fun evaluateLocalLine(
        wan: ProbeStats,
        gateway: ProbeStats,
        lang: AppLanguage
    ): DiagnosticItem {
        if (wan.received == 0) {
            return DiagnosticItem(
                HealthStatus.ISSUE,
                if (lang == AppLanguage.BN) "সমস্যা আছে" else "Issue",
                if (lang == AppLanguage.BN) "লাইনে সংযোগ নেই (১০০% লস)" else "No line response (100% loss)"
            )
        }
        val loss = maxOf(wan.lossPercent, gateway.lossPercent)
        val jitter = wan.jitterMs ?: 0.0

        return when {
            loss >= 3.0 -> DiagnosticItem(
                HealthStatus.ISSUE,
                if (lang == AppLanguage.BN) "সমস্যা আছে" else "Issue",
                if (lang == AppLanguage.BN) {
                    "কেবলে ${fmt1(loss)}% প্যাকেট লস"
                } else {
                    "${fmt1(loss)}% packet loss on line"
                }
            )
            loss > 0.0 || jitter >= 12.0 -> DiagnosticItem(
                HealthStatus.WARNING,
                if (lang == AppLanguage.BN) "চাপে আছে" else "Under Load",
                if (lang == AppLanguage.BN) {
                    "লস ${fmt1(loss)}%, জিটার ${fmt1(jitter)} ms"
                } else {
                    "Loss ${fmt1(loss)}%, jitter ${fmt1(jitter)} ms"
                }
            )
            else -> DiagnosticItem(
                HealthStatus.OK,
                if (lang == AppLanguage.BN) "ভালো আছে" else "Good",
                if (lang == AppLanguage.BN) {
                    "0% লস, জিটার ${fmt1(jitter)} ms"
                } else {
                    "0% loss, jitter ${fmt1(jitter)} ms"
                }
            )
        }
    }

    // 2. অনু (ONU): ভালো আছে / চাপে আছে / সমস্যা আছে (Hardware-inferred from resets/bursts, no fake voltage/dBm)
    private fun evaluateOnuHealth(
        gateway: ProbeStats,
        wan: ProbeStats,
        linkResetDetected: Boolean,
        lang: AppLanguage
    ): DiagnosticItem {
        if (linkResetDetected) {
            return DiagnosticItem(
                HealthStatus.ISSUE,
                if (lang == AppLanguage.BN) "সমস্যা আছে" else "Issue",
                if (lang == AppLanguage.BN) {
                    "Hardware-inferred: লিংক রিসেট হয়েছে"
                } else {
                    "Hardware-inferred: Mid-test link reset"
                }
            )
        }

        val erraticGatewayBurst = gateway.maxConsecutiveDrops >= 2 ||
            (gateway.lossPercent >= 15.0 && gateway.spikeCount >= 2)
        val erraticWanBurst = (wan.maxConsecutiveDrops >= 3 && wan.lossPercent >= 10.0) ||
            (wan.lossPercent >= 15.0 && wan.spikeCount >= 2)
        val jitter = wan.jitterMs ?: 0.0

        return when {
            erraticGatewayBurst || erraticWanBurst -> DiagnosticItem(
                HealthStatus.ISSUE,
                if (lang == AppLanguage.BN) "সমস্যা আছে" else "Issue",
                if (lang == AppLanguage.BN) {
                    "Hardware-inferred: পরপর ড্রপ (${maxOf(gateway.maxConsecutiveDrops, wan.maxConsecutiveDrops)}x)"
                } else {
                    "Hardware-inferred: ${maxOf(gateway.maxConsecutiveDrops, wan.maxConsecutiveDrops)}x burst drops"
                }
            )
            wan.maxConsecutiveDrops >= 2 || (wan.lossPercent > 0.0 && jitter >= 15.0) -> DiagnosticItem(
                HealthStatus.WARNING,
                if (lang == AppLanguage.BN) "চাপে আছে" else "Under Pressure",
                if (lang == AppLanguage.BN) {
                    "Hardware-inferred: জিটার ${fmt1(jitter)} ms ও ড্রপ"
                } else {
                    "Hardware-inferred: ${fmt1(jitter)} ms jitter & drops"
                }
            )
            else -> DiagnosticItem(
                HealthStatus.OK,
                if (lang == AppLanguage.BN) "ভালো আছে" else "Good",
                if (lang == AppLanguage.BN) {
                    "Hardware-inferred: রিসেট/বার্স্ট নেই"
                } else {
                    "Hardware-inferred: No resets or bursts"
                }
            )
        }
    }

    // 3. রাউটার সিগন্যাল ও অবস্থা: ভালো আছে / রাউটার চাপে আছে / সিগন্যাল সমস্যা
    private fun evaluateRouterSignalAndHealth(
        gateway: ProbeStats,
        wifiSignal: WifiSignalInfo,
        lang: AppLanguage
    ): DiagnosticItem {
        val rssi = wifiSignal.rssiDbm
        val linkSpeed = wifiSignal.linkSpeedMbps
        val sigText = rssi?.let { "${it} dBm" } ?: ""

        if (gateway.received == 0 || gateway.avgRttMs == null) {
            return DiagnosticItem(
                HealthStatus.ISSUE,
                if (lang == AppLanguage.BN) "সিগন্যাল সমস্যা" else "Signal Issue",
                if (lang == AppLanguage.BN) "গেটওয়ে রেসপন্স নেই" else "Gateway unreachable"
            )
        }

        val avg = gateway.avgRttMs
        val jitter = gateway.jitterMs ?: 0.0
        val loss = gateway.lossPercent

        if ((rssi != null && rssi < -75) || loss >= 5.0 || avg >= 40.0) {
            val detailBn = buildString {
                append("পিং ${fmt1(avg)} ms")
                if (loss > 0.0) append(", লস ${fmt1(loss)}%")
                if (sigText.isNotEmpty()) append(", Wi-Fi $sigText")
            }
            val detailEn = buildString {
                append("Ping ${fmt1(avg)} ms")
                if (loss > 0.0) append(", loss ${fmt1(loss)}%")
                if (sigText.isNotEmpty()) append(", Wi-Fi $sigText")
            }
            return DiagnosticItem(
                HealthStatus.ISSUE,
                if (lang == AppLanguage.BN) "সিগন্যাল সমস্যা" else "Signal Issue",
                if (lang == AppLanguage.BN) detailBn else detailEn
            )
        }

        if (loss > 0.0 || avg >= 15.0 || jitter >= 10.0 || (rssi != null && rssi < -68)) {
            val detailBn = buildString {
                append("পিং ${fmt1(avg)} ms, জিটার ${fmt1(jitter)} ms")
                if (sigText.isNotEmpty()) append(" ($sigText)")
            }
            val detailEn = buildString {
                append("Ping ${fmt1(avg)} ms, jitter ${fmt1(jitter)} ms")
                if (sigText.isNotEmpty()) append(" ($sigText)")
            }
            return DiagnosticItem(
                HealthStatus.WARNING,
                if (lang == AppLanguage.BN) "রাউটার চাপে আছে" else "Router Busy",
                if (lang == AppLanguage.BN) detailBn else detailEn
            )
        }

        val okDetail = buildString {
            append(if (lang == AppLanguage.BN) "পিং ${fmt1(avg)} ms" else "Ping ${fmt1(avg)} ms")
            if (sigText.isNotEmpty()) append(" • $sigText")
            if (linkSpeed != null && linkSpeed > 0) append(" • $linkSpeed Mbps")
        }
        return DiagnosticItem(
            HealthStatus.OK,
            if (lang == AppLanguage.BN) "ভালো আছে" else "Good",
            okDetail
        )
    }

    // 4. ব্যান্ডউইথ: ভালো আছে / চাপে আছে / প্যাকেট লস আছে
    private fun evaluateBandwidthStatus(
        wan: ProbeStats,
        speed: SpeedStats,
        lang: AppLanguage
    ): DiagnosticItem {
        if (wan.received == 0 || wan.avgRttMs == null) {
            return DiagnosticItem(
                HealthStatus.ISSUE,
                if (lang == AppLanguage.BN) "প্যাকেট লস আছে" else "Packet Loss",
                if (lang == AppLanguage.BN) "ISP রুট পাওয়া যায়নি" else "No ISP route"
            )
        }
        if (wan.lossPercent > 0.0) {
            return DiagnosticItem(
                HealthStatus.ISSUE,
                if (lang == AppLanguage.BN) "প্যাকেট লস আছে" else "Packet Loss",
                if (lang == AppLanguage.BN) {
                    "WAN লস ${fmt1(wan.lossPercent)}%, পিং ${fmt1(wan.avgRttMs)} ms"
                } else {
                    "WAN loss ${fmt1(wan.lossPercent)}%, ping ${fmt1(wan.avgRttMs)} ms"
                }
            )
        }

        val jitter = wan.jitterMs ?: 0.0
        val spread = if (wan.maxRttMs != null && wan.minRttMs != null) {
            wan.maxRttMs - wan.minRttMs
        } else 0.0
        val cv = speed.downloadCvPercent

        return when {
            speed.downloadMbps == null -> DiagnosticItem(
                HealthStatus.ISSUE,
                if (lang == AppLanguage.BN) "চাপে আছে" else "Under Load",
                if (lang == AppLanguage.BN) "ডাউনলোড সার্ভার সাড়া দেয়নি" else "Download server failed"
            )
            jitter >= 12.0 || spread >= 60.0 || wan.spikeCount >= 2 || (cv != null && cv >= 40.0) -> DiagnosticItem(
                HealthStatus.WARNING,
                if (lang == AppLanguage.BN) "চাপে আছে" else "Under Load",
                if (lang == AppLanguage.BN) {
                    "পিং ${fmt1(wan.avgRttMs)} ms, জিটার ${fmt1(jitter)} ms"
                } else {
                    "Ping ${fmt1(wan.avgRttMs)} ms, jitter ${fmt1(jitter)} ms"
                }
            )
            else -> DiagnosticItem(
                HealthStatus.OK,
                if (lang == AppLanguage.BN) "ভালো আছে" else "Good",
                if (lang == AppLanguage.BN) {
                    "স্থিতিশীল • পিং ${fmt1(wan.avgRttMs)} ms"
                } else {
                    "Stable • ping ${fmt1(wan.avgRttMs)} ms"
                }
            )
        }
    }

    private fun determineFaultCategory(
        localLine: DiagnosticItem,
        onuHealth: DiagnosticItem,
        routerSignalHealth: DiagnosticItem,
        bandwidthStatus: DiagnosticItem,
        gateway: ProbeStats,
        wan: ProbeStats,
        speed: SpeedStats,
        linkResetDetected: Boolean
    ): FaultCategory {
        if (routerSignalHealth.status == HealthStatus.OK &&
            localLine.status == HealthStatus.OK &&
            bandwidthStatus.status == HealthStatus.OK &&
            onuHealth.status == HealthStatus.OK &&
            speed.downloadMbps != null
        ) {
            return FaultCategory.NONE
        }

        if (routerSignalHealth.status != HealthStatus.OK ||
            (linkResetDetected && gateway.lossPercent > 0.0) ||
            (onuHealth.status == HealthStatus.ISSUE && gateway.lossPercent > 0.0)
        ) {
            return FaultCategory.ROUTER_OR_CHARGER
        }

        if (onuHealth.status != HealthStatus.OK) {
            return FaultCategory.ONU_OR_CHARGER
        }

        if (wan.lossPercent > 0.0) {
            return FaultCategory.LOCAL_CABLE
        }

        return FaultCategory.ISP_SERVER
    }

    private fun buildDetailedBreakdown(
        gateway: ProbeStats,
        wan: ProbeStats,
        speed: SpeedStats,
        wifiSignal: WifiSignalInfo,
        localLine: DiagnosticItem,
        onuHealth: DiagnosticItem,
        routerSignalHealth: DiagnosticItem,
        bandwidthStatus: DiagnosticItem,
        faultCategory: FaultCategory,
        linkResetDetected: Boolean,
        lang: AppLanguage
    ): String {
        val dlText = speed.downloadMbps?.let { "${fmt1(it)} Mbps" } ?: if (lang == AppLanguage.BN) "ব্যর্থ" else "Failed"
        val ulText = speed.uploadMbps?.let { "${fmt1(it)} Mbps" } ?: if (lang == AppLanguage.BN) "ব্যর্থ" else "Failed"
        val gwPing = gateway.avgRttMs?.let { "${fmt1(it)} ms" } ?: "N/A"
        val wanPing = wan.avgRttMs?.let { "${fmt1(it)} ms" } ?: "N/A"
        val wanJitter = wan.jitterMs?.let { "${fmt1(it)} ms" } ?: "N/A"
        val rssiNote = wifiSignal.rssiDbm?.let {
            if (lang == AppLanguage.BN) {
                when {
                    it >= -65 -> "Wi-Fi সিগন্যাল ভালো ($it dBm) — রাউটার থেকে পূর্ণ স্পিড পাওয়া যাচ্ছে।"
                    it >= -74 -> "Wi-Fi সিগন্যাল মাঝারি ($it dBm) — রাউটারের কাছে গেলে আরও সঠিক প্যাকেজ স্পিড পাবেন।"
                    else -> "Wi-Fi সিগন্যাল দুর্বল ($it dBm) — দূরত্ব/দেয়ালের কারণে স্পিড কম আসতে পারে।"
                }
            } else {
                when {
                    it >= -65 -> "Wi-Fi signal strong ($it dBm) — reflects delivered router throughput."
                    it >= -74 -> "Wi-Fi signal moderate ($it dBm) — move closer for exact package speed."
                    else -> "Wi-Fi signal weak ($it dBm) — distance/walls may throttle measured speed."
                }
            }
        }

        if (lang == AppLanguage.EN) {
            return buildString {
                appendLine("Overall Result: ${faultCategory.englishLabel}")
                appendLine("• Router & Wi-Fi: ${routerSignalHealth.statusLabel} (Gateway ping $gwPing, loss ${fmt1(gateway.lossPercent)}%).")
                if (rssiNote != null) appendLine("• $rssiNote")
                appendLine("• Local Line: ${localLine.statusLabel} (WAN loss ${fmt1(wan.lossPercent)}%, jitter $wanJitter).")
                appendLine("• ONU / Power (Hardware-inferred): ${onuHealth.statusLabel} — ${if (linkResetDetected) "link reset detected during test." else "no erratic power resets detected."}")
                appendLine("• Bandwidth & Speed: ${bandwidthStatus.statusLabel} (Down $dlText / Up $ulText, ISP ping $wanPing).")
                append("• Action: ${actionAdviceEn(faultCategory, wifiSignal.rssiDbm)}")
            }
        }

        return buildString {
            appendLine("মূল সিদ্ধান্ত: ${faultCategory.bengaliLabel}")
            appendLine("• রাউটার ও সিগন্যাল: ${routerSignalHealth.statusLabel} (গেটওয়ে পিং $gwPing, লস ${fmt1(gateway.lossPercent)}%)।")
            if (rssiNote != null) appendLine("• $rssiNote")
            appendLine("• লোকাল লাইন: ${localLine.statusLabel} (WAN প্যাকেট লস ${fmt1(wan.lossPercent)}%, জিটার $wanJitter)।")
            appendLine("• অনু (ONU) [Hardware-inferred]: ${onuHealth.statusLabel} — ${if (linkResetDetected) "টেস্টের মাঝে লিংক রিসেট হয়েছে, চার্জার/অ্যাডাপ্টার চেক করুন।" else "অস্বাভাবিক রিসেট বা বার্স্ট ড্রপ পাওয়া যায়নি।"}")
            appendLine("• ব্যান্ডউইথ ও প্যাকেজ স্পিড: ${bandwidthStatus.statusLabel} (ডাউনলোড $dlText / আপলোড $ulText, ISP পিং $wanPing)।")
            append("• করণীয়: ${actionAdviceBn(faultCategory, wifiSignal.rssiDbm)}")
        }
    }

    private fun actionAdviceBn(faultCategory: FaultCategory, rssiDbm: Int?): String = when (faultCategory) {
        FaultCategory.NONE -> "রাউটার, কেবল, অনু এবং ISP লাইন সব ঠিক আছে; কোনো সমস্যার লক্ষণ নেই।"
        FaultCategory.ROUTER_OR_CHARGER -> if (rssiDbm != null && rssiDbm < -75) {
            "ফোনের Wi-Fi সিগন্যাল দুর্বল—রাউটারের কাছে এসে আবার টেস্ট করুন; কাছে এসেও পিং/লস থাকলে রাউটার বা এর চার্জার পরীক্ষা করুন।"
        } else {
            "রাউটারে চাপ বা গেটওয়ে ড্রপ হচ্ছে—রাউটার রিস্টার্ট দিন, অতিরিক্ত ডিভাইস/ডাউনলোড বন্ধ করে দেখুন এবং রাউটারের পাওয়ার অ্যাডাপ্টার চেক করুন।"
        }
        FaultCategory.ONU_OR_CHARGER -> "অনু (ONU) বা এর চার্জার অস্থির মনে হচ্ছে—অনুর পাওয়ার অ্যাডাপ্টার পরিবর্তন করে এবং ফাইবার জ্যাক/অপটিক্যাল লাইট পরীক্ষা করুন।"
        FaultCategory.LOCAL_CABLE -> "রাউটার পর্যন্ত ভালো থাকলেও লাইনে প্যাকেট লস হচ্ছে—অনু থেকে রাউটারের Cat5/Cat6 কেবল ও ফাইবার প্যাচ কর্ড পরীক্ষা করুন।"
        FaultCategory.ISP_SERVER -> "রাউটার ও কেবল ঠিক আছে, কিন্তু ISP সার্ভারে চাপ বা পিং ওঠানামা করছে—আইএসপি সাপোর্টে রিপোর্টটি পাঠান।"
    }

    private fun actionAdviceEn(faultCategory: FaultCategory, rssiDbm: Int?): String = when (faultCategory) {
        FaultCategory.NONE -> "Router, cable, ONU, and ISP link are all healthy."
        FaultCategory.ROUTER_OR_CHARGER -> if (rssiDbm != null && rssiDbm < -75) {
            "Wi-Fi signal is weak—retest closer to the router; if gateway ping/loss persists, check router or its power adapter."
        } else {
            "Router is under load or dropping packets—reboot router, check connected load, and inspect its power adapter."
        }
        FaultCategory.ONU_OR_CHARGER -> "Erratic bursts/reset indicate ONU or adapter instability—check ONU power adapter and fiber patch."
        FaultCategory.LOCAL_CABLE -> "Router LAN is healthy but WAN drops packets—inspect Cat5/Cat6 cable between ONU and router or fiber drop."
        FaultCategory.ISP_SERVER -> "Local hardware is healthy; upstream ISP jitter/congestion detected—share this report with your ISP."
    }

    fun formatReport(
        ispName: String,
        downloadMbps: Double?,
        uploadMbps: Double?,
        packetLossPercent: Double?,
        faultCategory: FaultCategory,
        lang: AppLanguage = AppLanguage.BN
    ): String {
        if (lang == AppLanguage.EN) {
            val cleanIsp = ispName.trim().ifEmpty { "Unknown ISP" }
            val dlText = downloadMbps?.let { "${fmt1(it)} Mbps" } ?: "Measurement failed"
            val ulText = uploadMbps?.let { "${fmt1(it)} Mbps" } ?: "Measurement failed"
            val lossText = packetLossPercent?.let { "${fmt1(it)}%" } ?: "--"

            return buildString {
                appendLine("FR ISP Test Report")
                appendLine("ISP Center: $cleanIsp")
                appendLine("Download Speed: $dlText")
                appendLine("Upload Speed: $ulText")
                appendLine("Packet Loss: $lossText")
                append("Likely Issue: ${faultCategory.englishLabel}")
            }
        }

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

    fun formatBengaliReport(
        ispName: String,
        downloadMbps: Double?,
        uploadMbps: Double?,
        packetLossPercent: Double?,
        faultCategory: FaultCategory
    ): String = formatReport(
        ispName = ispName,
        downloadMbps = downloadMbps,
        uploadMbps = uploadMbps,
        packetLossPercent = packetLossPercent,
        faultCategory = faultCategory,
        lang = AppLanguage.BN
    )

    fun fmt1(value: Double): String {
        val rounded = (value * 10.0).roundToInt() / 10.0
        return if (rounded % 1.0 == 0.0) {
            rounded.toInt().toString()
        } else {
            String.format(java.util.Locale.US, "%.1f", rounded)
        }
    }
}
