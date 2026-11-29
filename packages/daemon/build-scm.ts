import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

export async function buildScm(arch: string) {
  const dir = await mkdtemp(join(tmpdir(), "kraka-scm-"));
  try {
    const source = join(import.meta.dir, "src/service/scm.c"),
      output = join(dir, "scm.dll");
    let command: string[];
    if (process.platform === "win32") {
      const find = Bun.spawnSync([
        join(
          process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)",
          "Microsoft Visual Studio/Installer/vswhere.exe",
        ),
        "-latest",
        "-products",
        "*",
        "-property",
        "installationPath",
      ]);
      if (find.exitCode || !find.stdout.toString().trim()) throw Error("Windows SDK unavailable");
      const setup = join(find.stdout.toString().trim(), "VC/Auxiliary/Build/vcvarsall.bat");
      const toolset =
        (process.arch === "arm64" ? "arm64" : "amd64") +
        (arch === process.arch ? "" : arch === "arm64" ? "_arm64" : "_amd64");
      const batch = join(dir, "build.cmd");
      await Bun.write(
        batch,
        '@echo off\r\ncall "%KRAKA_VCVARS%" ' +
          toolset +
          '\r\nif errorlevel 1 exit /b 1\r\ncl /nologo /O2 /MT /LD "%KRAKA_SCM_SOURCE%" /link advapi32.lib /OUT:scm.dll\r\n',
      );
      command = ["cmd.exe", "/d", "/c", "build.cmd"];
      const child = Bun.spawn(command, {
        cwd: dir,
        env: { ...process.env, KRAKA_VCVARS: setup, KRAKA_SCM_SOURCE: source },
        stdout: "ignore",
        stderr: "inherit",
      });
      if (await child.exited) throw Error("Could not build SCM bridge");
    } else {
      command = [
        (arch === "arm64" ? "aarch64" : "x86_64") + "-w64-mingw32-gcc",
        "-shared",
        "-O2",
        source,
        "-ladvapi32",
        "-o",
        resolve(output),
      ];
      if (await Bun.spawn(command, { cwd: dir }).exited)
        throw Error("Could not cross-build SCM bridge");
    }
    return (await readFile(output)).toString("base64");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
