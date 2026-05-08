import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { encodeNVS } from "../src/encoder.js";
import type { NVSNamespaces } from "../src/types.js";
import { normalizeNamespaces, pyEntriesToNVSNamespaces, runPythonMinimalJson } from "./helpers.js";

const FIXTURES: Array<{ name: string; namespaces: NVSNamespaces }> = [
  {
    name: "primitives",
    namespaces: {
      integers: [
        { name: "u8_val", encoding: "u8", value: 255 },
        { name: "i8_val", encoding: "i8", value: -128 },
        { name: "u16_val", encoding: "u16", value: 65535 },
        { name: "i16_val", encoding: "i16", value: -32768 },
        { name: "u32_val", encoding: "u32", value: 4294967295 },
        { name: "i32_val", encoding: "i32", value: -2147483648 },
        { name: "u64_val", encoding: "u64", value: 18446744073709551615n },
        { name: "i64_val", encoding: "i64", value: -9223372036854775808n },
      ],
    },
  },
  {
    name: "strings",
    namespaces: {
      strings: [
        { name: "short", encoding: "string", value: "hi" },
        { name: "long", encoding: "string", value: "The quick brown fox jumps over the lazy dog" },
        { name: "utf8", encoding: "string", value: "Héllo Wörld" },
        { name: "empty", encoding: "string", value: "" },
      ],
    },
  },
  {
    name: "blobs_hex",
    namespaces: {
      blobs: [
        { name: "small", encoding: "blob_data", value: new Uint8Array([0xde, 0xad, 0xbe, 0xef]) },
        {
          name: "medium",
          encoding: "blob_data",
          value: new Uint8Array(Array.from({ length: 32 }, (_, i) => i)),
        },
        {
          name: "large",
          encoding: "blob_data",
          value: new Uint8Array(Array.from({ length: 64 }, (_, i) => i)),
        },
      ],
    },
  },
  {
    name: "blobs_b64",
    namespaces: {
      b64blobs: [
        { name: "hello", encoding: "blob_data", value: Buffer.from("Hello World") },
        { name: "lorem", encoding: "blob_data", value: Buffer.from("Lorem ipsum dolor sit amet") },
        {
          name: "binary",
          encoding: "blob_data",
          value: new Uint8Array(Array.from({ length: 32 }, (_, i) => i)),
        },
      ],
    },
  },
  {
    name: "multi_ns",
    namespaces: {
      config: [
        { name: "timeout", encoding: "u32", value: 5000 },
        { name: "retries", encoding: "u8", value: 3 },
        { name: "name", encoding: "string", value: "ESP Device" },
      ],
      wifi: [
        { name: "ssid", encoding: "string", value: "MyNetwork" },
        { name: "channel", encoding: "u8", value: 6 },
        { name: "power", encoding: "i8", value: -20 },
      ],
      storage: [
        { name: "used", encoding: "u32", value: 1024 },
        { name: "total", encoding: "u32", value: 4096 },
        { name: "label", encoding: "string", value: "NVS Store" },
      ],
    },
  },
  {
    name: "minimal",
    namespaces: {
      ns: [{ name: "val", encoding: "u8", value: 42 }],
    },
  },
  {
    name: "large_blob",
    namespaces: {
      bigblob: [
        {
          name: "data",
          encoding: "blob_data",
          value: new Uint8Array([
            ...Array.from({ length: 256 }, (_, i) => i),
            ...Array.from({ length: 256 }, (_, i) => i),
          ]),
        },
      ],
    },
  },
  {
    name: "mixed",
    namespaces: {
      mixed: [
        { name: "u8k", encoding: "u8", value: 128 },
        { name: "i8k", encoding: "i8", value: -1 },
        { name: "u16k", encoding: "u16", value: 1000 },
        { name: "i16k", encoding: "i16", value: -1000 },
        { name: "u32k", encoding: "u32", value: 100000 },
        { name: "i32k", encoding: "i32", value: -100000 },
        { name: "strk", encoding: "string", value: "hello world" },
        { name: "blobk", encoding: "blob_data", value: new Uint8Array([0xca, 0xfe, 0xba, 0xbe]) },
      ],
    },
  },
  {
    name: "negative_ints",
    namespaces: {
      negints: [
        { name: "i8_min", encoding: "i8", value: -128 },
        { name: "i8_max", encoding: "i8", value: 127 },
        { name: "i16_min", encoding: "i16", value: -32768 },
        { name: "i16_max", encoding: "i16", value: 32767 },
        { name: "i32_min", encoding: "i32", value: -2147483648 },
        { name: "i32_max", encoding: "i32", value: 2147483647 },
        { name: "i64_min", encoding: "i64", value: -9223372036854775808n },
        { name: "i64_max", encoding: "i64", value: 9223372036854775807n },
      ],
    },
  },
  {
    name: "multipage",
    namespaces: {
      page1: [
        { name: "entry1", encoding: "string", value: "A".repeat(64) },
        { name: "entry2", encoding: "string", value: "B".repeat(64) },
        { name: "entry3", encoding: "string", value: "C".repeat(64) },
        { name: "entry4", encoding: "string", value: "D".repeat(64) },
        { name: "entry5", encoding: "string", value: "E".repeat(64) },
        { name: "entry6", encoding: "string", value: "F".repeat(64) },
        { name: "entry7", encoding: "string", value: "G".repeat(64) },
        { name: "entry8", encoding: "string", value: "H".repeat(64) },
        { name: "entry9", encoding: "string", value: "I".repeat(64) },
        { name: "entry10", encoding: "string", value: "J".repeat(64) },
      ],
      page2: [
        { name: "entry11", encoding: "string", value: "K".repeat(64) },
        { name: "entry12", encoding: "string", value: "L".repeat(64) },
        { name: "entry13", encoding: "u32", value: 99999 },
      ],
    },
  },
];

describe("encodeNVS", () => {
  for (const fixture of FIXTURES) {
    test(`encodes and Python oracle decodes correctly: ${fixture.name}`, async () => {
      // Encode with our implementation
      const encoded = encodeNVS(fixture.namespaces);

      // Write to a temp file
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nvs-test-"));
      const tmpBin = path.join(tmpDir, `${fixture.name}.bin`);
      fs.writeFileSync(tmpBin, encoded);

      try {
        // Run Python oracle
        const pyEntries = await runPythonMinimalJson(tmpBin);
        const oracleNs = normalizeNamespaces(pyEntriesToNVSNamespaces(pyEntries));
        const inputNs = normalizeNamespaces(fixture.namespaces);

        expect(oracleNs).toEqual(inputNs);
      } finally {
        fs.rmSync(tmpDir, { recursive: true });
      }
    });
  }
});
