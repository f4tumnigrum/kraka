import { gunzipSync, gzipSync } from "node:zlib";

const block = 512;
const zeros = (bytes: Buffer) => bytes.every((byte) => byte === 0);
const segment = /^[A-Za-z0-9_@-][A-Za-z0-9_.@-]*$/;
export const interfaceRoot = "web";
export const releaseMtime = 0;

export interface ReleaseFile {
  readonly path: string;
  readonly data: Uint8Array;
  readonly mode: 0o755 | 0o644;
}
export interface ReleaseLayout {
  readonly executableName: string;
  readonly executableBytes: number;
  readonly interfaceFiles: readonly { readonly path: string; readonly bytes: number }[];
}

export function interfacePath(path: string) {
  const parts = path.split("/");
  return parts.length > 0 && parts.every((part) => segment.test(part));
}

function octal(field: Buffer) {
  const digits = field
    .toString("latin1")
    .replace(/[\0 ]+$/, "")
    .trimStart();
  if (!/^[0-7]+$/.test(digits)) throw Error("Invalid tar numeric field");
  return Number.parseInt(digits, 8);
}

function field(header: Buffer, offset: number, width: number, value: number) {
  header.write(value.toString(8).padStart(width - 1, "0") + "\0", offset, width, "latin1");
}

function splitPath(path: string) {
  if (Buffer.byteLength(path) <= 100) return { prefix: "", name: path };
  for (let cut = path.indexOf("/"); cut > 0; cut = path.indexOf("/", cut + 1)) {
    const prefix = path.slice(0, cut),
      name = path.slice(cut + 1);
    if (prefix.length <= 155 && name.length > 0 && name.length <= 100) return { prefix, name };
  }
  throw Error(`Release path is too long for the archive: ${path}`);
}

function tarHeader(file: ReleaseFile) {
  const header = Buffer.alloc(block);
  const { prefix, name } = splitPath(file.path);
  header.write(name, 0, 100, "latin1");
  field(header, 100, 8, file.mode);
  field(header, 108, 8, 0);
  field(header, 116, 8, 0);
  field(header, 124, 12, file.data.length);
  field(header, 136, 12, releaseMtime);
  header.fill(32, 148, 156);
  header[156] = 48;
  header.write("ustar\0", 257, 6, "latin1");
  header.write("00", 263, 2, "latin1");
  field(header, 329, 8, 0);
  field(header, 337, 8, 0);
  header.write(prefix, 345, 155, "latin1");
  const sum = header.reduce((total, byte) => total + byte, 0);
  header.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, 8, "latin1");
  return header;
}

export function packRelease(files: readonly ReleaseFile[]) {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const parts: Buffer[] = [];
  let previous: string | undefined;
  for (const file of sorted) {
    if (file.path === previous) throw Error(`Duplicate release entry ${file.path}`);
    previous = file.path;
    parts.push(tarHeader(file), Buffer.from(file.data));
    const pad = (block - (file.data.length % block)) % block;
    if (pad) parts.push(Buffer.alloc(pad));
  }
  parts.push(Buffer.alloc(2 * block));
  const compressed = gzipSync(Buffer.concat(parts));
  compressed[9] = 255;
  return compressed;
}

function readEntries(compressed: Buffer, limit: number, executableName: string) {
  let tar: Buffer;
  try {
    tar = gunzipSync(compressed, { maxOutputLength: limit + 20 * block });
  } catch (error) {
    if (error instanceof RangeError) throw Error("Release archive is larger than its manifest");
    throw error;
  }
  const entries = new Map<string, Buffer>();
  let offset = 0;
  while (offset + block <= tar.length) {
    const header = tar.subarray(offset, offset + block);
    if (zeros(header)) break;
    const checksum = header.reduce((sum, byte, i) => sum + (i >= 148 && i < 156 ? 32 : byte), 0);
    if (octal(header.subarray(148, 156)) !== checksum) throw Error("Invalid tar header checksum");
    const length = octal(header.subarray(124, 136));
    const start = offset + block;
    offset = start + Math.ceil(length / block) * block;
    if (offset > tar.length) throw Error("Truncated tar entry");
    const name = header.toString("latin1", 0, 100).replace(/\0+$/, "");
    const prefix =
      header.toString("latin1", 257, 263) === "ustar\0"
        ? header.toString("latin1", 345, 500).replace(/\0+$/, "")
        : "";
    const path = prefix ? `${prefix}/${name}` : name;
    if (header[156] !== 48 && header[156] !== 0)
      throw Error(`Unexpected release entry type for ${path}`);
    const executable = path === executableName;
    if (
      !executable &&
      !(path.startsWith(`${interfaceRoot}/`) && interfacePath(path.slice(interfaceRoot.length + 1)))
    )
      throw Error(`Unexpected release entry ${path}`);
    if (entries.has(path)) throw Error(`Duplicate release entry ${path}`);
    const mode = octal(header.subarray(100, 108)) & 0o7777;
    if (mode !== (executable ? 0o755 : 0o644)) throw Error(`Unexpected mode for ${path}`);
    entries.set(path, tar.subarray(start, start + length));
  }
  if (tar.length - offset < 2 * block || !zeros(tar.subarray(offset)))
    throw Error("Incomplete release archive");
  return entries;
}

export function releaseContents(compressed: Buffer, layout: ReleaseLayout) {
  const sizes = [layout.executableBytes, ...layout.interfaceFiles.map((file) => file.bytes)];
  const limit = sizes.reduce((total, bytes) => total + block + Math.ceil(bytes / block) * block, 0);
  const entries = readEntries(compressed, limit, layout.executableName);
  const executable = entries.get(layout.executableName);
  if (!executable || executable.length !== layout.executableBytes)
    throw Error("Expected one regular executable");
  const files = new Map<string, Buffer>();
  for (const file of layout.interfaceFiles) {
    const data = entries.get(`${interfaceRoot}/${file.path}`);
    if (!data || data.length !== file.bytes)
      throw Error(`Release interface file ${file.path} does not match the manifest`);
    files.set(file.path, data);
  }
  if (entries.size !== files.size + 1) throw Error("Release archive has unlisted entries");
  return { executable, interfaceFiles: files };
}

export function releaseExecutable(compressed: Buffer, name: string, size: number) {
  const entries = readEntries(compressed, size + 32 * compressed.length, name);
  const executable = entries.get(name);
  if (!executable || executable.length !== size) throw Error("Expected one regular executable");
  return executable;
}
