package ai.taskilo.coachhealth

import android.app.Activity
import android.os.Bundle
import android.widget.TextView

class CoachHealthPrivacyActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    title = getString(R.string.coach_health_title)
    val padding = (24 * resources.displayMetrics.density).toInt()
    setContentView(TextView(this).apply {
      text = getString(R.string.coach_health_disclosure)
      textSize = 17f
      setPadding(padding, padding, padding, padding)
    })
  }
}
