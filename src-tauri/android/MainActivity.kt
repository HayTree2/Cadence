package app.cadence.desktop

import android.app.AlertDialog
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.View
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // Light until the page says otherwise (YtdlPlugin.bars).
    val bars = SystemBarStyle.dark(Color.TRANSPARENT)
    enableEdgeToEdge(statusBarStyle = bars, navigationBarStyle = bars)
    super.onCreate(savedInstanceState)
    val web = WebViewCompat.getCurrentWebViewPackage(this)?.versionName?.substringBefore('.')?.toIntOrNull() ?: 0
    // The page draws beneath the status bar, gesture bar and camera, and keeps clear of them itself
    // (phone.css). Web views before 140 do not tell it where they are, so there the space is cut off here.
    val content = findViewById<View>(android.R.id.content)
    content.setBackgroundColor(Color.parseColor("#0f0d0e"))
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime())
      if (web >= 140) {
        view.setPadding(0, 0, 0, keyboard.bottom)
        return@setOnApplyWindowInsetsListener if (keyboard.bottom == 0) insets
        else WindowInsetsCompat.Builder(insets)
          .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE)
          .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.NONE)
          .build()
      }
      val pad = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
      )
      view.setPadding(pad.left, pad.top, pad.right, pad.bottom)
      WindowInsetsCompat.CONSUMED
    }
    // Android 12 phones that never updated it draw the page without its colours and layout.
    if (web in 1 until 117) {
      AlertDialog.Builder(this)
        .setTitle("Update Android System WebView")
        .setMessage("Cadence needs version 117 or newer to look and work right. This phone has version $web.")
        .setPositiveButton("Update") { _, _ ->
          try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=com.google.android.webview")))
          } catch (_: Exception) {
          }
        }
        .setNegativeButton("Not now", null)
        .show()
    }
  }
}
