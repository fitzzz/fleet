// The width and height of a picture, so its place can be kept before it arrives.
import { readFileSync } from 'node:fs';

export function imageSize(path) {
  const file = readFileSync(path);
  if (path.endsWith('.png')) return { width: file.readUInt32BE(16), height: file.readUInt32BE(20) };
  const box = file.toString('utf8').match(/<svg\b[^>]*\sviewBox="[\d.-]+ [\d.-]+ ([\d.]+) ([\d.]+)"/);
  if (!box) throw new Error(`${path} has no size that can be read`);
  return { width: Math.round(box[1]), height: Math.round(box[2]) };
}
