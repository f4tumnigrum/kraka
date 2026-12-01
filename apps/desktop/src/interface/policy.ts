interface Sources {
  readonly script: string;
  readonly style: string;
  readonly connect: string;
}

function policyOf(sources: Sources): string {
  return [
    "default-src 'none'",
    `script-src ${sources.script}`,
    `style-src ${sources.style}`,
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${sources.connect}`,
    "worker-src 'self'",
    "media-src 'self' blob:",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export const policy = policyOf({
  script: "'self'",
  style: "'self' 'unsafe-inline'",
  connect: "'none'",
});

export function devPolicy(server: URL): string {
  const inline = "'self' 'unsafe-inline'";
  return policyOf({
    script: inline,
    style: inline,
    connect: `ws://${server.host} ${server.origin}`,
  });
}
