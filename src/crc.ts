/**
 * Pure CRC-32 implementation compatible with zlib.crc32 (polynomial 0xEDB88320).
 * Browser-safe: no Node.js dependencies.
 */

const CRC32_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c;
  }
  return table;
})();

/**
 * Compute CRC-32 of data, matching Python's `zlib.crc32(data, seed)`.
 * The default seed of 0xFFFFFFFF matches the NVS usage pattern.
 */
export function crc32(data: Uint8Array, seed = 0xffffffff): number {
  let crc = seed >>> 0;
  for (let i = 0; i < data.length; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return crc >>> 0;
}
