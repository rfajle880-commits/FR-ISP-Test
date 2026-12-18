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
        lang: AppLanguage = AppLanguage.EN
    ): DiagnosticAssessment {
        val routerItem = evaluateRouterHealth(gateway, lang)
        val lossItem = evaluatePacketLossAndJitter(wan, gateway, lang)
        val bwItem = evaluateBandwidthStability(wan, speed, lang)
        val powerItem = evaluatePowerChargerInferred(gateway, wan, linkResetDetected, lang)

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

    private fun evaluateRouterHealth(gateway: ProbeStats, lang: AppLanguage): DiagnosticItem {
        if (gateway.received == 0 || gateway.avgRttMs == null) {
            return DiagnosticItem(
                HealthStatus.ISSUE,
                if (lang == AppLanguage.BN) {
                    "গেটওয়ে ${gateway.host} পাওয়া যায়নি (১০০% লস)"
                } else {
                    "Gateway ${gateway.host} unreachable (100% loss)"
                }
            )
        }
        val avg = gateway.avgRttMs
        val jitter = gateway.jitterMs ?: 0.0
        val loss = gateway.lossPercent

        return when {
            loss >= 5.0 || avg >= 40.0 -> DiagnosticItem(
                HealthStatus.ISSUE,
                if (lang == AppLanguage.BN) {
                    "${fmt1(avg)} ms গড়, ${fmt1(loss)}% লস (${gateway.method})"
                } else {
                    "${fmt1(avg)} ms avg, ${fmt1(loss)}% loss (${gateway.method})"
                }
            )
            loss > 0.0 || avg >= 15.0 || jitter >= 10.0 -> DiagnosticItem(
                HealthStatus.WARNING,
                if (lang == AppLanguage.BN) {
                    "${fmt1(avg)} ms গড়, ${fmt1(jitter)} ms জিটার, ${fmt1(loss)}% লস"
                } else {
                    "${fmt1(avg)} ms avg, ${fmt1(jitter)} ms jitter, ${fmt1(loss)}% loss"
                }
            )
            else -> DiagnosticItem(
                HealthStatus.OK,
                if (lang == AppLanguage.BN) {
                    "${fmt1(avg)} ms গড়, 0% লস (${gateway.method})"
                } else {
                    "${fmt1(avg)} ms avg, 0% loss (${gateway.method})"
                }
            )
        }
    }

    private fun evaluatePacketLossAndJitter(
        wan: ProbeStats,
        gateway: ProbeStats,
        lang: AppLanguage
    ): DiagnosticItem {
        if (wan.received == 0) {
            return DiagnosticItem(
                HealthStatus.ISSUE,
                if (lang == AppLanguage.BN) {
                    "WAN সংযোগ নেই (১০০% প্যাকেট লস)"
                } else {
                    "WAN unreachable (100% packet loss)"
                }
            )
        }
        val loss = maxOf(wan.lossPercent, gateway.lossPercent)
        val jitter = wan.jitterMs ?: 0.0

        return when {
            loss >= 3.0 || jitter >= 25.0 -> DiagnosticItem(
                HealthStatus.ISSUE,
                if (lang == AppLanguage.BN) {
                    "লস ${fmt1(loss)}%, জিটার ${fmt1(jitter)} ms — কেবল/ONU সিগন্যাল সমস্যা"
                } else {
                    "Loss ${fmt1(loss)}%, jitter ${fmt1(jitter)} ms — cable/ONU signal issue"
                }
            )
            loss > 0.0 || jitter >= 10.0 -> DiagnosticItem(
                HealthStatus.WARNING,
                if (lang == AppLanguage.BN) {
                    "লস ${fmt1(loss)}%, জিটার ${fmt1(jitter)} ms — হালকা লাইন ফ্লাকচুয়েশন"
                } else {
                    "Loss ${fmt1(loss)}%, jitter ${fmt1(jitter)} ms — minor line fluctuation"
                }
            )
            else -> DiagnosticItem(
                HealthStatus.OK,
                if (lang == AppLanguage.BN) {
                    "0% প্যাকেট লস, জিটার ${fmt1(jitter)} ms"
                } else {
                    "0% packet loss, jitter ${fmt1(jitter)} ms"
                }
            )
        }
    }

    private fun evaluateBandwidthStability(
        wan: ProbeStats,
        speed: SpeedStats,
        lang: AppLanguage
    ): DiagnosticItem {
        if (wan.received == 0 || wan.avgRttMs == null) {
            return DiagnosticItem(
                HealthStatus.ISSUE,
                if (lang == AppLanguage.BN) "ISP রুটে স্থিতিশীল সংযোগ নেই" else "No stable WAN route to ISP"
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
                if (lang == AppLanguage.BN) {
                    "অস্থিতিশীল রুট: পিং ${fmt1(wan.avgRttMs)} ms, জিটার ${fmt1(jitter)} ms"
                } else {
                    "Unstable path: ping ${fmt1(wan.avgRttMs)} ms, jitter ${fmt1(jitter)} ms"
                }
            )
            jitter >= 10.0 || spread >= 60.0 || (cv != null && cv >= 40.0) -> DiagnosticItem(
                HealthStatus.WARNING,
                if (lang == AppLanguage.BN) {
                    "মাঝারি ওঠানামা: পিং ${fmt1(wan.avgRttMs)} ms (স্প্রেড ${fmt1(spread)} ms)"
                } else {
                    "Moderate variance: ping ${fmt1(wan.avgRttMs)} ms (spread ${fmt1(spread)} ms)"
                }
            )
            else -> DiagnosticItem(
                HealthStatus.OK,
                if (lang == AppLanguage.BN) {
                    "স্থিতিশীল: পিং ${fmt1(wan.avgRttMs)} ms, জিটার ${fmt1(jitter)} ms"
                } else {
                    "Stable: ping ${fmt1(wan.avgRttMs)} ms, jitter ${fmt1(jitter)} ms"
                }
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
        linkResetDetected: Boolean,
        lang: AppLanguage
    ): DiagnosticItem {
        if (linkResetDetected) {
            return DiagnosticItem(
                HealthStatus.ISSUE,
                if (lang == AppLanguage.BN) {
                    "Hardware-inferred: টেস্টের মাঝে Wi-Fi/রাউটার লিংক রিসেট হয়েছে; চার্জার/অ্যাডাপ্টার চেক করুন"
                } else {
                    "Hardware-inferred: Mid-test link reset occurred; check router/ONU power adapter"
                }
            )
        }
        val erraticGatewayBurst = gateway.maxConsecutiveDrops >= 2 ||
            (gateway.lossPercent >= 15.0 && gateway.spikeCount >= 2)
        val erraticWanBurst = wan.maxConsecutiveDrops >= 3 && wan.lossPercent >= 15.0 && wan.spikeCount >= 2

        return when {
            erraticGatewayBurst -> DiagnosticItem(
                HealthStatus.ISSUE,
                if (lang == AppLanguage.BN) {
                    "Hardware-inferred: গেটওয়েতে পরপর ${gateway.maxConsecutiveDrops}টি ড্রপ; রাউটার অ্যাডাপ্টার সমস্যা হতে পারে"
                } else {
                    "Hardware-inferred: ${gateway.maxConsecutiveDrops}x consecutive gateway drops; possible adapter issue"
                }
            )
            erraticWanBurst -> DiagnosticItem(
                HealthStatus.WARNING,
                if (lang == AppLanguage.BN) {
                    "Hardware-inferred: পরপর ${wan.maxConsecutiveDrops}টি ড্রপ ও স্পাইক; ONU অ্যাডাপ্টার চেক করুন"
                } else {
                    "Hardware-inferred: ${wan.maxConsecutiveDrops}x burst drops with spikes; check ONU adapter"
                }
            )
            else -> DiagnosticItem(
                HealthStatus.OK,
                if (lang == AppLanguage.BN) {
                    "Hardware-inferred: কোনো অস্বাভাবিক ড্রপ বা রিসেট পাওয়া যায়নি"
                } else {
                    "Hardware-inferred: No erratic drops or link resets detected"
                }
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
        if (routerItem.status == HealthStatus.OK &&
            lossItem.status == HealthStatus.OK &&
            bwItem.status == HealthStatus.OK &&
            powerItem.status == HealthStatus.OK &&
            speed.downloadMbps != null
        ) {
            return FaultCategory.NONE
        }

        if (routerItem.status != HealthStatus.OK ||
            (linkResetDetected && gateway.lossPercent > 0.0) ||
            (powerItem.status == HealthStatus.ISSUE && gateway.lossPercent > 0.0)
        ) {
            return FaultCategory.ROUTER_OR_CHARGER
        }

        if (powerItem.status != HealthStatus.OK) {
            return FaultCategory.ONU_OR_CHARGER
        }

        if (wan.lossPercent > 0.0) {
            return FaultCategory.LOCAL_CABLE
        }

        return FaultCategory.ISP_SERVER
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
