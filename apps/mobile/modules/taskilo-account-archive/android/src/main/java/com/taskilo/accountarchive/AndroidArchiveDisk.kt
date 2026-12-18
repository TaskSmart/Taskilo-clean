package com.taskilo.accountarchive

import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.OutputStream
import java.net.URI

internal class AndroidArchiveDisk : ArchiveDisk {
  override fun sweep(root: File) = remove(root)

  override fun remove(directory: File) {
    val info = try { Os.lstat(directory.path) } catch (error: ErrnoException) {
      if (error.errno == OsConstants.ENOENT) return
      throw error
    }
    // Do not walk a stale symlink into another cache directory.
    if (OsConstants.S_ISDIR(info.st_mode)) {
      val children = directory.listFiles() ?: throw ArchiveException(ArchiveFailure.UNAVAILABLE)
      children.forEach { remove(it) }
    }
    Os.remove(directory.path)
  }

  override fun source(cache: File, uri: String): ArchiveSource {
    val parsed = try { URI(uri) } catch (_: Exception) { throw ArchiveException(ArchiveFailure.INVALID_REQUEST) }
    val path = parsed.path ?: throw ArchiveException(ArchiveFailure.INVALID_REQUEST)
    if (parsed.scheme != "file" || !parsed.rawAuthority.isNullOrEmpty() || parsed.rawQuery != null || parsed.rawFragment != null || path.contains('\u0000') || path.split('/').contains("..")) throw ArchiveException(ArchiveFailure.INVALID_REQUEST)
    val file = File(path).absoluteFile
    val canonicalCache = cache.canonicalFile
    val base = listOf(cache.absoluteFile, canonicalCache).firstOrNull { file.path.startsWith(it.path + File.separator) } ?: throw ArchiveException(ArchiveFailure.INVALID_REQUEST)
    val expected = File(canonicalCache, file.path.removePrefix(base.path + File.separator)).absoluteFile
    if (file.canonicalFile != expected) throw ArchiveException(ArchiveFailure.INVALID_REQUEST)
    val before = Os.lstat(file.path)
    if (!OsConstants.S_ISREG(before.st_mode) || before.st_nlink != 1L || before.st_size <= 0 || before.st_size > AccountArchiveTransfers.FILE_LIMIT) throw ArchiveException(ArchiveFailure.INVALID_REQUEST)
    val fd = Os.open(file.path, OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW or OsConstants.O_NONBLOCK, 0)
    try {
      val opened = Os.fstat(fd)
      if (!OsConstants.S_ISREG(opened.st_mode) || opened.st_nlink != 1L || before.st_dev != opened.st_dev || before.st_ino != opened.st_ino || before.st_size != opened.st_size || file.canonicalFile != expected) throw ArchiveException(ArchiveFailure.INVALID_REQUEST)
      return ArchiveSource(opened.st_size, FileInputStream(fd))
    } catch (error: Exception) {
      Os.close(fd)
      throw error
    }
  }

  override fun destination(directory: File, target: File): OutputStream {
    val root = directory.parentFile ?: throw ArchiveException(ArchiveFailure.UNAVAILABLE)
    try { Os.mkdir(root.path, 448) } catch (error: ErrnoException) {
      if (error.errno != OsConstants.EEXIST) throw error
    }
    if (!OsConstants.S_ISDIR(Os.lstat(root.path).st_mode) || root.canonicalFile != root.absoluteFile) throw ArchiveException(ArchiveFailure.UNAVAILABLE)
    Os.chmod(root.path, 448)
    Os.mkdir(directory.path, 448)
    val fd = Os.open(target.path, OsConstants.O_WRONLY or OsConstants.O_CREAT or OsConstants.O_EXCL or OsConstants.O_NOFOLLOW, 384)
    return FileOutputStream(fd)
  }
}
