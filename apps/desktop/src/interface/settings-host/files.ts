import { randomBytes } from "node:crypto";
import { chmod, mkdir, open, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";

const temporary = /^\..+\.[0-9a-f]{16}\.tmp$/;

export async function privateDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") {
    await chmod(dir, 0o700);
  }
}

export async function writeAtomic(file: string, data: string | Uint8Array): Promise<void> {
  const name = `.${path.basename(file)}.${randomBytes(8).toString("hex")}.tmp`;
  const staged = path.join(path.dirname(file), name);
  const handle = await open(staged, "wx", 0o600);
  try {
    await handle.writeFile(data);
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await rename(staged, file);
  } catch (error) {
    await rm(staged, { force: true });
    throw error;
  }
}

export async function sweep(dir: string): Promise<void> {
  const names = await readdir(dir).catch((): string[] => []);
  await Promise.all(
    names
      .filter((name) => temporary.test(name))
      .map((name) => rm(path.join(dir, name), { force: true })),
  );
}
