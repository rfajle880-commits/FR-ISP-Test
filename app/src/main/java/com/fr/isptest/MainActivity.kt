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

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        probeRunner = NetworkProbeRunner(this)

        binding.etIspName.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(s: Editable?) {
                if (!isProgrammaticIspUpdate) {
                    userEditedIsp = !s.isNullOrBlank()
                    binding.tvIspSourceTag.text = if (userEditedIsp) {
                        "Manual (editable)"
                    } else {
                        getString(R.string.isp_auto_tag)
                    }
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
    }

    override fun onDestroy() {
        super.onDestroy()
        uiScope.cancel()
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

    private fun showWifiBlocked(message: String) {
        binding.bannerWifiBlock.visibility = View.VISIBLE
        binding.tvWifiBlockMessage.text = message
        applyBadgeStyle(binding.tvWifiPill, "Mobile / No Wi-Fi", R.color.status_issue, R.color.status_issue_bg)
    }

    private fun hideWifiBlocked() {
        binding.bannerWifiBlock.visibility = View.GONE
        applyBadgeStyle(binding.tvWifiPill, "Wi-Fi", R.color.electric_blue, R.color.electric_blue_tint)
    }

    private fun runTestPipeline(gate: WifiCheckResult.Allowed) {
        binding.btnStartNow.isEnabled = false
        binding.btnStartNow.text = getString(R.string.btn_testing)
        binding.layoutProgress.visibility = View.VISIBLE
        binding.progressBar.progress = 3
        binding.tvProgressPhase.text = "Initializing Wi-Fi probes…"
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
                            binding.tvProgressPhase.text = phase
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

                // Re-check if Wi-Fi dropped mid-test and device fell back to cellular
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
                binding.btnStartNow.text = getString(R.string.btn_start_now)
            }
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
            binding.tvIspSourceTag.text = getString(R.string.isp_auto_tag)
            isProgrammaticIspUpdate = false
        }

        val assess = output.assessment
        applyStatusBadge(binding.badgeBwStatus, assess.bandwidthStability.status)
        binding.tvBwDetail.text = assess.bandwidthStability.detail

        applyStatusBadge(binding.badgeLossStatus, assess.packetLossAndJitter.status)
        binding.tvLossDetail.text = assess.packetLossAndJitter.detail

        applyStatusBadge(binding.badgeRouterStatus, assess.routerLanHealth.status)
        binding.tvRouterDetail.text = assess.routerLanHealth.detail

        applyStatusBadge(binding.badgePowerStatus, assess.powerChargerStability.status)
        binding.tvPowerDetail.text = assess.powerChargerStability.detail

        refreshReportPreview()
    }

    private fun refreshReportPreview() {
        val output = lastOutput ?: return
        val report = DiagnosticEngine.formatBengaliReport(
            ispName = binding.etIspName.text?.toString().orEmpty(),
            downloadMbps = output.speedStats.downloadMbps,
            uploadMbps = output.speedStats.uploadMbps,
            packetLossPercent = output.wanStats.lossPercent,
            faultCategory = output.assessment.faultCategory
        )
        binding.tvReportPreview.text = report
    }

    private fun copyReportToClipboard() {
        val reportText = binding.tvReportPreview.text?.toString().orEmpty()
        if (lastOutput == null || reportText.isBlank()) {
            Toast.makeText(this, "প্রথমে 'Start Now' দিয়ে টেস্ট সম্পন্ন করুন।", Toast.LENGTH_SHORT).show()
            return
        }

        val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val clip = ClipData.newPlainText("FR ISP Test Report", reportText)
        clipboard.setPrimaryClip(clip)

        Toast.makeText(this, "রিপোর্ট কপি হয়েছে", Toast.LENGTH_SHORT).show()
        uiScope.launch {
            binding.btnCopyReport.text = getString(R.string.btn_copied_report)
            delay(1800)
            binding.btnCopyReport.text = getString(R.string.btn_copy_report)
        }
    }

    private fun applyStatusBadge(view: TextView, status: HealthStatus) {
        when (status) {
            HealthStatus.OK -> applyBadgeStyle(view, status.label, R.color.status_ok, R.color.status_ok_bg)
            HealthStatus.WARNING -> applyBadgeStyle(view, status.label, R.color.status_warn, R.color.status_warn_bg)
            HealthStatus.ISSUE -> applyBadgeStyle(view, status.label, R.color.status_issue, R.color.status_issue_bg)
        }
    }

    private fun applyBadgeStyle(view: TextView, label: String, textColorRes: Int, bgColorRes: Int) {
        view.text = label
        view.setTextColor(ContextCompat.getColor(this, textColorRes))
        val bg = view.background?.mutate() as? GradientDrawable
        bg?.setColor(ContextCompat.getColor(this, bgColorRes))
    }
}
