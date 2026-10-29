package expo.modules.p2ptransfer

import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/** A lock with one condition: `sync` runs a block under the lock, `await` / `signalAll` are used inside it. */
class Monitor {
  @PublishedApi internal val lock = ReentrantLock()
  private val changed = lock.newCondition()

  /** Inline, so a block may `return` from the function around it. */
  inline fun <T> sync(block: () -> T): T = lock.withLock(block)

  /** Waits up to `millis` for [signalAll]; only inside [sync]. Returns false when the time ran out. */
  fun await(millis: Long): Boolean = changed.await(millis, TimeUnit.MILLISECONDS)

  fun signalAll() = changed.signalAll()
}
