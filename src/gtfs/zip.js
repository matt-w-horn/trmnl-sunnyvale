// @ts-check

import { GtfsFeedConfig, ZipSpec } from "../config/constants.js";

/**
 * @typedef {{ method: number, compSize: number, uncompSize: number, localOff: number }} ZipEntryHeader
 */

/**
 * Streaming deflate-raw decompression with a strict output byte cap to prevent zip-bomb OOMs.
 * @param {Uint8Array} compressed
 * @param {number} maxBytes
 * @returns {Promise<string>}
 */
export async function inflateRawWithLimit(compressed, maxBytes) {
  const ds = new DecompressionStream("deflate-raw");
  const reader = new Blob([new Uint8Array(compressed)]).stream().pipeThrough(ds).getReader();
  const td = new TextDecoder();
  /** @type {string[]} */
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel("decompressed size limit exceeded");
        throw new Error(`Decompressed stream exceeds ${maxBytes} byte safety limit`);
      }
      chunks.push(td.decode(value, { stream: true }));
    }
    chunks.push(td.decode());
    return chunks.join("");
  } finally {
    reader.releaseLock();
  }
}

/**
 * Zero-dependency ZIP archive reader and RFC-4180 CSV parser using Node 20 Web Streams.
 */
export class ZipArchive {
  /** @type {Uint8Array} */
  #buf;
  /** @type {DataView} */
  #dv;

  /** @param {Uint8Array | ArrayBuffer} zipBytes */
  constructor(zipBytes) {
    const buf = zipBytes instanceof Uint8Array ? zipBytes : new Uint8Array(zipBytes);
    if (buf.length < ZipSpec.MIN_BYTES) throw new Error("GTFS zip too small");
    if (buf.length > GtfsFeedConfig.MAX_ZIP_BYTES) {
      throw new Error("GTFS zip exceeds 10MB safety limit");
    }
    this.#buf = buf;
    this.#dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  }

  /** @param {string} line */
  static parseCsvLine(line) {
    /** @type {string[]} */
    const out = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        out.push(cur);
        cur = "";
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out;
  }

  /**
   * @param {string} text
   * @returns {Array<Record<string, string>>}
   */
  static parseCsv(text) {
    const clean = text.charCodeAt(0) === ZipSpec.UTF8_BOM ? text.slice(1) : text;
    const lines = clean.split(/\r?\n/).filter((l) => l.length > 0);
    if (lines.length < 2) return [];
    const headers = ZipArchive.parseCsvLine(lines[0]).map((h) => h.trim());
    /** @type {Array<Record<string, string>>} */
    const rows = [];
    for (let i = 1; i < lines.length; i++) {
      const vals = ZipArchive.parseCsvLine(lines[i]);
      /** @type {Record<string, string>} */
      const obj = {};
      for (let j = 0; j < headers.length; j++) obj[headers[j]] = (vals[j] ?? "").trim();
      rows.push(obj);
    }
    return rows;
  }

  #findEocdOffset() {
    const minOff = Math.max(0, this.#buf.length - ZipSpec.EOCD_MAX_SEARCH);
    for (let i = this.#buf.length - ZipSpec.MIN_BYTES; i >= minOff; i--) {
      if (this.#dv.getUint32(i, true) === ZipSpec.EOCD_SIG) return i;
    }
    throw new Error("Invalid GTFS zip: missing EOCD");
  }

  /**
   * @param {number} eocd
   * @param {Set<string>} wanted
   * @returns {Map<string, ZipEntryHeader>}
   */
  #readCentralDirectory(eocd, wanted) {
    const cdCount = this.#dv.getUint16(eocd + 10, true);
    let off = this.#dv.getUint32(eocd + 16, true);
    const td = new TextDecoder();
    /** @type {Map<string, ZipEntryHeader>} */
    const entries = new Map();

    for (let i = 0; i < cdCount; i++) {
      if (
        off + ZipSpec.CD_HEADER_BYTES > this.#buf.length ||
        this.#dv.getUint32(off, true) !== ZipSpec.CD_SIG
      ) {
        throw new Error("Invalid GTFS zip: corrupt central directory");
      }
      const method = this.#dv.getUint16(off + 10, true);
      const compSize = this.#dv.getUint32(off + 20, true);
      const uncompSize = this.#dv.getUint32(off + 24, true);
      const nameLen = this.#dv.getUint16(off + 28, true);
      const extraLen = this.#dv.getUint16(off + 30, true);
      const commentLen = this.#dv.getUint16(off + 32, true);
      const localOff = this.#dv.getUint32(off + 42, true);
      const name = td.decode(
        this.#buf.subarray(off + ZipSpec.CD_HEADER_BYTES, off + ZipSpec.CD_HEADER_BYTES + nameLen)
      );
      if (wanted.has(name)) entries.set(name, { method, compSize, uncompSize, localOff });
      off += ZipSpec.CD_HEADER_BYTES + nameLen + extraLen + commentLen;
    }
    return entries;
  }

  /**
   * @param {string} name
   * @param {ZipEntryHeader} entry
   * @returns {Promise<string>}
   */
  async #extractEntry(name, entry) {
    if (
      entry.uncompSize > ZipSpec.MAX_UNCOMP_BYTES ||
      (entry.method === ZipSpec.METHOD_STORED && entry.compSize > ZipSpec.MAX_UNCOMP_BYTES)
    ) {
      throw new Error(`GTFS zip entry ${name} exceeds decompressed size limit`);
    }
    if (
      entry.localOff + ZipSpec.LOCAL_HEADER_BYTES > this.#buf.length ||
      this.#dv.getUint32(entry.localOff, true) !== ZipSpec.LOCAL_SIG
    ) {
      throw new Error(`Invalid GTFS zip: corrupt local header for ${name}`);
    }
    const lNameLen = this.#dv.getUint16(entry.localOff + 26, true);
    const lExtraLen = this.#dv.getUint16(entry.localOff + 28, true);
    const dataStart = entry.localOff + ZipSpec.LOCAL_HEADER_BYTES + lNameLen + lExtraLen;
    const dataEnd = dataStart + entry.compSize;
    if (dataEnd > this.#buf.length) throw new Error(`Invalid GTFS zip: truncated entry ${name}`);

    const slice = this.#buf.subarray(dataStart, dataEnd);
    if (entry.method === ZipSpec.METHOD_STORED) return new TextDecoder().decode(slice);
    if (entry.method === ZipSpec.METHOD_DEFLATE) {
      return inflateRawWithLimit(slice, ZipSpec.MAX_UNCOMP_BYTES);
    }
    throw new Error(`Unsupported zip compression method ${entry.method} for ${name}`);
  }

  /**
   * @param {readonly string[]} wantedNames
   * @returns {Promise<Record<string, string>>}
   */
  async extractFiles(wantedNames) {
    const eocd = this.#findEocdOffset();
    const entries = this.#readCentralDirectory(eocd, new Set(wantedNames));
    /** @type {Record<string, string>} */
    const out = {};
    await Promise.all(
      [...entries.entries()].map(async ([name, entry]) => {
        out[name] = await this.#extractEntry(name, entry);
      })
    );
    return out;
  }
}
