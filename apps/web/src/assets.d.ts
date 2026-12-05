declare module "*.svg" {
  const url: string;
  export default url;
}

declare const process: {
  readonly env: { readonly NODE_ENV?: string; readonly KRAKA_WEB_WORK?: string };
};
