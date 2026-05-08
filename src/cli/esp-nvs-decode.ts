import * as fs from "node:fs";
import * as path from "node:path";

import { decodeNVS } from "../decoder.js";

type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

function printUsage(): void {
  console.error("Usage: esp-nvs-decode <partition.bin>");
  console.error("       npm run decode -- <partition.bin>");
}

function toJsonFriendly(value: unknown): JsonValue {
  if (value instanceof Uint8Array) {
    return Buffer.from(value).toString("base64");
  }

  if (typeof value === "bigint") {
    return value.toString();
  }

  if (Array.isArray(value)) {
    return value.map((item) => toJsonFriendly(item));
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, toJsonFriendly(item)]),
    );
  }

  return (value ?? null) as JsonValue;
}

export function main(args: string[]): void {
  const inputPath = args[0];
  if (!inputPath || inputPath === "-h" || inputPath === "--help") {
    printUsage();
    process.exit(inputPath ? 0 : 1);
  }

  const absoluteInputPath = path.resolve(process.cwd(), inputPath);
  if (!fs.existsSync(absoluteInputPath)) {
    console.error(`Input file not found: ${absoluteInputPath}`);
    process.exit(1);
  }

  const data = fs.readFileSync(absoluteInputPath);
  const decoded = decodeNVS(data);
  process.stdout.write(`${JSON.stringify(toJsonFriendly(decoded), null, 2)}\n`);
}
