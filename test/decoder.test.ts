import * as fs from "fs";
import * as path from "path";
import { decodeNVS } from "../src/decoder.js";
import {
  normalizeNamespaces,
  pyEntriesToNVSNamespaces,
  runPythonMinimalJson,
  TESTDATA,
} from "./helpers.js";

const fixtures = [
  "primitives",
  "strings",
  "blobs_hex",
  "blobs_b64",
  "multi_ns",
  "minimal",
  "large_blob",
  "mixed",
  "negative_ints",
  "multipage",
];

describe("decodeNVS", () => {
  for (const name of fixtures) {
    test(`matches Python oracle: ${name}`, async () => {
      const binPath = path.join(TESTDATA, `${name}.bin`);
      const binData = fs.readFileSync(binPath);
      const buffer = new Uint8Array(binData).buffer;

      // Get expected output from Python oracle
      const pyEntries = await runPythonMinimalJson(binPath);
      const expected = normalizeNamespaces(pyEntriesToNVSNamespaces(pyEntries));

      // Decode with our implementation
      const decoded = decodeNVS(buffer);
      const actual = normalizeNamespaces(decoded);

      expect(actual).toEqual(expected);
    });
  }

  test("throws on non-page-aligned data", () => {
    expect(() => decodeNVS(new Uint8Array(100))).toThrow(/not aligned/);
  });
});
