import * as vscode from 'vscode';

export type ProviderKind = 'openai' | 'anthropic';

export interface ExtensionConfig {
  enabled: boolean;
  provider: ProviderKind;
  openaiBaseUrl: string;
  openaiApiKey: string;
  openaiModel: string;
  anthropicApiKey: string;
  anthropicModel: string;
  maxTokens: number;
  requestTimeoutMs: number;
  debounceMs: number;
  prefixContextChars: number;
  suffixContextChars: number;
  minPrefixChars: number;
}

export async function getConfig(context: vscode.ExtensionContext): Promise<ExtensionConfig> {
  const config = vscode.workspace.getConfiguration('llmAutocompletion');
  const [storedOpenAIKey, storedAnthropicKey] = await Promise.all([
    context.secrets.get('llmAutocompletion.openaiApiKey'),
    context.secrets.get('llmAutocompletion.anthropicApiKey')
  ]);

  return {
    enabled: config.get<boolean>('enabled', true),
    provider: config.get<ProviderKind>('provider', 'openai'),
    openaiBaseUrl: config.get<string>('openaiBaseUrl', 'https://api.openai.com'),
    openaiApiKey: (storedOpenAIKey ?? config.get<string>('openaiApiKey', '')).trim(),
    openaiModel: config.get<string>('openaiModel', 'gpt-5.3-codex-spark').trim(),
    anthropicApiKey: (storedAnthropicKey ?? config.get<string>('anthropicApiKey', '')).trim(),
    anthropicModel: config.get<string>('anthropicModel', 'claude-haiku-4-5-20251001').trim(),
    maxTokens: config.get<number>('maxTokens', 128),
    requestTimeoutMs: config.get<number>('requestTimeoutMs', 8000),
    debounceMs: config.get<number>('debounceMs', 250),
    prefixContextChars: config.get<number>('prefixContextChars', 4000),
    suffixContextChars: config.get<number>('suffixContextChars', 2000),
    minPrefixChars: config.get<number>('minPrefixChars', 3)
  };
}
