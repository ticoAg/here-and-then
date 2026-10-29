package expo.modules.p2ptransfer

/**
 * A small strict JSON reader and writer for the protocol's bodies (sealed manifest pages, join
 * bodies, pair bodies). `org.json` is not usable in JVM unit tests and the bodies are tiny, so
 * the module carries its own. Values are `Map<String, Any?>`, `List<Any?>`, `String`, `Long`
 * (integer literals), `Double`, `Boolean` and null.
 */
object Json {
  private const val MAX_DEPTH = 8

  /** Parses a whole document; null when it is malformed or has trailing characters. */
  fun parse(text: String): Any? {
    val result = try {
      val reader = Reader(text)
      val value = reader.readValue(0)
      reader.skipWhitespace()
      if (reader.atEnd()) value else MALFORMED
    } catch (_: IllegalArgumentException) {
      MALFORMED
    }
    return if (result === MALFORMED) null else result
  }

  /** Parses an object body; null when the text is not a JSON object. */
  @Suppress("UNCHECKED_CAST")
  fun parseObject(bytes: ByteArray): Map<String, Any?>? {
    val text = try {
      decodeUtf8(bytes)
    } catch (_: java.nio.charset.CharacterCodingException) {
      return null
    }
    return parse(text) as? Map<String, Any?>
  }

  private fun decodeUtf8(bytes: ByteArray): String = Charsets.UTF_8.newDecoder()
    .onMalformedInput(java.nio.charset.CodingErrorAction.REPORT)
    .onUnmappableCharacter(java.nio.charset.CodingErrorAction.REPORT)
    .decode(java.nio.ByteBuffer.wrap(bytes))
    .toString()

  private val MALFORMED = Any()

  fun write(value: Any?): String = StringBuilder().also { writeValue(it, value) }.toString()

  fun writeBytes(value: Any?): ByteArray = write(value).toByteArray(Charsets.UTF_8)

  private fun writeValue(out: StringBuilder, value: Any?) {
    when (value) {
      null -> out.append("null")
      is Boolean -> out.append(value.toString())
      is Int, is Long, is Short, is Byte -> out.append(value.toString())
      is Float -> writeDouble(out, value.toDouble())
      is Double -> writeDouble(out, value)
      is String -> writeString(out, value)
      is Map<*, *> -> {
        out.append('{')
        var first = true
        for ((k, v) in value) {
          if (!first) out.append(',')
          first = false
          writeString(out, k as String)
          out.append(':')
          writeValue(out, v)
        }
        out.append('}')
      }
      is Iterable<*> -> {
        out.append('[')
        var first = true
        for (v in value) {
          if (!first) out.append(',')
          first = false
          writeValue(out, v)
        }
        out.append(']')
      }
      else -> throw IllegalArgumentException("Cannot write ${value::class.java.name} as JSON")
    }
  }

  private fun writeDouble(out: StringBuilder, value: Double) {
    require(value.isFinite()) { "JSON has no NaN or infinity" }
    if (value == Math.rint(value) && Math.abs(value) < 1e15) out.append(value.toLong()) else out.append(value.toString())
  }

  private fun writeString(out: StringBuilder, text: String) {
    out.append('"')
    for (ch in text) {
      when {
        ch == '"' -> out.append("\\\"")
        ch == '\\' -> out.append("\\\\")
        ch == '\n' -> out.append("\\n")
        ch == '\r' -> out.append("\\r")
        ch == '\t' -> out.append("\\t")
        ch < ' ' || ch == ' ' || ch == ' ' -> out.append(String.format("\\u%04x", ch.code))
        else -> out.append(ch)
      }
    }
    out.append('"')
  }

  private class Reader(private val text: String) {
    private var pos = 0

    fun atEnd() = pos >= text.length

    fun skipWhitespace() {
      while (pos < text.length && (text[pos] == ' ' || text[pos] == '\n' || text[pos] == '\r' || text[pos] == '\t')) pos++
    }

    fun readValue(depth: Int): Any? {
      require(depth <= MAX_DEPTH) { "too deep" }
      skipWhitespace()
      require(pos < text.length) { "unexpected end" }
      return when (val ch = text[pos]) {
        '{' -> readObject(depth)
        '[' -> readArray(depth)
        '"' -> readString()
        't' -> literal("true", true)
        'f' -> literal("false", false)
        'n' -> literal("null", null)
        else -> if (ch == '-' || ch in '0'..'9') readNumber() else throw IllegalArgumentException("unexpected $ch")
      }
    }

    private fun literal(word: String, value: Any?): Any? {
      require(text.startsWith(word, pos)) { "bad literal" }
      pos += word.length
      return value
    }

    private fun readObject(depth: Int): Map<String, Any?> {
      pos++
      val map = LinkedHashMap<String, Any?>()
      skipWhitespace()
      if (peek() == '}') {
        pos++
        return map
      }
      while (true) {
        skipWhitespace()
        require(peek() == '"') { "key expected" }
        val key = readString()
        skipWhitespace()
        require(next() == ':') { "colon expected" }
        require(!map.containsKey(key)) { "duplicate key" }
        map[key] = readValue(depth + 1)
        skipWhitespace()
        when (next()) {
          ',' -> continue
          '}' -> return map
          else -> throw IllegalArgumentException("comma or brace expected")
        }
      }
    }

    private fun readArray(depth: Int): List<Any?> {
      pos++
      val list = ArrayList<Any?>()
      skipWhitespace()
      if (peek() == ']') {
        pos++
        return list
      }
      while (true) {
        list.add(readValue(depth + 1))
        skipWhitespace()
        when (next()) {
          ',' -> continue
          ']' -> return list
          else -> throw IllegalArgumentException("comma or bracket expected")
        }
      }
    }

    private fun readString(): String {
      pos++
      val sb = StringBuilder()
      while (true) {
        require(pos < text.length) { "unterminated string" }
        val ch = text[pos++]
        when {
          ch == '"' -> return sb.toString()
          ch < ' ' -> throw IllegalArgumentException("control character in string")
          ch == '\\' -> {
            require(pos < text.length) { "unterminated escape" }
            when (val esc = text[pos++]) {
              '"', '\\', '/' -> sb.append(esc)
              'b' -> sb.append('\b')
              'f' -> sb.append('\u000c')
              'n' -> sb.append('\n')
              'r' -> sb.append('\r')
              't' -> sb.append('\t')
              'u' -> {
                require(pos + 4 <= text.length) { "short unicode escape" }
                sb.append(text.substring(pos, pos + 4).toInt(16).toChar())
                pos += 4
              }
              else -> throw IllegalArgumentException("bad escape")
            }
          }
          else -> sb.append(ch)
        }
      }
    }

    private fun readNumber(): Any {
      val start = pos
      if (peek() == '-') pos++
      require(pos < text.length && text[pos] in '0'..'9') { "digit expected" }
      if (text[pos] == '0') pos++ else while (pos < text.length && text[pos] in '0'..'9') pos++
      var integer = true
      if (pos < text.length && text[pos] == '.') {
        integer = false
        pos++
        require(pos < text.length && text[pos] in '0'..'9') { "digit expected" }
        while (pos < text.length && text[pos] in '0'..'9') pos++
      }
      if (pos < text.length && (text[pos] == 'e' || text[pos] == 'E')) {
        integer = false
        pos++
        if (pos < text.length && (text[pos] == '+' || text[pos] == '-')) pos++
        require(pos < text.length && text[pos] in '0'..'9') { "digit expected" }
        while (pos < text.length && text[pos] in '0'..'9') pos++
      }
      val literal = text.substring(start, pos)
      if (integer) literal.toLongOrNull()?.let { return it }
      val d = literal.toDouble()
      require(d.isFinite()) { "number out of range" }
      return d
    }

    private fun peek(): Char {
      require(pos < text.length) { "unexpected end" }
      return text[pos]
    }

    private fun next(): Char {
      require(pos < text.length) { "unexpected end" }
      return text[pos++]
    }
  }
}

/** Typed reads from a parsed JSON object or from the maps the Expo bridge hands over (numbers may be Int, Long or Double). */
object JsonFields {
  fun string(map: Map<String, Any?>, key: String): String? = map[key] as? String

  fun long(map: Map<String, Any?>, key: String): Long? = when (val v = map[key]) {
    is Long -> v
    is Int -> v.toLong()
    is Short -> v.toLong()
    is Double -> v.takeIf { it == Math.rint(it) && Math.abs(it) < 9e15 }?.toLong()
    is Float -> v.toDouble().takeIf { it == Math.rint(it) && Math.abs(it) < 9e15 }?.toLong()
    else -> null
  }

  fun double(map: Map<String, Any?>, key: String): Double? = (map[key] as? Number)?.toDouble()?.takeIf { it.isFinite() }

  fun bool(map: Map<String, Any?>, key: String): Boolean? = map[key] as? Boolean

  @Suppress("UNCHECKED_CAST")
  fun list(map: Map<String, Any?>, key: String): List<Any?>? = map[key] as? List<Any?>

  @Suppress("UNCHECKED_CAST")
  fun obj(map: Map<String, Any?>, key: String): Map<String, Any?>? = map[key] as? Map<String, Any?>
}
