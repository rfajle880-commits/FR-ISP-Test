package com.fr.isptest

enum class AppLanguage {
    EN,
    BN
}

enum class HealthStatus {
    OK,
    WARNING,
    ISSUE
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

data class WifiSignalInfo(
    val rssiDbm: Int?,
    val linkSpeedMbps: Int?
)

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
    val statusLabel: String,
    val detail: String
)

data class DiagnosticAssessment(
    val localLine: DiagnosticItem,
    val onuHealth: DiagnosticItem,
    val routerSignalHealth: DiagnosticItem,
    val bandwidthStatus: DiagnosticItem,
    val faultCategory: FaultCategory,
    val detailedBreakdown: String
)
