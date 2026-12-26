// Older web views only offer atob. Copy its binary string directly into the
// output buffer so we don't build an intermediate list of characters.
export function decodeBase64(encoded: string) {
  const bytes = Uint8Array as Uint8ArrayConstructor & {
    fromBase64?: (input: string) => Uint8Array<ArrayBuffer>;
  };
  if (typeof bytes.fromBase64 === "function") return bytes.fromBase64(encoded);

  const binary = atob(encoded);
  const result = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) result[i] = binary.charCodeAt(i);
  return result;
}
