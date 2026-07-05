export interface AiTokenUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface GenerateTextInput {
  system?: string;
  prompt: string;
  temperature?: number;
  maxOutputTokens?: number;
}

export interface GenerateJsonInput extends GenerateTextInput {
  schemaName?: string;
  schema?: Record<string, unknown>;
}

export interface GenerateTextResult {
  text: string;
  model: string;
  usage: AiTokenUsage;
}

export interface GenerateJsonResult<TJson> {
  json: TJson;
  model: string;
  usage: AiTokenUsage;
}

export interface AiProvider {
  generateText(input: GenerateTextInput): Promise<GenerateTextResult>;
  generateJson<TJson extends Record<string, unknown>>(
    input: GenerateJsonInput,
  ): Promise<GenerateJsonResult<TJson>>;
}

export interface OpenAiCompatibleProviderOptions {
  baseUrl: string;
  apiKey?: string;
  model: string;
  fetch?: (request: Request) => Promise<Response>;
}

interface OpenAiChatCompletionResponse {
  model?: string;
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  error?: {
    message?: string;
  };
}

export function createOpenAiCompatibleProvider(
  options: OpenAiCompatibleProviderOptions,
): AiProvider {
  const fetchImpl = options.fetch ?? fetch;
  const endpoint = `${options.baseUrl.replace(/\/+$/, '')}/chat/completions`;

  async function createChatCompletion(
    input: GenerateTextInput,
    responseFormat?: Record<string, unknown>,
  ): Promise<GenerateTextResult> {
    const body: Record<string, unknown> = {
      model: options.model,
      messages: createMessages(input),
    };

    if (input.temperature !== undefined) {
      body.temperature = input.temperature;
    }

    if (input.maxOutputTokens !== undefined) {
      body.max_tokens = input.maxOutputTokens;
    }

    if (responseFormat) {
      body.response_format = responseFormat;
    }

    const headers = new Headers({ 'content-type': 'application/json' });
    if (options.apiKey) {
      headers.set('authorization', `Bearer ${options.apiKey}`);
    }

    const response = await fetchImpl(
      new Request(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      }),
    );
    const payload = (await response.json()) as OpenAiChatCompletionResponse;

    if (!response.ok) {
      throw new Error(
        `AI provider request failed (${response.status}): ${
          payload.error?.message ?? response.statusText
        }`,
      );
    }

    return {
      text: extractMessageContent(payload),
      model: payload.model ?? options.model,
      usage: normalizeUsage(payload.usage),
    };
  }

  return {
    generateText(input) {
      return createChatCompletion(input);
    },

    async generateJson<TJson extends Record<string, unknown>>(input: GenerateJsonInput) {
      const textResult = await createChatCompletion(
        input,
        input.schema
          ? {
              type: 'json_schema',
              json_schema: {
                name: input.schemaName ?? 'json_result',
                strict: true,
                schema: input.schema,
              },
            }
          : { type: 'json_object' },
      );

      return {
        json: parseJsonResult<TJson>(textResult.text),
        model: textResult.model,
        usage: textResult.usage,
      };
    },
  };
}

export interface FakeAiProviderOptions {
  textResponses?: string[];
  jsonResponses?: Array<Record<string, unknown>>;
  usage?: AiTokenUsage;
  model?: string;
}

export interface FakeAiProviderCall {
  method: 'generateText' | 'generateJson';
  input: GenerateTextInput | GenerateJsonInput;
}

export class FakeAiProvider implements AiProvider {
  readonly calls: FakeAiProviderCall[] = [];
  private readonly textResponses: string[];
  private readonly jsonResponses: Array<Record<string, unknown>>;
  private readonly usage: AiTokenUsage;
  private readonly model: string;

  constructor(options: FakeAiProviderOptions = {}) {
    this.textResponses = [...(options.textResponses ?? [])];
    this.jsonResponses = [...(options.jsonResponses ?? [])];
    this.usage = options.usage ?? zeroUsage();
    this.model = options.model ?? 'fake-ai';
  }

  async generateText(input: GenerateTextInput): Promise<GenerateTextResult> {
    this.calls.push({ method: 'generateText', input });

    return {
      text: this.textResponses.shift() ?? '',
      model: this.model,
      usage: this.usage,
    };
  }

  async generateJson<TJson extends Record<string, unknown>>(
    input: GenerateJsonInput,
  ): Promise<GenerateJsonResult<TJson>> {
    this.calls.push({
      method: 'generateJson',
      input,
    });

    return {
      json: (this.jsonResponses.shift() ?? {}) as TJson,
      model: this.model,
      usage: this.usage,
    };
  }
}

function createMessages(input: GenerateTextInput) {
  return [
    input.system ? { role: 'system', content: input.system } : undefined,
    { role: 'user', content: input.prompt },
  ].filter(Boolean);
}

function extractMessageContent(payload: OpenAiChatCompletionResponse): string {
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content !== 'string') {
    throw new Error('AI provider response did not include message content');
  }

  return content;
}

function normalizeUsage(usage: OpenAiChatCompletionResponse['usage']): AiTokenUsage {
  return {
    inputTokens: usage?.prompt_tokens ?? 0,
    outputTokens: usage?.completion_tokens ?? 0,
    totalTokens: usage?.total_tokens ?? 0,
  };
}

function zeroUsage(): AiTokenUsage {
  return {
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
  };
}

function parseJsonResult<TJson extends Record<string, unknown>>(text: string): TJson {
  try {
    return JSON.parse(text) as TJson;
  } catch (error) {
    throw new Error(
      `AI provider response was not valid JSON: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}
