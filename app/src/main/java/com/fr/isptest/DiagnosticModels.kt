package com.fr.isptest

enum class AppLanguage {
    EN,
    BN
}

enum class HealthStatus(val label: String, val bengaliLabel: String) {
    OK("OK", "ভালো (OK)"),
    WARNING("Warning", "সতর্কতা"),
    ISSUE("Issue", "সমস্যা")
}

enum class FaultCategory(val bengaliLabel: String, val englishLabel: String) {
    NONE("কোনো সমস্যা নেই", "No Issue Detected"),
    ROUTER_OR_CHARGER("রাউটার বা চার্জার", "Router or Charger"),
    ONU_OR_CHARGER("ONU বা চার্জার", "ONU or Charger"),
    LOCAL_CABLE("লোকাল কেবল", "Local Cable"),
    ISP_SERVER("ISP সার্ভার", "ISP Server");

    fun label(lang: AppLanguage): String =
        if (lang == AppLanguage.BN) bengaliLabel else englishLabel
}

data class ProbeStats(
    val host: String,
    val sent: Int,
    val received: Int,
    val lossPercent: Double,
    val avgRttMs: Double?,
    val minRttMs: Double?,
    val maxRttMs: Double?,
    val jitterMs: Double?,
    val maxConsecutiveDrops: Int,
    val spikeCount: Int,
    val method: String
)

data class SpeedStats(
    val downloadMbps: Double?,
    val uploadMbps: Double?,
    val downloadCvPercent: Double? = null,
    val errorNote: String? = null
)

data class DiagnosticItem(
    val status: HealthStatus,
    val detail: String
)

data class DiagnosticAssessment(
    val bandwidthStability: DiagnosticItem,
    val packetLossAndJitter: DiagnosticItem,
    val routerLanHealth: DiagnosticItem,
    val powerChargerStability: DiagnosticItem,
    val faultCategory: FaultCategory
)
