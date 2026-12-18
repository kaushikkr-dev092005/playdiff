import OpenAI from "openai";

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };
export type ChatResult = { content: string; model: string | null; usage: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null };
export type ChatProvider = (req: { messages: ChatMessage[]; signal: AbortSignal; maxTokens: number }) => Promise<ChatResult>;

export const FIREWORKS_BASE_URL = "https://api.fireworks.ai/inference/v1";

export class ProviderError extends Error {
  constructor(
    readonly type: "auth" | "quota" | "rate_limited" | "timeout" | "cancelled" | "unreachable" | "bad_response" | "provider",
    message: string,
  ) {
    super(message);
  }
}

/** Fireworks via the OpenAI-compatible SDK. The key stays in this process; it is never sent to the client or logged. */
export function fireworksProvider(apiKey: string, model: string): ChatProvider {
  const client = new OpenAI({ apiKey, baseURL: FIREWORKS_BASE_URL, maxRetries: 0, timeout: 45_000 });
  return async ({ messages, signal, maxTokens }) => {
    try {
      const r = await client.chat.completions.create({ model, messages, temperature: 0.4, max_tokens: maxTokens }, { signal });
      return {
        content: r.choices[0]?.message?.content ?? "",
        model: r.model ?? null,
        usage: r.usage ? { prompt_tokens: r.usage.prompt_tokens, completion_tokens: r.usage.completion_tokens, total_tokens: r.usage.total_tokens } : null,
      };
    } catch (e) {
      throw classify(e, signal);
    }
  };
}

export function classify(e: unknown, signal?: AbortSignal): ProviderError {
  if (e instanceof ProviderError) return e;
  if (signal?.aborted) return new ProviderError("cancelled", "Request cancelled");
  const status = (e as { status?: number }).status;
  const name = (e as { name?: string }).name ?? "";
  if (status === 401 || status === 403) return new ProviderError("auth", "The provider rejected the server credentials");
  if (status === 402) return new ProviderError("quota", "Provider quota or billing limit reached");
  if (status === 429) return new ProviderError("rate_limited", "Provider rate limit reached");
  // The SDK's timeout error is named "Error"; only its message says what happened.
  if (/timeout/i.test(name) || /timed? ?out/i.test(String((e as Error).message ?? ""))) return new ProviderError("timeout", "Provider request timed out");
  if (/connection|fetch|ECONN|ENOTFOUND/i.test(name + String((e as Error).message ?? "")))
    return new ProviderError("unreachable", "Could not reach the provider");
  return new ProviderError("provider", `Provider error${status ? ` (HTTP ${status})` : ""}`);
}
