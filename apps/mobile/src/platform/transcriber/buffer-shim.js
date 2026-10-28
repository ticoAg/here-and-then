// A minimal stand-in for Node's `buffer` module, wired in by metro.config.js.
//
// whisper.rn imports `safe-buffer`, which does `require('buffer')`, and React Native has no such
// module. The only use of Buffer in whisper.rn is decoding base64 audio for `transcribeData`,
// which the app never calls (it transcribes files), but the import has to resolve. The real
// `buffer` package has had no release since 2023 (docs/tech-stack.md section 8, rule 4), so this
// file provides the four statics that safe-buffer looks for, with base64 decoding done by `atob`.
class Buffer extends Uint8Array {
  static from(value, encoding) {
    if (typeof value === 'string') {
      if (encoding !== 'base64') throw new Error('Buffer shim: only base64 strings are supported');
      const binary = atob(value);
      const out = new Buffer(binary.length);
      for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
      return out;
    }
    return Uint8Array.from.call(Buffer, value);
  }

  static alloc(size) {
    return new Buffer(size);
  }

  static allocUnsafe(size) {
    return new Buffer(size);
  }

  static allocUnsafeSlow(size) {
    return new Buffer(size);
  }
}

module.exports = { Buffer };
