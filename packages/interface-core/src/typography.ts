import type { FontSet } from "./fonts";

export const weights = [400, 500, 600] as const;
export type Weight = (typeof weights)[number];

export interface RoleMetrics {
  readonly size: number;
  readonly lineHeight: number;
  readonly weight: Weight;
}

interface TypeRole {
  readonly family: keyof FontSet;
  readonly metrics: RoleMetrics;
}

function role(family: keyof FontSet, size: number, lineHeight: number, weight: Weight): TypeRole {
  return { family, metrics: { size, lineHeight, weight } };
}

export const typeRoles = {
  uiNano: role("ui", 11, 14, 500),
  uiMicro: role("ui", 11, 16, 500),
  uiCaption: role("ui", 12, 16, 400),
  uiLabel: role("ui", 13, 18, 500),
  uiBody: role("ui", 14, 20, 400),
  uiTitle: role("ui", 14, 20, 600),
  contentSmall: role("content", 14, 22, 400),
  contentBody: role("content", 14, 23, 400),
  headingSmall: role("ui", 18, 24, 600),
  heading: role("ui", 20, 28, 600),
  code: role("code", 13, 20, 400),
  kbd: role("code", 11, 16, 500),
} as const;

export type Role = keyof typeof typeRoles;
export const roles = Object.keys(typeRoles).filter((name): name is Role =>
  Object.hasOwn(typeRoles, name),
);

export function typeToken(role: Role): string {
  return role.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

export function roleVariable(role: Role): string {
  return `--type-${typeToken(role)}`;
}
