import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FakeAiProvider,
  createOpenAiCompatibleProvider,
} from './ai-provider.ts';

test('OpenAI-compatible provider generates text and normalizes usage', async () => {
  const requests: Request[] = [];
  const provider = createOpenAiCompatibleProvider({
    baseUrl: 'https://ai.example.test/v1',
    apiKey: 'secret-key',
    model: 'corvine-small',
    fetch: async (request) => {
      requests.push(request);
      return Response.json({
        model: 'corvine-small',
        choices: [{ message: { content: 'Generated text.' } }],
        usage: {
          prompt_tokens: 11,
          completion_tokens: 7,
          total_tokens: 18,
        },
      });
    },
  });

  const result = await provider.generateText({
    system: 'You write concise admin copy.',
    prompt: 'Summarize this article.',
    temperature: 0.2,
    maxOutputTokens: 120,
  });
  const body = await requests[0]?.json();

  assert.equal(requests[0]?.url, 'https://ai.example.test/v1/chat/completions');
  assert.equal(requests[0]?.method, 'POST');
  assert.equal(requests[0]?.headers.get('authorization'), 'Bearer secret-key');
  assert.deepEqual(body.messages, [
    { role: 'system', content: 'You write concise admin copy.' },
    { role: 'user', content: 'Summarize this article.' },
  ]);
  assert.equal(body.model, 'corvine-small');
  assert.equal(body.temperature, 0.2);
  assert.equal(body.max_tokens, 120);
  assert.deepEqual(result, {
    text: 'Generated text.',
    model: 'corvine-small',
    usage: {
      inputTokens: 11,
      outputTokens: 7,
      totalTokens: 18,
    },
  });
});

test('OpenAI-compatible provider generates JSON with a response schema', async () => {
  const requests: Request[] = [];
  const provider = createOpenAiCompatibleProvider({
    baseUrl: 'https://ai.example.test/v1/',
    apiKey: 'secret-key',
    model: 'corvine-json',
    fetch: async (request) => {
      requests.push(request);
      return Response.json({
        choices: [
          {
            message: {
              content: '{"summary":"Generated summary","confidence":0.91}',
            },
          },
        ],
      });
    },
  });

  const result = await provider.generateJson<{ summary: string; confidence: number }>({
    prompt: 'Return JSON.',
    schemaName: 'summary_result',
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['summary', 'confidence'],
      properties: {
        summary: { type: 'string' },
        confidence: { type: 'number' },
      },
    },
  });
  const body = await requests[0]?.json();

  assert.deepEqual(body.response_format, {
    type: 'json_schema',
    json_schema: {
      name: 'summary_result',
      strict: true,
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['summary', 'confidence'],
        properties: {
          summary: { type: 'string' },
          confidence: { type: 'number' },
        },
      },
    },
  });
  assert.deepEqual(result, {
    json: { summary: 'Generated summary', confidence: 0.91 },
    model: 'corvine-json',
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
    },
  });
});

test('FakeAiProvider returns queued results and records calls', async () => {
  const provider = new FakeAiProvider({
    textResponses: ['First text'],
    jsonResponses: [{ root: { title: 'Mind map' } }],
    usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5 },
  });

  const text = await provider.generateText({ prompt: 'Write text.' });
  const json = await provider.generateJson<{ root: { title: string } }>({
    prompt: 'Write JSON.',
  });

  assert.equal(text.text, 'First text');
  assert.deepEqual(json.json, { root: { title: 'Mind map' } });
  assert.deepEqual(provider.calls, [
    { method: 'generateText', input: { prompt: 'Write text.' } },
    { method: 'generateJson', input: { prompt: 'Write JSON.' } },
  ]);
  assert.deepEqual(json.usage, { inputTokens: 2, outputTokens: 3, totalTokens: 5 });
});

test('FakeAiProvider streams queued text responses as deltas', async () => {
  const provider = new FakeAiProvider({ textResponses: ['hello world'] });
  const chunks = [];

  for await (const chunk of provider.streamText({ prompt: 'say hi' })) {
    chunks.push(chunk);
  }

  assert.deepEqual(chunks.map((chunk) => chunk.textDelta).join(''), 'hello world');
  assert.equal(chunks.at(-1)?.done, true);
});
