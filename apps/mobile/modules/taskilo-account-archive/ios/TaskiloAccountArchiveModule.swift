import ExpoModulesCore
import Foundation

public final class TaskiloAccountArchiveModule: Module, @unchecked Sendable {
  private let lock = NSLock()
  private var engine: AccountArchiveTransfers?
  private var destroyed = false

  private func transfers() throws -> AccountArchiveTransfers {
    try lock.withLock {
      guard !destroyed else { throw AccountArchiveFailure.unavailable }
      if let engine { return engine }
      guard let cache = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
      else {
        throw AccountArchiveFailure.unavailable
      }
      let created = try AccountArchiveTransfers(cache: cache)
      engine = created
      return created
    }
  }

  public func definition() -> ModuleDefinition {
    Name("TaskiloAccountArchive")
    OnCreate { _ = try? self.transfers() }
    OnDestroy {
      let previous = self.lock.withLock {
        self.destroyed = true
        let previous = self.engine
        self.engine = nil
        return previous
      }
      previous?.destroy()
    }
    Function("reserveTransfer") { () throws -> String in
      do { return try self.transfers().reserve() } catch {
        throw Exception(
          name: "AccountArchiveUnavailable", description: "Could not start the transfer.",
          code: "ERR_ACCOUNT_ARCHIVE_UNAVAILABLE")
      }
    }
    Function("cancelTransfer") { (id: String) in
      self.lock.withLock { self.engine }?.cancel(id)
    }
    Function("releaseTransfer") { (id: String) in
      self.lock.withLock { self.engine }?.release(id)
    }
    AsyncFunction("uploadArchive") {
      (id: String, url: String, uri: String, headers: [String: String], promise: Promise) in
      do {
        try self.transfers().upload(id, url: url, file: uri, headers: headers) { result in
          Self.settle(result, promise: promise)
        }
      } catch { Self.settle(.failure(.unavailable), promise: promise) }
    }
    AsyncFunction("downloadArchive") {
      (id: String, url: String, headers: [String: String], promise: Promise) in
      do {
        try self.transfers().download(id, url: url, headers: headers) { result in
          Self.settle(result, promise: promise)
        }
      } catch { Self.settle(.failure(.unavailable), promise: promise) }
    }
  }

  private static func settle(
    _ result: Result<AccountArchiveResponse, AccountArchiveFailure>, promise: Promise
  ) {
    switch result {
    case .success(let response):
      var value: [String: Any] = ["status": response.status]
      if let body = response.body { value["body"] = body }
      if let uri = response.uri { value["uri"] = uri }
      promise.resolve(value)
    case .failure(let error):
      let code: String
      let message: String
      switch error {
      case .cancelled: (code, message) = ("CANCELLED", "Transfer cancelled.")
      case .redirect: (code, message) = ("REDIRECT", "The server redirected the transfer.")
      case .tooLarge: (code, message) = ("TOO_LARGE", "The transfer exceeded the size limit.")
      case .invalidArchive: (code, message) = ("INVALID_ARCHIVE", "Invalid account archive")
      case .invalidRequest: (code, message) = ("INVALID_REQUEST", "Could not start the transfer.")
      case .network: (code, message) = ("NETWORK", "Could not reach the server")
      case .unavailable: (code, message) = ("UNAVAILABLE", "Could not start the transfer.")
      }
      // Platform errors may contain a token-bearing URL. Only constant messages cross the bridge.
      promise.reject("ERR_ACCOUNT_ARCHIVE_" + code, message)
    }
  }
}
