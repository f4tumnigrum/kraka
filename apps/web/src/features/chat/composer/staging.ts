import { type Staged, maxPartBytes } from "@kraka/interface-core";

function base64Of(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = typeof reader.result === "string" ? reader.result : "";
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error("unreadable"));
    };
    reader.readAsDataURL(file);
  });
}

export interface Staging {
  readonly staged: readonly Staged[];
  readonly refused: number;
}

export async function stageFiles(files: readonly File[]): Promise<Staging> {
  const fitting = files.filter((file) => file.size <= maxPartBytes);
  const staged = await Promise.all(
    fitting.map(
      async (file): Promise<Staged> => ({
        id: crypto.randomUUID(),
        name: file.name === "" ? file.type : file.name,
        media: file.type,
        bytes: file.size,
        data: await base64Of(file),
      }),
    ),
  );
  return { staged, refused: files.length - fitting.length };
}
