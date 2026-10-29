package expo.modules.p2ptransfer

/** Plain (unsealed) calls and error answers, shared by the pairing and the sealed calls. */
object ReceiverHttp {
  fun errorOf(response: Http.ClientResponse): P2pError {
    val body = try {
      response.readBody(4096)
    } catch (_: P2pError) {
      ByteArray(0)
    }
    val code = Json.parseObject(body)?.let { P2pErrors.fromHttp(JsonFields.string(it, "error")) }
    return P2pError(code ?: "internal", "The sender answered ${response.status}")
  }

  fun plainCall(client: Http.Client, method: String, target: String, body: Map<String, Any?>?, longPoll: Boolean = false): Map<String, Any?> {
    val headers = if (body != null) mapOf("Content-Type" to "application/json") else emptyMap()
    val timeout = if (longPoll) P2p.LONG_POLL_MS + 10_000 else P2p.REQUEST_TIMEOUT_MS
    client.request(method, target, headers, body?.let { Json.writeBytes(it) }, timeout).use { response ->
      if (response.status != 200) throw errorOf(response)
      return Json.parseObject(response.readBody(8192)) ?: throw P2pError("invalid_payload", "The sender's answer is not an object")
    }
  }
}

/**
 * The receiver half of the session-code pairing (docs/tech-stack.md 7.5): commit to an ephemeral
 * key, reveal it, show the verification code, wait for the sender's approval, open the session
 * key. The code never derives a key; the approval does the work of authentication.
 */
object CodePairing {
  fun pair(
    client: Http.Client,
    sessionId: String,
    deviceName: String,
    clientId: String,
    emit: (Map<String, Any?>) -> Unit,
    isCancelled: () -> Boolean = { false },
    clock: () -> Long = System::currentTimeMillis,
  ): ByteArray {
    val keyPair = P2pCrypto.generateKeyPair()
    val publicKey = Base64Url.encode(P2pCrypto.encodePublicKey(keyPair.public))
    emit(mapOf("type" to "joinPhase", "phase" to "pairing"))
    val answer = ReceiverHttp.plainCall(
      client,
      "POST",
      "/pair",
      linkedMapOf(
        "v" to P2p.PROTOCOL_VERSION,
        "sid" to sessionId,
        "name" to deviceName,
        "clientId" to clientId,
        "commit" to P2p.publicKeyCommitment(publicKey),
      ),
    )
    val requestId = JsonFields.string(answer, "requestId")
    val senderKey = JsonFields.string(answer, "senderPublicKey")
    if (requestId == null || !P2p.isClientId(requestId) || !P2p.isP256PublicKey(senderKey)) {
      throw P2pError("invalid_payload", "Malformed pair answer")
    }
    val senderPublic = P2pCrypto.decodePublicKey(Base64Url.decode(senderKey!!)!!)
    ReceiverHttp.plainCall(client, "POST", "/pair/$requestId/key", mapOf("receiverPublicKey" to publicKey))
    val code = P2p.verificationCode(sessionId, senderKey, publicKey)
    emit(mapOf("type" to "joinPhase", "phase" to "pairing", "verificationCode" to code))
    emit(mapOf("type" to "joinPhase", "phase" to "awaitingApproval", "verificationCode" to code))

    val shared = P2pCrypto.ecdhSharedSecret(keyPair.private, senderPublic)
    val pairKey = P2pCrypto.derivePairKey(sessionId, shared)
    shared.fill(0)
    val deadline = clock() + P2p.JOIN_APPROVAL_TIMEOUT_MS + 15_000
    while (true) {
      if (isCancelled()) throw P2pError("cancelled", "Cancelled")
      if (clock() > deadline) throw P2pError("join_timeout", "Nobody approved in time")
      val poll = ReceiverHttp.plainCall(client, "GET", "/pair/$requestId?wait=1", null, longPoll = true)
      when (JsonFields.string(poll, "state")) {
        "pending" -> continue
        "denied" -> throw P2pError("join_denied", "The sender declined")
        "expired" -> throw P2pError("join_timeout", "The request expired")
        "approved" -> {
          val sealed = JsonFields.string(poll, "sealed") ?: throw P2pError("invalid_payload", "Missing sealed key")
          val sessionKey = P2pCrypto.openSessionKey(pairKey, sessionId, requestId, sealed)
          pairKey.fill(0)
          return sessionKey
        }
        else -> throw P2pError("invalid_payload", "Unknown pair state")
      }
    }
  }
}
