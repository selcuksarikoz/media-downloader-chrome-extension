/**
 * Binary <-> base64 helpers for extension messaging. Chrome serializes
 * runtime/port messages as JSON, so raw ArrayBuffers arrive as `{}` and
 * binary payloads must travel as base64 strings.
 */

const CHUNK_SIZE = 0x8000;

/** Encode an ArrayBuffer or typed array as base64. */
export function arrayBufferToBase64(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
    const chunk = bytes.subarray(offset, offset + CHUNK_SIZE);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

/** Decode a base64 string into a Uint8Array. */
export function base64ToUint8Array(value) {
  if (typeof value !== "string") {
    throw new TypeError("Expected a base64 string.");
  }
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}
