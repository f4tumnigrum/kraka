import { basename, join } from "node:path";
import { lstat, link } from "node:fs/promises";
import { readActiveRelease } from "@kraka/client-runtime/installed-release";
import type { ManagerRecord } from "@kraka/environment";
import * as v from "valibot";
import { invalidPath, marker, type ServiceSpec } from "./native";

function powershell(script: string, env: Record<string, string>, interactive = false) {
  const result = Bun.spawnSync(
    [
      "powershell.exe",
      "-NoProfile",
      ...(interactive ? [] : ["-NonInteractive"]),
      "-EncodedCommand",
      Buffer.from(
        "$ProgressPreference='SilentlyContinue'; $ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); " +
          script,
        "utf16le",
      ).toString("base64"),
    ],
    {
      env: { ...process.env, ...env },
      stdin: interactive ? "inherit" : "ignore",
      stdout: "pipe",
      stderr: "inherit",
    },
  );
  if (result.exitCode) throw Error("Windows service manager operation failed");
  return result.stdout.toString().trim();
}
const query = "$s=Get-CimInstance Win32_Service -Filter \"Name='Kraka'\"; ";
const requireOwned =
  query + "if (!$s -or $s.DisplayName -cne $env:KRAKA_DISPLAY) {throw 'serviceConflict'}; ";
const recordSchema = v.object({
  DisplayName: v.string(),
  PathName: v.string(),
  StartName: v.string(),
  State: v.string(),
  ProcessId: v.number(),
  writer: v.number(),
});
export function windowsService(spec: ServiceSpec, credentialFile?: string) {
  if (
    invalidPath(spec.launcher + spec.stateDirectory) ||
    (spec.launcher + spec.stateDirectory).includes('"')
  )
    throw Error("Invalid Windows service path");
  const command =
    '"' +
    spec.launcher +
    '" service start --state-dir "' +
    spec.stateDirectory.replace(/(\\+)$/, "$1$1") +
    '"';
  const environment = {
    KRAKA_DISPLAY: marker(spec),
    KRAKA_COMMAND: command,
    KRAKA_CREDENTIAL: credentialFile ?? "",
  };
  const run = (s: string) => powershell(s, environment);
  async function inspect(): Promise<ManagerRecord> {
    const raw = powershell(
      query +
        `if ($s) {
      $writer=0
      if ($s.ProcessId) {
        $children=@(Get-CimInstance Win32_Process -Filter ("ParentProcessId="+$s.ProcessId) | Where-Object { $_.ExecutablePath -and [IO.Path]::GetFileName($_.ExecutablePath) -ieq 'kraka.exe' -and [IO.Path]::GetDirectoryName([IO.Path]::GetDirectoryName($_.ExecutablePath)) -ieq $env:KRAKA_RELEASES })
        if ($children.Count -eq 1) {$writer=$children[0].ProcessId}
      }
      $s | Select-Object DisplayName,PathName,StartName,State,ProcessId,@{Name='writer';Expression={[int]$writer}} | ConvertTo-Json -Compress
    }`,
      { ...environment, KRAKA_RELEASES: join(spec.root, "releases") },
    );
    if (!raw) return { kind: "absent" };
    const record = v.parse(recordSchema, JSON.parse(raw));
    if (record.DisplayName !== environment.KRAKA_DISPLAY) return { kind: "foreign" };
    return {
      kind: "owned",
      valid: record.PathName === command && !!record.StartName,
      process: record.writer || (record.State === "Stopped" ? "stopped" : "unknown"),
      managerPid: record.ProcessId,
    };
  }
  return {
    inspect,
    async install() {
      if ((await inspect()).kind !== "absent") throw Error("serviceConflict");
      const active = await readActiveRelease(spec.root);
      try {
        await link(active.executable, spec.launcher);
      } catch (e) {
        if (!(e instanceof Error && "code" in e && e.code === "EEXIST")) throw e;
        const s = await lstat(spec.launcher);
        const source = await lstat(active.executable);
        if (
          !s.isFile() ||
          s.dev !== source.dev ||
          s.ino !== source.ino ||
          !/kraka-service\.exe$/i.test(basename(spec.launcher))
        )
          throw Error("Invalid service launcher");
      }
      powershell(
        `$cred = if ($env:KRAKA_CREDENTIAL) {Import-Clixml -LiteralPath $env:KRAKA_CREDENTIAL} else {Get-Credential -UserName ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -Message 'Kraka service account'}
        if (!$cred -or $cred -isnot [PSCredential]) {throw 'Service account required'}
        New-Service -Name Kraka -DisplayName $env:KRAKA_DISPLAY -BinaryPathName $env:KRAKA_COMMAND -Credential $cred -StartupType Automatic | Out-Null`,
        environment,
        !credentialFile,
      );
    },
    async repair() {
      run(
        requireOwned +
          "$r=Invoke-CimMethod -InputObject $s -MethodName Change -Arguments @{PathName=$env:KRAKA_COMMAND}; if($r.ReturnValue){throw 'SCM repair failed'}",
      );
    },
    async start(restart: boolean) {
      // SCM lets only administrators stop or start a service, and the service account is
      // usually not one. A writer that asks for its own restart ends here instead: the
      // dispatcher that SCM started stays up and launches the release that is now active.
      if (restart) {
        const record = await inspect();
        if (record.kind === "owned" && record.process === process.pid) process.exit(0);
      }
      run(requireOwned + (restart ? "Restart-Service -Name Kraka" : "Start-Service -Name Kraka"));
    },
    async remove() {
      if ((await inspect()).kind === "absent") return;
      run(
        requireOwned +
          "$p=if ($s.ProcessId) {Get-Process -Id $s.ProcessId -ErrorAction SilentlyContinue}; Stop-Service -Name Kraka; if($p){$p.WaitForExit()}; $r=Invoke-CimMethod -InputObject $s -MethodName Delete; if($r.ReturnValue){throw 'SCM removal failed'}",
      );
    },
    async damage() {
      run(
        requireOwned +
          "$r=Invoke-CimMethod -InputObject $s -MethodName Change -Arguments @{PathName='C:\\missing\\kraka.exe'}; if($r.ReturnValue){throw 'SCM change failed'}",
      );
    },
  };
}
