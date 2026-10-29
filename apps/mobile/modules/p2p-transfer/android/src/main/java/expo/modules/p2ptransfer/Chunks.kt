package expo.modules.p2ptransfer

import java.io.EOFException
import java.io.InputStream
import java.io.OutputStream

/** A readable file of known size, opened afresh (at an offset) for every request. */
interface ByteSource {
  val bytes: Long

  /** A stream positioned `offset` plain bytes into the file. The caller closes it. */
  fun open(offset: Long): InputStream
}

/** Reads and discards `count` bytes; false when the stream ends first. */
fun InputStream.skipFully(count: Long): Boolean {
  var left = count
  val scratch = ByteArray(8192)
  while (left > 0) {
    val skipped = skip(left)
    if (skipped > 0) {
      left -= skipped
    } else {
      val n = read(scratch, 0, minOf(scratch.size.toLong(), left).toInt())
      if (n < 0) return false
      left -= n
    }
  }
  return true
}

/** Reads exactly `length` bytes into `buffer`; the number read is smaller only at the end of the stream. */
fun InputStream.readUpTo(buffer: ByteArray, length: Int): Int {
  var total = 0
  while (total < length) {
    val n = read(buffer, total, length - total)
    if (n < 0) break
    total += n
  }
  return total
}

fun InputStream.readExactly(buffer: ByteArray, length: Int) {
  if (readUpTo(buffer, length) < length) throw EOFException("Stream ended early")
}

/** AES-256-GCM chunk framing of a file on the wire (docs/tech-stack.md 7.5, encryption and chunking). */
object Chunks {
  /** Plain bytes of chunk `index` of a file of `plainBytes` bytes. */
  fun plainLength(plainBytes: Long, index: Int): Int =
    minOf(P2p.CHUNK_BYTES.toLong(), maxOf(0L, plainBytes - index.toLong() * P2p.CHUNK_BYTES)).toInt()

  fun isLast(plainBytes: Long, index: Int): Boolean = index == P2p.chunkCount(plainBytes) - 1

  fun seal(fileKey: ByteArray, nonceBase: ByteArray, itemId: String, plainBytes: Long, index: Int, plain: ByteArray, length: Int): ByteArray =
    P2pCrypto.seal(
      fileKey,
      P2p.chunkNonce(nonceBase, index.toLong()),
      P2p.fileAad(itemId, isLast(plainBytes, index)),
      plain,
      0,
      length,
    )

  fun open(fileKey: ByteArray, nonceBase: ByteArray, itemId: String, plainBytes: Long, index: Int, wire: ByteArray, length: Int): ByteArray =
    P2pCrypto.open(
      fileKey,
      P2p.chunkNonce(nonceBase, index.toLong()),
      P2p.fileAad(itemId, isLast(plainBytes, index)),
      wire,
      0,
      length,
    )

  /**
   * Writes the bytes `[start, end]` of the encrypted file to `out`. `start` is a multiple of
   * `WIRE_CHUNK_BYTES` (a resume starts at a chunk), so only whole chunks are read from the
   * source. `onChunk` gets the plain bytes passed so far. Throws `source_unavailable` when the
   * source is shorter than the size it was hashed with.
   */
  fun writeSealedRange(
    out: OutputStream,
    source: ByteSource,
    fileKey: ByteArray,
    nonceBase: ByteArray,
    itemId: String,
    start: Long,
    end: Long,
    onChunk: (plainBytesDone: Long) -> Unit = {},
  ) {
    val plainBytes = source.bytes
    val firstChunk = (start / P2p.WIRE_CHUNK_BYTES).toInt()
    val chunks = P2p.chunkCount(plainBytes)
    val buffer = ByteArray(P2p.CHUNK_BYTES)
    source.open(firstChunk.toLong() * P2p.CHUNK_BYTES).use { input ->
      for (index in firstChunk until chunks) {
        val wireStart = index.toLong() * P2p.WIRE_CHUNK_BYTES
        if (wireStart > end) break
        val length = plainLength(plainBytes, index)
        if (input.readUpTo(buffer, length) < length) throw P2pError("source_unavailable", "The original is shorter than when it was prepared")
        val wire = seal(fileKey, nonceBase, itemId, plainBytes, index, buffer, length)
        val from = maxOf(start, wireStart) - wireStart
        val to = minOf(end + 1, wireStart + wire.size) - wireStart
        out.write(wire, from.toInt(), (to - from).toInt())
        onChunk(minOf(plainBytes, (index + 1L) * P2p.CHUNK_BYTES))
      }
    }
  }

  /**
   * Reads the encrypted chunks `firstChunk ..` of a file from `input` (a response body that
   * starts at that chunk), opens each and hands the plain bytes to `sink`. Throws
   * `decrypt_failed` on a bad tag, `network_lost` when the stream ends early.
   */
  fun readSealedChunks(
    input: InputStream,
    fileKey: ByteArray,
    nonceBase: ByteArray,
    itemId: String,
    plainBytes: Long,
    firstChunk: Int,
    sink: (plain: ByteArray, chunkIndex: Int) -> Unit,
  ) {
    val chunks = P2p.chunkCount(plainBytes)
    val wire = ByteArray(P2p.WIRE_CHUNK_BYTES)
    for (index in firstChunk until chunks) {
      val length = plainLength(plainBytes, index) + P2p.TAG_BYTES
      if (input.readUpTo(wire, length) < length) throw P2pError("network_lost", "The sender stopped sending")
      sink(open(fileKey, nonceBase, itemId, plainBytes, index, wire, length), index)
    }
  }
}
