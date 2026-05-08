import { execFile } from "child_process";
import * as path from "path";
import { promisify } from "util";
import type { NVSNamespaces, NVSValue } from "../src/types.js";

const execFileAsync = promisify(execFile);

export const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
export const TESTDATA = path.join(REPO_ROOT, "testdata");
export const PYTHON_TOOL = path.join(REPO_ROOT, "python_original", "nvs_tool.py");
export const PYTHON_GEN = path.join(REPO_ROOT, "python_original", "nvs_parition_gen.py");

/** Entry shape returned by `nvs_tool.py -d minimal -f json`. */
export interface PyMinimalEntry {
  namespace: string;
  key: string;
  encoding: string; // Python type name: uint8_t, int8_t, uint32_t, string, blob_data, blob, ...
  data: string | number;
  state: string;
  is_empty: boolean | null;
}

/** Run `python3 nvs_tool.py -d minimal -f json <binPath>` and return parsed output. */
export async function runPythonMinimalJson(binPath: string): Promise<PyMinimalEntry[]> {
  const { stdout } = await execFileAsync(
    "python3",
    [PYTHON_TOOL, "-d", "minimal", "-f", "json", binPath],
    { cwd: REPO_ROOT },
  );
  // The tool wraps the JSON in INFO: prefix sometimes; find the JSON array
  const match = stdout.match(/\[[\s\S]*\]/);
  if (!match) throw new Error(`No JSON array found in python output:\n${stdout}`);
  return JSON.parse(match[0]) as PyMinimalEntry[];
}

/** Run the Python generator on a CSV file to produce a binary. */
export async function runPythonGenerator(
  csvPath: string,
  binPath: string,
  size: number,
): Promise<void> {
  await execFileAsync("python3", [PYTHON_GEN, "generate", csvPath, binPath, String(size)], {
    cwd: REPO_ROOT,
  });
}

/** Map Python type name to NVSEncoding. */
function pyTypeToEncoding(pyType: string): string {
  const map: Record<string, string> = {
    uint8_t: "u8",
    int8_t: "i8",
    uint16_t: "u16",
    int16_t: "i16",
    uint32_t: "u32",
    int32_t: "i32",
    uint64_t: "u64",
    int64_t: "i64",
    string: "string",
    blob: "blob_data",
    blob_data: "blob_data",
  };
  return map[pyType] ?? pyType;
}

/** Convert a PyMinimalEntry's data field to the canonical value type. */
function pyDataToValue(entry: PyMinimalEntry): number | bigint | string | Uint8Array {
  const enc = pyTypeToEncoding(entry.encoding);
  if (enc === "blob_data") {
    // data is base64
    return Buffer.from(entry.data as string, "base64");
  }
  if (enc === "string") {
    return entry.data as string;
  }
  if (enc === "u64" || enc === "i64") {
    return BigInt(entry.data as number);
  }
  return Number(entry.data);
}

/**
 * Convert a list of PyMinimalEntry objects to an NVSNamespaces object.
 * This is the oracle representation for comparison.
 */
export function pyEntriesToNVSNamespaces(entries: PyMinimalEntry[]): NVSNamespaces {
  const result: NVSNamespaces = {};
  for (const e of entries) {
    if (!result[e.namespace]) result[e.namespace] = [];
    result[e.namespace].push({
      name: e.key,
      encoding: pyTypeToEncoding(e.encoding) as NVSValue["encoding"],
      value: pyDataToValue(e),
    });
  }
  return result;
}

/** Deep-compare two NVSNamespaces for equality (suitable for Jest expect). */
export function normalizeNamespaces(ns: NVSNamespaces): Record<string, unknown[]> {
  const result: Record<string, unknown[]> = {};
  for (const [name, values] of Object.entries(ns)) {
    result[name] = values.map((v) => ({
      name: v.name,
      encoding: v.encoding,
      value:
        v.value instanceof Uint8Array
          ? Array.from(v.value)
          : typeof v.value === "bigint"
            ? // Python JSON serializes u64/i64 as float64, losing precision for values
              // beyond Number.MAX_SAFE_INTEGER.  Convert through Number so both sides
              // have the same float64 approximation and the comparison is stable.
              Number(v.value).toString()
            : v.value,
    }));
  }
  return result;
}
