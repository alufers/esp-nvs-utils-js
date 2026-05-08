/** NVS page size in bytes. */
export const PAGE_SIZE = 4096;

/** Size of a single NVS entry in bytes. */
export const ENTRY_SIZE = 32;

/** Offset of the entry state bitmap within a page. */
export const BITMAP_OFFSET = 32;

/** Size of the entry state bitmap in bytes. */
export const BITMAP_SIZE = 32;

/** Offset of the first entry within a page. */
export const FIRST_ENTRY_OFFSET = 64;

/** Maximum number of data entries per page (126; last 2 bitmap slots are unused). */
export const MAX_ENTRIES = 126;

/** Chunk index value meaning "any chunk" (used for strings, V1 blobs, and blob_index). */
export const CHUNK_ANY = 0xff;

/** Page state: all bytes 0xFF, page not yet written. */
export const PAGE_STATE_EMPTY = 0xffffffff;

/** Page state: page is currently being written. */
export const PAGE_STATE_ACTIVE = 0xfffffffe;

/** Page state: page is full, no more entries can be written. */
export const PAGE_STATE_FULL = 0xfffffffc;

/** Page state: page is being erased. */
export const PAGE_STATE_ERASING = 0xfffffff8;

/** Page state: page is corrupted. */
export const PAGE_STATE_CORRUPTED = 0x00000000;

/** NVS version byte for V1 (multipage blob disabled). */
export const VERSION1 = 0xff;

/** NVS version byte for V2 (multipage blob enabled). */
export const VERSION2 = 0xfe;

/** Entry bitmap bit-pair values. */
export const ENTRY_STATE_EMPTY = 0b11;
export const ENTRY_STATE_WRITTEN = 0b10;
export const ENTRY_STATE_ERASED = 0b00;

/** Item type codes (byte 1 of entry header). */
export const TYPE_U8 = 0x01;
export const TYPE_I8 = 0x11;
export const TYPE_U16 = 0x02;
export const TYPE_I16 = 0x12;
export const TYPE_U32 = 0x04;
export const TYPE_I32 = 0x14;
export const TYPE_U64 = 0x08;
export const TYPE_I64 = 0x18;
export const TYPE_STRING = 0x21;
export const TYPE_BLOB = 0x41;
export const TYPE_BLOB_DATA = 0x42;
export const TYPE_BLOB_INDEX = 0x48;

/** Map from type code to NVS encoding string. */
export const TYPE_CODE_TO_ENCODING: Readonly<Record<number, string>> = {
  [TYPE_U8]: "u8",
  [TYPE_I8]: "i8",
  [TYPE_U16]: "u16",
  [TYPE_I16]: "i16",
  [TYPE_U32]: "u32",
  [TYPE_I32]: "i32",
  [TYPE_U64]: "u64",
  [TYPE_I64]: "i64",
  [TYPE_STRING]: "string",
  [TYPE_BLOB]: "blob_data",
  [TYPE_BLOB_DATA]: "blob_data",
  [TYPE_BLOB_INDEX]: "blob_index",
};

/** Map from NVS encoding string to type code. */
export const ENCODING_TO_TYPE_CODE: Readonly<Record<string, number>> = {
  u8: TYPE_U8,
  i8: TYPE_I8,
  u16: TYPE_U16,
  i16: TYPE_I16,
  u32: TYPE_U32,
  i32: TYPE_I32,
  u64: TYPE_U64,
  i64: TYPE_I64,
  string: TYPE_STRING,
  blob_data: TYPE_BLOB_DATA,
};
