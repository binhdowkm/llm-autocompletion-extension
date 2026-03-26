import { ExtensionConfig } from '../config';
import { FIM_SYSTEM_PROMPT } from '../prompts/fimPrompt';
import { logDebug } from '../utils/logger';

interface AnthropicResponse {
  content?: Array<{
    type?: string;
    text?: string;
  }>;
}

interface AnthropicModelsResponse {
  data?: Array<{
    id?: string;
    display_name?: string;
  }>;
}

interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: string;
}

// Persistent chat session for Anthropic
const MAX_ANTHROPIC_TURNS = 6;
let anthropicSessionMessages: AnthropicMessage[] = [];
let anthropicSessionModel = '';

function getAnthropicSessionMessages(config: ExtensionConfig, prompt: string): AnthropicMessage[] {
  if (anthropicSessionModel !== config.anthropicModel) {
    anthropicSessionMessages = [];
    anthropicSessionModel = config.anthropicModel;
  }

  // Trim old turns
  if (anthropicSessionMessages.length > MAX_ANTHROPIC_TURNS * 2) {
    anthropicSessionMessages = anthropicSessionMessages.slice(-MAX_ANTHROPIC_TURNS * 2);
  }

  anthropicSessionMessages.push({ role: 'user', content: prompt });
  return [...anthropicSessionMessages];
}

function recordAnthropicResponse(content: string): void {
  anthropicSessionMessages.push({ role: 'assistant', content });
}

export function resetAnthropicSession(): void {
  anthropicSessionMessages = [];
  anthropicSessionModel = '';
}

export async function requestAnthropicCompletion(
  config: ExtensionConfig,
  prompt: string,
  signal: AbortSignal
): Promise<string> {
  if (!config.anthropicApiKey) {
    throw new Error('Anthropic API key is not configured.');
  }

  const url = 'https://api.anthropic.com/v1/messages';
  const messages = getAnthropicSessionMessages(config, prompt);

  const payload = {
    model: config.anthropicModel,
    max_tokens: config.maxTokens,
    system: FIM_SYSTEM_PROMPT,
    messages,
    temperature: 0,
    top_p: 1.0,
    stop_sequences: ['\n```', '<PREFIX>', '<SUFFIX>', 'INSTRUCTION:']
  };

  logDebug('Anthropic request (session)', {
    url,
    model: config.anthropicModel,
    sessionTurns: messages.length,
    promptLength: prompt.length
  });

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': config.anthropicApiKey,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify(payload),
    signal
  });

  if (!response.ok) {
    const details = await response.text();
    logDebug('Anthropic response error', {
      status: response.status,
      statusText: response.statusText,
      body: details
    });
    // On error, remove the failed user message from session
    if (anthropicSessionMessages.length > 0 && anthropicSessionMessages[anthropicSessionMessages.length - 1].role === 'user') {
      anthropicSessionMessages.pop();
    }
    throw new Error(`Anthropic request failed: ${response.status} ${details}`);
  }

  const data = (await response.json()) as AnthropicResponse;
  const content = data.content?.find((item) => item.type === 'text')?.text?.trim() ?? '';

  // Record assistant response to maintain session
  recordAnthropicResponse(content);

  logDebug('Anthropic response success', {
    status: response.status,
    sessionTurns: anthropicSessionMessages.length,
    content
  });
  return content;
}

export async function fetchAnthropicModels(apiKey: string, signal?: AbortSignal): Promise<string[]> {
  const url = 'https://api.anthropic.com/v1/models';

  logDebug('Anthropic models request', {
    url,
    method: 'GET',
    headers: {
      'x-api-key': apiKey ? '***redacted***' : '',
      'anthropic-version': '2023-06-01'
    }
  });

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    signal
  });

  if (!response.ok) {
    const details = await response.text();
    logDebug('Anthropic models response error', {
      status: response.status,
      statusText: response.statusText,
      body: details
    });
    throw new Error(`Anthropic models request failed: ${response.status} ${details}`);
  }

  const data = (await response.json()) as AnthropicModelsResponse;
  const models = (data.data ?? [])
    .map((item) => item.id?.trim() ?? item.display_name?.trim())
    .filter((id): id is string => Boolean(id))
    .sort((a, b) => a.localeCompare(b));

  logDebug('Anthropic models response success', {
    status: response.status,
    count: models.length,
    models
  });

  return models;
}
