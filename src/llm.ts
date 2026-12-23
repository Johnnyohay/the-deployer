// Minimal client for OpenAI-compatible chat APIs: GitHub Models (free with any GitHub
// account; in Actions via the built-in GITHUB_TOKEN), Groq, xAI Grok, and Ollama. Free tiers cap tokens per minute, so a 429 waits for the
// time the provider asks for and retries instead of failing the answer.

// Works in Node and in the browser (where there is no process.env).
const env = (name: string) => (typeof process !== "undefined" ? process.env?.[name] : undefined);

export interface Provider {
  id: "groq" | "xai" | "ollama" | "github";
  label: string;
  baseUrl: string;
  apiKey?: string;
  model: string;
}

export const PROVIDERS = {
  // Free with a GitHub account. Inside GitHub Actions the built-in GITHUB_TOKEN works
  // (with `permissions: models: read`), so no personal token is needed.
  github: (model: string): Provider => ({
    id: "github",
    label: `${model} on GitHub Models (free)`,
    baseUrl: "https://models.github.ai/inference",
    apiKey: env("GITHUB_TOKEN"),
    model,
  }),
  groq: (model = env("GROQ_MODEL") ?? "openai/gpt-oss-120b"): Provider => ({
    id: "groq",
    label: `${model} on Groq (free tier)`,
    baseUrl: "https://api.groq.com/openai/v1",
    apiKey: env("GROQ_API_KEY"),
    model,
  }),
  xai: (model = env("XAI_MODEL") ?? "grok-4-1-fast-non-reasoning"): Provider => ({
    id: "xai",
    label: `${model} on Grok (xAI)`,
    baseUrl: "https://api.x.ai/v1",
    apiKey: env("XAI_API_KEY"),
    model,
  }),
  ollama: (model = env("OLLAMA_MODEL") ?? "qwen3.5:9b"): Provider => ({
    id: "ollama",
    label: `${model} ${env("GITHUB_ACTIONS") ? "run inside the GitHub job" : "on this computer"} (free)`,
    baseUrl: `${env("OLLAMA_HOST") ?? "http://127.0.0.1:11434"}/v1`,
    model,
  }),
};

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export type ChatMsg =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export interface ToolDef {
  type: "function";
  function: { name: string; description: string; parameters: unknown };
}

export class LlmError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

const MAX_WAITS = 12;

// A small model on a CPU-only runner can take longer than Node's 5-minute wait for a reply's
// first byte ("fetch failed"). Local models get their own client with no such limit; the
// job's own timeout still bounds the run.
let patient: ((url: string, init: RequestInit) => Promise<Response>) | undefined;
export async function slowFetch(url: string, init: RequestInit): Promise<Response> {
  if (!patient) {
    const { Agent, fetch: undiciFetch } = await import("undici");
    const dispatcher = new Agent({ headersTimeout: 0, bodyTimeout: 0 });
    patient = (u, i) => undiciFetch(u, { ...(i as object), dispatcher } as Parameters<typeof undiciFetch>[1]) as unknown as Promise<Response>;
  }
  return patient(url, init);
}

/**
 * Grok (xAI) is paid per token, so every run has a hard cap: XAI_MAX_TOKENS (default 150,000,
 * about $0.10 on grok-4-1-fast). Once a run has used it, Grok refuses and the next model
 * (Groq, free) answers instead. The xAI console's monthly spending limit is the second stop.
 */
let grokUsed = 0;
// Which AI answered, for the run's log: "AI: 14 calls on grok-4-1-fast… (Grok), 120,431 Grok tokens".
const answered = new Map<string, number>();
process.on("exit", () => {
  if (!answered.size) return;
  const list = [...answered].map(([label, n]) => `${n} on ${label}`).join(", ");
  console.log(`AI: ${list}${grokUsed ? `; ${grokUsed.toLocaleString("en-US")} Grok tokens (cap ${grokCap().toLocaleString("en-US")})` : ""}`);
});
export const grokCap = () => Number(process.env.XAI_MAX_TOKENS) || 150000;
export const grokTokensUsed = () => grokUsed;

export async function chat(
  p: Provider,
  body: { messages: ChatMsg[]; tools?: ToolDef[]; json?: boolean; schema?: unknown; temperature?: number; reasoningEffort?: "low" | "medium" | "high" },
  opts: { signal?: AbortSignal; onWait?: (seconds: number) => void; maxWait?: number } = {},
): Promise<{ content: string; toolCalls: ToolCall[]; finishReason: string }> {
  if (p.id === "xai" && grokUsed >= grokCap()) throw new LlmError(`${p.label}: this run's Grok token cap (${grokCap()}) is used up`, 429);
  for (let attempt = 0; ; attempt++) {
    const res = await (p.id === "ollama" ? slowFetch : fetch)(`${p.baseUrl}/chat/completions`, {
      method: "POST",
      signal: opts.signal,
      headers: { "content-type": "application/json", ...(p.apiKey ? { authorization: `Bearer ${p.apiKey}` } : {}) },
      body: JSON.stringify({
        model: p.model,
        messages: body.messages,
        ...(body.tools?.length ? { tools: body.tools, tool_choice: "auto" } : {}),
        // With a schema, the model is held to it (structured outputs): no reply that has to be sent back.
        ...(body.json ? { response_format: body.schema ? { type: "json_schema", json_schema: { name: "answer", schema: body.schema } } : { type: "json_object" } } : {}),
        ...(body.reasoningEffort && p.id === "groq" && p.model.startsWith("openai/gpt-oss") ? { reasoning_effort: body.reasoningEffort } : {}),
        temperature: body.temperature ?? 0.2,
      }),
    });

    if (res.status === 429 && attempt < MAX_WAITS) {
      const text = await res.clone().text();
      // A per-minute cap clears in seconds: wait. A per-day cap doesn't: move on to the next model.
      if (!/per day|TPD|RPD/i.test(text)) {
        const header = Number(res.headers.get("retry-after"));
        const fromText = Number(/try again in ([\d.]+)s/i.exec(text)?.[1]);
        const base = Number.isFinite(header) && header > 0 ? header : Number.isFinite(fromText) && fromText > 0 ? fromText : 10;
        // Spread the retries, so requests sent together don't all come back at the same moment.
        const seconds = Math.min(Math.ceil(base) + Math.floor(Math.random() * 6), 60);
        // A caller with another model to fall back on would rather move on than wait long.
        if (opts.maxWait !== undefined && seconds > opts.maxWait) throw new LlmError(`${p.label}: 429 busy for ${seconds}s`, 429);
        opts.onWait?.(seconds);
        await new Promise((r) => setTimeout(r, seconds * 1000));
        continue;
      }
    }
    if (!res.ok) {
      const text = await res.text();
      const detail = /"message"\s*:\s*"([^"]+)"/.exec(text)?.[1] ?? text.slice(0, 300);
      throw new LlmError(`${p.label}: ${res.status} ${detail}`, res.status);
    }
    const data = (await res.json()) as { choices: { message: { content: string | null; tool_calls?: ToolCall[] }; finish_reason: string }[]; usage?: { total_tokens?: number } };
    if (p.id === "xai") grokUsed += data.usage?.total_tokens ?? 0;
    answered.set(p.label, (answered.get(p.label) ?? 0) + 1);
    const choice = data.choices[0];
    return { content: choice.message.content ?? "", toolCalls: choice.message.tool_calls ?? [], finishReason: choice.finish_reason };
  }
}
