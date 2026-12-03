import { expect, test } from "bun:test";
import type { ProjectCreationFailure } from "@kraka/protocol";
import { cloneArguments, cloneEnvironment, cloneFailure, parseCloneSource } from "./clone-source";

test("remote source forms become one clone URL each", () => {
  const remote = (url: string, transport: "https" | "ssh", host: string) => ({
    kind: "remote" as const,
    url,
    transport,
    host,
  });
  expect(parseCloneSource("owner/repo")).toEqual(
    remote("https://github.com/owner/repo.git", "https", "github.com"),
  );
  expect(parseCloneSource("octo-org/my.repo.git")).toEqual(
    remote("https://github.com/octo-org/my.repo.git", "https", "github.com"),
  );
  expect(parseCloneSource("https://github.com/owner/repo/tree/main/src")).toEqual(
    remote("https://github.com/owner/repo.git", "https", "github.com"),
  );
  expect(parseCloneSource("https://github.com/owner/repo.git")).toEqual(
    remote("https://github.com/owner/repo.git", "https", "github.com"),
  );
  expect(parseCloneSource("github.com/owner/repo")).toEqual(
    remote("https://github.com/owner/repo.git", "https", "github.com"),
  );
  expect(parseCloneSource("https://gitlab.com/group/sub/repo/-/tree/main")).toEqual(
    remote("https://gitlab.com/group/sub/repo.git", "https", "gitlab.com"),
  );
  expect(parseCloneSource("https://git.example.com/team/repo.git")).toEqual(
    remote("https://git.example.com/team/repo.git", "https", "git.example.com"),
  );
  expect(parseCloneSource("ssh://git@git.example.com:2222/team/repo.git")).toEqual(
    remote("ssh://git@git.example.com:2222/team/repo.git", "ssh", "git.example.com"),
  );
  expect(parseCloneSource("git@github.com:owner/repo.git")).toEqual(
    remote("git@github.com:owner/repo.git", "ssh", "github.com"),
  );
  expect(parseCloneSource("owner/repo", "ghe.example.com")).toEqual(
    remote("https://ghe.example.com/owner/repo.git", "https", "ghe.example.com"),
  );
});

test("local sources stay local", () => {
  expect(parseCloneSource("/srv/repo.git")).toEqual({ kind: "local", path: "/srv/repo.git" });
  expect(parseCloneSource("file:///srv/repo.git")).toEqual({
    kind: "local",
    path: "file:///srv/repo.git",
  });
  expect(parseCloneSource("C:\\work\\repo")).toEqual({ kind: "local", path: "C:\\work\\repo" });
});

test("hostile or unsupported source strings are refused before git runs", () => {
  for (const source of [
    "",
    "--upload-pack=touch /tmp/x",
    "-oProxyCommand=evil",
    "ext::sh -c touch% /tmp/pwned",
    "fd::17",
    "transport::https://example.com/r",
    "http://example.com/owner/repo.git",
    "git://example.com/owner/repo.git",
    "ftp://example.com/repo",
    "https://user:secret@github.com/owner/repo.git",
    "https://token@git.example.com/owner/repo.git",
    "ssh://-oProxyCommand=evil/repo",
    "ssh://git:pw@example.com/repo",
    "git@-oProxyCommand=evil:repo",
    "git@example.com:-repo",
    "git@example.com:../../etc",
    "owner/../repo",
    "-owner/repo",
    "owner/repo with space",
    "owner/repo\nsecond",
    "a/b/c",
    "localhost:repo",
    "https://github.com/owner",
    "https://github.com/owner/..",
    "https://git.example.com/%zz",
  ])
    expect(parseCloneSource(source)).toEqual({ kind: "unsupported" });
});

test("clone arguments pin transports, hooks, submodules and prompts", () => {
  const argv = cloneArguments({
    transport: "https",
    hooks: "core.hooksPath=/state/git-empty-hooks",
    url: "https://github.com/owner/repo.git",
    target: "/home/me/repo",
    platform: "linux",
  });
  expect(argv).toEqual([
    "git",
    "-c",
    "core.hooksPath=/state/git-empty-hooks",
    "-c",
    "protocol.allow=never",
    "-c",
    "protocol.https.allow=always",
    "-c",
    "protocol.ssh.allow=always",
    "-c",
    "submodule.recurse=false",
    "-c",
    "core.askPass=",
    "-c",
    "credential.interactive=false",
    "-c",
    "core.fsmonitor=false",
    "-c",
    "core.protectNTFS=true",
    "-c",
    "core.protectHFS=true",
    "clone",
    "--progress",
    "--no-recurse-submodules",
    "--template=",
    "--",
    "https://github.com/owner/repo.git",
    "/home/me/repo",
  ]);
  const local = cloneArguments({
    transport: "file",
    hooks: "core.hooksPath=/h",
    url: "file:///srv/r.git",
    target: "/t",
    platform: "win32",
  });
  expect(local.slice(0, 3)).toEqual(["git", "-c", "core.longpaths=true"]);
  expect(local).toContain("protocol.file.allow=always");
  expect(local).not.toContain("protocol.https.allow=always");
  expect(() =>
    cloneArguments({ transport: "ssh", hooks: "h", url: "-oX", target: "/t" }),
  ).toThrow();
  expect(() =>
    cloneArguments({ transport: "ssh", hooks: "h", url: "git@a.b:c", target: "-t" }),
  ).toThrow();
});

test("clone environment never prompts and allows only the chosen transports", () => {
  expect(cloneEnvironment("ssh", {})).toEqual({
    GIT_TERMINAL_PROMPT: "0",
    GIT_ASKPASS: "",
    SSH_ASKPASS: "",
    SSH_ASKPASS_REQUIRE: "never",
    GCM_INTERACTIVE: "never",
    GIT_ALLOW_PROTOCOL: "https:ssh",
    GIT_SSH_COMMAND: "ssh -o BatchMode=yes",
  });
  expect(cloneEnvironment("file", { GIT_SSH_COMMAND: "ssh -i key" })).toMatchObject({
    GIT_ALLOW_PROTOCOL: "file",
    GIT_SSH_COMMAND: "ssh -i key -o BatchMode=yes",
  });
});

test("git failure output maps to a failure reason", () => {
  const cases: [string[], ProjectCreationFailure][] = [
    [
      [
        "Cloning into '/home/me/private'...",
        "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
      ],
      "authenticationRequired",
    ],
    [
      [
        "remote: Invalid username or token. Password authentication is not supported for Git operations.",
        "fatal: Authentication failed for 'https://github.com/owner/repo.git/'",
      ],
      "authenticationFailed",
    ],
    [
      [
        "git@github.com: Permission denied (publickey).",
        "fatal: Could not read from remote repository.",
        "Please make sure you have the correct access rights",
        "and the repository exists.",
      ],
      "authenticationFailed",
    ],
    [
      ["Host key verification failed.", "fatal: Could not read from remote repository."],
      "authenticationFailed",
    ],
    [
      [
        "remote: Repository not found.",
        "fatal: repository 'https://github.com/owner/missing.git/' not found",
      ],
      "repositoryNotFound",
    ],
    [
      ["ERROR: Repository not found.", "fatal: Could not read from remote repository."],
      "repositoryNotFound",
    ],
    [["fatal: '/srv/none' does not appear to be a git repository"], "repositoryNotFound"],
    [
      [
        "fatal: unable to access 'https://gitlab.example.com/a/b.git/': The requested URL returned error: 404",
      ],
      "repositoryNotFound",
    ],
    [
      [
        "fatal: unable to access 'https://nohost.invalid/a/b.git/': Could not resolve host: nohost.invalid",
      ],
      "hostUnreachable",
    ],
    [
      [
        "ssh: connect to host example.com port 22: Connection refused",
        "fatal: Could not read from remote repository.",
      ],
      "hostUnreachable",
    ],
    [
      [
        "fatal: unable to access 'https://10.0.0.9/a.git/': Failed to connect to 10.0.0.9 port 443 after 75000 ms: Operation timed out",
      ],
      "hostUnreachable",
    ],
    [["fatal: transport 'ext' not allowed"], "unsupportedSource"],
    [["fatal: Unable to find remote helper for 'hg'"], "unsupportedSource"],
    [["error: RPC failed; curl 92 HTTP/2 stream 0 was not closed cleanly"], "gitFailed"],
    [[], "gitFailed"],
  ];
  for (const [lines, reason] of cases)
    expect({ lines, reason: cloneFailure(lines) }).toEqual({ lines, reason });
});
