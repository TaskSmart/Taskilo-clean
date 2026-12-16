package com.taskilo.accountarchive

import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.Executors

class TaskiloAccountArchiveModule : Module() {
  private val lock = Any()
  private var engine: AccountArchiveTransfers? = null
  private var destroyed = false
  private val workers = Executors.newFixedThreadPool(2)

  private fun transfers(): AccountArchiveTransfers = synchronized(lock) {
    if (destroyed) throw ArchiveException(ArchiveFailure.UNAVAILABLE)
    engine ?: AccountArchiveTransfers(appContext.reactContext?.cacheDir ?: throw ArchiveException(ArchiveFailure.UNAVAILABLE), AndroidArchiveDisk()).also { engine = it }
  }

  override fun definition() = ModuleDefinition {
    Name("TaskiloAccountArchive")
    OnCreate { runCatching { transfers() } }
    OnDestroy {
      val previous = synchronized(lock) { destroyed = true; engine.also { engine = null } }
      previous?.destroy()
      // Queued jobs still run, observe destruction and settle their promises.
      workers.shutdown()
    }
    Function("reserveTransfer") {
      try { transfers().reserve() } catch (_: Exception) { throw CodedException("ERR_ACCOUNT_ARCHIVE_UNAVAILABLE", "Could not start the transfer.", null) }
    }
    Function("cancelTransfer") { id: String -> synchronized(lock) { engine }?.cancel(id); Unit }
    Function("releaseTransfer") { id: String -> synchronized(lock) { engine }?.release(id); Unit }
    AsyncFunction("uploadArchive") { id: String, url: String, uri: String, headers: Map<String, String>, promise: Promise ->
      execute(promise) { transfers().upload(id, url, uri, headers) }
    }
    AsyncFunction("downloadArchive") { id: String, url: String, headers: Map<String, String>, promise: Promise ->
      execute(promise) { transfers().download(id, url, headers) }
    }
  }

  private fun execute(promise: Promise, action: () -> ArchiveResponse) {
    try {
      workers.execute {
        try {
          val result = action()
          promise.resolve(buildMap<String, Any> {
            put("status", result.status)
            result.body?.let { put("body", it) }
            result.uri?.let { put("uri", it) }
          })
        } catch (error: Exception) { reject(promise, error) }
      }
    } catch (error: Exception) { reject(promise, error) }
  }

  private fun reject(promise: Promise, error: Exception) {
    val failure = (error as? ArchiveException)?.failure ?: ArchiveFailure.UNAVAILABLE
    val message = when (failure) {
      ArchiveFailure.CANCELLED -> "Transfer cancelled."
      ArchiveFailure.REDIRECT -> "The server redirected the transfer."
      ArchiveFailure.TOO_LARGE -> "The transfer exceeded the size limit."
      ArchiveFailure.INVALID_ARCHIVE -> "Invalid account archive"
      ArchiveFailure.NETWORK -> "Could not reach the server"
      else -> "Could not start the transfer."
    }
    // Never bridge platform errors, which can contain a one-use export URL or credentials.
    promise.reject("ERR_ACCOUNT_ARCHIVE_${failure.name}", message, null)
  }
}
