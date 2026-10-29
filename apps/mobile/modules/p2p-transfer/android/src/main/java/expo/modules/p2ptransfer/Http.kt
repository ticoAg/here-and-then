package expo.modules.p2ptransfer

import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketTimeoutException
import java.util.Collections
import java.util.concurrent.ExecutorService

/**
 * Plain HTTP/1.1 over sockets (docs/tech-stack.md 7.5: own sockets, no cleartext-traffic flag).
 * Strict by design: one request per connection (`Connection: close`), a request head of at most
 * 16 KiB, a body only with `Content-Length` and at most one wire chunk, no chunked encoding.
 */
object Http {
  const val MAX_HEAD_BYTES = 16 * 1024
  const val MAX_HEADERS = 64
  const val MAX_PATH_CHARS = 512

  /** A request head must arrive within this long in total, however slowly the bytes trickle in (slowloris). */
  const val HEAD_DEADLINE_MS = 5_000L

  /** The body (at most one wire chunk) gets this long from the end of the head. */
  const val BODY_DEADLINE_MS = 10_000L

  class Request(
    val method: String,
    /** The path without the query, percent-decoded. */
    val path: String,
    val query: Map<String, String>,
    /** Header names in lower case. */
    val headers: Map<String, String>,
    val body: ByteArray,
    /** The address the connection came from (set by the server, never by the client). */
    val remote: String = "",
  ) {
    fun header(name: String): String? = headers[name.lowercase()]

    fun from(address: String) = Request(method, path, query, headers, body, address)
  }

  /** A response. `stream` writes exactly `contentLength` body bytes when set. */
  class Response(
    val status: Int,
    val headers: Map<String, String> = emptyMap(),
    val body: ByteArray = ByteArray(0),
    val contentLength: Long = body.size.toLong(),
    val stream: ((OutputStream) -> Unit)? = null,
  )

  fun reason(status: Int): String = when (status) {
    200 -> "OK"
    206 -> "Partial Content"
    400 -> "Bad Request"
    401 -> "Unauthorized"
    403 -> "Forbidden"
    404 -> "Not Found"
    408 -> "Request Timeout"
    409 -> "Conflict"
    410 -> "Gone"
    413 -> "Payload Too Large"
    416 -> "Range Not Satisfiable"
    422 -> "Unprocessable Content"
    425 -> "Too Early"
    503 -> "Service Unavailable"
    else -> if (status in 200..299) "OK" else "Error"
  }

  /** Reads bytes up to and including the blank line that ends a head; refuses a head longer than the limit. */
  fun readHead(input: InputStream): String {
    val buffer = ByteArrayOutputStream()
    var state = 0 // how much of CR LF CR LF has just been seen
    while (true) {
      val b = input.read()
      if (b < 0) throw if (buffer.size() == 0) EOFException("Connection closed") else P2pError("invalid_payload", "Truncated head")
      buffer.write(b)
      if (buffer.size() > MAX_HEAD_BYTES) throw P2pError("invalid_payload", "Head too long")
      state = when {
        b == '\r'.code && (state == 0 || state == 2) -> state + 1
        b == '\n'.code && (state == 1 || state == 3) -> state + 1
        b == '\r'.code -> 1
        else -> 0
      }
      if (state == 4) break
    }
    // ISO-8859-1 keeps every byte as one char; non-ASCII in a header is refused by the checks below.
    return String(buffer.toByteArray(), Charsets.ISO_8859_1)
  }

  private val TOKEN = Regex("^[!#$%&'*+.^_`|~0-9A-Za-z-]+$")

  /** Header lines after the first line of a head; names in lower case. */
  fun parseHeaders(lines: List<String>): Map<String, String> {
    if (lines.size > MAX_HEADERS) throw P2pError("invalid_payload", "Too many headers")
    val headers = LinkedHashMap<String, String>()
    for (line in lines) {
      val colon = line.indexOf(':')
      if (colon < 1 || line[0] == ' ' || line[0] == '\t') throw P2pError("invalid_payload", "Malformed header")
      val name = line.substring(0, colon)
      if (!TOKEN.matches(name)) throw P2pError("invalid_payload", "Malformed header name")
      val value = line.substring(colon + 1).trim(' ', '\t')
      if (value.any { it.code < 0x20 && it != '\t' || it.code == 0x7f }) throw P2pError("invalid_payload", "Control character in header")
      val key = name.lowercase()
      if (headers.containsKey(key)) throw P2pError("invalid_payload", "Duplicate header $key")
      headers[key] = value
    }
    return headers
  }

  fun splitHead(head: String): Pair<String, List<String>> {
    val lines = head.removeSuffix("\r\n\r\n").split("\r\n")
    if (lines.any { it.contains('\n') || it.contains('\r') }) throw P2pError("invalid_payload", "Bare line break")
    return lines.first() to lines.drop(1)
  }

  fun parseQuery(raw: String): Map<String, String> {
    if (raw.isEmpty()) return emptyMap()
    val out = LinkedHashMap<String, String>()
    for (pair in raw.split('&')) {
      if (pair.isEmpty()) continue
      val eq = pair.indexOf('=')
      val name = P2p.decodeUriComponent(if (eq < 0) pair else pair.substring(0, eq)) ?: throw P2pError("invalid_payload", "Bad query")
      val value = P2p.decodeUriComponent(if (eq < 0) "" else pair.substring(eq + 1)) ?: throw P2pError("invalid_payload", "Bad query")
      if (out.containsKey(name)) throw P2pError("invalid_payload", "Duplicate query parameter")
      out[name] = value
    }
    return out
  }

  /**
   * Parses one request from the stream; throws `invalid_payload` (400) for anything malformed.
   * [beforeBody] runs once the head is valid and before the body is read (the server starts the
   * body's deadline there).
   */
  fun parseRequest(input: InputStream, beforeBody: () -> Unit = {}): Request {
    val (requestLine, headerLines) = splitHead(readHead(input))
    val parts = requestLine.split(' ')
    if (parts.size != 3) throw P2pError("invalid_payload", "Malformed request line")
    val (method, target, version) = parts
    if (method != "GET" && method != "POST") throw P2pError("invalid_payload", "Method not allowed")
    if (version != "HTTP/1.1" && version != "HTTP/1.0") throw P2pError("invalid_payload", "Unsupported HTTP version")
    if (!target.startsWith("/") || target.length > MAX_PATH_CHARS || target.any { it.code <= 0x20 || it.code >= 0x7f }) {
      throw P2pError("invalid_payload", "Malformed target")
    }
    val question = target.indexOf('?')
    val rawPath = if (question < 0) target else target.substring(0, question)
    val path = P2p.decodeUriComponent(rawPath) ?: throw P2pError("invalid_payload", "Bad path")
    val query = parseQuery(if (question < 0) "" else target.substring(question + 1))
    val headers = parseHeaders(headerLines)
    if (headers.containsKey("transfer-encoding")) throw P2pError("invalid_payload", "Chunked bodies are not supported")
    val length = headers["content-length"]?.let {
      if (!Regex("^\\d{1,9}$").matches(it)) throw P2pError("invalid_payload", "Bad Content-Length")
      it.toInt()
    }
    if (method == "POST" && length == null) throw P2pError("invalid_payload", "Content-Length required")
    if (length != null && length > P2p.MAX_BODY_BYTES) throw P2pError("invalid_payload", "Body too large")
    val body = ByteArray(length ?: 0)
    beforeBody()
    if (body.isNotEmpty()) input.readExactly(body, body.size)
    return Request(method, path, query, headers, body)
  }

  /** Writes the head, then the body; [onHeadSent] runs between them (after it, an error can only close the connection). */
  fun writeResponse(out: OutputStream, response: Response, onHeadSent: () -> Unit = {}) {
    val head = StringBuilder()
    head.append("HTTP/1.1 ").append(response.status).append(' ').append(reason(response.status)).append("\r\n")
    head.append("Content-Length: ").append(response.contentLength).append("\r\n")
    head.append("Connection: close\r\n")
    head.append("Cache-Control: no-store\r\n")
    for ((k, v) in response.headers) {
      require(!k.contains('\r') && !k.contains('\n') && !v.contains('\r') && !v.contains('\n')) { "Header injection" }
      head.append(k).append(": ").append(v).append("\r\n")
    }
    head.append("\r\n")
    out.write(head.toString().toByteArray(Charsets.ISO_8859_1))
    onHeadSent()
    val stream = response.stream
    if (stream != null) stream(out) else out.write(response.body)
    out.flush()
  }

  /** The unsealed error answer `{ "error": "<code>" }` with the status of the code. */
  fun errorResponse(code: String): Response = Response(
    P2pErrors.httpStatus(code),
    mapOf("Content-Type" to "application/json"),
    Json.writeBytes(mapOf("error" to code)),
  )

  // ---- server --------------------------------------------------------------------------------

  /** Reads from a socket under a total deadline: every read waits only for what is left of it. */
  private class DeadlineInput(private val socket: Socket, private val raw: InputStream) : InputStream() {
    private var deadlineAt = 0L

    fun expireIn(ms: Long) {
      deadlineAt = System.nanoTime() + ms * 1_000_000
    }

    /** No deadline any more; a single silent read may then take the usual request timeout. */
    fun clear() {
      deadlineAt = 0
      socket.soTimeout = P2p.REQUEST_TIMEOUT_MS.toInt()
    }

    private fun arm() {
      if (deadlineAt == 0L) return
      val leftMs = (deadlineAt - System.nanoTime()) / 1_000_000
      if (leftMs <= 0) throw SocketTimeoutException("The request did not arrive in time")
      socket.soTimeout = minOf(leftMs, P2p.REQUEST_TIMEOUT_MS).toInt()
    }

    override fun read(): Int {
      arm()
      return raw.read()
    }

    override fun read(b: ByteArray, off: Int, len: Int): Int {
      arm()
      return raw.read(b, off, len)
    }
  }

  private class Connection(val socket: Socket, val address: String) {
    /** Where the connection stands: it reads its head, then it is a stranger's call (pairing) or an authenticated one. */
    var phase = Phase.HEAD
    var evicted = false
  }

  private enum class Phase { HEAD, PAIRING, AUTHENTICATED, NONE }

  /**
   * Serves `handler` on `serverSocket`, one thread per connection.
   *
   * A stranger can open sockets and say nothing, or trickle a request in, so the capacity is split
   * by what a connection has proven:
   *  - a *new* connection reads its head under [headDeadlineMs] in total. At most [maxHeadReaders]
   *    do at once and [maxPerAddress] per address; when the readers are full the *oldest* one is
   *    closed to make room, so a legitimate receiver's connection (which delivers its head at
   *    once) is never starved by sockets that are merely held open;
   *  - once the head shows the session's token ([isAuthenticated]) the connection moves to one of
   *    [maxConnections] authenticated slots that no stranger can take;
   *  - anything else (the pairing calls, or garbage) moves to one of [maxPairing] slots, still
   *    counted against its address.
   */
  class Server(
    private val serverSocket: ServerSocket,
    private val executor: ExecutorService,
    private val maxConnections: Int = 8,
    private val maxHeadReaders: Int = 6,
    private val maxPairing: Int = 4,
    private val maxPerAddress: Int = 2,
    private val headDeadlineMs: Long = HEAD_DEADLINE_MS,
    private val bodyDeadlineMs: Long = BODY_DEADLINE_MS,
    private val addressOf: (Socket) -> String = { it.inetAddress?.hostAddress.orEmpty() },
    /** Whether a parsed request carries the session's credentials. No side effects: it runs before the handler. */
    private val isAuthenticated: (Request) -> Boolean = { false },
    private val log: P2pLogger = NO_LOG,
    private val handler: (Request) -> Response,
  ) {
    private val connections: MutableSet<Socket> = Collections.synchronizedSet(HashSet())
    private val gate = Any()
    private val headReaders = LinkedHashSet<Connection>()
    private var pairing = 0
    private var authenticated = 0
    private val perAddress = HashMap<String, Int>()

    @Volatile private var stopped = false

    val port: Int get() = serverSocket.localPort

    fun start() {
      executor.execute { acceptLoop() }
    }

    fun stop() {
      stopped = true
      try {
        serverSocket.close()
      } catch (_: IOException) {
      }
      synchronized(connections) { connections.toList() }.forEach {
        try {
          it.close()
        } catch (_: IOException) {
        }
      }
    }

    private fun countAddress(address: String, by: Int) {
      val left = (perAddress[address] ?: 0) + by
      if (left <= 0) perAddress.remove(address) else perAddress[address] = left
    }

    /** Admits a new connection as a head reader, making room by closing the oldest reader. False: refused. */
    private fun admit(connection: Connection): Boolean {
      val victim: Connection?
      synchronized(gate) {
        if ((perAddress[connection.address] ?: 0) >= maxPerAddress) return false
        victim = if (headReaders.size >= maxHeadReaders) {
          headReaders.first().also {
            headReaders.remove(it)
            it.evicted = true
            countAddress(it.address, -1)
          }
        } else {
          null
        }
        headReaders.add(connection)
        countAddress(connection.address, 1)
      }
      if (victim != null) closeQuietly(victim.socket)
      return true
    }

    /** The head is in: the connection takes a slot for what it turned out to be. False: none is free. */
    private fun classify(connection: Connection, proven: Boolean): Boolean = synchronized(gate) {
      if (connection.evicted) return false
      headReaders.remove(connection)
      connection.phase = Phase.NONE
      if (proven) {
        countAddress(connection.address, -1)
        if (authenticated >= maxConnections) return false
        authenticated++
        connection.phase = Phase.AUTHENTICATED
      } else {
        if (pairing >= maxPairing) {
          countAddress(connection.address, -1)
          return false
        }
        pairing++
        connection.phase = Phase.PAIRING
      }
      true
    }

    private fun release(connection: Connection) {
      synchronized(gate) {
        if (connection.evicted) return
        when (connection.phase) {
          Phase.HEAD -> {
            headReaders.remove(connection)
            countAddress(connection.address, -1)
          }
          Phase.PAIRING -> {
            pairing--
            countAddress(connection.address, -1)
          }
          Phase.AUTHENTICATED -> authenticated--
          Phase.NONE -> Unit
        }
      }
    }

    private fun acceptLoop() {
      while (!stopped) {
        val socket = try {
          serverSocket.accept()
        } catch (_: IOException) {
          return
        }
        val connection = Connection(socket, addressOf(socket))
        if (!admit(connection)) {
          closeQuietly(socket)
          continue
        }
        connections.add(socket)
        try {
          executor.execute { serve(connection) }
        } catch (_: java.util.concurrent.RejectedExecutionException) {
          connections.remove(socket)
          release(connection)
          closeQuietly(socket)
        }
      }
    }

    private fun serve(connection: Connection) {
      val socket = connection.socket
      var headSent = false
      try {
        socket.soTimeout = P2p.REQUEST_TIMEOUT_MS.toInt()
        socket.tcpNoDelay = true
        val deadline = DeadlineInput(socket, socket.getInputStream())
        deadline.expireIn(headDeadlineMs)
        val input = BufferedInputStream(deadline, 8192)
        val output = socket.getOutputStream()
        val response = try {
          val request = parseRequest(input) { deadline.expireIn(bodyDeadlineMs) }.from(connection.address)
          deadline.clear()
          if (classify(connection, isAuthenticated(request))) handler(request) else errorResponse("busy")
        } catch (e: P2pError) {
          errorResponse(e.code)
        } catch (_: EOFException) {
          return
        }
        writeResponse(output, response) { headSent = true }
      } catch (_: SocketTimeoutException) {
        // A client that stops talking, or talks too slowly, is dropped.
      } catch (_: IOException) {
        // The client went away mid-response.
      } catch (e: Exception) {
        // A bug in a handler, or a source that fails while it is being streamed, must not take the
        // server (or the app) down. Before the head the client is told; after it only closing is left.
        log("p2p-http: ${e.javaClass.simpleName}: ${e.message}", e)
        if (!headSent) {
          try {
            writeResponse(socket.getOutputStream(), errorResponse("source_unavailable"))
          } catch (_: IOException) {
          }
        }
      } finally {
        connections.remove(socket)
        release(connection)
        closeQuietly(socket)
      }
    }
  }

  private fun closeQuietly(socket: Socket) {
    try {
      socket.close()
    } catch (_: IOException) {
    }
  }

  // ---- client --------------------------------------------------------------------------------

  class ClientResponse(
    val status: Int,
    val headers: Map<String, String>,
    val contentLength: Long,
    val body: InputStream,
    private val closer: () -> Unit,
  ) : AutoCloseable {
    fun header(name: String): String? = headers[name.lowercase()]

    /** The whole body, refusing more than `max` bytes. */
    fun readBody(max: Int): ByteArray {
      if (contentLength > max) throw P2pError("invalid_payload", "Response body too large")
      val out = ByteArray(contentLength.toInt())
      try {
        body.readExactly(out, out.size)
      } catch (e: EOFException) {
        throw P2pError("network_lost", "The sender closed the connection", e)
      }
      return out
    }

    override fun close() = closer()
  }

  /**
   * A client for one sender. `connect` creates the socket (a `Network`'s socket factory for the
   * hotspot, so only this traffic leaves over that network). Every request opens its own
   * connection; [closeAll] ends them all (cancel).
   */
  class Client(private val host: String, private val port: Int, private val connect: (host: String, port: Int, timeoutMs: Int) -> Socket) {
    private val open: MutableSet<Socket> = Collections.synchronizedSet(HashSet())

    @Volatile private var closed = false

    fun closeAll() {
      closed = true
      synchronized(open) { open.toList() }.forEach {
        try {
          it.close()
        } catch (_: IOException) {
        }
      }
    }

    /** Sends a request and returns once the head is read. IO failures become `network_lost`, timeouts `timeout`. */
    fun request(method: String, path: String, headers: Map<String, String> = emptyMap(), body: ByteArray? = null, readTimeoutMs: Long = P2p.REQUEST_TIMEOUT_MS): ClientResponse {
      if (closed) throw P2pError("cancelled", "Closed")
      val socket = try {
        connect(host, port, 10_000)
      } catch (e: SocketTimeoutException) {
        throw P2pError("timeout", "Could not connect", e)
      } catch (e: IOException) {
        throw P2pError("network_lost", "Could not connect: ${e.message}", e)
      }
      open.add(socket)
      try {
        if (closed) throw P2pError("cancelled", "Closed")
        socket.soTimeout = readTimeoutMs.toInt()
        socket.tcpNoDelay = true
        val head = StringBuilder()
        head.append(method).append(' ').append(path).append(" HTTP/1.1\r\n")
        head.append("Host: ").append(host).append(':').append(port).append("\r\n")
        head.append("Connection: close\r\n")
        for ((k, v) in headers) head.append(k).append(": ").append(v).append("\r\n")
        if (body != null) head.append("Content-Length: ").append(body.size).append("\r\n")
        head.append("\r\n")
        val out = socket.getOutputStream()
        out.write(head.toString().toByteArray(Charsets.ISO_8859_1))
        if (body != null) out.write(body)
        out.flush()
        val input = BufferedInputStream(socket.getInputStream(), 65_552)
        val (statusLine, headerLines) = splitHead(readHead(input))
        val status = Regex("^HTTP/1\\.[01] (\\d{3})(?: .*)?$").matchEntire(statusLine)?.groupValues?.get(1)?.toInt()
          ?: throw P2pError("network_lost", "Not an HTTP answer")
        val responseHeaders = parseHeaders(headerLines)
        val length = responseHeaders["content-length"]?.toLongOrNull()
          ?: throw P2pError("network_lost", "The answer has no Content-Length")
        return ClientResponse(status, responseHeaders, length, LimitedInputStream(input, length)) { failClose(socket) }
      } catch (e: SocketTimeoutException) {
        failClose(socket)
        throw P2pError("timeout", "The sender did not answer in time", e)
      } catch (e: P2pError) {
        failClose(socket)
        throw if (closed && e.code != "cancelled") P2pError("cancelled", "Closed", e) else e
      } catch (e: IOException) {
        failClose(socket)
        throw P2pError(if (closed) "cancelled" else "network_lost", e.message ?: "Network error", e)
      }
    }

    private fun failClose(socket: Socket) {
      open.remove(socket)
      try {
        socket.close()
      } catch (_: IOException) {
      }
    }
  }

  /** Reads at most `limit` bytes of the underlying stream. */
  class LimitedInputStream(private val input: InputStream, private var left: Long) : InputStream() {
    override fun read(): Int {
      if (left <= 0) return -1
      val b = input.read()
      if (b >= 0) left--
      return b
    }

    override fun read(b: ByteArray, off: Int, len: Int): Int {
      if (left <= 0) return -1
      val n = input.read(b, off, minOf(len.toLong(), left).toInt())
      if (n > 0) left -= n
      return n
    }

    override fun available(): Int = minOf(input.available().toLong(), left).toInt()
  }
}
