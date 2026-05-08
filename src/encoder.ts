import { crc32 } from "./crc.js";
import {
  BITMAP_OFFSET,
  BITMAP_SIZE,
  CHUNK_ANY,
  ENCODING_TO_TYPE_CODE,
  ENTRY_SIZE,
  FIRST_ENTRY_OFFSET,
  MAX_ENTRIES,
  PAGE_SIZE,
  PAGE_STATE_ACTIVE,
  PAGE_STATE_FULL,
  TYPE_BLOB_DATA,
  TYPE_BLOB_INDEX,
  TYPE_STRING,
  TYPE_U8,
  VERSION2,
} from "./constants.js";
import type { NVSEncoding, NVSNamespaces } from "./types.js";

class PageFullError extends Error {
  constructor() {
    super("Page is full");
  }
}

/** A single 4096-byte NVS page being written. */
class PageWriter {
  private readonly buf: Uint8Array;
  private readonly view: DataView;
  entryNum = 0;

  constructor(pageNum: number) {
    this.buf = new Uint8Array(PAGE_SIZE).fill(0xff);
    this.view = new DataView(this.buf.buffer);
    this.initHeader(pageNum);
    this.initBitmap();
  }

  private initHeader(pageNum: number): void {
    // Page state: ACTIVE
    this.view.setUint32(0, PAGE_STATE_ACTIVE, true);
    // Sequence number
    this.view.setUint32(4, pageNum, true);
    // Version byte
    this.buf[8] = VERSION2;
    // CRC of bytes 4..27
    const crcData = this.buf.subarray(4, 28);
    const checksum = crc32(crcData);
    this.view.setUint32(28, checksum, true);
  }

  private initBitmap(): void {
    // All bits 1 = all entries empty
    this.buf.subarray(BITMAP_OFFSET, BITMAP_OFFSET + BITMAP_SIZE).fill(0xff);
  }

  private markBitmapWritten(idx: number): void {
    const bitNum = idx * 2;
    const byteIdx = BITMAP_OFFSET + (bitNum >> 3);
    const bitOffset = bitNum & 7;
    // Clear the low bit of the pair: 11 -> 10 (Written)
    this.buf[byteIdx] &= ~(1 << bitOffset);
  }

  hasRoom(span: number): boolean {
    return this.entryNum + span <= MAX_ENTRIES;
  }

  /**
   * Write `span` 32-byte chunks starting from entryNum.
   * First chunk is the entry header; subsequent ones are data chunks.
   */
  writeRawEntry(header: Uint8Array, dataChunks?: Uint8Array[]): void {
    const span = 1 + (dataChunks?.length ?? 0);
    if (!this.hasRoom(span)) throw new PageFullError();

    const off = FIRST_ENTRY_OFFSET + this.entryNum * ENTRY_SIZE;
    this.buf.set(header.subarray(0, ENTRY_SIZE), off);
    this.markBitmapWritten(this.entryNum++);

    if (dataChunks) {
      for (const chunk of dataChunks) {
        const chunkOff = FIRST_ENTRY_OFFSET + this.entryNum * ENTRY_SIZE;
        // chunk may be smaller than 32 bytes; pad with 0xff (already filled)
        this.buf.set(chunk.subarray(0, Math.min(ENTRY_SIZE, chunk.length)), chunkOff);
        this.markBitmapWritten(this.entryNum++);
      }
    }
  }

  markFull(): void {
    this.view.setUint32(0, PAGE_STATE_FULL, true);
  }

  getData(): Uint8Array {
    return this.buf;
  }
}

function buildEntryHeader(
  nsIdx: number,
  typeCode: number,
  span: number,
  chunkIndex: number,
  key: string,
): Uint8Array {
  const header = new Uint8Array(ENTRY_SIZE).fill(0xff);
  header[0] = nsIdx;
  header[1] = typeCode;
  header[2] = span;
  header[3] = chunkIndex;
  // Key: zero-padded to 16 bytes starting at offset 8
  header.subarray(8, 24).fill(0);
  const keyBytes = new TextEncoder().encode(key);
  header.set(keyBytes.subarray(0, 15), 8);
  return header;
}

function computeAndSetHeaderCrc(header: Uint8Array): void {
  const crcData = new Uint8Array(28);
  crcData.set(header.subarray(0, 4), 0);
  crcData.set(header.subarray(8, 32), 4);
  const checksum = crc32(crcData);
  new DataView(header.buffer, header.byteOffset).setUint32(4, checksum, true);
}

/** Split data into 32-byte-aligned chunks for NVS storage. */
function toDataChunks(data: Uint8Array): Uint8Array[] {
  const chunks: Uint8Array[] = [];
  const roundedSize = (data.length + 31) & ~31;
  const padded = new Uint8Array(roundedSize).fill(0xff);
  padded.set(data);
  for (let i = 0; i < roundedSize; i += ENTRY_SIZE) {
    chunks.push(padded.subarray(i, i + ENTRY_SIZE));
  }
  return chunks;
}

/** NVS partition writer — manages pages and entry placement. */
class NVSWriter {
  private pages: PageWriter[] = [];
  private pageNum = 0;
  private curPage: PageWriter;

  constructor() {
    this.curPage = this.newPage();
  }

  private newPage(): PageWriter {
    const p = new PageWriter(this.pageNum++);
    this.pages.push(p);
    return p;
  }

  private ensureRoom(span: number): void {
    if (!this.curPage.hasRoom(span)) {
      this.curPage.markFull();
      this.curPage = this.newPage();
    }
  }

  writeEntry(header: Uint8Array, dataChunks?: Uint8Array[]): void {
    const span = 1 + (dataChunks?.length ?? 0);
    this.ensureRoom(span);
    this.curPage.writeRawEntry(header, dataChunks);
  }

  /** Write a namespace entry at ns_idx=0. Returns the namespace index assigned. */
  writeNamespace(key: string, nsIdx: number): void {
    const header = buildEntryHeader(0, TYPE_U8, 1, CHUNK_ANY, key);
    const view = new DataView(header.buffer, header.byteOffset);
    view.setUint8(24, nsIdx);
    computeAndSetHeaderCrc(header);
    this.writeEntry(header);
  }

  /** Write a primitive-encoded entry. */
  writePrimitive(nsIdx: number, key: string, encoding: NVSEncoding, value: number | bigint): void {
    const typeCode = ENCODING_TO_TYPE_CODE[encoding];
    if (typeCode === undefined) throw new Error(`Unknown encoding: ${encoding}`);
    const header = buildEntryHeader(nsIdx, typeCode, 1, CHUNK_ANY, key);
    const view = new DataView(header.buffer, header.byteOffset);
    switch (encoding) {
      case "u8":
        view.setUint8(24, Number(value));
        break;
      case "i8":
        view.setInt8(24, Number(value));
        break;
      case "u16":
        view.setUint16(24, Number(value), true);
        break;
      case "i16":
        view.setInt16(24, Number(value), true);
        break;
      case "u32":
        view.setUint32(24, Number(value), true);
        break;
      case "i32":
        view.setInt32(24, Number(value), true);
        break;
      case "u64":
        view.setBigUint64(24, BigInt(value), true);
        break;
      case "i64":
        view.setBigInt64(24, BigInt(value), true);
        break;
    }
    computeAndSetHeaderCrc(header);
    this.writeEntry(header);
  }

  /** Write a string entry (NUL-terminated). */
  writeString(nsIdx: number, key: string, value: string): void {
    const encoded = new TextEncoder().encode(value);
    // NUL-terminate
    const data = new Uint8Array(encoded.length + 1);
    data.set(encoded);
    data[encoded.length] = 0;

    const chunks = toDataChunks(data);
    const span = 1 + chunks.length;

    const header = buildEntryHeader(nsIdx, TYPE_STRING, span, CHUNK_ANY, key);
    const hView = new DataView(header.buffer, header.byteOffset);
    hView.setUint16(24, data.length, true);
    const payloadCrc = crc32(data);
    hView.setUint32(28, payloadCrc, true);
    computeAndSetHeaderCrc(header);
    this.writeEntry(header, chunks);
  }

  /** Write a blob (binary data) as V2 blob_data chunks + blob_index. */
  writeBlobV2(nsIdx: number, key: string, data: Uint8Array): void {
    let chunkStart = 0;
    let chunkCount = 0;
    let offset = 0;
    let remainingSize = data.length;

    while (remainingSize > 0 || chunkCount === 0) {
      // How much room is left in the current page (in bytes, aligned to ENTRY_SIZE)
      const freeEntries = MAX_ENTRIES - this.curPage.entryNum - 1; // -1 for chunk header
      const tailroomBytes = freeEntries * ENTRY_SIZE;

      let chunkSize: number;
      if (tailroomBytes < remainingSize) {
        chunkSize = tailroomBytes;
      } else {
        chunkSize = remainingSize;
      }

      if (chunkSize < 0) chunkSize = 0;

      const chunkData = data.subarray(offset, offset + chunkSize);
      const chunks = toDataChunks(chunkData);
      const span = 1 + chunks.length;

      const chunkIndex = chunkStart + chunkCount;
      const header = buildEntryHeader(nsIdx, TYPE_BLOB_DATA, span, chunkIndex, key);
      const hView = new DataView(header.buffer, header.byteOffset);
      hView.setUint16(24, chunkSize, true);
      const payloadCrc = crc32(chunkData.length > 0 ? chunkData : new Uint8Array(0));
      hView.setUint32(28, payloadCrc, true);
      computeAndSetHeaderCrc(header);

      this.writeEntry(header, chunks);
      chunkCount++;
      offset += chunkSize;
      remainingSize -= chunkSize;

      if (remainingSize > 0) {
        // Need a new page for remaining data
        this.curPage.markFull();
        this.curPage = this.newPage();
      }

      if (chunkSize === 0 && remainingSize === 0) break;
    }

    // Write blob_index entry
    const idxHeader = buildEntryHeader(nsIdx, TYPE_BLOB_INDEX, 1, CHUNK_ANY, key);
    const idxView = new DataView(idxHeader.buffer, idxHeader.byteOffset);
    // bytes 24-27: total size
    idxView.setUint32(24, data.length, true);
    // byte 28: chunk_count, byte 29: chunk_start
    idxHeader[28] = chunkCount;
    idxHeader[29] = chunkStart;
    // bytes 30-31: 0xff (already set)
    computeAndSetHeaderCrc(idxHeader);
    this.writeEntry(idxHeader);
  }

  getData(): Uint8Array {
    const totalSize = this.pages.length * PAGE_SIZE;
    const result = new Uint8Array(totalSize);
    for (let i = 0; i < this.pages.length; i++) {
      result.set(this.pages[i].getData(), i * PAGE_SIZE);
    }
    return result;
  }
}

/**
 * Encode an NVSNamespaces object into a binary NVS partition.
 * Output is always V2 (multipage blob support enabled).
 * Partition size is auto-calculated based on data volume.
 */
export function encodeNVS(namespaces: NVSNamespaces): Uint8Array {
  const writer = new NVSWriter();
  const nsMap = new Map<string, number>();
  let nextNsIdx = 1;

  for (const [nsName, values] of Object.entries(namespaces)) {
    // Assign or reuse namespace index
    let nsIdx = nsMap.get(nsName);
    if (nsIdx === undefined) {
      nsIdx = nextNsIdx++;
      nsMap.set(nsName, nsIdx);
      writer.writeNamespace(nsName, nsIdx);
    }

    for (const entry of values) {
      const { name: key, encoding, value } = entry;
      switch (encoding) {
        case "u8":
        case "i8":
        case "u16":
        case "i16":
        case "u32":
        case "i32":
        case "u64":
        case "i64":
          writer.writePrimitive(nsIdx, key, encoding, value as number | bigint);
          break;
        case "string":
          writer.writeString(nsIdx, key, value as string);
          break;
        case "blob_data":
          writer.writeBlobV2(nsIdx, key, value as Uint8Array);
          break;
        default:
          throw new Error(`Unsupported encoding: ${encoding}`);
      }
    }
  }

  return writer.getData();
}
