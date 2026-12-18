package com.fr.isptest

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DiagnosticEngineTest {

    @Test
    fun healthyLineProducesNoIssueAndOkStatuses() {
        val gw = DiagnosticEngine.buildProbeStats(
            host = "192.168.0.1",
            outcomes = List(10) { true },
            rtts = listOf(1.8, 2.0, 1.9, 2.1, 2.0, 1.9, 2.2, 2.0, 1.8, 2.1),
            method = "ICMP"
        )
        val wan = DiagnosticEngine.buildProbeStats(
            host = "1.1.1.1",
            outcomes = List(15) { true },
            rtts = listOf(14.0, 14.5, 14.2, 15.0, 14.8, 14.1, 14.6, 14.3, 14.9, 14.4, 14.2, 14.7, 14.3, 14.5, 14.4),
            method = "ICMP"
        )
        val speed = SpeedStats(downloadMbps = 48.5, uploadMbps = 42.1, downloadCvPercent = 8.4)

        val result = DiagnosticEngine.evaluate(gw, wan, speed, linkResetDetected = false)

        assertEquals(HealthStatus.OK, result.routerLanHealth.status)
        assertEquals(HealthStatus.OK, result.packetLossAndJitter.status)
        assertEquals(HealthStatus.OK, result.bandwidthStability.status)
        assertEquals(HealthStatus.OK, result.powerChargerStability.status)
        assertEquals(FaultCategory.NONE, result.faultCategory)
        assertTrue(result.powerChargerStability.detail.contains("Hardware-inferred"))
        assertFalse(result.powerChargerStability.detail.contains("12V"))
        assertFalse(result.powerChargerStability.detail.contains("5V"))
    }

    @Test
    fun gatewayLossAndHighLatencyClassifiesRouterOrCharger() {
        val gw = DiagnosticEngine.buildProbeStats(
            host = "192.168.1.1",
            outcomes = listOf(true, false, false, true, true, true, false, true, true, true),
            rtts = listOf(45.0, 52.0, 61.0, 48.0, 55.0, 49.0, 58.0),
            method = "ICMP"
        )
        val wan = DiagnosticEngine.buildProbeStats(
            host = "1.1.1.1",
            outcomes = List(15) { true },
            rtts = List(15) { 20.0 },
            method = "ICMP"
        )
        val speed = SpeedStats(downloadMbps = 18.0, uploadMbps = 12.0, downloadCvPercent = 15.0)

        val result = DiagnosticEngine.evaluate(gw, wan, speed, linkResetDetected = false)

        assertEquals(HealthStatus.ISSUE, result.routerLanHealth.status)
        assertEquals(HealthStatus.ISSUE, result.powerChargerStability.status)
        assertEquals(FaultCategory.ROUTER_OR_CHARGER, result.faultCategory)
    }

    @Test
    fun midTestLinkResetWithHealthyGatewayClassifiesOnuOrCharger() {
        val gw = DiagnosticEngine.buildProbeStats(
            host = "192.168.0.1",
            outcomes = List(10) { true },
            rtts = List(10) { 2.2 },
            method = "ICMP"
        )
        val wan = DiagnosticEngine.buildProbeStats(
            host = "1.1.1.1",
            outcomes = listOf(true, true, false, false, false, true, true, true, true, true),
            rtts = listOf(18.0, 19.0, 22.0, 18.5, 19.2, 18.8, 19.1),
            method = "ICMP"
        )
        val speed = SpeedStats(downloadMbps = 10.0, uploadMbps = 8.0, downloadCvPercent = 25.0)

        val result = DiagnosticEngine.evaluate(gw, wan, speed, linkResetDetected = true)

        assertEquals(HealthStatus.ISSUE, result.powerChargerStability.status)
        assertEquals(FaultCategory.ONU_OR_CHARGER, result.faultCategory)
    }

    @Test
    fun steadyWanLossWithHealthyGatewayClassifiesLocalCable() {
        val gw = DiagnosticEngine.buildProbeStats(
            host = "192.168.0.1",
            outcomes = List(10) { true },
            rtts = List(10) { 2.0 },
            method = "ICMP"
        )
        val wan = DiagnosticEngine.buildProbeStats(
            host = "1.1.1.1",
            outcomes = listOf(true, true, false, true, true, true, false, true, true, true, true, true, false, true, true),
            rtts = List(12) { 16.0 },
            method = "ICMP"
        )
        val speed = SpeedStats(downloadMbps = 22.0, uploadMbps = 19.0, downloadCvPercent = 18.0)

        val result = DiagnosticEngine.evaluate(gw, wan, speed, linkResetDetected = false)

        assertEquals(HealthStatus.OK, result.routerLanHealth.status)
        assertEquals(HealthStatus.ISSUE, result.packetLossAndJitter.status)
        assertEquals(HealthStatus.OK, result.powerChargerStability.status)
        assertEquals(FaultCategory.LOCAL_CABLE, result.faultCategory)
    }

    @Test
    fun zeroLossHighWanJitterClassifiesIspServer() {
        val gw = DiagnosticEngine.buildProbeStats(
            host = "192.168.0.1",
            outcomes = List(10) { true },
            rtts = List(10) { 1.9 },
            method = "ICMP"
        )
        val wan = DiagnosticEngine.buildProbeStats(
            host = "1.1.1.1",
            outcomes = List(10) { true },
            rtts = listOf(12.0, 48.0, 14.0, 55.0, 15.0, 52.0, 13.0, 49.0, 14.0, 51.0),
            method = "ICMP"
        )
        val speed = SpeedStats(downloadMbps = 12.4, uploadMbps = 9.2, downloadCvPercent = 30.0)

        val result = DiagnosticEngine.evaluate(gw, wan, speed, linkResetDetected = false)

        assertEquals(HealthStatus.OK, result.routerLanHealth.status)
        assertEquals(HealthStatus.ISSUE, result.bandwidthStability.status)
        assertEquals(FaultCategory.ISP_SERVER, result.faultCategory)
    }

    @Test
    fun bengaliReportContainsRequiredFields() {
        val report = DiagnosticEngine.formatBengaliReport(
            ispName = "Link3 Technologies",
            downloadMbps = 52.4,
            uploadMbps = 48.0,
            packetLossPercent = 0.0,
            faultCategory = FaultCategory.NONE
        )

        assertTrue(report.contains("Link3 Technologies"))
        assertTrue(report.contains("52.4 Mbps"))
        assertTrue(report.contains("48 Mbps"))
        assertTrue(report.contains("0%"))
        assertTrue(report.contains("কোনো সমস্যা নেই"))
    }

    @Test
    fun englishReportAndBengaliEvaluationWorkCorrectly() {
        val gw = DiagnosticEngine.buildProbeStats(
            host = "192.168.0.1",
            outcomes = List(10) { true },
            rtts = List(10) { 2.0 },
            method = "ICMP"
        )
        val wan = DiagnosticEngine.buildProbeStats(
            host = "1.1.1.1",
            outcomes = List(15) { true },
            rtts = List(15) { 14.0 },
            method = "ICMP"
        )
        val speed = SpeedStats(downloadMbps = 40.0, uploadMbps = 35.0, downloadCvPercent = 6.0)

        val bnAssess = DiagnosticEngine.evaluate(gw, wan, speed, linkResetDetected = false, lang = AppLanguage.BN)
        assertTrue(bnAssess.powerChargerStability.detail.contains("Hardware-inferred"))
        assertFalse(bnAssess.powerChargerStability.detail.contains("12V"))

        val enReport = DiagnosticEngine.formatReport(
            ispName = "Gmax",
            downloadMbps = 40.0,
            uploadMbps = 35.0,
            packetLossPercent = 0.0,
            faultCategory = bnAssess.faultCategory,
            lang = AppLanguage.EN
        )
        assertTrue(enReport.contains("ISP Center: Gmax"))
        assertTrue(enReport.contains("Download Speed: 40 Mbps"))
        assertTrue(enReport.contains("Upload Speed: 35 Mbps"))
        assertTrue(enReport.contains("No Issue Detected"))
    }
}
