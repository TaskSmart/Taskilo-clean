import CryptoKit
import Darwin
import Foundation

private func check(_ condition: @autoclosure () -> Bool, _ message: String) throws {
  if !condition() {
    throw NSError(
      domain: "Archive transfer test", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
  }
}
private func failure(
  _ result: Result<AccountArchiveResponse, AccountArchiveFailure>, _ expected: AccountArchiveFailure
) throws {
  guard case .failure(let value) = result else {
    throw NSError(domain: "Expected failure", code: 1)
  }
  try check(String(describing: value) == String(describing: expected), "Wrong failure")
}
private func download(_ engine: AccountArchiveTransfers, _ id: String, _ url: String) async
  -> Result<AccountArchiveResponse, AccountArchiveFailure>
{
  await withCheckedContinuation { continuation in
    engine.download(id, url: url, headers: ["x-access-key": "synthetic-proxy-key"]) {
      continuation.resume(returning: $0)
    }
  }
}
private func upload(_ engine: AccountArchiveTransfers, _ id: String, _ url: String, _ file: URL)
  async -> Result<AccountArchiveResponse, AccountArchiveFailure>
{
  await withCheckedContinuation { continuation in
    engine.upload(
      id, url: url, file: file.absoluteString,
      headers: ["x-access-key": "synthetic-proxy-key", "x-rakazo-space-id": "space-a"]
    ) { continuation.resume(returning: $0) }
  }
}
private func inventory(_ root: URL) -> [URL] {
  (try? FileManager.default.contentsOfDirectory(
    at: root.appendingPathComponent("TaskiloAccountArchives"), includingPropertiesForKeys: nil))
    ?? []
}

@main struct AccountArchiveTransferTests {
  static func main() async throws {
    let base = CommandLine.arguments[1]
    let cache = FileManager.default.temporaryDirectory.appendingPathComponent(
      UUID().uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: cache, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: cache) }
    let engine = try AccountArchiveTransfers(cache: cache)
    defer { engine.destroy() }
    let source = cache.appendingPathComponent("source.zip")
    let bytes = Data(repeating: 0x35, count: 4 * 1024 * 1024)
    try bytes.write(to: source)
    let id = try engine.reserve()
    let uploaded = try await upload(engine, id, base + "/upload", source).get()
    let body = try JSONSerialization.jsonObject(with: Data(uploaded.body!.utf8)) as! [String: Any]
    try check(body["bytes"] as? Int == bytes.count, "Upload bytes changed")
    let digest = SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
    try check(body["hash"] as? String == digest, "Upload digest changed")
    try check(body["access"] as? String == "synthetic-proxy-key", "Proxy header missing")
    try check(body["space"] as? String == "space-a", "Space header missing")
    try check(body["cookie"] as? String == "", "Cookies sent")
    engine.release(id)

    let exportID = try engine.reserve()
    let exported = try await download(engine, exportID, base + "/download").get()
    let exportedURL = URL(string: exported.uri!)!
    let downloaded = try Data(contentsOf: exportedURL)
    try check(downloaded.count == 3 * 1024 * 1024 + 4, "Download truncated")
    try check(downloaded.prefix(4) == Data([0x50, 0x4b, 3, 4]), "ZIP prefix changed")
    try check(downloaded.dropFirst(4).allSatisfy { $0 == 0x23 }, "Download bytes changed")
    let permissions = try FileManager.default.attributesOfItem(atPath: exportedURL.path)
    try check(
      (permissions[.posixPermissions] as? NSNumber)?.intValue == 0o600, "Download permissions")
    engine.release(exportID)
    try check(
      !FileManager.default.fileExists(atPath: exportedURL.path), "Released archive retained")

    for route in ["redirect", "overflow", "chunked-overflow"] {
      let id = try engine.reserve()
      let result = await upload(engine, id, base + "/" + route, source)
      try failure(result, route == "redirect" ? .redirect : .tooLarge)
      engine.release(id)
    }
    for (route, expected) in [
      ("redirect", AccountArchiveFailure.redirect), ("overflow", .tooLarge),
      ("chunked-overflow", .tooLarge), ("large-zip-header", .tooLarge),
      ("not-zip", .invalidArchive), ("wrong-type", .invalidArchive),
    ] {
      let id = try engine.reserve()
      try failure(await download(engine, id, base + "/" + route), expected)
      engine.release(id)
      try check(inventory(cache).isEmpty, "Failed download retained files")
    }
    let errorID = try engine.reserve()
    let error = try await download(engine, errorID, base + "/error").get()
    try check(
      error.status == 503 && error.body == "{\"error\":\"Cleanup pending\"}" && error.uri == nil,
      "Error response changed")
    engine.release(errorID)

    let cancelled = try engine.reserve()
    engine.cancel(cancelled)
    try failure(await upload(engine, cancelled, base + "/upload", source), .cancelled)
    engine.release(cancelled)
    let released = try engine.reserve()
    engine.release(released)
    try failure(await download(engine, released, base + "/download"), .cancelled)
    let slow = try engine.reserve()
    async let slowResult = download(engine, slow, base + "/slow")
    let partial = cache.appendingPathComponent(
      "TaskiloAccountArchives/" + slow + "/taskilo-export.zip")
    var started = false
    for _ in 0..<500 {
      if let attributes = try? FileManager.default.attributesOfItem(atPath: partial.path),
        let size = attributes[.size] as? NSNumber, size.intValue > 4
      {
        started = true
        break
      }
      try await Task.sleep(for: .milliseconds(10))
    }
    try check(started, "Slow transfer never wrote data")
    engine.cancel(slow)
    try failure(await slowResult, .cancelled)
    engine.release(slow)
    try check(inventory(cache).isEmpty, "Cancelled download retained files")

    let symlink = cache.appendingPathComponent("symlink.zip")
    try FileManager.default.createSymbolicLink(at: symlink, withDestinationURL: source)
    let linkID = try engine.reserve()
    try failure(await upload(engine, linkID, base + "/upload", symlink), .invalidRequest)
    engine.release(linkID)
    let hardlink = cache.appendingPathComponent("hardlink.zip")
    try FileManager.default.linkItem(at: source, to: hardlink)
    let hardID = try engine.reserve()
    try failure(await upload(engine, hardID, base + "/upload", hardlink), .invalidRequest)
    engine.release(hardID)
    try FileManager.default.removeItem(at: hardlink)
    let realDirectory = cache.appendingPathComponent("real", isDirectory: true)
    try FileManager.default.createDirectory(at: realDirectory, withIntermediateDirectories: true)
    let realFile = realDirectory.appendingPathComponent("source.zip")
    try bytes.prefix(32).write(to: realFile)
    let aliasDirectory = cache.appendingPathComponent("alias", isDirectory: true)
    try FileManager.default.createSymbolicLink(
      at: aliasDirectory, withDestinationURL: realDirectory)
    let aliasID = try engine.reserve()
    try failure(
      await upload(
        engine, aliasID, base + "/upload", aliasDirectory.appendingPathComponent("source.zip")),
      .invalidRequest)
    engine.release(aliasID)
    let outside = cache.deletingLastPathComponent().appendingPathComponent(
      UUID().uuidString + ".zip")
    try Data([1, 2, 3]).write(to: outside)
    defer { try? FileManager.default.removeItem(at: outside) }
    let outsideID = try engine.reserve()
    try failure(await upload(engine, outsideID, base + "/upload", outside), .invalidRequest)
    engine.release(outsideID)
    let empty = cache.appendingPathComponent("empty.zip")
    try Data().write(to: empty)
    let emptyID = try engine.reserve()
    try failure(await upload(engine, emptyID, base + "/upload", empty), .invalidRequest)
    engine.release(emptyID)
    let giant = cache.appendingPathComponent("giant.zip")
    FileManager.default.createFile(atPath: giant.path, contents: nil)
    let handle = try FileHandle(forWritingTo: giant)
    try handle.truncate(atOffset: UInt64(AccountArchiveTransfers.fileLimit) + 1)
    try handle.close()
    let giantID = try engine.reserve()
    try failure(await upload(engine, giantID, base + "/upload", giant), .invalidRequest)
    engine.release(giantID)

    let reservations = try (0..<4).map { _ in try engine.reserve() }
    do {
      _ = try engine.reserve()
      throw NSError(domain: "Reservation limit missing", code: 1)
    } catch AccountArchiveFailure.unavailable {}
    for reservation in reservations { engine.release(reservation) }
    for url in [
      "http://example.com/upload", "https://user:pass@example.com/upload",
      "https://example.com/#token", "file:///upload",
    ] {
      do {
        _ = try AccountArchiveTransfers.request(url, headers: [:])
        throw NSError(domain: "Invalid URL accepted", code: 1)
      } catch AccountArchiveFailure.invalidRequest {}
    }
    for headers in [
      ["Cookie": "old"], ["Host": "elsewhere"], ["x-access": "bad\r\nheader"],
      ["x-access": "one", "X-Access": "two"], ["Origin": "https://elsewhere"],
      ["x-rakazo-fake": "one"],
    ] {
      do {
        _ = try AccountArchiveTransfers.request(base, headers: headers)
        throw NSError(domain: "Invalid headers accepted", code: 1)
      } catch AccountArchiveFailure.invalidRequest {}
    }
    do {
      _ = try AccountArchiveTransfers.request("http://192.168.1.2", headers: ["x-access": "secret"])
      throw NSError(domain: "LAN proxy header accepted", code: 1)
    } catch AccountArchiveFailure.invalidRequest {}

    let cookieID = try engine.reserve()
    _ = try await download(engine, cookieID, base + "/set-cookie").get()
    engine.release(cookieID)
    let afterCookie = try engine.reserve()
    let cookieResponse = try await upload(engine, afterCookie, base + "/upload", source).get()
    let cookieBody =
      try JSONSerialization.jsonObject(with: Data(cookieResponse.body!.utf8)) as! [String: Any]
    try check(cookieBody["cookie"] as? String == "", "Server cookie replayed")
    engine.release(afterCookie)
    let (statsData, _) = try await URLSession.shared.data(from: URL(string: base + "/stats")!)
    let stats = try JSONSerialization.jsonObject(with: statsData) as! [[String: Any]]
    try check(
      !stats.contains { $0["target"] as? Bool == true }, "Redirect destination received a request")
    try check(
      stats.filter { $0["path"] as? String == "/upload" }.count == 2,
      "Cancelled or invalid upload reached server")
    try check(inventory(cache).isEmpty, "Transfer directories leaked")
    let retainedID = try engine.reserve()
    let retained = try await download(engine, retainedID, base + "/download").get()
    let retainedURL = URL(string: retained.uri!)!
    let replacement = try AccountArchiveTransfers(cache: cache)
    try check(
      !FileManager.default.fileExists(atPath: retainedURL.path), "Previous process archive survived"
    )
    replacement.destroy()
    engine.release(retainedID)
    let archiveRoot = cache.appendingPathComponent("TaskiloAccountArchives")
    try? FileManager.default.removeItem(at: archiveRoot)
    try FileManager.default.createSymbolicLink(at: archiveRoot, withDestinationURL: realDirectory)
    let withAliasRoot = try AccountArchiveTransfers(cache: cache)
    try check(
      FileManager.default.fileExists(atPath: realFile.path), "Startup followed a stale symlink")
    withAliasRoot.destroy()
    do {
      _ = try withAliasRoot.reserve()
      throw NSError(domain: "Destroyed engine accepted a reservation", code: 1)
    } catch AccountArchiveFailure.unavailable {}
    print(
      "PASS: native upload/download, headers, redirects, bounds, cancellation, file validation, permissions, response errors, cookies and cleanup"
    )
  }
}
