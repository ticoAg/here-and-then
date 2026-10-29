package expo.modules.p2ptransfer

import java.util.concurrent.ThreadFactory

/** Where the module writes what went wrong on a thread nobody is waiting for (Logcat on a phone, nothing in unit tests). */
typealias P2pLogger = (message: String, error: Throwable?) -> Unit

val NO_LOG: P2pLogger = { _, _ -> }

/**
 * Threads of the module. An exception that escapes a thread of an `Executor` ends the whole
 * process on Android (the default handler is the crash reporter), so every thread the module
 * starts has its own handler: it logs, then lets the owner end the session.
 */
object P2pThreads {
  /** A daemon thread named `name` whose uncaught exception is logged and handed to [onUncaught]. */
  fun newThread(name: String, log: P2pLogger, onUncaught: (Throwable) -> Unit, task: Runnable): Thread =
    Thread(task, name).apply {
      isDaemon = true
      setUncaughtExceptionHandler { thread, error ->
        log("Uncaught ${error.javaClass.simpleName} in ${thread.name}", error)
        try {
          onUncaught(error)
        } catch (second: Throwable) {
          log("The handler of ${thread.name} failed too", second)
        }
      }
    }

  fun factory(name: String, log: P2pLogger, onUncaught: (Throwable) -> Unit): ThreadFactory =
    ThreadFactory { task -> newThread(name, log, onUncaught, task) }
}
