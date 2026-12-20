import ExpoModulesCore
import Foundation
import HealthKit

private enum CoachHealthError: Error {
  case unavailable, invalidRange
}

private let distanceTypes: [HKQuantityType] = [
  HKQuantityType(.distanceWalkingRunning), HKQuantityType(.distanceCycling),
  HKQuantityType(.distanceSwimming),
]

/// The store types each Coach metric reads. Apple Health asks for each type on its own screen.
private func readTypes(_ metric: String) -> [HKObjectType] {
  switch metric {
  case "steps": return [HKQuantityType(.stepCount)]
  case "distance": return distanceTypes
  case "active_energy": return [HKQuantityType(.activeEnergyBurned)]
  case "workouts": return [HKObjectType.workoutType()] + distanceTypes
  case "sleep": return [HKCategoryType(.sleepAnalysis)]
  case "weight": return [HKQuantityType(.bodyMass)]
  case "body_fat": return [HKQuantityType(.bodyFatPercentage)]
  case "waist": return [HKQuantityType(.waistCircumference)]
  case "hydration": return [HKQuantityType(.dietaryWater)]
  case "resting_heart_rate": return [HKQuantityType(.restingHeartRate)]
  default: return []
  }
}

private func activity(_ type: HKWorkoutActivityType) -> String {
  switch type {
  case .running: return "running"
  case .walking: return "walking"
  case .cycling: return "cycling"
  case .swimming: return "swimming"
  case .hiking: return "hiking"
  case .traditionalStrengthTraining, .functionalStrengthTraining: return "strength"
  case .yoga: return "yoga"
  case .highIntensityIntervalTraining: return "intervals"
  case .rowing: return "rowing"
  case .elliptical: return "elliptical"
  default: return "other"
  }
}

private func date(_ ms: Double) -> Date { Date(timeIntervalSince1970: ms / 1000) }
private func ms(_ date: Date) -> Double { date.timeIntervalSince1970 * 1000 }

public final class TaskiloCoachHealthModule: Module {
  private let store = HKHealthStore()

  public func definition() -> ModuleDefinition {
    Name("TaskiloCoachHealth")

    /// Shows the system sheet for the metrics not asked about yet. iOS never says whether a read
    /// was refused, so nothing comes back as denied here.
    AsyncFunction("requestAccess") { (metrics: [String]) async throws -> [String] in
      try await self.authorize(metrics)
      return []
    }

    /// One day's values for the metrics asked, read between `fromMs` and `untilMs`; sleep is read
    /// over its own window. A metric with nothing recorded is left out of the result.
    AsyncFunction("read") {
      (metrics: [String], fromMs: Double, untilMs: Double, sleepFromMs: Double, sleepUntilMs: Double)
        async throws -> [String: Any] in
      for (start, end) in [(fromMs, untilMs), (sleepFromMs, sleepUntilMs)] {
        guard start.isFinite, end.isFinite, end > start, end - start <= 26 * 3600 * 1000
        else { throw CoachHealthError.invalidRange }
      }
      // Passive reads must never present an authorization sheet. Only requestAccess may prompt.
      guard HKHealthStore.isHealthDataAvailable() else { throw CoachHealthError.unavailable }
      let day = HKQuery.predicateForSamples(
        withStart: date(fromMs), end: date(untilMs), options: [.strictStartDate])
      var result: [String: Any] = ["denied": [String]()]
      for metric in metrics {
        switch metric {
        case "steps":
          if let steps = try await self.sum(HKQuantityType(.stepCount), .count(), day) {
            result["steps"] = Int(steps.rounded())
          }
        case "distance":
          var meters: Double?
          for type in distanceTypes {
            if let part = try await self.sum(type, .meter(), day) { meters = (meters ?? 0) + part }
          }
          if let meters { result["distanceMeters"] = meters }
        case "active_energy":
          if let kcal = try await self.sum(HKQuantityType(.activeEnergyBurned), .kilocalorie(), day) {
            result["activeKcal"] = kcal
          }
        case "weight":
          if let kg = try await self.latest(HKQuantityType(.bodyMass), .gramUnit(with: .kilo), day) {
            result["weightKg"] = kg
          }
        case "body_fat":
          if let share = try await self.latest(HKQuantityType(.bodyFatPercentage), .percent(), day) {
            result["bodyFatPercent"] = share * 100
          }
        case "waist":
          if let cm = try await self.latest(
            HKQuantityType(.waistCircumference), .meterUnit(with: .centi), day)
          {
            result["waistCm"] = cm
          }
        case "hydration":
          if let ml = try await self.sum(
            HKQuantityType(.dietaryWater), .literUnit(with: .milli), day)
          {
            result["waterMl"] = ml
          }
        case "resting_heart_rate":
          if let bpm = try await self.latest(
            HKQuantityType(.restingHeartRate), .count().unitDivided(by: .minute()), day)
          {
            result["restingHeartRate"] = bpm
          }
        case "sleep":
          result["sleep"] = try await self.asleep(date(sleepFromMs), date(sleepUntilMs))
        case "workouts":
          result["workouts"] = try await self.workouts(day)
        default:
          break
        }
      }
      return result
    }
  }

  private func authorize(_ metrics: [String]) async throws {
    guard HKHealthStore.isHealthDataAvailable() else { throw CoachHealthError.unavailable }
    let types = Set(metrics.flatMap(readTypes))
    if !types.isEmpty { try await store.requestAuthorization(toShare: [], read: types) }
  }

  private func sum(_ type: HKQuantityType, _ unit: HKUnit, _ day: NSPredicate) async throws
    -> Double?
  {
    let query = HKStatisticsQueryDescriptor(
      predicate: .quantitySample(type: type, predicate: day), options: .cumulativeSum)
    do {
      return try await query.result(for: store)?.sumQuantity()?.doubleValue(for: unit)
    } catch let error as HKError where error.code == .errorNoData {
      // A missing total (for example swimming distance) must not hide the other readings.
      return nil
    }
  }

  private func latest(_ type: HKQuantityType, _ unit: HKUnit, _ day: NSPredicate) async throws
    -> Double?
  {
    let query = HKSampleQueryDescriptor(
      predicates: [.quantitySample(type: type, predicate: day)],
      sortDescriptors: [SortDescriptor(\.endDate, order: .reverse)], limit: 1)
    return try await query.result(for: store).first?.quantity.doubleValue(for: unit)
  }

  /// Asleep intervals as start and end pairs, flattened. The watch and the phone can both record
  /// a night, so the intervals may overlap; Coach counts the overlap once.
  private func asleep(_ from: Date, _ until: Date) async throws -> [Double] {
    let query = HKSampleQueryDescriptor(
      predicates: [
        .categorySample(
          type: HKCategoryType(.sleepAnalysis),
          predicate: HKQuery.predicateForSamples(withStart: from, end: until, options: []))
      ],
      sortDescriptors: [SortDescriptor(\.startDate)], limit: nil)
    let asleep = HKCategoryValueSleepAnalysis.allAsleepValues
    return try await query.result(for: store).flatMap { sample -> [Double] in
      guard let value = HKCategoryValueSleepAnalysis(rawValue: sample.value), asleep.contains(value)
      else { return [] }
      return [ms(sample.startDate), ms(sample.endDate)]
    }
  }

  private func workouts(_ day: NSPredicate) async throws -> [[String: Any]] {
    let query = HKSampleQueryDescriptor(
      predicates: [.workout(day)], sortDescriptors: [SortDescriptor(\.startDate)], limit: 50)
    return try await query.result(for: store).map { workout in
      var item: [String: Any] = [
        "id": workout.uuid.uuidString,
        "activity": activity(workout.workoutActivityType),
        "startMs": ms(workout.startDate),
        "endMs": ms(workout.endDate),
        "minutes": workout.duration / 60,
      ]
      let meters = distanceTypes.compactMap {
        workout.statistics(for: $0)?.sumQuantity()?.doubleValue(for: .meter())
      }
      if !meters.isEmpty { item["meters"] = meters.reduce(0, +) }
      return item
    }
  }
}
