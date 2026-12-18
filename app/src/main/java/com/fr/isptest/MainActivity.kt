package com.fr.isptest

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.text.Editable
import android.text.TextWatcher
import android.view.View
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.fr.isptest.databinding.ActivityMainBinding
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private val uiScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var testJob: Job? = null
    private lateinit var probeRunner: NetworkProbeRunner

    private var lastOutput: NetworkProbeRunner.FullTestOutput? = null
    private var isProgrammaticIspUpdate = false
    private var userEditedIsp = false
    private var currentLang: AppLanguage = AppLanguage.BN

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        probeRunner = NetworkProbeRunner(this)
        currentLang = loadSavedLanguage()

        binding.btnLangEn.setOnClickListener { switchLanguage(AppLanguage.EN) }
        binding.btnLangBn.setOnClickListener { switchLanguage(AppLanguage.BN) }

        binding.etIspName.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                if (!isProgrammaticIspUpdate) {
                    userEditedIsp = !s.isNullOrBlank()
                    updateIspSourceTag()
                    refreshReportPreview()
                }
            }
        })

        binding.btnStartNow.setOnClickListener {
            startDiagnosticOnDemand()
        }

        binding.btnCopyReport.setOnClickListener {
            copyReportToClipboard()
        }

        applyLanguageToStaticUi()
    }

    override fun onDestroy() {
        super.onDestroy()
        uiScope.cancel()
    }

    private fun loadSavedLanguage(): AppLanguage {
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return if (prefs.getString(KEY_LANG, "bn") == "en") AppLanguage.EN else AppLanguage.BN
    }

    private fun switchLanguage(lang: AppLanguage) {
        if (currentLang == lang) return
        currentLang = lang
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_LANG, if (lang == AppLanguage.EN) "en" else "bn")
            .apply()

        applyLanguageToStaticUi()
        lastOutput?.let { bindResults(it) }
    }

    private fun applyLanguageToStaticUi() {
        val isBn = currentLang == AppLanguage.BN

        // Top language pill highlight
        if (isBn) {
            applyBadgeStyle(binding.btnLangBn, "বাংলা", R.color.bg_primary, R.color.electric_blue)
            applyBadgeStyle(binding.btnLangEn, "English", R.color.text_secondary, R.color.bg_card_elevated)
        } else {
            applyBadgeStyle(binding.btnLangEn, "English", R.color.bg_primary, R.color.electric_blue)
            applyBadgeStyle(binding.btnLangBn, "বাংলা", R.color.text_secondary, R.color.bg_card_elevated)
        }

        binding.tvLanguageLabel.text = if (isBn) "ভাষা / Language" else "Language / ভাষা"
        binding.tvAppSubtitle.text = if (isBn) {
            "ISP থেকে রাউটার হেলথ ও লাইন ডায়াগনস্টিকস"
        } else {
            "ISP-to-Router Health & Line Diagnostics"
        }

        if (testJob?.isActive != true) {
            binding.btnStartNow.text = if (isBn) "Start Now (শুরু করুন)" else "Start Now"
        }

        binding.tvDownloadLabel.text = if (isBn) "ডাউনলোড" else "Download"
        binding.tvUploadLabel.text = if (isBn) "আপলোড" else "Upload"
        binding.tvPacketLossLabel.text = if (isBn) "প্যাকেট লস" else "Packet Loss"
        binding.tvIspLabel.text = if (isBn) "আইএসপি সেন্টারের নাম" else "ISP Center Name"
        binding.etIspName.hint = if (isBn) {
            "অটো-ডিটেক্ট হবে অথবা নিজে লিখুন"
        } else {
            "Auto-detected or tap to edit ISP name"
        }
        updateIspSourceTag()

        binding.tvDiagnosticsTitle.text = if (isBn) {
            "স্মার্ট ডায়াগনস্টিক প্যানেল"
        } else {
            "Smart Diagnostic Panel"
        }
        binding.tvCenterDiagnosisTitle.text = if (isBn) "সম্ভাব্য মূল সমস্যা" else "Primary Diagnosis"

        binding.tvStep1Label.text = if (isBn) "ধাপ ১" else "Step 1"
        binding.tvStep2Label.text = if (isBn) "ধাপ ২" else "Step 2"
        binding.tvStep3Label.text = if (isBn) "ধাপ ৩" else "Step 3"
        binding.tvStep4Label.text = if (isBn) "ধাপ ৪" else "Step 4"

        binding.tvRouterTitle.text = if (isBn) "রাউটার / LAN" else "Router / LAN"
        binding.tvLossTitle.text = if (isBn) "প্যাকেট লস ও জিটার" else "Loss & Jitter"
        binding.tvBwTitle.text = if (isBn) "ব্যান্ডউইথ স্থিতিশীলতা" else "Bandwidth Stability"
        binding.tvPowerTitle.text = if (isBn) "পাওয়ার / চার্জার" else "Power / Charger"
        binding.tvPowerHardwareTag.text = "Hardware-inferred"

        binding.tvReportSectionTitle.text = if (isBn) {
            "শর্ট ডায়াগনস্টিক রিপোর্ট (বাংলা)"
        } else {
            "Short Diagnostic Report"
        }
        binding.btnCopyReport.text = if (isBn) "এক ক্লিকে কপি করুন" else "Copy Report (এক ক্লিকে কপি করুন)"

        if (lastOutput == null) {
            binding.tvWifiPill.text = if (isBn) "প্রস্তুত" else "Ready"
            binding.tvCenterDiagnosisValue.text = if (isBn) {
                "টেস্ট চালাতে Start Now চাপুন"
            } else {
                "Tap Start Now to diagnose"
            }
            binding.tvRouterDetail.text = if (isBn) "গেটওয়ে পিং ও LAN যাচাই" else "Gateway ping & LAN check"
            binding.tvLossDetail.text = if (isBn) "লোকাল কেবল / ONU সিগন্যাল" else "Local cable / ONU signal"
            binding.tvBwDetail.text = if (isBn) "রাউটার থেকে ISP রুট স্থিতিশীলতা" else "Router to ISP path stability"
            binding.tvPowerDetail.text = if (isBn) {
                "অস্বাভাবিক ড্রপ বা রিসেট থেকে অনুমিত"
            } else {
                "Inferred strictly from erratic drops/resets"
            }
            binding.tvReportPreview.text = if (isBn) {
                "টেস্ট চালাতে উপরে 'Start Now' বাটনে ট্যাপ করুন।"
            } else {
                "Tap 'Start Now' above to generate the diagnostic report."
            }
            val idleLabel = if (isBn) "অপেক্ষায়" else "Ready"
            listOf(
                binding.badgeRouterStatus,
                binding.badgeLossStatus,
                binding.badgeBwStatus,
                binding.badgePowerStatus
            ).forEach { badge ->
                applyBadgeStyle(badge, idleLabel, R.color.status_idle, R.color.status_idle_bg)
            }
        }

        if (binding.bannerWifiBlock.visibility == View.VISIBLE) {
            showWifiBlocked(NetworkGate.MOBILE_DATA_BLOCK_MESSAGE)
        }
    }

    private fun updateIspSourceTag() {
        val isBn = currentLang == AppLanguage.BN
        binding.tvIspSourceTag.text = if (userEditedIsp) {
            if (isBn) "ম্যানুয়াল (এডিটযোগ্য)" else "Manual (editable)"
        } else {
            if (isBn) "অটো-ডিটেক্ট (এডিটযোগ্য)" else "Auto-detected (editable)"
        }
    }

    private fun startDiagnosticOnDemand() {
        if (testJob?.isActive == true) return

        when (val gate = NetworkGate.checkWifiOnly(this)) {
            is WifiCheckResult.Blocked -> {
                showWifiBlocked(gate.reason)
                return
            }
            is WifiCheckResult.Allowed -> {
                hideWifiBlocked()
                runTestPipeline(gate)
            }
        }
    }

    private fun showWifiBlocked(bengaliMessage: String) {
        val isBn = currentLang == AppLanguage.BN
        binding.bannerWifiBlock.visibility = View.VISIBLE
        binding.tvWifiBlockTitle.text = if (isBn) "Wi-Fi প্রয়োজন" else "Wi-Fi Required"
        binding.tvWifiBlockMessage.text = if (isBn) {
            bengaliMessage
        } else {
            "Please turn off Mobile Data and connect to Wi-Fi.\n($bengaliMessage)"
        }
        applyBadgeStyle(
            binding.tvWifiPill,
            if (isBn) "Wi-Fi নেই" else "No Wi-Fi",
            R.color.status_issue,
            R.color.status_issue_bg
        )
    }

    private fun hideWifiBlocked() {
        binding.bannerWifiBlock.visibility = View.GONE
        applyBadgeStyle(binding.tvWifiPill, "Wi-Fi", R.color.electric_blue, R.color.electric_blue_tint)
    }

    private fun runTestPipeline(gate: WifiCheckResult.Allowed) {
        val isBn = currentLang == AppLanguage.BN
        binding.btnStartNow.isEnabled = false
        binding.btnStartNow.text = if (isBn) "টেস্ট চলছে…" else "Testing…"
        binding.layoutProgress.visibility = View.VISIBLE
        binding.progressBar.progress = 3
        binding.tvProgressPhase.text = if (isBn) "Wi-Fi প্রোব শুরু হচ্ছে…" else "Initializing Wi-Fi probes…"
        binding.tvProgressPct.text = "3%"

        binding.tvDownloadSpeed.text = "--"
        binding.tvUploadSpeed.text = "--"
        binding.tvPacketLoss.text = "--"
        binding.tvLatencyMeta.text = "Gateway: -- ms  •  ISP Ping: -- ms  •  Jitter: -- ms"

        testJob = uiScope.launch {
            try {
                val output = probeRunner.runFullTest(
                    wifiNetwork = gate.network,
                    onProgress = { pct, phase ->
                        uiScope.launch {
                            binding.progressBar.progress = pct
                            binding.tvProgressPhase.text = localizePhase(phase)
                            binding.tvProgressPct.text = "$pct%"
                        }
                    },
                    onLiveDownload = { liveDl ->
                        uiScope.launch {
                            binding.tvDownloadSpeed.text = DiagnosticEngine.fmt1(liveDl)
                        }
                    },
                    onLiveUpload = { liveUl ->
                        uiScope.launch {
                            binding.tvUploadSpeed.text = DiagnosticEngine.fmt1(liveUl)
                        }
                    }
                )

                if (output.linkResetDetected) {
                    val postGate = NetworkGate.checkWifiOnly(this@MainActivity)
                    if (postGate is WifiCheckResult.Blocked) {
                        showWifiBlocked(postGate.reason)
                    }
                }

                lastOutput = output
                bindResults(output)
            } catch (t: Throwable) {
                Toast.makeText(
                    this@MainActivity,
                    "Test error: ${t.message ?: "Network failure"}",
                    Toast.LENGTH_SHORT
                ).show()
            } finally {
                binding.btnStartNow.isEnabled = true
                binding.btnStartNow.text = if (currentLang == AppLanguage.BN) {
                    "Start Now (শুরু করুন)"
                } else {
                    "Start Now"
                }
            }
        }
    }

    private fun localizePhase(phase: String): String {
        if (currentLang == AppLanguage.EN) return phase
        return when {
            phase.startsWith("Detecting router") -> "রাউটার গেটওয়ে ও ISP শনাক্ত হচ্ছে…"
            phase.startsWith("Checking Router") -> "রাউটার / LAN হেলথ যাচাই হচ্ছে…"
            phase.startsWith("Measuring WAN") -> "প্যাকেট লস ও জিটার মাপা হচ্ছে…"
            phase.startsWith("Measuring Download") -> "ডাউনলোড স্পিড মাপা হচ্ছে…"
            phase.startsWith("Measuring Upload") -> "আপলোড স্পিড মাপা হচ্ছে…"
            phase.startsWith("Analyzing") -> "ফলাফল বিশ্লেষণ করা হচ্ছে…"
            phase.startsWith("Diagnostic complete") -> "ডায়াগনস্টিক সম্পন্ন হয়েছে"
            else -> phase
        }
    }

    private fun bindResults(output: NetworkProbeRunner.FullTestOutput) {
        val dl = output.speedStats.downloadMbps
        val ul = output.speedStats.uploadMbps
        val loss = output.wanStats.lossPercent

        binding.tvDownloadSpeed.text = dl?.let { DiagnosticEngine.fmt1(it) } ?: "N/A"
        binding.tvUploadSpeed.text = ul?.let { DiagnosticEngine.fmt1(it) } ?: "N/A"
        binding.tvPacketLoss.text = DiagnosticEngine.fmt1(loss)

        val gwPing = output.gatewayStats.avgRttMs?.let { "${DiagnosticEngine.fmt1(it)} ms" } ?: "N/A"
        val wanPing = output.wanStats.avgRttMs?.let { "${DiagnosticEngine.fmt1(it)} ms" } ?: "N/A"
        val wanJitter = output.wanStats.jitterMs?.let { "${DiagnosticEngine.fmt1(it)} ms" } ?: "N/A"
        binding.tvLatencyMeta.text = "Gateway: $gwPing  •  ISP Ping: $wanPing  •  Jitter: $wanJitter"

        if (!userEditedIsp && !output.detectedIspName.isNullOrBlank()) {
            isProgrammaticIspUpdate = true
            binding.etIspName.setText(output.detectedIspName)
            updateIspSourceTag()
            isProgrammaticIspUpdate = false
        }

        val assess = DiagnosticEngine.evaluate(
            gateway = output.gatewayStats,
            wan = output.wanStats,
            speed = output.speedStats,
            linkResetDetected = output.linkResetDetected,
            lang = currentLang
        )

        // Centered Primary Diagnosis Hub inside the card
        val faultLabel = assess.faultCategory.label(currentLang)
        binding.tvCenterDiagnosisValue.text = faultLabel
        val centerColor = when (assess.faultCategory) {
            FaultCategory.NONE -> R.color.status_ok
            FaultCategory.LOCAL_CABLE, FaultCategory.ISP_SERVER -> R.color.status_warn
            FaultCategory.ROUTER_OR_CHARGER, FaultCategory.ONU_OR_CHARGER -> R.color.status_issue
        }
        binding.tvCenterDiagnosisValue.setTextColor(ContextCompat.getColor(this, centerColor))

        applyStatusBadge(binding.badgeRouterStatus, assess.routerLanHealth.status)
        binding.tvRouterDetail.text = assess.routerLanHealth.detail

        applyStatusBadge(binding.badgeLossStatus, assess.packetLossAndJitter.status)
        binding.tvLossDetail.text = assess.packetLossAndJitter.detail

        applyStatusBadge(binding.badgeBwStatus, assess.bandwidthStability.status)
        binding.tvBwDetail.text = assess.bandwidthStability.detail

        applyStatusBadge(binding.badgePowerStatus, assess.powerChargerStability.status)
        binding.tvPowerDetail.text = assess.powerChargerStability.detail

        refreshReportPreview()
    }

    private fun refreshReportPreview() {
        val output = lastOutput ?: return
        val assess = DiagnosticEngine.evaluate(
            gateway = output.gatewayStats,
            wan = output.wanStats,
            speed = output.speedStats,
            linkResetDetected = output.linkResetDetected,
            lang = currentLang
        )
        val report = DiagnosticEngine.formatReport(
            ispName = binding.etIspName.text?.toString().orEmpty(),
            downloadMbps = output.speedStats.downloadMbps,
            uploadMbps = output.speedStats.uploadMbps,
            packetLossPercent = output.wanStats.lossPercent,
            faultCategory = assess.faultCategory,
            lang = currentLang
        )
        binding.tvReportPreview.text = report
    }

    private fun copyReportToClipboard() {
        val isBn = currentLang == AppLanguage.BN
        val reportText = binding.tvReportPreview.text?.toString().orEmpty()
        if (lastOutput == null || reportText.isBlank()) {
            Toast.makeText(
                this,
                if (isBn) "প্রথমে 'Start Now' দিয়ে টেস্ট সম্পন্ন করুন।" else "Please run 'Start Now' first.",
                Toast.LENGTH_SHORT
            ).show()
            return
        }

        val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val clip = ClipData.newPlainText("FR ISP Test Report", reportText)
        clipboard.setPrimaryClip(clip)

        Toast.makeText(
            this,
            if (isBn) "রিপোর্ট কপি হয়েছে" else "Report copied",
            Toast.LENGTH_SHORT
        ).show()
        uiScope.launch {
            binding.btnCopyReport.text = if (isBn) "কপি হয়েছে ✓" else "Copied ✓"
            delay(1800)
            binding.btnCopyReport.text = if (isBn) {
                "এক ক্লিকে কপি করুন"
            } else {
                "Copy Report (এক ক্লিকে কপি করুন)"
            }
        }
    }

    private fun applyStatusBadge(view: TextView, status: HealthStatus) {
        val text = if (currentLang == AppLanguage.BN) status.bengaliLabel else status.label
        when (status) {
            HealthStatus.OK -> applyBadgeStyle(view, text, R.color.status_ok, R.color.status_ok_bg)
            HealthStatus.WARNING -> applyBadgeStyle(view, text, R.color.status_warn, R.color.status_warn_bg)
            HealthStatus.ISSUE -> applyBadgeStyle(view, text, R.color.status_issue, R.color.status_issue_bg)
        }
    }

    private fun applyBadgeStyle(view: TextView, label: String, textColorRes: Int, bgColorRes: Int) {
        view.text = label
        view.setTextColor(ContextCompat.getColor(this, textColorRes))
        val bg = view.background?.mutate() as? GradientDrawable
        bg?.setColor(ContextCompat.getColor(this, bgColorRes))
    }

    companion object {
        private const val PREFS_NAME = "fr_isp_prefs"
        private const val KEY_LANG = "app_language"
    }
}
