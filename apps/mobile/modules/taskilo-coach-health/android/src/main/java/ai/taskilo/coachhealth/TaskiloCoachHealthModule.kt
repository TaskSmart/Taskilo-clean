package ai.taskilo.coachhealth

import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.health.connect.client.HealthConnectClient
import androidx.health.connect.client.PermissionController
import androidx.health.connect.client.aggregate.AggregateMetric
import androidx.health.connect.client.permission.HealthPermission
import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord
import androidx.health.connect.client.records.BodyFatRecord
import androidx.health.connect.client.records.DistanceRecord
import androidx.health.connect.client.records.ExerciseSessionRecord
import androidx.health.connect.client.records.HydrationRecord
import androidx.health.connect.client.records.RestingHeartRateRecord
import androidx.health.connect.client.records.SleepSessionRecord
import androidx.health.connect.client.records.StepsRecord
import androidx.health.connect.client.records.WeightRecord
import androidx.health.connect.client.request.AggregateRequest
import androidx.health.connect.client.request.ReadRecordsRequest
import androidx.health.connect.client.time.TimeRangeFilter
import expo.modules.kotlin.activityresult.AppContextActivityResultCaller
import expo.modules.kotlin.activityresult.AppContextActivityResultContract
import expo.modules.kotlin.activityresult.AppContextActivityResultLauncher
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.time.Instant
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine

private const val MAX_RANGE_MS = 93_600_000

class TaskiloCoachHealthModule : Module() {
  private val reader by lazy { HealthConnectReader() }

  override fun definition() = ModuleDefinition {
    Name("TaskiloCoachHealth")

    RegisterActivityContracts {
      if (Build.VERSION.SDK_INT in Build.VERSION_CODES.P until Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        reader.register(this)
      }
    }

    // Asks for the metrics not granted yet and answers with those still refused.
    AsyncFunction("requestAccess") Coroutine { metrics: List<String> ->
      check(Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) { "Health import requires Android 9 or newer." }
      reader.requestAccess(requireNotNull(appContext.reactContext), metrics) { permissions ->
        val requester = checkNotNull(appContext.permissions) { "Device permissions are unavailable." }
        suspendCancellableCoroutine { continuation ->
          requester.askForPermissions(
            { if (continuation.isActive) continuation.resume(Unit) },
            *permissions.toTypedArray()
          )
        }
      }
    }

    // Reads without asking: a refused metric comes back in `denied` instead of a new prompt.
    AsyncFunction("read") Coroutine {
        metrics: List<String>, fromMs: Double, untilMs: Double, sleepFromMs: Double, sleepUntilMs: Double ->
      for ((start, end) in listOf(fromMs to untilMs, sleepFromMs to sleepUntilMs)) {
        require(start.isFinite() && end.isFinite() && end > start && end - start <= MAX_RANGE_MS)
      }
      check(Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) { "Health import requires Android 9 or newer." }
      reader.read(
        requireNotNull(appContext.reactContext),
        metrics,
        range(fromMs, untilMs),
        range(sleepFromMs, sleepUntilMs)
      )
    }
  }
}

private fun range(fromMs: Double, untilMs: Double) =
  TimeRangeFilter.between(Instant.ofEpochMilli(fromMs.toLong()), Instant.ofEpochMilli(untilMs.toLong()))

private fun readPermission(type: kotlin.reflect.KClass<out androidx.health.connect.client.records.Record>) =
  HealthPermission.getReadPermission(type)

/** Each metric's permissions; the first decides whether the metric is on. */
private val metricPermissions: Map<String, List<String>> = mapOf(
  "steps" to listOf(readPermission(StepsRecord::class)),
  "distance" to listOf(readPermission(DistanceRecord::class)),
  "active_energy" to listOf(readPermission(ActiveCaloriesBurnedRecord::class)),
  "workouts" to listOf(readPermission(ExerciseSessionRecord::class), readPermission(DistanceRecord::class)),
  "sleep" to listOf(readPermission(SleepSessionRecord::class)),
  "weight" to listOf(readPermission(WeightRecord::class)),
  "body_fat" to listOf(readPermission(BodyFatRecord::class)),
  "hydration" to listOf(readPermission(HydrationRecord::class)),
  "resting_heart_rate" to listOf(readPermission(RestingHeartRateRecord::class))
)

private val asleepStages = setOf(
  SleepSessionRecord.STAGE_TYPE_SLEEPING,
  SleepSessionRecord.STAGE_TYPE_LIGHT,
  SleepSessionRecord.STAGE_TYPE_DEEP,
  SleepSessionRecord.STAGE_TYPE_REM
)

private fun activity(type: Int) = when (type) {
  ExerciseSessionRecord.EXERCISE_TYPE_RUNNING, ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL -> "running"
  ExerciseSessionRecord.EXERCISE_TYPE_WALKING -> "walking"
  ExerciseSessionRecord.EXERCISE_TYPE_BIKING, ExerciseSessionRecord.EXERCISE_TYPE_BIKING_STATIONARY -> "cycling"
  ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_POOL, ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_OPEN_WATER -> "swimming"
  ExerciseSessionRecord.EXERCISE_TYPE_HIKING -> "hiking"
  ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING, ExerciseSessionRecord.EXERCISE_TYPE_WEIGHTLIFTING -> "strength"
  ExerciseSessionRecord.EXERCISE_TYPE_YOGA -> "yoga"
  ExerciseSessionRecord.EXERCISE_TYPE_HIGH_INTENSITY_INTERVAL_TRAINING -> "intervals"
  ExerciseSessionRecord.EXERCISE_TYPE_ROWING, ExerciseSessionRecord.EXERCISE_TYPE_ROWING_MACHINE -> "rowing"
  ExerciseSessionRecord.EXERCISE_TYPE_ELLIPTICAL -> "elliptical"
  else -> "other"
}

private class HealthConnectReader {
  private lateinit var permissionLauncher: AppContextActivityResultLauncher<ArrayList<String>, Set<String>>

  suspend fun register(caller: AppContextActivityResultCaller) {
    permissionLauncher = caller.registerForActivityResult(HealthPermissionContract()) { _, _ -> }
  }

  private fun client(context: Context): HealthConnectClient {
    check(HealthConnectClient.getSdkStatus(context) == HealthConnectClient.SDK_AVAILABLE) {
      "Health import requires a supported and up-to-date device health app."
    }
    return HealthConnectClient.getOrCreate(context)
  }

  private fun denied(metrics: List<String>, granted: Set<String>) =
    metrics.filter { metric -> metricPermissions[metric]?.first()?.let { it !in granted } ?: true }

  suspend fun requestAccess(
    context: Context,
    metrics: List<String>,
    requestRuntimePermissions: suspend (List<String>) -> Unit
  ): List<String> {
    val client = client(context)
    val wanted = metrics.flatMap { metricPermissions[it].orEmpty() }.toSet()
    val missing = wanted - client.permissionController.getGrantedPermissions()
    if (missing.isNotEmpty()) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        // The system Health Connect permission returns through onRequestPermissionsResult.
        requestRuntimePermissions(missing.toList())
      } else {
        permissionLauncher.launch(ArrayList(missing))
      }
    }
    return denied(metrics, client.permissionController.getGrantedPermissions())
  }

  suspend fun read(
    context: Context,
    metrics: List<String>,
    day: TimeRangeFilter,
    night: TimeRangeFilter
  ): Map<String, Any> {
    val client = client(context)
    val granted = client.permissionController.getGrantedPermissions()
    val refused = denied(metrics, granted)
    val result = mutableMapOf<String, Any>("denied" to refused)
    val totals = buildSet<AggregateMetric<*>> {
      if ("steps" in metrics && "steps" !in refused) add(StepsRecord.COUNT_TOTAL)
      if ("distance" in metrics && "distance" !in refused) add(DistanceRecord.DISTANCE_TOTAL)
      if ("active_energy" in metrics && "active_energy" !in refused) {
        add(ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL)
      }
      if ("hydration" in metrics && "hydration" !in refused) add(HydrationRecord.VOLUME_TOTAL)
    }
    if (totals.isNotEmpty()) {
      val sums = client.aggregate(AggregateRequest(metrics = totals, timeRangeFilter = day))
      sums[StepsRecord.COUNT_TOTAL]?.let { result["steps"] = it }
      sums[DistanceRecord.DISTANCE_TOTAL]?.let { result["distanceMeters"] = it.inMeters }
      sums[ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL]?.let { result["activeKcal"] = it.inKilocalories }
      sums[HydrationRecord.VOLUME_TOTAL]?.let { result["waterMl"] = it.inMilliliters }
    }
    for (metric in metrics.filter { it !in refused }) {
      when (metric) {
        "weight" -> client.readRecords(
          ReadRecordsRequest(WeightRecord::class, day, ascendingOrder = false, pageSize = 1)
        ).records.firstOrNull()?.let { result["weightKg"] = it.weight.inKilograms }
        "body_fat" -> client.readRecords(
          ReadRecordsRequest(BodyFatRecord::class, day, ascendingOrder = false, pageSize = 1)
        ).records.firstOrNull()?.let { result["bodyFatPercent"] = it.percentage.value }
        "resting_heart_rate" -> client.readRecords(
          ReadRecordsRequest(RestingHeartRateRecord::class, day, ascendingOrder = false, pageSize = 1)
        ).records.firstOrNull()?.let { result["restingHeartRate"] = it.beatsPerMinute.toDouble() }
        "sleep" -> result["sleep"] = asleep(client, night)
        "workouts" -> result["workouts"] = workouts(client, day, readPermission(DistanceRecord::class) in granted)
      }
    }
    return result
  }

  /** Asleep intervals as start and end pairs, flattened; overlaps are counted once in Coach. */
  private suspend fun asleep(client: HealthConnectClient, night: TimeRangeFilter): List<Double> {
    val intervals = mutableListOf<Double>()
    var pageToken: String? = null
    do {
      val page = client.readRecords(
        ReadRecordsRequest(SleepSessionRecord::class, night, pageToken = pageToken)
      )
      for (session in page.records) {
        if (session.stages.isEmpty()) {
          intervals += session.startTime.toEpochMilli().toDouble()
          intervals += session.endTime.toEpochMilli().toDouble()
        } else {
          for (stage in session.stages.filter { it.stage in asleepStages }) {
            intervals += stage.startTime.toEpochMilli().toDouble()
            intervals += stage.endTime.toEpochMilli().toDouble()
          }
        }
      }
      // Before Android 14 the last page carries an empty token rather than none.
      pageToken = page.pageToken?.takeIf { it.isNotEmpty() }
    } while (pageToken != null)
    return intervals
  }

  private suspend fun workouts(
    client: HealthConnectClient,
    day: TimeRangeFilter,
    distanceGranted: Boolean
  ): List<Map<String, Any>> =
    client.readRecords(ReadRecordsRequest(ExerciseSessionRecord::class, day, pageSize = 50)).records.map { session ->
      val item = mutableMapOf<String, Any>(
        "id" to session.metadata.id,
        "activity" to activity(session.exerciseType),
        "startMs" to session.startTime.toEpochMilli().toDouble(),
        "endMs" to session.endTime.toEpochMilli().toDouble(),
        "minutes" to (session.endTime.toEpochMilli() - session.startTime.toEpochMilli()) / 60_000.0
      )
      if (distanceGranted) {
        client.aggregate(
          AggregateRequest(
            metrics = setOf(DistanceRecord.DISTANCE_TOTAL),
            timeRangeFilter = TimeRangeFilter.between(session.startTime, session.endTime)
          )
        )[DistanceRecord.DISTANCE_TOTAL]?.let { item["meters"] = it.inMeters }
      }
      item
    }
}

private class HealthPermissionContract : AppContextActivityResultContract<ArrayList<String>, Set<String>> {
  private val delegate = PermissionController.createRequestPermissionResultContract()

  override fun createIntent(context: Context, input: ArrayList<String>): Intent =
    delegate.createIntent(context, input.toSet())

  override fun parseResult(input: ArrayList<String>, resultCode: Int, intent: Intent?): Set<String> =
    delegate.parseResult(resultCode, intent)
}
