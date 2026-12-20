export function openRouterRequest(
  key: string,
  model: string,
  input: { system: string; prompt: string; json?: boolean },
  options: { maxOutputTokens: number; temperature?: number; reasoning?: "minimal" | "low" },
) {
  return {
    model,
    url: "https://openrouter.ai/api/v1/chat/completions",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: {
      model,
      messages: [
        { role: "system", content: input.system },
        { role: "user", content: input.prompt },
      ],
      temperature: options.temperature,
      max_tokens: options.maxOutputTokens,
      response_format: input.json ? { type: "json_object" } : undefined,
      reasoning: options.reasoning ? { effort: options.reasoning } : undefined,
    },
    read(payload: unknown) {
      const choice = (payload as { choices?: { message?: { content?: string | null }; finish_reason?: string }[] })
        ?.choices?.[0];
      const content = choice?.message?.content;
      return { text: typeof content === "string" ? content : null, truncated: choice?.finish_reason === "length" };
    },
  };
}
