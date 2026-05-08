import {
  BITMAP_OFFSET,
  ENTRY_SIZE,
  ENTRY_STATE_WRITTEN,
  FIRST_ENTRY_OFFSET,
  MAX_ENTRIES,
  PAGE_SIZE,
  PAGE_STATE_CORRUPTED,
  PAGE_STATE_EMPTY,
  TYPE_BLOB,
  TYPE_BLOB_DATA,
  TYPE_BLOB_INDEX,
  TYPE_I16,
  TYPE_I32,
  TYPE_I64,
  TYPE_I8,
  TYPE_STRING,
  TYPE_U16,
  TYPE_U32,
  TYPE_U64,
  TYPE_U8,
  VERSION1,
  VERSION2,
} from "./constants.js";
import type { NVSNamespaces } from "./types.js";

interface ParsedEntry {
  nsIdx: number;
  typeCode: number;
  span: number;
  chunkIndex: number;
  key: string;
  /** raw 32-byte entry header */
  raw: Uint8Array;
  /** raw data for child entries (variable-length payload) */
  childData?: Uint8Array;
  /** inline data bytes (bytes 24-31 of the header) */
  inlineData: Uint8Array;
  /** the entry slot index within the page (for debugging) */
  entryIndex: number;
}

function readKey(entry: Uint8Array): string {
  // Key is bytes 8–23, zero-padded ASCII
  let end = 8;
  while (end < 24 && entry[end] !== 0) end++;
  return new TextDecoder().decode(entry.subarray(8, end));
}

function entryBitmapState(bitmap: Uint8Array, idx: number): number {
  const bitNum = idx * 2;
  const byteIdx = bitNum >> 3;
  const bitOffset = bitNum & 7;
  return (bitmap[byteIdx] >> bitOffset) & 0b11;
}

function parsePrimitive(typeCode: number, inlineData: Uint8Array): number | bigint {
  const view = new DataView(inlineData.buffer, inlineData.byteOffset, inlineData.byteLength);
  switch (typeCode) {
    case TYPE_U8:
      return view.getUint8(0);
    case TYPE_I8:
      return view.getInt8(0);
    case TYPE_U16:
      return view.getUint16(0, true);
    case TYPE_I16:
      return view.getInt16(0, true);
    case TYPE_U32:
      return view.getUint32(0, true);
    case TYPE_I32:
      return view.getInt32(0, true);
    case TYPE_U64:
      return view.getBigUint64(0, true);
    case TYPE_I64:
      return view.getBigInt64(0, true);
    default:
      throw new Error(`Unknown primitive type code: 0x${typeCode.toString(16)}`);
  }
}

const PRIMITIVE_TYPES = new Set([
  TYPE_U8,
  TYPE_I8,
  TYPE_U16,
  TYPE_I16,
  TYPE_U32,
  TYPE_I32,
  TYPE_U64,
  TYPE_I64,
]);

const VARLEN_TYPES = new Set([TYPE_STRING, TYPE_BLOB, TYPE_BLOB_DATA, TYPE_BLOB_INDEX]);

/**
 * Parse all valid written entries from a single 4096-byte page.
 * Returns entries in slot order, including namespace entries.
 */
function parsePage(pageData: Uint8Array): ParsedEntry[] {
  const bitmap = pageData.subarray(BITMAP_OFFSET, BITMAP_OFFSET + 32);
  const entries: ParsedEntry[] = [];

  let i = 0;
  while (i < MAX_ENTRIES) {
    const state = entryBitmapState(bitmap, i);
    if (state !== ENTRY_STATE_WRITTEN) {
      i++;
      continue;
    }

    const entryOff = FIRST_ENTRY_OFFSET + i * ENTRY_SIZE;
    const entry = pageData.subarray(entryOff, entryOff + ENTRY_SIZE);
    const nsIdx = entry[0];
    const typeCode = entry[1];
    let span = entry[2];
    const chunkIndex = entry[3];
    // Defensive: span 0 or 0xFF means 1 for scan purposes
    const safeSpan = span === 0 || span === 0xff ? 1 : span;

    const key = readKey(entry);
    const inlineData = entry.subarray(24, 32);

    const parsed: ParsedEntry = {
      nsIdx,
      typeCode,
      span: safeSpan,
      chunkIndex,
      key,
      raw: entry,
      inlineData,
      entryIndex: i,
    };

    if (VARLEN_TYPES.has(typeCode) && typeCode !== TYPE_BLOB_INDEX) {
      // Collect child entry raw data (consecutive slots after the header)
      const childCount = safeSpan - 1;
      if (childCount > 0) {
        const childStart = FIRST_ENTRY_OFFSET + (i + 1) * ENTRY_SIZE;
        const childEnd = childStart + childCount * ENTRY_SIZE;
        parsed.childData = pageData.subarray(childStart, childEnd);
      }
    }

    entries.push(parsed);
    i += safeSpan;
  }

  return entries;
}

/**
 * Decode an NVS partition binary into structured namespaces.
 *
 * Handles V1 (single-page blobs) and V2 (multi-page blobs).
 * Does not support encrypted partitions.
 */
export function decodeNVS(data: ArrayBuffer | Uint8Array): NVSNamespaces {
  const buf = data instanceof Uint8Array ? data : new Uint8Array(data);

  if (buf.length % PAGE_SIZE !== 0) {
    throw new Error(`Partition data length ${buf.length} is not aligned to page size ${PAGE_SIZE}`);
  }

  // Pass 1: collect all written entries across all pages
  const allEntries: ParsedEntry[] = [];
  for (let pageOff = 0; pageOff < buf.length; pageOff += PAGE_SIZE) {
    const page = buf.subarray(pageOff, pageOff + PAGE_SIZE);

    // Read page state
    const pageStateRaw = (page[0] | (page[1] << 8) | (page[2] << 16) | (page[3] << 24)) >>> 0;

    // Skip completely empty or corrupted pages
    if (pageStateRaw === PAGE_STATE_EMPTY || pageStateRaw === PAGE_STATE_CORRUPTED) {
      continue;
    }

    const version = page[8];
    // Skip pages with unrecognised version bytes (optional guard)
    if (version !== VERSION1 && version !== VERSION2) {
      continue;
    }

    allEntries.push(...parsePage(page));
  }

  // Pass 2: build namespace index map (entries with nsIdx === 0 are namespace entries)
  // ns entry: nsIdx=0, typeCode=TYPE_U8, key=namespace name, inlineData[0]=namespace index
  const nsIdxToName = new Map<number, string>();
  for (const e of allEntries) {
    if (e.nsIdx === 0 && e.typeCode === TYPE_U8) {
      const assignedIdx = e.inlineData[0];
      nsIdxToName.set(assignedIdx, e.key);
    }
  }

  // Pass 3: collect blob_data chunks per (nsIdx, key) and blob_index metadata
  // For V2 blobs: blob_data chunks are identified by (nsIdx, key, chunkIndex)
  // blob_index gives total size + chunk ordering
  type BlobKey = string; // `${nsIdx}:${key}`
  const blobDataChunks = new Map<BlobKey, Map<number, Uint8Array>>(); // key -> chunkIdx -> bytes
  const blobIndex = new Map<
    BlobKey,
    { totalSize: number; chunkCount: number; chunkStart: number }
  >();

  // Also collect V1 blobs (type=0x41) which are single entries
  const v1Blobs = new Map<BlobKey, { size: number; data: Uint8Array }>();

  for (const e of allEntries) {
    if (e.nsIdx === 0) continue; // namespace entry, skip
    const bk: BlobKey = `${e.nsIdx}:${e.key}`;

    if (e.typeCode === TYPE_BLOB_DATA) {
      if (!blobDataChunks.has(bk)) blobDataChunks.set(bk, new Map());
      const payload = e.childData ?? new Uint8Array(0);
      blobDataChunks.get(bk)!.set(e.chunkIndex, payload);
    } else if (e.typeCode === TYPE_BLOB_INDEX) {
      const view = new DataView(e.inlineData.buffer, e.inlineData.byteOffset, 8);
      blobIndex.set(bk, {
        totalSize: view.getUint32(0, true),
        chunkCount: e.inlineData[4],
        chunkStart: e.inlineData[5],
      });
    } else if (e.typeCode === TYPE_BLOB) {
      // V1 blob: single entry, size in bytes 24-25
      const view = new DataView(e.inlineData.buffer, e.inlineData.byteOffset, 8);
      const size = view.getUint16(0, true);
      const payload = e.childData ?? new Uint8Array(0);
      v1Blobs.set(bk, { size, data: payload });
    }
  }

  // Pass 4: build result
  const result: NVSNamespaces = {};

  for (const e of allEntries) {
    if (e.nsIdx === 0) continue;
    // Skip blob_data and blob_index — handled separately below
    if (e.typeCode === TYPE_BLOB_DATA || e.typeCode === TYPE_BLOB_INDEX) continue;

    const nsName = nsIdxToName.get(e.nsIdx);
    if (nsName === undefined) continue; // orphan entry, skip

    if (!result[nsName]) result[nsName] = [];

    const bk: BlobKey = `${e.nsIdx}:${e.key}`;

    if (PRIMITIVE_TYPES.has(e.typeCode)) {
      const val = parsePrimitive(e.typeCode, e.inlineData);
      const enc =
        e.typeCode === TYPE_U8
          ? "u8"
          : e.typeCode === TYPE_I8
            ? "i8"
            : e.typeCode === TYPE_U16
              ? "u16"
              : e.typeCode === TYPE_I16
                ? "i16"
                : e.typeCode === TYPE_U32
                  ? "u32"
                  : e.typeCode === TYPE_I32
                    ? "i32"
                    : e.typeCode === TYPE_U64
                      ? "u64"
                      : "i64";
      result[nsName].push({ name: e.key, encoding: enc, value: val });
    } else if (e.typeCode === TYPE_STRING) {
      // bytes 24-25: size (including NUL terminator)
      const view = new DataView(e.inlineData.buffer, e.inlineData.byteOffset, 8);
      const size = view.getUint16(0, true);
      const payload = e.childData ?? new Uint8Array(0);
      const str = new TextDecoder().decode(payload.subarray(0, Math.max(0, size - 1)));
      result[nsName].push({ name: e.key, encoding: "string", value: str });
    } else if (e.typeCode === TYPE_BLOB) {
      // V1 blob
      const v1 = v1Blobs.get(bk);
      if (v1) {
        const data = v1.data.subarray(0, v1.size);
        result[nsName].push({ name: e.key, encoding: "blob_data", value: new Uint8Array(data) });
      }
    }
  }

  // Add V2 blobs (assembled from blob_data chunks, sized by blob_index)
  for (const [bk, chunks] of blobDataChunks) {
    const [nsIdxStr, ...keyParts] = bk.split(":");
    const nsIdx = parseInt(nsIdxStr);
    const key = keyParts.join(":");
    const nsName = nsIdxToName.get(nsIdx);
    if (nsName === undefined) continue;

    const idx = blobIndex.get(bk);
    // Sort chunks by chunkIndex
    const sortedKeys = [...chunks.keys()].sort((a, b) => a - b);
    const allChunkData = sortedKeys.map((k) => chunks.get(k)!);

    // Concatenate
    const totalRaw = allChunkData.reduce((acc, c) => acc + c.length, 0);
    const assembled = new Uint8Array(totalRaw);
    let off = 0;
    for (const c of allChunkData) {
      assembled.set(c, off);
      off += c.length;
    }

    const trimmed = idx ? assembled.subarray(0, idx.totalSize) : assembled;
    if (!result[nsName]) result[nsName] = [];
    result[nsName].push({ name: key, encoding: "blob_data", value: new Uint8Array(trimmed) });
  }

  return result;
}
