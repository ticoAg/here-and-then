package expo.modules.p2ptransfer

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class HttpAndJsonTest {
  private fun parse(text: String, body: ByteArray = ByteArray(0)): Http.Request =
    Http.parseRequest(ByteArrayInputStream(text.toByteArray(Charsets.ISO_8859_1) + body))

  private fun refuses(text: String, body: ByteArray = ByteArray(0)) {
    val error = assertThrows(text, P2pError::class.java) { parse(text, body) }
    assertEquals("invalid_payload", error.code)
  }

  @Test fun parsesAGetWithAQuery() {
    val r = parse("GET /manifest?from=50&wait=1 HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer abc\r\nX-HAT-Nonce:  AAAA \r\n\r\n")
    assertEquals("GET", r.method)
    assertEquals("/manifest", r.path)
    assertEquals(mapOf("from" to "50", "wait" to "1"), r.query)
    assertEquals("Bearer abc", r.header("authorization"))
    assertEquals("AAAA", r.header("X-HAT-Nonce"))
    assertEquals(0, r.body.size)
  }

  @Test fun parsesAPostBodyByContentLength() {
    val body = "hello".toByteArray()
    val r = parse("POST /join HTTP/1.1\r\nContent-Length: 5\r\n\r\n", body + "EXTRA".toByteArray())
    assertArrayEquals(body, r.body)
  }

  @Test fun decodesPercentEscapesInThePathAndQuery() {
    val r = parse("GET /files/a%2Db?x=%E7%83%AD HTTP/1.1\r\n\r\n")
    assertEquals("/files/a-b", r.path)
    assertEquals("热", r.query["x"])
  }

  @Test fun refusesMalformedRequests() {
    refuses("GET / HTTP/1.1\n\n") // bare line feeds
    refuses("GET /x HTTP/2\r\n\r\n")
    refuses("GET x HTTP/1.1\r\n\r\n")
    refuses("DELETE /x HTTP/1.1\r\n\r\n")
    refuses("GET /x\r\n\r\n")
    refuses("GET /x HTTP/1.1 extra\r\n\r\n")
    refuses("GET /x HTTP/1.1\r\nNoColon\r\n\r\n")
    refuses("GET /x HTTP/1.1\r\n Folded: x\r\n\r\n")
    refuses("GET /x HTTP/1.1\r\nBad Name: x\r\n\r\n")
    refuses("GET /x HTTP/1.1\r\nA: 1\r\nA: 2\r\n\r\n") // duplicate header
    refuses("GET /x?a=1&a=2 HTTP/1.1\r\n\r\n") // duplicate parameter
    refuses("GET /x%zz HTTP/1.1\r\n\r\n")
    refuses("GET /x HTTP/1.1\r\nA: \u0001\r\n\r\n")
    refuses("POST /x HTTP/1.1\r\n\r\n") // a POST needs its length
    refuses("POST /x HTTP/1.1\r\nContent-Length: abc\r\n\r\n")
    refuses("POST /x HTTP/1.1\r\nContent-Length: -1\r\n\r\n")
    refuses("POST /x HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n") // no chunked bodies
    refuses("POST /x HTTP/1.1\r\nContent-Length: 65553\r\n\r\n") // more than a wire chunk
  }

  @Test fun refusesAHeadOverTheLimit() {
    refuses("GET /x HTTP/1.1\r\nA: " + "x".repeat(Http.MAX_HEAD_BYTES) + "\r\n\r\n")
    refuses("GET /" + "a".repeat(600) + " HTTP/1.1\r\n\r\n")
    val many = (0..Http.MAX_HEADERS).joinToString("") { "H$it: v\r\n" }
    refuses("GET /x HTTP/1.1\r\n$many\r\n")
  }

  @Test fun aBodyThatEndsEarlyIsNotAccepted() {
    assertThrows(java.io.EOFException::class.java) { parse("POST /x HTTP/1.1\r\nContent-Length: 10\r\n\r\n", "abc".toByteArray()) }
    assertThrows(P2pError::class.java) { parse("GET /x HTTP/1.1\r\nA: b") } // closed in the middle of the head
  }

  @Test fun writesAResponseWithItsLength() {
    val out = ByteArrayOutputStream()
    Http.writeResponse(out, Http.Response(404, mapOf("Content-Type" to "application/json"), "{}".toByteArray()))
    val text = out.toString("ISO-8859-1")
    assertTrue(text.startsWith("HTTP/1.1 404 Not Found\r\nContent-Length: 2\r\n"))
    assertTrue(text.contains("Connection: close\r\n"))
    assertTrue(text.endsWith("\r\n\r\n{}"))
  }

  @Test fun errorAnswersCarryTheCodeAndTheStatus() {
    val r = Http.errorResponse("range_invalid")
    assertEquals(416, r.status)
    assertEquals("""{"error":"range_invalid"}""", String(r.body))
  }

  @Test fun jsonRoundTripsAndStaysStrict() {
    val value = linkedMapOf<String, Any?>("a" to 1L, "b" to listOf("x\"y\n", null, true), "c" to 1.5, "d" to linkedMapOf("e" to "é日😀"))
    val text = Json.write(value)
    assertEquals("""{"a":1,"b":["x\"y\n",null,true],"c":1.5,"d":{"e":"é日😀"}}""", text)
    assertEquals(value, Json.parse(text))
    assertNull(Json.parse("{"))
    assertNull(Json.parse("""{"a":1,}"""))
    assertNull(Json.parse("""{"a":1,"a":2}""")) // duplicate keys
    assertNull(Json.parse("""{"a":1} x"""))
    assertNull(Json.parse("[1,2"))
    assertNull(Json.parse("01"))
    assertNull(Json.parse("\"\u0001\""))
    assertNull(Json.parse("[".repeat(20) + "]".repeat(20))) // too deep
    assertEquals(null, Json.parseObject("[1]".toByteArray()))
    assertEquals(null, Json.parseObject(byteArrayOf(0xff.toByte(), 0x7b, 0x7d)))
    assertEquals(mapOf<String, Any?>("n" to 12L), Json.parseObject(""" { "n" : 12 } """.toByteArray()))
    assertEquals(1.0e-5, (Json.parse("1e-5") as Double), 0.0)
  }

  @Test fun jsonFieldsAcceptWhatTheBridgeSends() {
    val map = mapOf<String, Any?>("i" to 3, "l" to 4L, "d" to 5.0, "f" to 5.5, "s" to "x")
    assertEquals(3L, JsonFields.long(map, "i"))
    assertEquals(4L, JsonFields.long(map, "l"))
    assertEquals(5L, JsonFields.long(map, "d"))
    assertNull(JsonFields.long(map, "f"))
    assertEquals(5.5, JsonFields.double(map, "f")!!, 0.0)
    assertNull(JsonFields.double(map, "s"))
  }
}
