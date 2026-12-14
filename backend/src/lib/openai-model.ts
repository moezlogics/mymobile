/**
 * Which OpenAI model to call, and how to call it.
 *
 * Default: gpt-6-luna, OpenAI's lightest/cheapest chat model (Dec 2026).
 *
 * OpenAI retires models on a schedule (gpt-5-mini and gpt-5-nano were
 * shut down on 11 Dec 2026 and then every call failed with "404 model
 * deprecated"). So a model named in .env that is known to be retired is
 * swapped for the default here, instead of breaking the AI features until
 * someone edits the server .env.
 */
export const DEFAULT_OPENAI_MODEL = "gpt-6-luna"

const RETIRED = new Set([
  "gpt-5-mini",
  "gpt-5-mini-2025-08-07",
  "gpt-5-nano",
  "gpt-5-nano-2025-08-07",
  "gpt-4.1-nano",
  "gpt-4.1-nano-2025-04-14",
  // Shut down 14 Jan 2027 — listed now so nothing breaks on that day.
  "gpt-4o-mini",
  "gpt-4o-mini-2024-07-18",
  "gpt-4.1-mini",
  "gpt-4.1-mini-2025-04-14",
])

export function resolveOpenAIModel(...candidates: (string | undefined | null)[]): string {
  for (const c of candidates) {
    const m = (c || "").trim()
    if (m && !RETIRED.has(m.toLowerCase())) return m
  }
  return DEFAULT_OPENAI_MODEL
}

/**
 * Reasoning models (o-series, gpt-5*, gpt-6*) reject `temperature` and
 * `max_tokens`; they take `max_completion_tokens` + `reasoning_effort`.
 */
export function isReasoningModel(model: string): boolean {
  return /^(o\d|gpt-5|gpt-6)/i.test(model)
}

/**
 * The lightest reasoning setting the model accepts. gpt-6* has "none"
 * (and on Chat Completions function calling only works with "none");
 * gpt-5* bottoms out at "minimal"; o-series at "low".
 */
export function lightestEffort(model: string): string {
  if (/^gpt-6/i.test(model)) return "none"
  if (/^gpt-5/i.test(model)) return "minimal"
  return "low"
}
