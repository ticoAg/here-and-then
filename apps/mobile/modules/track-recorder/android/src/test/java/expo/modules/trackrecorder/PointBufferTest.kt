package expo.modules.trackrecorder

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class PointBufferTest {
  @get:Rule val folder = TemporaryFolder()

  private fun buffer(): PointBuffer = PointBuffer(File(folder.root, "nested/points.log"))

  private fun p(t: Long) = TrackPoint(t, 35.0 + t * 1e-6, 139.0, 5.0, null, null)

  @Test fun emptyWhenNothingWasWritten() {
    val b = buffer()
    assertEquals(0, b.count())
    assertTrue(b.readGrouped().isEmpty())
  }

  @Test fun appendsAndReadsBackInOrder() {
    val b = buffer()
    b.append("a", listOf(p(1), p(2)))
    b.append("a", listOf(p(3)))
    assertEquals(listOf(p(1), p(2), p(3)), b.readGrouped().single().second)
    assertEquals(3, b.count())
  }

  @Test fun anotherInstanceOnTheSameFileSeesTheSamePoints() {
    buffer().append("a", listOf(p(1)))
    assertEquals(1, buffer().count())
  }

  @Test fun groupsPointsPerTripInOrderOfFirstAppearance() {
    val b = buffer()
    b.append("a", listOf(p(1)))
    b.append("b", listOf(p(2)))
    b.append("a", listOf(p(3)))
    val grouped = b.readGrouped()
    assertEquals(listOf("a", "b"), grouped.map { it.first })
    assertEquals(listOf(p(1), p(3)), grouped[0].second)
    assertEquals(listOf(p(2)), grouped[1].second)
  }

  @Test fun acknowledgeRemovesPointsUpToAndIncludingTheTime() {
    val b = buffer()
    b.append("a", listOf(p(1), p(2), p(3)))
    b.acknowledge("a", 2)
    assertEquals(listOf(p(3)), b.readGrouped().single().second)
  }

  @Test fun acknowledgeLeavesOtherTripsAlone() {
    val b = buffer()
    b.append("a", listOf(p(1)))
    b.append("b", listOf(p(1)))
    b.acknowledge("a", 10)
    val grouped = b.readGrouped()
    assertEquals(listOf("b"), grouped.map { it.first })
  }

  @Test fun acknowledgingEverythingDeletesTheFile() {
    val b = buffer()
    b.append("a", listOf(p(1)))
    b.acknowledge("a", 1)
    assertEquals(0, b.count())
    assertFalse(File(folder.root, "nested/points.log").exists())
  }

  @Test fun acknowledgeOnAMissingFileIsHarmless() {
    buffer().acknowledge("a", 1)
  }

  @Test fun pointsAppendedAfterAnAcknowledgeAreKept() {
    val b = buffer()
    b.append("a", listOf(p(1), p(2)))
    b.acknowledge("a", 2)
    b.append("a", listOf(p(3)))
    assertEquals(listOf(p(3)), b.readGrouped().single().second)
  }

  @Test fun ignoresALineCutShortByACrash() {
    val b = buffer()
    b.append("a", listOf(p(1)))
    // A truncated last line has no line break, even when what is left would parse as a number.
    File(folder.root, "nested/points.log").appendText("a\t2\t35.0\t139.0\t5.0\t\t1.")
    assertEquals(listOf(p(1)), b.readGrouped().single().second)
    // The next append cuts the damaged text off and does not glue onto it.
    b.append("a", listOf(p(3)))
    assertEquals(listOf(p(1), p(3)), b.readGrouped().single().second)
  }

  @Test fun skipsMalformedLinesInTheMiddle() {
    val b = buffer()
    b.append("a", listOf(p(1)))
    File(folder.root, "nested/points.log").appendText("garbage\n")
    b.append("a", listOf(p(2)))
    assertEquals(listOf(p(1), p(2)), b.readGrouped().single().second)
  }

  @Test fun clearEmptiesTheBuffer() {
    val b = buffer()
    b.append("a", listOf(p(1)))
    b.clear()
    assertEquals(0, b.count())
  }
}
