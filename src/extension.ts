import * as vscode from 'vscode';
import { getConfig } from './config';
import { getInlineCompletion } from './services/completionService';
import { fetchAnthropicModels } from './providers/anthropicClient';
import { fetchOpenAIModels } from './providers/openaiClient';
import { setLogger } from './utils/logger';

const outputChannel = vscode.window.createOutputChannel('LLM Autocompletion');
let settingsPanel: vscode.WebviewPanel | undefined;
let debounceTimer: NodeJS.Timeout | undefined;
let debounceSequence = 0;
let activeAbortController: AbortController | undefined;
let requestSequence = 0;

// Cached config to avoid async secret reads on every keystroke
import { ExtensionConfig } from './config';
let cachedConfig: ExtensionConfig | undefined;
let configDirty = true;

export function activate(context: vscode.ExtensionContext): void {
  setLogger(outputChannel);
  const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBarItem.command = 'llmAutocompletion.openSettingsGui';

  context.subscriptions.push(
    statusBarItem,
    vscode.commands.registerCommand('llmAutocompletion.setOpenAIApiKey', async () => {
      await promptAndStoreSecret(context, 'llmAutocompletion.openaiApiKey', 'Enter OpenAI API key');
      configDirty = true;
      await updateStatusBar(context, statusBarItem);
    }),
    vscode.commands.registerCommand('llmAutocompletion.selectOpenAIModel', async () => {
      await selectOpenAIModel(context);
      configDirty = true;
      await updateStatusBar(context, statusBarItem);
    }),
    vscode.commands.registerCommand('llmAutocompletion.setAnthropicApiKey', async () => {
      await promptAndStoreSecret(context, 'llmAutocompletion.anthropicApiKey', 'Enter Anthropic API key');
      configDirty = true;
      await updateStatusBar(context, statusBarItem);
    }),
    vscode.commands.registerCommand('llmAutocompletion.selectAnthropicModel', async () => {
      await selectAnthropicModel(context);
      configDirty = true;
      await updateStatusBar(context, statusBarItem);
    }),
    vscode.commands.registerCommand('llmAutocompletion.clearStoredApiKeys', async () => {
      await Promise.all([
        context.secrets.delete('llmAutocompletion.openaiApiKey'),
        context.secrets.delete('llmAutocompletion.anthropicApiKey')
      ]);
      configDirty = true;
      await updateStatusBar(context, statusBarItem);
      void vscode.window.showInformationMessage('Stored LLM Autocompletion API keys cleared.');
    }),
    vscode.commands.registerCommand('llmAutocompletion.openControlCenter', async () => {
      await openControlCenter(context, statusBarItem);
    }),
    vscode.commands.registerCommand('llmAutocompletion.openSettingsGui', async () => {
      await openSettingsGui(context, statusBarItem);
    })
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(async (event) => {
      if (event.affectsConfiguration('llmAutocompletion')) {
        configDirty = true;
        await updateStatusBar(context, statusBarItem);
      }
    }),
    context.secrets.onDidChange(() => {
      configDirty = true;
    })
  );

  // Warm up config cache on activation
  void getConfig(context).then(c => { cachedConfig = c; configDirty = false; });
  void updateStatusBar(context, statusBarItem);

  const provider: vscode.InlineCompletionItemProvider = {
    async provideInlineCompletionItems(document, position, inlineContext, token) {
      // Use cached config — only refresh if dirty (settings/secrets changed)
      if (configDirty || !cachedConfig) {
        cachedConfig = await getConfig(context);
        configDirty = false;
      }
      const config = cachedConfig;

      if (!config.enabled) {
        return { items: [] };
      }

      if (document.languageId === 'plaintext') {
        return { items: [] };
      }

      // Debounce automatic triggers
      if (inlineContext.triggerKind === vscode.InlineCompletionTriggerKind.Automatic && config.debounceMs > 0) {
        const settled = await debounceRequest(config.debounceMs, token);
        if (!settled || token.isCancellationRequested) {
          return { items: [] };
        }
      }

      // Cancel any in-flight request (race condition guard)
      if (activeAbortController) {
        activeAbortController.abort();
      }

      requestSequence += 1;
      const thisRequest = requestSequence;
      const abortController = new AbortController();
      activeAbortController = abortController;

      const subscription = token.onCancellationRequested(() => abortController.abort());

      try {
        const offset = document.offsetAt(position);
        const fullText = document.getText();
        const prefix = fullText.slice(Math.max(0, offset - config.prefixContextChars), offset);
        const suffix = fullText.slice(offset, Math.min(fullText.length, offset + config.suffixContextChars));
        const linePrefix = document.lineAt(position.line).text.slice(0, position.character);
        const lineSuffix = document.lineAt(position.line).text.slice(position.character);
        const indentation = linePrefix.match(/^\s*/)?.[0] ?? '';
        const isCommentLine = /^\s*(\/\/|#|--|;|\/\*)/.test(linePrefix);

        if (!prefix.trim() && !suffix.trim()) {
          return { items: [] };
        }

        const completion = await withTimeout(
          () => getInlineCompletion(config, {
            languageId: document.languageId,
            prefix,
            suffix,
            indentation,
            currentLinePrefix: linePrefix,
            currentLineSuffix: lineSuffix,
            isCommentLine,
            signal: abortController.signal
          }),
          config.requestTimeoutMs,
          abortController
        );

        // Race condition guard: discard if a newer request started
        if (thisRequest !== requestSequence) {
          return { items: [] };
        }

        if (!completion) {
          return { items: [] };
        }

        const range = new vscode.Range(position, position);
        return {
          items: [new vscode.InlineCompletionItem(completion, range)]
        };
      } catch (error) {
        if (!isAbortError(error)) {
          outputChannel.appendLine(`[${new Date().toISOString()}] ${formatError(error)}`);
        }
        return { items: [] };
      } finally {
        subscription.dispose();
        if (activeAbortController === abortController) {
          activeAbortController = undefined;
        }
      }
    }
  };

  context.subscriptions.push(
    outputChannel,
    vscode.languages.registerInlineCompletionItemProvider({ pattern: '**' }, provider)
  );
}

export function deactivate(): void {
  outputChannel.dispose();
}

async function delay(ms: number, token: vscode.CancellationToken): Promise<void> {
  if (ms <= 0) {
    return;
  }

  await new Promise<void>((resolve) => {
    const timeout = setTimeout(resolve, ms);
    const subscription = token.onCancellationRequested(() => {
      clearTimeout(timeout);
      subscription.dispose();
      resolve();
    });
  });
}

async function debounceRequest(ms: number, token: vscode.CancellationToken): Promise<boolean> {
  if (ms <= 0) {
    return true;
  }

  debounceSequence += 1;
  const requestId = debounceSequence;

  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = undefined;
  }

  return await new Promise<boolean>((resolve) => {
    const subscription = token.onCancellationRequested(() => {
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = undefined;
      }
      subscription.dispose();
      resolve(false);
    });

    debounceTimer = setTimeout(() => {
      debounceTimer = undefined;
      subscription.dispose();
      resolve(requestId === debounceSequence);
    }, ms);
  });
}

async function withTimeout<T>(
  action: () => Promise<T>,
  timeoutMs: number,
  abortController: AbortController
): Promise<T> {
  let timeoutHandle: NodeJS.Timeout | undefined;

  try {
    const timeoutPromise = new Promise<T>((_, reject) => {
      timeoutHandle = setTimeout(() => {
        abortController.abort();
        reject(new Error(`Request timed out after ${timeoutMs}ms`));
      }, timeoutMs);
    });

    return await Promise.race([action(), timeoutPromise]);
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && /aborted|abort/i.test(error.message);
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function promptAndStoreSecret(
  context: vscode.ExtensionContext,
  secretKey: string,
  prompt: string
): Promise<void> {
  const value = await vscode.window.showInputBox({
    prompt,
    password: true,
    ignoreFocusOut: true
  });

  if (!value) {
    return;
  }

  await context.secrets.store(secretKey, value.trim());
  void vscode.window.showInformationMessage('API key stored securely.');
}

async function openControlCenter(
  context: vscode.ExtensionContext,
  statusBarItem: vscode.StatusBarItem
): Promise<void> {
  const config = await getConfig(context);
  const actions: vscode.QuickPickItem[] = [
    {
      label: `Provider: ${config.provider}`,
      description: 'Open extension settings'
    },
    {
      label: 'Open Settings GUI',
      description: 'Open a full settings tab'
    },
    {
      label: 'Set OpenAI API Key',
      description: 'Store OpenAI key securely'
    },
    {
      label: 'Select OpenAI Model',
      description: config.openaiModel || 'Fetch and choose a supported OpenAI model'
    },
    {
      label: 'Set Anthropic API Key',
      description: 'Store Anthropic key securely'
    },
    {
      label: 'Select Anthropic Model',
      description: config.anthropicModel || 'Fetch and choose a supported Anthropic model'
    },
    {
      label: 'Clear Stored API Keys',
      description: 'Remove securely stored keys'
    }
  ];

  const selection = await vscode.window.showQuickPick(actions, {
    placeHolder: 'LLM Autocompletion control center',
    ignoreFocusOut: true
  });

  if (!selection) {
    return;
  }

  switch (selection.label) {
    case `Provider: ${config.provider}`:
      await vscode.commands.executeCommand('workbench.action.openSettings', '@ext:local.llm-autocompletion llmAutocompletion');
      break;
    case 'Open Settings GUI':
      await vscode.commands.executeCommand('llmAutocompletion.openSettingsGui');
      break;
    case 'Set OpenAI API Key':
      await vscode.commands.executeCommand('llmAutocompletion.setOpenAIApiKey');
      break;
    case 'Select OpenAI Model':
      await vscode.commands.executeCommand('llmAutocompletion.selectOpenAIModel');
      break;
    case 'Set Anthropic API Key':
      await vscode.commands.executeCommand('llmAutocompletion.setAnthropicApiKey');
      break;
    case 'Select Anthropic Model':
      await vscode.commands.executeCommand('llmAutocompletion.selectAnthropicModel');
      break;
    case 'Clear Stored API Keys':
      await vscode.commands.executeCommand('llmAutocompletion.clearStoredApiKeys');
      break;
    default:
      break;
  }

  await updateStatusBar(context, statusBarItem);
}

async function updateStatusBar(
  context: vscode.ExtensionContext,
  statusBarItem: vscode.StatusBarItem
): Promise<void> {
  const config = await getConfig(context);
  const model = config.provider === 'openai' ? config.openaiModel : config.anthropicModel;
  const hasKey = config.provider === 'openai' ? Boolean(config.openaiApiKey) : Boolean(config.anthropicApiKey);

  statusBarItem.text = `$(sparkle) LLM: ${config.provider}/${truncate(model, 16)}`;
  statusBarItem.tooltip = hasKey
    ? `LLM Autocompletion\nProvider: ${config.provider}\nModel: ${model}\nClick to configure`
    : `LLM Autocompletion\nProvider: ${config.provider}\nModel: ${model}\nAPI key missing - click to configure`;
  statusBarItem.backgroundColor = hasKey ? undefined : new vscode.ThemeColor('statusBarItem.warningBackground');
  statusBarItem.show();
}

function truncate(value: string, maxLength: number): string {
  return value.length > maxLength ? `${value.slice(0, maxLength - 1)}…` : value;
}

async function selectOpenAIModel(context: vscode.ExtensionContext): Promise<void> {
  const config = await getConfig(context);

  if (!config.openaiApiKey) {
    void vscode.window.showWarningMessage('Set the OpenAI API key first.');
    return;
  }

  try {
    const models = await fetchOpenAIModels(config.openaiBaseUrl, config.openaiApiKey);
    await chooseAndSaveModel('llmAutocompletion.openaiModel', 'Select OpenAI model', models);
  } catch (error) {
    outputChannel.appendLine(`[${new Date().toISOString()}] ${formatError(error)}`);
    void vscode.window.showErrorMessage(formatError(error));
  }
}

async function selectAnthropicModel(context: vscode.ExtensionContext): Promise<void> {
  const config = await getConfig(context);

  if (!config.anthropicApiKey) {
    void vscode.window.showWarningMessage('Set the Anthropic API key first.');
    return;
  }

  try {
    const models = await fetchAnthropicModels(config.anthropicApiKey);
    await chooseAndSaveModel('llmAutocompletion.anthropicModel', 'Select Anthropic model', models);
  } catch (error) {
    outputChannel.appendLine(`[${new Date().toISOString()}] ${formatError(error)}`);
    void vscode.window.showErrorMessage(formatError(error));
  }
}

async function chooseAndSaveModel(settingKey: string, placeHolder: string, models: string[]): Promise<void> {
  if (models.length === 0) {
    void vscode.window.showWarningMessage('No models returned by the provider.');
    return;
  }

  const selection = await vscode.window.showQuickPick(models, {
    placeHolder,
    matchOnDescription: true,
    ignoreFocusOut: true
  });

  if (!selection) {
    return;
  }

  await vscode.workspace.getConfiguration().update(settingKey, selection, vscode.ConfigurationTarget.Global);
  void vscode.window.showInformationMessage(`Selected model: ${selection}`);
}

async function openSettingsGui(
  context: vscode.ExtensionContext,
  statusBarItem: vscode.StatusBarItem
): Promise<void> {
  if (settingsPanel) {
    settingsPanel.reveal(vscode.ViewColumn.One);
    await refreshSettingsPanel(context);
    return;
  }

  settingsPanel = vscode.window.createWebviewPanel(
    'llmAutocompletionSettings',
    'LLM Autocompletion Settings',
    vscode.ViewColumn.One,
    {
      enableScripts: true,
      retainContextWhenHidden: true
    }
  );

  settingsPanel.onDidDispose(() => {
    settingsPanel = undefined;
  });

  settingsPanel.webview.onDidReceiveMessage(async (message) => {
    switch (message.command) {
      case 'saveSettings':
        await saveSettingsFromWebview(message.payload);
        await refreshSettingsPanel(context);
        await updateStatusBar(context, statusBarItem);
        break;
      case 'setOpenAIKey':
        await promptAndStoreSecret(context, 'llmAutocompletion.openaiApiKey', 'Enter OpenAI API key');
        await refreshSettingsPanel(context);
        await updateStatusBar(context, statusBarItem);
        break;
      case 'setAnthropicKey':
        await promptAndStoreSecret(context, 'llmAutocompletion.anthropicApiKey', 'Enter Anthropic API key');
        await refreshSettingsPanel(context);
        await updateStatusBar(context, statusBarItem);
        break;
      case 'selectOpenAIModel':
        await selectOpenAIModel(context);
        await refreshSettingsPanel(context);
        await updateStatusBar(context, statusBarItem);
        break;
      case 'selectAnthropicModel':
        await selectAnthropicModel(context);
        await refreshSettingsPanel(context);
        await updateStatusBar(context, statusBarItem);
        break;
      case 'clearKeys':
        await vscode.commands.executeCommand('llmAutocompletion.clearStoredApiKeys');
        await refreshSettingsPanel(context);
        await updateStatusBar(context, statusBarItem);
        break;
      default:
        break;
    }
  });

  await refreshSettingsPanel(context);
}

async function refreshSettingsPanel(context: vscode.ExtensionContext): Promise<void> {
  if (!settingsPanel) {
    return;
  }

  const config = await getConfig(context);
  const hasOpenAIKey = Boolean(config.openaiApiKey);
  const hasAnthropicKey = Boolean(config.anthropicApiKey);

  settingsPanel.webview.html = getSettingsHtml({
    config,
    hasOpenAIKey,
    hasAnthropicKey
  });
}

async function saveSettingsFromWebview(payload: Record<string, unknown>): Promise<void> {
  const config = vscode.workspace.getConfiguration('llmAutocompletion');

  await Promise.all([
    config.update('enabled', Boolean(payload.enabled), vscode.ConfigurationTarget.Global),
    config.update('provider', payload.provider === 'anthropic' ? 'anthropic' : 'openai', vscode.ConfigurationTarget.Global),
    config.update('openaiBaseUrl', String(payload.openaiBaseUrl ?? '').trim(), vscode.ConfigurationTarget.Global),
    config.update('openaiModel', String(payload.openaiModel ?? '').trim(), vscode.ConfigurationTarget.Global),
    config.update('anthropicModel', String(payload.anthropicModel ?? '').trim(), vscode.ConfigurationTarget.Global),
    config.update('maxTokens', clampNumber(payload.maxTokens, 1, 2048, 64), vscode.ConfigurationTarget.Global),
    config.update('requestTimeoutMs', clampNumber(payload.requestTimeoutMs, 1000, 60000, 30000), vscode.ConfigurationTarget.Global),
    config.update('debounceMs', clampNumber(payload.debounceMs, 0, 5000, 250), vscode.ConfigurationTarget.Global),
    config.update('prefixContextChars', clampNumber(payload.prefixContextChars, 200, 20000, 4000), vscode.ConfigurationTarget.Global),
    config.update('suffixContextChars', clampNumber(payload.suffixContextChars, 0, 10000, 2000), vscode.ConfigurationTarget.Global),
    config.update('minPrefixChars', clampNumber(payload.minPrefixChars, 0, 50, 3), vscode.ConfigurationTarget.Global)
  ]);

  void vscode.window.showInformationMessage('LLM Autocompletion settings saved.');
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return Math.min(max, Math.max(min, parsed));
}

function getSettingsHtml(input: {
  config: Awaited<ReturnType<typeof getConfig>>;
  hasOpenAIKey: boolean;
  hasAnthropicKey: boolean;
}): string {
  const { config, hasOpenAIKey, hasAnthropicKey } = input;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>LLM Autocompletion Settings</title>
  <style>
    body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); background: var(--vscode-editor-background); padding: 24px; }
    h1 { margin-top: 0; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 16px; }
    .card { border: 1px solid var(--vscode-panel-border); border-radius: 10px; padding: 16px; background: var(--vscode-sideBar-background); }
    label { display: block; font-size: 12px; margin-bottom: 6px; opacity: 0.9; }
    input, select { width: 100%; box-sizing: border-box; padding: 8px 10px; border-radius: 6px; border: 1px solid var(--vscode-input-border); background: var(--vscode-input-background); color: var(--vscode-input-foreground); margin-bottom: 12px; }
    .row { display: flex; gap: 10px; flex-wrap: wrap; }
    button { border: 0; border-radius: 6px; padding: 8px 12px; cursor: pointer; background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
    button.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
    .muted { opacity: 0.8; font-size: 12px; }
    .pill { display: inline-block; padding: 4px 8px; border-radius: 999px; font-size: 12px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
    .footer { margin-top: 20px; display: flex; gap: 12px; flex-wrap: wrap; }
  </style>
</head>
<body>
  <h1>LLM Autocompletion Settings</h1>
  <p class="muted">Configure provider, model, timing, and context in one tab.</p>

  <div class="grid">
    <div class="card">
      <h2>General</h2>
      <label for="enabled">Enabled</label>
      <select id="enabled">
        <option value="true" ${config.enabled ? 'selected' : ''}>Enabled</option>
        <option value="false" ${!config.enabled ? 'selected' : ''}>Disabled</option>
      </select>

      <label for="provider">Provider</label>
      <select id="provider">
        <option value="openai" ${config.provider === 'openai' ? 'selected' : ''}>OpenAI-compatible</option>
        <option value="anthropic" ${config.provider === 'anthropic' ? 'selected' : ''}>Anthropic</option>
      </select>

      <label for="openaiBaseUrl">OpenAI Base URL</label>
      <input id="openaiBaseUrl" value="${escapeHtml(config.openaiBaseUrl)}" />
    </div>

    <div class="card">
      <h2>Models</h2>
      <label for="openaiModel">OpenAI Model</label>
      <input id="openaiModel" value="${escapeHtml(config.openaiModel)}" />
      <div class="row">
        <button id="selectOpenAIModel" type="button">Fetch OpenAI Models</button>
        <span class="pill">Key: ${hasOpenAIKey ? 'stored' : 'missing'}</span>
      </div>

      <label for="anthropicModel" style="margin-top:12px;">Anthropic Model</label>
      <input id="anthropicModel" value="${escapeHtml(config.anthropicModel)}" />
      <div class="row">
        <button id="selectAnthropicModel" type="button">Fetch Anthropic Models</button>
        <span class="pill">Key: ${hasAnthropicKey ? 'stored' : 'missing'}</span>
      </div>
    </div>

    <div class="card">
      <h2>Request Tuning</h2>
      <label for="maxTokens">Max Tokens</label>
      <input id="maxTokens" type="number" min="1" max="2048" value="${config.maxTokens}" />

      <label for="requestTimeoutMs">Timeout (ms)</label>
      <input id="requestTimeoutMs" type="number" min="1000" max="60000" value="${config.requestTimeoutMs}" />

      <label for="debounceMs">Debounce (ms)</label>
      <input id="debounceMs" type="number" min="0" max="5000" value="${config.debounceMs}" />
    </div>

    <div class="card">
      <h2>Context</h2>
      <label for="prefixContextChars">Prefix Context Chars</label>
      <input id="prefixContextChars" type="number" min="200" max="20000" value="${config.prefixContextChars}" />

      <label for="suffixContextChars">Suffix Context Chars</label>
      <input id="suffixContextChars" type="number" min="0" max="10000" value="${config.suffixContextChars}" />

      <label for="minPrefixChars">Min Prefix Chars</label>
      <input id="minPrefixChars" type="number" min="0" max="50" value="${config.minPrefixChars}" />
    </div>

    <div class="card">
      <h2>Secrets</h2>
      <div class="row">
        <button id="setOpenAIKey" type="button">Set OpenAI Key</button>
        <button id="setAnthropicKey" type="button">Set Anthropic Key</button>
      </div>
      <div class="row" style="margin-top: 10px;">
        <button id="clearKeys" type="button" class="secondary">Clear Stored Keys</button>
      </div>
      <p class="muted">Keys are stored securely outside this page.</p>
    </div>
  </div>

  <div class="footer">
    <button id="save" type="button">Save Settings</button>
  </div>

  <script>
    const vscode = acquireVsCodeApi();

    const getValue = (id) => document.getElementById(id).value;

    document.getElementById('save').addEventListener('click', () => {
      vscode.postMessage({
        command: 'saveSettings',
        payload: {
          enabled: getValue('enabled') === 'true',
          provider: getValue('provider'),
          openaiBaseUrl: getValue('openaiBaseUrl'),
          openaiModel: getValue('openaiModel'),
          anthropicModel: getValue('anthropicModel'),
          maxTokens: getValue('maxTokens'),
          requestTimeoutMs: getValue('requestTimeoutMs'),
          debounceMs: getValue('debounceMs'),
          prefixContextChars: getValue('prefixContextChars'),
          suffixContextChars: getValue('suffixContextChars'),
          minPrefixChars: getValue('minPrefixChars')
        }
      });
    });

    document.getElementById('setOpenAIKey').addEventListener('click', () => vscode.postMessage({ command: 'setOpenAIKey' }));
    document.getElementById('setAnthropicKey').addEventListener('click', () => vscode.postMessage({ command: 'setAnthropicKey' }));
    document.getElementById('selectOpenAIModel').addEventListener('click', () => vscode.postMessage({ command: 'selectOpenAIModel' }));
    document.getElementById('selectAnthropicModel').addEventListener('click', () => vscode.postMessage({ command: 'selectAnthropicModel' }));
    document.getElementById('clearKeys').addEventListener('click', () => vscode.postMessage({ command: 'clearKeys' }));
  </script>
</body>
</html>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
