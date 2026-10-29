package expo.modules.p2ptransfer

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class ChunksTest {
  private val fileKey = P2pCrypto.deriveFileKey(Vectors.SID, Vectors.keyBytes, "p1")
  private val nonce = Base64Url.decode("AAMGCQwPEhUYGx4h")!!

  private fun sealWhole(data: ByteArray): ByteArray {
    val out = ByteArrayOutputStream()
    val wire = P2p.wireBytes(data.size.toLong())
    Chunks.writeSealedRange(out, ByteArraySource(data), fileKey, nonce, "p1", 0, wire - 1)
    return out.toByteArray()
  }

  private fun openWhole(wire: ByteArray, plainBytes: Long, firstChunk: Int = 0): ByteArray {
    val out = ByteArrayOutputStream()
    Chunks.readSealedChunks(ByteArrayInputStream(wire), fileKey, nonce, "p1", plainBytes, firstChunk) { plain, _ -> out.write(plain) }
    return out.toByteArray()
  }

  @Test fun roundTripsAroundTheChunkBoundaries() {
    for (size in listOf(0, 1, 11, 65_535, 65_536, 65_537, 131_072, 200_000)) {
      val data = patternBytes(size, size + 1)
      val wire = sealWhole(data)
      assertEquals("wire length for $size", P2p.wireBytes(size.toLong()), wire.size.toLong())
      assertArrayEquals("size $size", data, openWhole(wire, size.toLong()))
    }
  }

  @Test fun everyChunkButTheLastIs65552Bytes() {
    val wire = sealWhole(patternBytes(150_000))
    assertEquals(150_000 + 3 * 16, wire.size)
    assertEquals(3, P2p.chunkCount(150_000))
  }

  @Test fun servesAResumeFromAChunkBoundary() {
    val data = patternBytes(200_000, 3)
    val wire = sealWhole(data)
    val total = wire.size.toLong()
    for (chunk in 0 until 4) {
      val start = chunk.toLong() * P2p.WIRE_CHUNK_BYTES
      val out = ByteArrayOutputStream()
      Chunks.writeSealedRange(out, ByteArraySource(data), fileKey, nonce, "p1", start, total - 1)
      assertArrayEquals(wire.copyOfRange(start.toInt(), wire.size), out.toByteArray())
      // The receiver appends the resumed plain bytes to what it already has.
      val resumed = openWhole(out.toByteArray(), data.size.toLong(), chunk)
      assertArrayEquals(data.copyOfRange(chunk * P2p.CHUNK_BYTES, data.size), resumed)
    }
  }

  @Test fun servesAnEndInsideAChunkByCuttingTheOutput() {
    val data = patternBytes(100_000, 4)
    val wire = sealWhole(data)
    val out = ByteArrayOutputStream()
    Chunks.writeSealedRange(out, ByteArraySource(data), fileKey, nonce, "p1", 0, 99)
    assertArrayEquals(wire.copyOf(100), out.toByteArray())
    val second = ByteArrayOutputStream()
    Chunks.writeSealedRange(second, ByteArraySource(data), fileKey, nonce, "p1", P2p.WIRE_CHUNK_BYTES.toLong(), P2p.WIRE_CHUNK_BYTES + 9L)
    assertArrayEquals(wire.copyOfRange(P2p.WIRE_CHUNK_BYTES, P2p.WIRE_CHUNK_BYTES + 10), second.toByteArray())
  }

  @Test fun sealingTheSameChunkTwiceGivesTheSameBytes() {
    val data = patternBytes(70_000, 5)
    assertArrayEquals(sealWhole(data), sealWhole(data))
  }

  @Test fun detectsABitFlipInAnyChunk() {
    val data = patternBytes(150_000, 6)
    val wire = sealWhole(data)
    for (position in listOf(0, 65_535, 65_552, 70_000, wire.size - 1)) {
      val bad = wire.copyOf().also { it[position] = (it[position].toInt() xor 0x01).toByte() }
      val error = assertThrows(P2pError::class.java) { openWhole(bad, data.size.toLong()) }
      assertEquals("flip at $position", "decrypt_failed", error.code)
    }
  }

  @Test fun detectsATruncatedFileByTheLastChunkFlag() {
    val data = patternBytes(150_000, 7)
    val wire = sealWhole(data)
    // Dropping the last chunk and claiming a shorter file: the second chunk was sealed as "not last".
    val shortened = wire.copyOf(2 * P2p.WIRE_CHUNK_BYTES)
    val error = assertThrows(P2pError::class.java) { openWhole(shortened, 2L * P2p.CHUNK_BYTES) }
    assertEquals("decrypt_failed", error.code)
  }

  @Test fun detectsReorderedChunks() {
    val data = patternBytes(2 * P2p.CHUNK_BYTES + 100, 8)
    val wire = sealWhole(data)
    val swapped = ByteArray(wire.size)
    System.arraycopy(wire, P2p.WIRE_CHUNK_BYTES, swapped, 0, P2p.WIRE_CHUNK_BYTES)
    System.arraycopy(wire, 0, swapped, P2p.WIRE_CHUNK_BYTES, P2p.WIRE_CHUNK_BYTES)
    System.arraycopy(wire, 2 * P2p.WIRE_CHUNK_BYTES, swapped, 2 * P2p.WIRE_CHUNK_BYTES, wire.size - 2 * P2p.WIRE_CHUNK_BYTES)
    assertEquals("decrypt_failed", assertThrows(P2pError::class.java) { openWhole(swapped, data.size.toLong()) }.code)
  }

  @Test fun aStreamThatEndsEarlyIsALostNetwork() {
    val data = patternBytes(100_000, 9)
    val wire = sealWhole(data)
    val error = assertThrows(P2pError::class.java) { openWhole(wire.copyOf(wire.size - 5), data.size.toLong()) }
    assertEquals("network_lost", error.code)
  }

  @Test fun aSourceThatShrankIsReportedNotSentShort() {
    val shrunk = object : ByteSource {
      override val bytes = 100_000L
      override fun open(offset: Long) = ByteArrayInputStream(ByteArray(70_000))
    }
    val error = assertThrows(P2pError::class.java) {
      Chunks.writeSealedRange(ByteArrayOutputStream(), shrunk, fileKey, nonce, "p1", 0, P2p.wireBytes(100_000) - 1)
    }
    assertEquals("source_unavailable", error.code)
  }

  @Test fun differentFilesDoNotShareKeystreams() {
    val a = sealWhole(patternBytes(100, 10))
    val otherKey = P2pCrypto.deriveFileKey(Vectors.SID, Vectors.keyBytes, "p2")
    val out = ByteArrayOutputStream()
    Chunks.writeSealedRange(out, ByteArraySource(patternBytes(100, 10)), otherKey, nonce, "p2", 0, P2p.wireBytes(100) - 1)
    assertTrue(!a.contentEquals(out.toByteArray()))
  }
}
