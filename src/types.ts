/**
 * Encoding/type of an NVS entry value.
 */
export type NVSEncoding =
  | "u8"
  | "i8"
  | "u16"
  | "i16"
  | "u32"
  | "i32"
  | "u64"
  | "i64"
  | "string"
  | "blob_data";

/**
 * A single key-value entry within a namespace.
 *
 * value type by encoding:
 *   u8/i8/u16/i16/u32/i32 → number
 *   u64/i64               → bigint (full 64-bit range)
 *   string                → string
 *   blob_data             → Uint8Array
 */
export interface NVSValue {
  name: string;
  encoding: NVSEncoding;
  value: number | bigint | string | Uint8Array;
}

/**
 * A decoded NVS partition.
 * Keys are namespace names, values are the entries within that namespace.
 */
export type NVSNamespaces = Record<string, NVSValue[]>;
