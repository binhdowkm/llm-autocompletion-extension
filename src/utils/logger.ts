import * as vscode from 'vscode';

let outputChannel: vscode.OutputChannel | undefined;

export function setLogger(channel: vscode.OutputChannel): void {
  outputChannel = channel;
}

export function logDebug(message: string, details?: unknown): void {
  if (!outputChannel) {
    return;
  }

  const timestamp = new Date().toISOString();
  outputChannel.appendLine(`[${timestamp}] ${message}`);

  if (details !== undefined) {
    outputChannel.appendLine(formatDetails(details));
  }
}

function formatDetails(details: unknown): string {
  if (typeof details === 'string') {
    return details;
  }

  try {
    return JSON.stringify(details, null, 2);
  } catch {
    return String(details);
  }
}