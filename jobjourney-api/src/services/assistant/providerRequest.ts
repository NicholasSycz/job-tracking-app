import { AppError } from "../../utils/errors";

const endpoints = {
  openai: "https://api.openai.com/v1/responses",
  anthropic: "https://api.anthropic.com/v1/messages",
  groq: "https://api.groq.com/openai/v1/chat/completions",
  tavily: "https://api.tavily.com/search",
};
type Service = keyof typeof endpoints;
type ProviderError = { code?: string; type?: string; param?: string };

export function unavailable(message: string) {
  return new AppError(message, 502, "ASSISTANT_PROVIDER");
}

// Search failures are saved and logged. Never echo provider messages or arbitrary
// response fields, which can contain submitted content or a portion of the key.
function providerFailure(status: number, error: ProviderError | undefined, service: Service, model: string) {
  const name = { openai: "OpenAI", anthropic: "Anthropic", groq: "Groq", tavily: "Tavily" }[service];
  const variable = service.toUpperCase() + "_ASSISTANT_MODEL";
  if (service === "tavily") {
    if (status === 401 || status === 403) return unavailable("Tavily access denied. Check the Tavily API key in your Groq connection.");
    if ([402, 432, 433].includes(status)) return unavailable("Tavily search credits or usage limit reached. Check your Tavily dashboard.");
    if (status === 429) return unavailable("Tavily is rate limiting searches. Wait before searching again.");
    return unavailable("Tavily could not complete the job search. Try again later.");
  }
  const code = error?.code ?? error?.type;
  if (status === 401 || status === 403) {
    return unavailable(name + " access denied. Check the API key and its model permissions.");
  }
  if (code === "model_not_found" || code === "model_decommissioned" || (status === 404 && service === "anthropic" && code === "not_found_error")) {
    return unavailable(name + " couldn't find or grant access to " + model + ". Choose another model in Assistant or check " + variable + " on the API server.");
  }
  if (service === "openai" && code === "credit_balance_exhausted") {
    return new AppError("This API key’s OpenAI organization has run out of credits. Check its API billing or use a key from a funded organization.", 502, "ASSISTANT_CREDITS");
  }
  if (status === 402 || code === "billing_error" ||
      code === "insufficient_quota" || error?.type === "insufficient_quota" ||
      ["billing_hard_limit_reached", "organization_spend_limit_exceeded", "project_spend_limit_exceeded",
        "api_key_spend_limit_exceeded", "organization_usage_limit_exceeded"].includes(code ?? "")) {
    return unavailable(name + " API billing or usage limit reached. Check credits and spending limits for this API project.");
  }
  if (service === "groq" && status === 413) {
    return unavailable("This request exceeds Groq’s token limit. Shorten your prompt or résumé, or start a new chat.");
  }
  if (status === 429) return unavailable(name + " is rate limiting requests. Wait a moment before trying again.");
  if (status >= 500) return unavailable(name + " is temporarily unavailable. Please try again later.");
  if (typeof error?.param === "string" && /^(tools|tool_choice|max_tool_calls|include)(?:[.\[]|$)/.test(error.param)) {
    return unavailable(name + " rejected web search with " + model + ". Check tool access or choose another model in Assistant.");
  }
  if (code === "context_length_exceeded" || status === 413) {
    return unavailable("The request is too long for " + model + ". Shorten the input or start a new chat.");
  }
  if (code === "unsupported_parameter" || code === "unsupported_value") {
    return unavailable(name + " rejected a request option for " + model + ". Check the server's " + variable + " setting.");
  }
  const reason = status >= 400 ? " (HTTP " + status + ")" : "";
  return unavailable(name + " could not process the request for " + model + reason + ". Check the provider's API request logs.");
}

export async function providerRequest<T>(service: Service, key: string, body: object, timeoutMs: number, model = ""): Promise<T> {
  const headers: Record<string, string> = service === "anthropic"
    ? { "x-api-key": key, "anthropic-version": "2023-06-01" }
    : { Authorization: "Bearer " + key };
  try {
    const response = await fetch(endpoints[service], {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(timeoutMs),
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    const result = await response.json().catch(() => null) as { error?: ProviderError; status?: string } | null;
    if (!response.ok || result?.error || result?.status === "failed") {
      throw providerFailure(response.status, result?.error, service, model);
    }
    if (!result) throw unavailable("The provider returned an unreadable response. Please try again.");
    return result as T;
  } catch (err) {
    if (err instanceof AppError) throw err;
    const name = service === "tavily" ? "Tavily" : service === "groq" ? "Groq" : "The AI provider";
    throw unavailable(name + " did not respond. Please try again later.");
  }
}
