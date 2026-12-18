package com.fr.isptest

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities

sealed class WifiCheckResult {
    data class Allowed(val network: Network) : WifiCheckResult()
    data class Blocked(val reason: String) : WifiCheckResult()
}

object NetworkGate {
    const val MOBILE_DATA_BLOCK_MESSAGE = "দয়া করে মোবাইল ডাটা বন্ধ করে Wi-Fi কানেক্ট করুন।"

    fun checkWifiOnly(context: Context): WifiCheckResult {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
        val activeNetwork = cm.activeNetwork
            ?: return WifiCheckResult.Blocked(MOBILE_DATA_BLOCK_MESSAGE)

        val caps = cm.getNetworkCapabilities(activeNetwork)
            ?: return WifiCheckResult.Blocked(MOBILE_DATA_BLOCK_MESSAGE)

        // Block whenever active network uses cellular transport or lacks Wi-Fi transport.
        if (caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ||
            !caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
        ) {
            return WifiCheckResult.Blocked(MOBILE_DATA_BLOCK_MESSAGE)
        }

        if (!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
            return WifiCheckResult.Blocked(MOBILE_DATA_BLOCK_MESSAGE)
        }

        return WifiCheckResult.Allowed(activeNetwork)
    }
}
