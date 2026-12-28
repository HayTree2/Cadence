package app.cadence.desktop

import android.graphics.Color
import android.os.Bundle
import android.view.View
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    // The app is dark, so the clock and battery are drawn light over it.
    val bars = SystemBarStyle.dark(Color.TRANSPARENT)
    enableEdgeToEdge(statusBarStyle = bars, navigationBarStyle = bars)
    super.onCreate(savedInstanceState)
    // Keep the page clear of the status bar, the gesture bar, camera cutouts and the keyboard.
    val content = findViewById<View>(android.R.id.content)
    content.setBackgroundColor(Color.parseColor("#111214"))
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val pad = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
      )
      view.setPadding(pad.left, pad.top, pad.right, pad.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }
}
