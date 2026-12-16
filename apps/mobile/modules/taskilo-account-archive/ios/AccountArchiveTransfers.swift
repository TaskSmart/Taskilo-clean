import Darwin
import Foundation

struct AccountArchiveResponse: Sendable {
  let status: Int
  let body: String?
  let uri: String?
}

enum AccountArchiveFailure: Error, Sendable {
  case invalidRequest, cancelled, network, redirect, tooLarge, invalidArchive, unavailable
}

/// A reservation exists before asynchronous work is queued, so cancellation cannot miss startup.
final class AccountArchiveTransfers: @unchecked Sendable {
  static let fileLimit: Int64 = 4 * 1024 * 1024 * 1024
  static let responseLimit = 64 * 1024
  private let cache: URL
  private let root: URL
  private let lock = NSLock()
  private var transfers: [String: AccountArchiveTransfer] = [:]
  private var destroyed = false

  init(cache: URL) throws {
    self.cache = cache.standardizedFileURL
    root = cache.resolvingSymlinksInPath().appendingPathComponent(
      "TaskiloAccountArchives", isDirectory: true)
    // A previous process cannot still own a share or transfer. Remove its private archives.
    var info = stat()
    if lstat(root.path, &info) == 0 { try FileManager.default.removeItem(at: root) }
  }

  deinit { destroy() }

  func reserve() throws -> String {
    try lock.withLock {
      guard !destroyed, transfers.count < 4 else { throw AccountArchiveFailure.unavailable }
      let id = UUID().uuidString
      transfers[id] = AccountArchiveTransfer(
        directory: root.appendingPathComponent(id, isDirectory: true))
      return id
    }
  }

  func upload(
    _ id: String, url: String, file: String, headers: [String: String],
    completion: @escaping @Sendable (Result<AccountArchiveResponse, AccountArchiveFailure>) -> Void
  ) {
    start(id, url: url, file: file, headers: headers, completion: completion)
  }

  func download(
    _ id: String, url: String, headers: [String: String],
    completion: @escaping @Sendable (Result<AccountArchiveResponse, AccountArchiveFailure>) -> Void
  ) {
    start(id, url: url, file: nil, headers: headers, completion: completion)
  }

  private func start(
    _ id: String, url: String, file: String?, headers: [String: String],
    completion: @escaping @Sendable (Result<AccountArchiveResponse, AccountArchiveFailure>) -> Void
  ) {
    guard let transfer = lock.withLock({ transfers[id] }), transfer.begin(completion) else {
      completion(.failure(.cancelled))
      return
    }
    do {
      var request = try Self.request(url, headers: headers)
      var source: URL?
      if let file {
        source = try uploadSource(file)
        request.httpMethod = "POST"
        request.setValue("application/zip", forHTTPHeaderField: "Content-Type")
      } else {
        request.httpMethod = "GET"
        try prepareDownload(transfer)
      }
      let configuration = URLSessionConfiguration.ephemeral
      configuration.httpShouldSetCookies = false
      configuration.httpCookieStorage = nil
      configuration.urlCredentialStorage = nil
      configuration.urlCache = nil
      configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
      configuration.timeoutIntervalForRequest = 60
      configuration.timeoutIntervalForResource = 3600
      let delegate = AccountArchiveDelegate(transfer: transfer, download: source == nil)
      let queue = OperationQueue()
      queue.maxConcurrentOperationCount = 1
      let session = URLSession(
        configuration: configuration, delegate: delegate, delegateQueue: queue)
      let task: URLSessionTask
      if let source {
        task = session.uploadTask(with: request, fromFile: source)
      } else {
        task = session.dataTask(with: request)
      }
      transfer.launch(task: task, session: session)
    } catch let failure as AccountArchiveFailure {
      transfer.finish(.failure(failure))
    } catch {
      transfer.finish(.failure(.invalidRequest))
    }
  }

  private func uploadSource(_ uri: String) throws -> URL {
    guard let url = URL(string: uri), url.isFileURL, url.host == nil || url.host == "",
      !url.path.contains("\0"), !url.pathComponents.contains("..")
    else { throw AccountArchiveFailure.invalidRequest }
    let normalized = url.standardizedFileURL
    let canonicalCache = cache.resolvingSymlinksInPath()
    let candidates = [cache.path, canonicalCache.path]
    guard let base = candidates.first(where: { normalized.path.hasPrefix($0 + "/") }) else {
      throw AccountArchiveFailure.invalidRequest
    }
    let relative = String(normalized.path.dropFirst(base.count + 1))
    let expected = canonicalCache.appendingPathComponent(relative).standardizedFileURL
    guard normalized.resolvingSymlinksInPath().path == expected.path else {
      throw AccountArchiveFailure.invalidRequest
    }
    var info = stat()
    guard lstat(normalized.path, &info) == 0, info.st_mode & S_IFMT == S_IFREG,
      info.st_nlink == 1, info.st_size > 0, info.st_size <= Self.fileLimit
    else { throw AccountArchiveFailure.invalidRequest }
    return normalized
  }

  private func prepareDownload(_ transfer: AccountArchiveTransfer) throws {
    try FileManager.default.createDirectory(
      at: root, withIntermediateDirectories: true,
      attributes: [.posixPermissions: 0o700])
    var info = stat()
    guard lstat(root.path, &info) == 0, info.st_mode & S_IFMT == S_IFDIR else {
      throw AccountArchiveFailure.invalidRequest
    }
    try transfer.prepareFile()
  }

  static func request(_ text: String, headers: [String: String]) throws -> URLRequest {
    guard let components = URLComponents(string: text),
      let scheme = components.scheme?.lowercased(),
      ["https", "http"].contains(scheme), let host = components.host, !host.isEmpty,
      components.user == nil, components.password == nil, components.fragment == nil,
      scheme == "https" || Self.localHost(host),
      let url = components.url, headers.count <= 12
    else { throw AccountArchiveFailure.invalidRequest }
    let names = headers.keys.map { $0.lowercased() }
    let reserved = Set([
      "host", "content-length", "content-type", "transfer-encoding", "connection", "cookie",
      "cookie2", "set-cookie", "proxy-authorization", "expect", "upgrade", "te", "trailer",
      "origin", "referer", "via", "forwarded",
    ])
    guard Set(names).count == names.count else { throw AccountArchiveFailure.invalidRequest }
    var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
    let loopback = Self.loopback(host)
    var total = 0
    for (name, value) in headers {
      total += name.utf8.count + value.utf8.count
      let lower = name.lowercased()
      let managed = lower == "authorization" || lower == "x-rakazo-space-id"
      guard !reserved.contains(lower), name.utf8.count <= 256,
        managed || (scheme == "https" || loopback),
        managed
          || !["proxy-", "sec-", "x-rakazo-", "x-taskilo-", "x-forwarded-"].contains(
            where: lower.hasPrefix),
        name.range(of: "^[!#$%&'*+.^_`|~0-9A-Za-z-]+$", options: .regularExpression) != nil,
        !value.isEmpty, value.utf8.count <= 8192, total <= 24 * 1024,
        value.utf8.allSatisfy({ $0 >= 32 && $0 <= 126 })
      else { throw AccountArchiveFailure.invalidRequest }
      request.setValue(value, forHTTPHeaderField: name)
    }
    request.setValue("rakazo://", forHTTPHeaderField: "Origin")
    request.httpShouldHandleCookies = false
    return request
  }

  private static func loopback(_ raw: String) -> Bool {
    let host = raw.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
    if host == "localhost" || host == "::1" { return true }
    let parts = host.split(separator: ".", omittingEmptySubsequences: false)
    return parts.count == 4 && parts.allSatisfy { UInt8($0) != nil } && UInt8(parts[0]) == 127
  }

  private static func localHost(_ raw: String) -> Bool {
    let host = raw.lowercased().trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
    if loopback(host) || host.hasSuffix(".local") { return true }
    let parts = host.split(separator: ".", omittingEmptySubsequences: false)
    guard parts.count == 4 else { return false }
    let numbers = parts.compactMap { UInt8($0) }
    guard numbers.count == 4 else { return false }
    return numbers[0] == 10 || (numbers[0] == 192 && numbers[1] == 168)
      || (numbers[0] == 172 && (16...31).contains(numbers[1]))
      || (numbers[0] == 100 && (64...127).contains(numbers[1]))
  }

  func cancel(_ id: String) { lock.withLock { transfers[id] }?.cancel() }
  func release(_ id: String) { lock.withLock { transfers.removeValue(forKey: id) }?.release() }
  func destroy() {
    let previous = lock.withLock {
      destroyed = true
      let previous = Array(transfers.values)
      transfers.removeAll()
      return previous
    }
    for transfer in previous { transfer.release() }
  }
}

private final class AccountArchiveTransfer: @unchecked Sendable {
  let directory: URL
  private let lock = NSLock()
  private var begun = false
  private var finished = false
  private var released = false
  private var callback: (@Sendable (Result<AccountArchiveResponse, AccountArchiveFailure>) -> Void)?
  private var task: URLSessionTask?
  private var session: URLSession?
  private var file: FileHandle?
  private var response: HTTPURLResponse?
  private var body = Data()
  private var prefix = Data()
  private var count: Int64 = 0
  var destination: URL { directory.appendingPathComponent("taskilo-export.zip") }

  init(directory: URL) { self.directory = directory }

  func begin(
    _ completion:
      @escaping @Sendable (Result<AccountArchiveResponse, AccountArchiveFailure>) -> Void
  ) -> Bool {
    lock.withLock {
      guard !begun && !finished && !released else { return false }
      begun = true
      callback = completion
      return true
    }
  }

  func prepareFile() throws {
    try lock.withLock {
      guard !finished && !released else { throw AccountArchiveFailure.cancelled }
      // Each UUID directory is exclusive; never reuse another transfer's contents.
      guard mkdir(directory.path, 0o700) == 0 else { throw AccountArchiveFailure.invalidRequest }
      let fd = open(destination.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
      guard fd >= 0 else { throw AccountArchiveFailure.invalidRequest }
      file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
    }
  }

  func launch(task: URLSessionTask, session: URLSession) {
    lock.withLock {
      guard !finished && !released else {
        session.invalidateAndCancel()
        return
      }
      self.task = task
      self.session = session
      task.resume()
    }
  }

  func accept(_ value: URLResponse, download: Bool) throws {
    try lock.withLock {
      guard !finished, let http = value as? HTTPURLResponse else {
        throw AccountArchiveFailure.network
      }
      guard !(300...399).contains(http.statusCode) else { throw AccountArchiveFailure.redirect }
      response = http
      let archive = download && (200...299).contains(http.statusCode)
      let limit =
        archive ? AccountArchiveTransfers.fileLimit : Int64(AccountArchiveTransfers.responseLimit)
      guard value.expectedContentLength <= limit else { throw AccountArchiveFailure.tooLarge }
      if archive {
        let mime = http.value(forHTTPHeaderField: "Content-Type")?.split(separator: ";").first?
          .trimmingCharacters(in: .whitespaces).lowercased()
        guard mime == "application/zip" else { throw AccountArchiveFailure.invalidArchive }
      }
    }
  }

  func receive(_ data: Data, download: Bool) throws {
    try lock.withLock {
      guard !finished, let response else { throw AccountArchiveFailure.cancelled }
      let archive = download && (200...299).contains(response.statusCode)
      let limit =
        archive ? AccountArchiveTransfers.fileLimit : Int64(AccountArchiveTransfers.responseLimit)
      guard Int64(data.count) <= limit - count else { throw AccountArchiveFailure.tooLarge }
      count += Int64(data.count)
      if archive {
        if prefix.count < 4 { prefix.append(data.prefix(4 - prefix.count)) }
        guard let file else { throw AccountArchiveFailure.network }
        try file.write(contentsOf: data)
      } else {
        body.append(data)
      }
    }
  }

  func complete(_ error: Error?, download: Bool) {
    let result: Result<AccountArchiveResponse, AccountArchiveFailure> = lock.withLock {
      guard !finished else { return .failure(.cancelled) }
      guard error == nil, let response else { return .failure(.network) }
      if download && (200...299).contains(response.statusCode) {
        guard prefix == Data([0x50, 0x4b, 0x03, 0x04]) || prefix == Data([0x50, 0x4b, 0x05, 0x06])
        else { return .failure(.invalidArchive) }
        return .success(
          AccountArchiveResponse(
            status: response.statusCode, body: nil, uri: destination.absoluteString))
      }
      return .success(
        AccountArchiveResponse(
          status: response.statusCode, body: String(decoding: body, as: UTF8.self), uri: nil))
    }
    finish(result)
  }

  func finish(_ result: Result<AccountArchiveResponse, AccountArchiveFailure>) {
    let ending = lock.withLock {
      () -> (
        (@Sendable (Result<AccountArchiveResponse, AccountArchiveFailure>) -> Void)?, URLSession?,
        Bool, Result<AccountArchiveResponse, AccountArchiveFailure>
      ) in
      guard !finished else { return (nil, nil, false, result) }
      finished = true
      var delivered = result
      do { try file?.close() } catch { delivered = .failure(.network) }
      file = nil
      let keepFile: Bool
      if case .success(let response) = delivered {
        keepFile = response.uri != nil && !released
      } else {
        keepFile = false
      }
      let previous = callback
      callback = nil
      let previousSession = session
      session = nil
      task = nil
      // Invoke only after unlocking. File-close failures must change the delivered result as well.
      return (previous, previousSession, !keepFile, delivered)
    }
    ending.1?.invalidateAndCancel()
    if ending.2 { try? FileManager.default.removeItem(at: directory) }
    ending.0?(ending.3)
  }

  func cancel() {
    finish(.failure(.cancelled))
    try? FileManager.default.removeItem(at: directory)
  }
  func release() {
    lock.withLock { released = true }
    cancel()
  }
}

private final class AccountArchiveDelegate: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  private let transfer: AccountArchiveTransfer
  private let download: Bool
  init(transfer: AccountArchiveTransfer, download: Bool) {
    self.transfer = transfer
    self.download = download
  }
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
  ) {
    completionHandler(nil)
    transfer.finish(.failure(.redirect))
  }
  func urlSession(
    _ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    do {
      try transfer.accept(response, download: download)
      completionHandler(.allow)
    } catch {
      completionHandler(.cancel)
      transfer.finish(.failure((error as? AccountArchiveFailure) ?? .network))
    }
  }
  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    do { try transfer.receive(data, download: download) } catch {
      transfer.finish(.failure((error as? AccountArchiveFailure) ?? .network))
    }
  }
  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    transfer.complete(error, download: download)
  }
}
