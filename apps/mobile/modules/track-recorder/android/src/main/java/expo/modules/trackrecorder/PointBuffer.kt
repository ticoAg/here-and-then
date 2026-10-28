package expo.modules.trackrecorder

import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/**
 * The points recorded natively and not yet written to the database by JS. An append-only text
 * file (see `PointCodec`), so it survives the JS runtime, the app process and the service dying.
 *
 * Points leave the buffer only through `acknowledge`, which JS calls after it stored them. A
 * crash between storing and acknowledging delivers the points again; JS writes them with
 * insert-or-ignore, so that is harmless.
 *
 * The service and the module use separate instances of this class on the same file inside one
 * process, hence the process-wide lock.
 */
class PointBuffer(private val file: File) {
  fun append(tripId: String, points: List<TrackPoint>) {
    if (points.isEmpty()) return
    val bytes = points.joinToString("") { PointCodec.encode(tripId, it) }.toByteArray(StandardCharsets.UTF_8)
    synchronized(LOCK) {
      file.parentFile?.mkdirs()
      dropIncompleteTail()
      FileOutputStream(file, true).use { it.write(bytes) }
    }
  }

  /**
   * A crash in the middle of a write leaves text without a line break at the end of the file.
   * Cut it off before appending, so the next point does not glue onto it, and so a half-written
   * number is never read as a complete one.
   */
  private fun dropIncompleteTail() {
    if (!file.exists()) return
    RandomAccessFile(file, "rw").use { raf ->
      val length = raf.length()
      if (length == 0L) return
      raf.seek(length - 1)
      if (raf.read() == '\n'.code) return
      var keep = length - 1
      while (keep > 0) {
        raf.seek(keep - 1)
        if (raf.read() == '\n'.code) break
        keep--
      }
      raf.setLength(keep)
    }
  }

  /** Every complete, well-formed line, oldest first. */
  fun readAll(): List<Pair<String, TrackPoint>> = synchronized(LOCK) { readLocked() }

  /** The buffered points per trip, in order of first appearance, each trip's points by time. */
  fun readGrouped(): List<Pair<String, List<TrackPoint>>> {
    val grouped = LinkedHashMap<String, MutableList<TrackPoint>>()
    for ((tripId, point) in readAll()) grouped.getOrPut(tripId) { mutableListOf() }.add(point)
    return grouped.map { (tripId, points) -> tripId to points.sortedBy { it.t } }
  }

  fun count(): Int = readAll().size

  /** Drops the points of `tripId` recorded at or before `upToT`. Other trips are untouched. */
  fun acknowledge(tripId: String, upToT: Long) {
    synchronized(LOCK) {
      if (!file.exists()) return
      val keep = readLocked().filterNot { (id, point) -> id == tripId && point.t <= upToT }
      if (keep.isEmpty()) {
        file.delete()
        return
      }
      val temp = File(file.parentFile, file.name + ".tmp")
      val bytes = keep.joinToString("") { (id, point) -> PointCodec.encode(id, point) }
        .toByteArray(StandardCharsets.UTF_8)
      temp.writeBytes(bytes)
      Files.move(temp.toPath(), file.toPath(), StandardCopyOption.REPLACE_EXISTING)
    }
  }

  fun clear() {
    synchronized(LOCK) { file.delete() }
  }

  private fun readLocked(): List<Pair<String, TrackPoint>> {
    if (!file.exists()) return emptyList()
    val text = String(file.readBytes(), StandardCharsets.UTF_8)
    val lines = text.split('\n').toMutableList()
    // Text after the last line break was cut short by a crash: it is not a complete line.
    lines.removeAt(lines.size - 1)
    return lines.mapNotNull { PointCodec.decode(it) }
  }

  private companion object {
    val LOCK = Any()
  }
}
