package com.taskilo.accountarchive

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.net.URI
import java.util.Locale
import java.util.UUID
import java.util.concurrent.TimeUnit
import okhttp3.Authenticator
import okhttp3.Call
import okhttp3.CookieJar
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okio.BufferedSink

internal enum class ArchiveFailure { INVALID_REQUEST, CANCELLED, NETWORK, REDIRECT, TOO_LARGE, INVALID_ARCHIVE, UNAVAILABLE }
internal class ArchiveException(val failure: ArchiveFailure) : Exception(failure.name)
internal data class ArchiveResponse(val status: Int, val body: String? = null, val uri: String? = null)
internal data class ArchiveSource(val size: Long, val input: InputStream)

/** Platform operations keep descriptors private and reject aliases before opening a source. */
internal interface ArchiveDisk {
  fun sweep(root: File)
  fun source(cache: File, uri: String): ArchiveSource
  fun destination(directory: File, target: File): OutputStream
  fun remove(directory: File)
}

internal class AccountArchiveTransfers(private val cache: File, private val disk: ArchiveDisk) {
  companion object {
    const val FILE_LIMIT = 4L * 1024 * 1024 * 1024
    const val RESPONSE_LIMIT = 64 * 1024
    private val token = Regex("^[!#$%&'*+.^_`|~0-9A-Za-z-]+$")
    private val reserved = setOf("host", "content-length", "content-type", "transfer-encoding", "connection", "cookie", "cookie2", "set-cookie", "proxy-authorization", "expect", "upgrade", "te", "trailer", "origin", "referer", "via", "forwarded")

    private fun ipv4(host: String): List<Int>? {
      val parts = host.split('.')
      if (parts.size != 4 || parts.any { it.isEmpty() || !it.all { c -> c in '0'..'9' } }) return null
      return parts.map { it.toIntOrNull()?.takeIf { n -> n in 0..255 } ?: return null }
    }
    private fun loopback(host: String): Boolean = host == "localhost" || host == "::1" || ipv4(host)?.first() == 127
    private fun local(host: String): Boolean {
      if (loopback(host) || host.endsWith(".local")) return true
      val n = ipv4(host) ?: return false
      return n[0] == 10 || n[0] == 192 && n[1] == 168 || n[0] == 172 && n[1] in 16..31 || n[0] == 100 && n[1] in 64..127
    }

    fun request(text: String, headers: Map<String, String>): Request.Builder {
      val uri = try { URI(text) } catch (_: Exception) { throw ArchiveException(ArchiveFailure.INVALID_REQUEST) }
      val url = text.toHttpUrlOrNull() ?: throw ArchiveException(ArchiveFailure.INVALID_REQUEST)
      val scheme = uri.scheme?.lowercase(Locale.ROOT)
      // Validate the original spelling too: OkHttp normalizes user info and unusual URL forms.
      if (scheme !in listOf("http", "https") || uri.rawAuthority.isNullOrEmpty() || uri.rawUserInfo != null || uri.rawFragment != null || uri.host.isNullOrEmpty() || scheme == "http" && !local(url.host) || headers.size > 12) throw ArchiveException(ArchiveFailure.INVALID_REQUEST)
      val names = headers.keys.map { it.lowercase(Locale.ROOT) }
      if (names.toSet().size != names.size) throw ArchiveException(ArchiveFailure.INVALID_REQUEST)
      val builder = Request.Builder().url(url).header("Origin", "rakazo://")
      var total = 0
      for ((name, value) in headers) {
        val lower = name.lowercase(Locale.ROOT)
        val managed = lower == "authorization" || lower == "x-rakazo-space-id"
        total += name.length + value.length
        if (lower in reserved || name.length > 256 || !token.matches(name) || value.isEmpty() || value.length > 8192 || total > 24 * 1024 || value.any { it.code !in 32..126 } || !managed && (scheme != "https" && !loopback(url.host) || listOf("proxy-", "sec-", "x-rakazo-", "x-taskilo-", "x-forwarded-").any { lower.startsWith(it) })) throw ArchiveException(ArchiveFailure.INVALID_REQUEST)
        builder.header(name, value)
      }
      return builder
    }
  }

  private val root = File(cache.canonicalFile, "TaskiloAccountArchives")
  private val lock = Any()
  private val transfers = mutableMapOf<String, Transfer>()
  private var destroyed = false
  private val client = OkHttpClient.Builder()
    .followRedirects(false).followSslRedirects(false)
    .cookieJar(CookieJar.NO_COOKIES).cache(null)
    .authenticator(Authenticator.NONE).proxyAuthenticator(Authenticator.NONE)
    .retryOnConnectionFailure(false)
    .connectTimeout(60, TimeUnit.SECONDS).readTimeout(60, TimeUnit.SECONDS)
    .writeTimeout(60, TimeUnit.SECONDS).callTimeout(1, TimeUnit.HOURS).build()

  init { disk.sweep(root) }

  fun reserve(): String = synchronized(lock) {
    if (destroyed || transfers.size >= 4) throw ArchiveException(ArchiveFailure.UNAVAILABLE)
    val id = UUID.randomUUID().toString()
    transfers[id] = Transfer(File(root, id))
    id
  }
  fun cancel(id: String) { synchronized(lock) { transfers[id] }?.cancel() }
  fun release(id: String) { synchronized(lock) { transfers.remove(id) }?.cancel() }
  fun destroy() {
    val previous = synchronized(lock) { destroyed = true; transfers.values.toList().also { transfers.clear() } }
    previous.forEach { it.cancel() }
    client.dispatcher.executorService.shutdown()
    client.connectionPool.evictAll()
  }

  fun upload(id: String, url: String, uri: String, headers: Map<String, String>): ArchiveResponse = run(id, url, headers, uri)
  fun download(id: String, url: String, headers: Map<String, String>): ArchiveResponse = run(id, url, headers, null)

  private fun run(id: String, url: String, headers: Map<String, String>, uri: String?): ArchiveResponse {
    val transfer = synchronized(lock) { transfers[id] } ?: throw ArchiveException(ArchiveFailure.CANCELLED)
    transfer.begin()
    var source: ArchiveSource? = null
    var succeeded = false
    try {
      val builder = request(url, headers)
      if (uri != null) {
        source = disk.source(cache, uri)
        val upload = source
        if (upload.size <= 0 || upload.size > FILE_LIMIT) throw ArchiveException(ArchiveFailure.INVALID_REQUEST)
        transfer.holdSource(upload.input)
        builder.post(object : RequestBody() {
          override fun contentType() = "application/zip".toMediaType()
          override fun contentLength() = upload.size
          override fun isOneShot() = true
          override fun writeTo(sink: BufferedSink) {
            val buffer = ByteArray(16 * 1024)
            var count = 0L
            while (true) {
              transfer.check()
              val read = upload.input.read(buffer)
              if (read < 0) break
              count += read
              if (count > upload.size || count > FILE_LIMIT) throw ArchiveException(ArchiveFailure.TOO_LARGE)
              sink.write(buffer, 0, read)
            }
            if (count != upload.size) throw ArchiveException(ArchiveFailure.INVALID_REQUEST)
          }
        })
      } else builder.get()
      val call = client.newCall(builder.build())
      transfer.launch(call)
      val result = call.execute().use { response ->
        transfer.check()
        if (response.code in 300..399) throw ArchiveException(ArchiveFailure.REDIRECT)
        val download = uri == null && response.isSuccessful
        val limit = if (download) FILE_LIMIT else RESPONSE_LIMIT.toLong()
        val body = response.body ?: throw ArchiveException(ArchiveFailure.NETWORK)
        if (body.contentLength() > limit) throw ArchiveException(ArchiveFailure.TOO_LARGE)
        if (download && body.contentType()?.let { "${it.type}/${it.subtype}" } != "application/zip") throw ArchiveException(ArchiveFailure.INVALID_ARCHIVE)
        val bytes = if (download) null else ByteArrayOutputStream()
        val output = if (download) transfer.openDestination() else bytes!!
        val prefix = ByteArrayOutputStream(4)
        output.use {
          body.byteStream().use { input ->
            val buffer = ByteArray(16 * 1024)
            var count = 0L
            while (true) {
              transfer.check()
              val read = input.read(buffer)
              if (read < 0) break
              count += read
              if (count > limit) throw ArchiveException(ArchiveFailure.TOO_LARGE)
              if (prefix.size() < 4) prefix.write(buffer, 0, minOf(read, 4 - prefix.size()))
              transfer.write(output, buffer, read)
            }
          }
        }
        transfer.check()
        if (download && !listOf(byteArrayOf(80, 75, 3, 4), byteArrayOf(80, 75, 5, 6)).any { it.contentEquals(prefix.toByteArray()) }) throw ArchiveException(ArchiveFailure.INVALID_ARCHIVE)
        ArchiveResponse(response.code, bytes?.toString(Charsets.UTF_8.name()), if (download) transfer.target.toURI().toString() else null)
      }
      transfer.check()
      succeeded = true
      return result
    } catch (error: Exception) {
      transfer.check()
      if (error is ArchiveException) throw error
      throw ArchiveException(ArchiveFailure.NETWORK)
    } finally {
      runCatching { source?.input?.close() }
      transfer.complete(succeeded && uri == null)
    }
  }

  private inner class Transfer(val directory: File) {
    val target = File(directory, "taskilo-export.zip")
    private val state = Any()
    private var started = false
    private var cancelled = false
    private var call: Call? = null
    private var source: InputStream? = null
    private var destination: OutputStream? = null
    fun begin() = synchronized(state) {
      if (started || cancelled) throw ArchiveException(ArchiveFailure.CANCELLED)
      started = true
    }
    fun check() = synchronized(state) { if (cancelled) throw ArchiveException(ArchiveFailure.CANCELLED) }
    fun holdSource(input: InputStream) = synchronized(state) { check(); source = input }
    fun launch(next: Call) = synchronized(state) { check(); call = next }
    fun openDestination(): OutputStream = synchronized(state) {
      check()
      disk.destination(directory, target).also { destination = it }
    }
    fun write(output: OutputStream, bytes: ByteArray, size: Int) = synchronized(state) { check(); output.write(bytes, 0, size) }
    fun complete(keep: Boolean) = synchronized(state) {
      call = null; source = null; destination = null
      if (!keep || cancelled) disk.remove(directory)
    }
    fun cancel() {
      val active = synchronized(state) {
        cancelled = true
        Triple(call, source, destination).also { call = null; source = null; destination = null }
      }
      active.first?.cancel()
      runCatching { active.second?.close() }
      runCatching { active.third?.close() }
      synchronized(state) { disk.remove(directory) }
    }
  }
}
