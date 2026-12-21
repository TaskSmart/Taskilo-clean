package com.rakazo.notifications

import java.net.URI

/** Validate again at the native boundary, including after decrypting saved settings. */
internal fun allowedNotificationHeaders(endpoint: String, headers: Map<String, String>): Boolean {
  if (headers.isEmpty()) return true
  val uri = runCatching { URI(endpoint) }.getOrNull() ?: return false
  val host = uri.host?.lowercase()?.removeSurrounding("[", "]") ?: return false
  val local = host == "localhost" || host == "::1" || Regex("""^127(?:\.\d{1,3}){3}$""").matches(host)
  if (uri.rawUserInfo != null || !(uri.scheme == "https" || (uri.scheme == "http" && local))) return false
  if (headers.size > 8 || headers.keys.map { it.lowercase() }.toSet().size != headers.size) return false
  val reserved = setOf("authorization", "proxy-authorization", "cookie", "host", "content-length", "content-type", "transfer-encoding", "connection", "keep-alive", "upgrade", "te", "trailer", "expect", "origin", "referer", "cookie2", "set-cookie", "via", "forwarded")
  return headers.all { (name, value) ->
    val lower = name.lowercase()
    name.length in 1..256 && Regex("""[!#$%&'*+.^_`|~0-9A-Za-z-]+""").matches(name) &&
      lower !in reserved && listOf("proxy-", "sec-", "x-rakazo-", "x-taskilo-", "x-forwarded-").none { lower.startsWith(it) } &&
      value.length in 1..1024 && value.all { it.code in 32..126 }
  }
}
