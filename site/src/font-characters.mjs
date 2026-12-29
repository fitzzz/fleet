// The characters a WOFF2 font has, read from its cmap table.
import { readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';

const HEADER = 48;
const CMAP = 0; // the table's number in WOFF2's list of known tags; glyf and loca are 10 and 11
const GLYF = 10;
const LOCA = 11;
const OTHER_TAG = 63;

export function charactersOf(path) {
  const file = readFileSync(path);
  if (file.toString('latin1', 0, 4) !== 'wOF2') throw new Error(`${path} is not a WOFF2 font`);
  const cmap = cmapOf(file);
  const characters = new Set();
  for (let i = 0; i < cmap.readUInt16BE(2); i++) {
    const table = cmap.subarray(cmap.readUInt32BE(4 + i * 8 + 4));
    const format = table.readUInt16BE(0);
    if (format === 4) addSegments(table, characters);
    if (format === 12) addGroups(table, characters);
  }
  if (!characters.size) throw new Error(`${path} has no character table this can read`);
  return characters;
}

// The tables follow each other in one compressed stream, so cmap starts after the lengths of those before it.
function cmapOf(file) {
  let at = HEADER;
  const readLength = () => {
    let value = 0;
    for (;;) {
      const byte = file[at++];
      value = value * 128 + (byte & 127);
      if (byte < 128) return value;
    }
  };
  let offset = 0;
  let found;
  for (let i = 0; i < file.readUInt16BE(12); i++) {
    const flags = file[at++];
    const tag = flags & 63;
    const version = flags >> 6;
    if (tag === OTHER_TAG) at += 4;
    let length = readLength();
    const transformed = tag === GLYF || tag === LOCA ? version !== 3 : version !== 0;
    if (transformed) length = readLength();
    if (tag === CMAP) found = [offset, offset + length];
    offset += length;
  }
  return brotliDecompressSync(file.subarray(at, at + file.readUInt32BE(20))).subarray(...found);
}

function addSegments(table, characters) {
  const segments = table.readUInt16BE(6) / 2;
  const at = (list, i) => table.readUInt16BE(14 + list * segments * 2 + (list ? 2 : 0) + i * 2);
  for (let i = 0; i < segments; i++) {
    const [end, start, delta, range] = [0, 1, 2, 3].map((list) => at(list, i));
    for (let code = start; code <= end && code !== 0xffff; code++) {
      const position = 16 + 6 * segments + i * 2 + range + (code - start) * 2;
      const glyph = range ? table.readUInt16BE(position) : code + delta;
      if (glyph & 0xffff) characters.add(String.fromCodePoint(code));
    }
  }
}

function addGroups(table, characters) {
  for (let i = 0; i < table.readUInt32BE(12); i++) {
    const [start, end] = [0, 4].map((from) => table.readUInt32BE(16 + i * 12 + from));
    for (let code = start; code <= end; code++) characters.add(String.fromCodePoint(code));
  }
}
