// Types for the relay's plain-JS modules, which `deployer start` also runs locally.
declare module "*/relay/draft.js" {
  export function requestText(fields: Record<string, string>): string;
  export function makeDraft(env: Record<string, unknown>, fields: Record<string, string>): Promise<Record<string, unknown>>;
}
declare module "*/relay/ask.js" {
  export function answer(env: Record<string, unknown>, body: Record<string, unknown>): Promise<Record<string, unknown>>;
}
