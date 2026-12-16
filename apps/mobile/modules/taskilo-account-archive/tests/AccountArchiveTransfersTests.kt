package com.taskilo.accountarchive

import java.io.File
import java.io.OutputStream
import java.net.URI
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.StandardOpenOption
import java.nio.file.attribute.PosixFilePermissions
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** Real JVM file IO exercises the transport without starting an Android app. */
private class JvmArchiveDisk : ArchiveDisk {
  override fun sweep(root: File) = remove(root)
  override fun remove(directory: File) {
    val path = directory.toPath()
    if (!Files.exists(path, NOFOLLOW_LINKS)) return
    if (Files.isDirectory(path, NOFOLLOW_LINKS)) directory.listFiles()!!.forEach { remove(it) }
    Files.delete(path)
  }
  override fun source(cache: File, uri: String): ArchiveSource {
    val parsed = URI(uri)
    val file = File(parsed)
    val path = file.toPath()
    if (!file.canonicalPath.startsWith(cache.canonicalPath + File.separator) || file.canonicalFile != file.absoluteFile || !Files.isRegularFile(path, NOFOLLOW_LINKS) || (Files.getAttribute(path, "unix:nlink", NOFOLLOW_LINKS) as Number).toInt() != 1) throw ArchiveException(ArchiveFailure.INVALID_REQUEST)
    return ArchiveSource(Files.size(path), Files.newInputStream(path))
  }
  override fun destination(directory: File, target: File): OutputStream {
    Files.createDirectories(directory.parentFile.toPath(), PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")))
    Files.createDirectory(directory.toPath(), PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------")))
    Files.createFile(target.toPath(), PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------")))
    return Files.newOutputStream(target.toPath(), StandardOpenOption.WRITE)
  }
}

private fun fail(expected: ArchiveFailure, action: () -> Unit) {
  try { action() } catch (error: ArchiveException) {
    check(error.failure == expected) { "Expected $expected, received ${error.failure}" }
    return
  }
  error("Expected $expected")
}

fun main(args: Array<String>) {
  val endpoint = args.single()
  val cache = Files.createTempDirectory("taskilo-archive-kotlin-").toFile().canonicalFile
  val engine = AccountArchiveTransfers(cache, JvmArchiveDisk())
  val executor = Executors.newSingleThreadExecutor()
  val headers = mapOf("Authorization" to "Bearer synthetic", "x-rakazo-space-id" to "synthetic-space", "X-Access-Key" to "synthetic-proxy")
  fun download(route: String): ArchiveResponse {
    val id = engine.reserve()
    try { return engine.download(id, endpoint + route, headers) }
    finally { engine.release(id) }
  }
  try {
    val bytes = ByteArray(4 * 1024 * 1024) { (it % 251).toByte() }
    val file = File(cache, "archive.zip").also { it.writeBytes(bytes) }
    val hash = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
    var id = engine.reserve()
    val uploaded = engine.upload(id, endpoint + "/upload", file.toURI().toString(), headers)
    check(uploaded.status == 200 && uploaded.body!!.contains("\"bytes\":4194304") && uploaded.body.contains(hash) && uploaded.body.contains("synthetic-proxy") && uploaded.body.contains("synthetic-space"))
    engine.release(id)
    id = engine.reserve()
    val downloaded = engine.download(id, endpoint + "/download", headers)
    val target = File(URI(downloaded.uri!!))
    check(target.length() == 3 * 1024 * 1024 + 4L)
    target.inputStream().use { input ->
      check(input.readNBytes(4).contentEquals(byteArrayOf(80, 75, 3, 4)))
      check(input.readAllBytes().all { it == 0x23.toByte() })
    }
    check(Files.getPosixFilePermissions(target.toPath()) == PosixFilePermissions.fromString("rw-------"))
    fail(ArchiveFailure.CANCELLED) { engine.download(id, endpoint + "/download", headers) }
    check(target.exists())
    engine.release(id)
    check(!target.exists())
    fail(ArchiveFailure.REDIRECT) { download("/redirect") }
    id = engine.reserve()
    fail(ArchiveFailure.REDIRECT) { engine.upload(id, endpoint + "/redirect", file.toURI().toString(), headers) }
    engine.release(id)
    for (route in listOf("/overflow", "/chunked-overflow", "/large-zip-header")) fail(ArchiveFailure.TOO_LARGE) { download(route) }
    for (route in listOf("/wrong-type", "/not-zip")) fail(ArchiveFailure.INVALID_ARCHIVE) { download(route) }
    val rejected = download("/error")
    check(rejected.status == 503 && rejected.body == "{\"error\":\"Cleanup pending\"}")
    download("/set-cookie")
    id = engine.reserve()
    check(engine.upload(id, endpoint + "/upload", file.toURI().toString(), headers).body!!.contains("\"cookie\":\"\""))
    engine.release(id)
    id = engine.reserve()
    engine.cancel(id)
    fail(ArchiveFailure.CANCELLED) { engine.download(id, endpoint + "/download", headers) }
    engine.release(id)
    id = engine.reserve()
    engine.release(id)
    fail(ArchiveFailure.CANCELLED) { engine.upload(id, endpoint + "/upload", file.toURI().toString(), headers) }
    id = engine.reserve()
    val activeId = id
    val active = executor.submit<ArchiveFailure> {
      try { engine.download(activeId, endpoint + "/slow", headers); error("Cancellation missed") }
      catch (error: ArchiveException) { error.failure }
    }
    val partial = File(cache, "TaskiloAccountArchives/$id/taskilo-export.zip")
    val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5)
    while (partial.length() <= 4 && System.nanoTime() < deadline) Thread.sleep(10)
    check(partial.length() > 4)
    engine.cancel(id)
    check(active.get(5, TimeUnit.SECONDS) == ArchiveFailure.CANCELLED)
    check(!partial.parentFile.exists())
    engine.release(id)
    val reservations = (1..4).map { engine.reserve() }
    fail(ArchiveFailure.UNAVAILABLE) { engine.reserve() }
    reservations.forEach { engine.release(it) }
    val empty = File(cache, "empty.zip").also { it.writeBytes(byteArrayOf()) }
    val sparse = File(cache, "oversized.zip")
    java.io.RandomAccessFile(sparse, "rw").use { it.setLength(AccountArchiveTransfers.FILE_LIMIT + 1) }
    val alias = File(cache, "alias.zip")
    Files.createSymbolicLink(alias.toPath(), file.toPath())
    val hardlink = File(cache, "hardlink.zip")
    Files.createLink(hardlink.toPath(), file.toPath())
    for (invalid in listOf(empty, sparse, alias, hardlink)) {
      id = engine.reserve()
      fail(ArchiveFailure.INVALID_REQUEST) { engine.upload(id, endpoint + "/upload", invalid.toURI().toString(), headers) }
      engine.release(id)
    }
    Files.delete(hardlink.toPath())
    for (url in listOf("https://user:pass@example.com/export", "https://example.com/export#token", "http://example.com/export", "file:///tmp/archive", "http://127.0.0.999/export", "https://@example.com/")) fail(ArchiveFailure.INVALID_REQUEST) { AccountArchiveTransfers.request(url, emptyMap()) }
    for (name in listOf("Cookie", "Host", "Origin", "Content-Length", "Proxy-Authorization", "Sec-Fetch-Site", "X-Rakazo-Actor", "X-Taskilo-Actor", "X-Forwarded-Host", "bad header")) fail(ArchiveFailure.INVALID_REQUEST) { AccountArchiveTransfers.request(endpoint, mapOf(name to "value")) }
    fail(ArchiveFailure.INVALID_REQUEST) { AccountArchiveTransfers.request(endpoint, mapOf("Authorization" to "a", "authorization" to "b")) }
    fail(ArchiveFailure.INVALID_REQUEST) { AccountArchiveTransfers.request(endpoint, mapOf("X-Key" to "value\r\nCookie: secret")) }
    fail(ArchiveFailure.INVALID_REQUEST) { AccountArchiveTransfers.request("http://192.168.0.2", mapOf("X-Key" to "secret")) }
    AccountArchiveTransfers.request("http://192.168.0.2", mapOf("Authorization" to "Bearer synthetic"))
    val stats = URI(endpoint + "/stats").toURL().readText()
    check(!stats.contains("\"target\":true") && !stats.contains("old-session") && Regex("\"path\":\"/upload\"").findAll(stats).count() == 2)
    check(File(cache, "TaskiloAccountArchives").listFiles()?.isEmpty() != false)
    engine.destroy()
    fail(ArchiveFailure.UNAVAILABLE) { engine.reserve() }
    val staleRoot = File(cache, "TaskiloAccountArchives")
    val outside = File(cache, "preserved").also { it.mkdir() }
    val preserved = File(outside, "keep").also { it.writeText("keep") }
    JvmArchiveDisk().remove(staleRoot)
    Files.createSymbolicLink(staleRoot.toPath(), outside.toPath())
    val replacement = AccountArchiveTransfers(cache, JvmArchiveDisk())
    check(preserved.readText() == "keep" && !Files.exists(staleRoot.toPath(), NOFOLLOW_LINKS))
    replacement.destroy()
    println("Android archive transport tests passed")
  } finally {
    executor.shutdownNow()
    engine.destroy()
    JvmArchiveDisk().remove(cache)
  }
}
