import { ExtensionConfig } from '../config';
import { FIM_SYSTEM_PROMPT } from '../prompts/fimPrompt';
import { logDebug } from '../utils/logger';

interface OpenAIChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
}

interface OpenAIModelListResponse {
  data?: Array<{
    id?: string;
  }>;
}

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

// Persistent chat session — avoids resending system prompt context every time
const MAX_SESSION_TURNS = 6; // keep last N user/assistant pairs
let sessionMessages: ChatMessage[] = [];
let sessionModel = '';
let sessionBaseUrl = '';

function getSessionMessages(config: ExtensionConfig, prompt: string): ChatMessage[] {
  const modelChanged = sessionModel !== config.openaiModel;
  const urlChanged = sessionBaseUrl !== config.openaiBaseUrl;

  // Reset session if model or endpoint changed
  if (modelChanged || urlChanged || sessionMessages.length === 0) {
    sessionMessages = [
      { role: 'system', content: FIM_SYSTEM_PROMPT }
    ];
    sessionModel = config.openaiModel;
    sessionBaseUrl = config.openaiBaseUrl;
  }

  // Trim old turns to keep session small (system + last N pairs)
  const nonSystemMessages = sessionMessages.filter(m => m.role !== 'system');
  if (nonSystemMessages.length > MAX_SESSION_TURNS * 2) {
    const systemMsg = sessionMessages[0];
    const recentPairs = nonSystemMessages.slice(-MAX_SESSION_TURNS * 2);
    sessionMessages = [systemMsg, ...recentPairs];
  }

  // Add new user message
  sessionMessages.push({ role: 'user', content: prompt });

  return [...sessionMessages];
}

function recordAssistantResponse(content: string): void {
  sessionMessages.push({ role: 'assistant', content });
}

export function resetOpenAISession(): void {
  sessionMessages = [];
  sessionModel = '';
  sessionBaseUrl = '';
}

export async function requestOpenAICompletion(
  config: ExtensionConfig,
  prompt: string,
  signal: AbortSignal
): Promise<string> {
  if (!config.openaiApiKey) {
    throw new Error('OpenAI API key is not configured.');
  }

  const url = buildOpenAIChatCompletionsUrl(config.openaiBaseUrl);
  const messages = getSessionMessages(config, prompt);

  const payload = {
    model: config.openaiModel,
    messages,
    max_tokens: config.maxTokens,
    temperature: 0,
    top_p: 1.0,
    frequency_penalty: 0,
    presence_penalty: 0,
    stop: ['\n```', '<PREFIX>', '<SUFFIX>', 'INSTRUCTION:'],
    stream: false
  };

  logDebug('OpenAI request (session)', {
    url,
    model: config.openaiModel,
    sessionTurns: messages.length,
    promptLength: prompt.length
  });

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.openaiApiKey}`
    },
    body: JSON.stringify(payload),
    signal
  });

  if (!response.ok) {
    const details = await response.text();
    logDebug('OpenAI response error', {
      status: response.status,
      body: details
    });
    // On error, remove the failed user message from session
    if (sessionMessages.length > 0 && sessionMessages[sessionMessages.length - 1].role === 'user') {
      sessionMessages.pop();
    }
    throw new Error(`OpenAI request failed: ${response.status} ${details}`);
  }

  const data = (await response.json()) as OpenAIChatCompletionResponse;
  const content = data.choices?.[0]?.message?.content?.trim() ?? '';

  // Record assistant response to maintain session
  recordAssistantResponse(content);

  logDebug('OpenAI response success', {
    status: response.status,
    sessionTurns: sessionMessages.length,
    content
  });
  return content;
}

export async function fetchOpenAIModels(baseUrl: string, apiKey: string, signal?: AbortSignal): Promise<string[]> {
  const url = buildOpenAIModelsUrl(baseUrl);

  logDebug('OpenAI models request', {
    url,
    method: 'GET',
    headers: {
      Authorization: apiKey ? 'Bearer ***redacted***' : ''
    }
  });

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${apiKey}`
    },
    signal
  });

  if (!response.ok) {
    const details = await response.text();
    logDebug('OpenAI models response error', {
      status: response.status,
      statusText: response.statusText,
      body: details
    });
    throw new Error(`OpenAI models request failed: ${response.status} ${details}`);
  }

  const data = (await response.json()) as OpenAIModelListResponse;
  const models = (data.data ?? [])
    .map((item) => item.id?.trim())
    .filter((id): id is string => Boolean(id))
    .sort((a, b) => a.localeCompare(b));

  logDebug('OpenAI models response success', {
    status: response.status,
    count: models.length,
    models
  });

  return models;
}

function buildOpenAIChatCompletionsUrl(baseUrl: string): string {
  const normalizedBaseUrl = baseUrl.replace(/\/$/, '');

  if (normalizedBaseUrl.endsWith('/v1')) {
    return `${normalizedBaseUrl}/chat/completions`;
  }

  return `${normalizedBaseUrl}/v1/chat/completions`;
}

function buildOpenAIModelsUrl(baseUrl: string): string {
  const normalizedBaseUrl = baseUrl.replace(/\/$/, '');

  if (normalizedBaseUrl.endsWith('/v1')) {
    return `${normalizedBaseUrl}/models`;
  }

  return `${normalizedBaseUrl}/v1/models`;
}
