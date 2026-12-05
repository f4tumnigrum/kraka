export const brand = {
  name: "Kraka",
  id: "kraka",
} as const;

export const appScheme = `${brand.id}-app`;
export const appHost = "ui";
export const appOrigin = `${appScheme}://${appHost}`;
export const appEntry = `${appOrigin}/index.html`;

export function scoped(name: string): string {
  return `${brand.id}.${name}`;
}
