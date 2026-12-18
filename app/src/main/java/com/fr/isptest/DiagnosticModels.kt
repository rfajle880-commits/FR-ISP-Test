package com.fr.isptest

enum class HealthStatus(val label: String) {
    OK("OK"),
    WARNING("Warning"),
    ISSUE("Issue")
}

enum class FaultCategory(val bengaliLabel: String) {
    NONE("কোনো সমস্যা নেই"),
    ROUTER_OR_CHARGER("রাউটার বা চার্জার"),
    ONU_OR_CHARGER("ONU বা চার্জার"),
    LOCAL_CABLE("লোকাল কেবল"),
    ISP_SERVER("ISP সার্ভার")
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
