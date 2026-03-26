import { ExtensionConfig } from '../config';
import { buildFimPrompt } from '../prompts/fimPrompt';
import { normalizeCompletion } from '../utils/postprocess';
import { requestAnthropicCompletion } from '../providers/anthropicClient';
import { requestOpenAICompletion } from '../providers/openaiClient';

export interface CompletionRequest {
  languageId: string;
  prefix: string;
  suffix: string;
  indentation: string;
  currentLinePrefix: string;
  currentLineSuffix: string;
  isCommentLine: boolean;
  signal: AbortSignal;
}

const MAX_CONTINUATION_ROUNDS = 2;

export async function getInlineCompletion(
  config: ExtensionConfig,
  request: CompletionRequest
): Promise<string | undefined> {
  const prompt = buildFimPrompt({
    languageId: request.languageId,
    prefix: request.prefix,
    suffix: request.suffix,
    currentLinePrefix: request.currentLinePrefix,
    currentLineSuffix: request.currentLineSuffix,
    isCommentLine: request.isCommentLine
  });

  let rawCompletion = await callProvider(config, prompt, request.signal);

  // If completion looks truncated (unbalanced braces), continue generating
  for (let i = 0; i < MAX_CONTINUATION_ROUNDS; i++) {
    if (request.signal.aborted) {
      break;
    }
    if (!isTruncated(rawCompletion)) {
      break;
    }

    const continuationPrompt = buildContinuationPrompt(request, rawCompletion);
    const more = await callProvider(config, continuationPrompt, request.signal);
    if (!more.trim()) {
      break;
    }
    rawCompletion += more;
  }

  const normalized = normalizeCompletion(rawCompletion, request.indentation, request.prefix, request.suffix);

  if (normalized.length > 0) {
    return normalized;
  }

  // Retry with a fallback prompt that forces a suggestion
  const fallbackPrompt = buildFallbackPrompt(request);
  const fallbackRaw = await callProvider(config, fallbackPrompt, request.signal);
  const fallbackNormalized = normalizeCompletion(fallbackRaw, request.indentation, request.prefix, request.suffix);

  return fallbackNormalized.length > 0 ? fallbackNormalized : undefined;
}

function isTruncated(text: string): boolean {
  if (!text.trim()) {
    return false;
  }

  // Count brace balance
  let braces = 0;
  let parens = 0;
  let brackets = 0;
  let inString = false;
  let stringChar = '';

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const prev = i > 0 ? text[i - 1] : '';

    if (inString) {
      if (ch === stringChar && prev !== '\\') {
        inString = false;
      }
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      inString = true;
      stringChar = ch;
      continue;
    }

    if (ch === '{') { braces++; }
    else if (ch === '}') { braces--; }
    else if (ch === '(') { parens++; }
    else if (ch === ')') { parens--; }
    else if (ch === '[') { brackets++; }
    else if (ch === ']') { brackets--; }
  }

  // If any opener is unmatched, completion was likely truncated
  return braces > 0 || parens > 0 || brackets > 0;
}

function buildContinuationPrompt(request: CompletionRequest, partialCompletion: string): string {
  const lastLines = partialCompletion.split('\n').slice(-10).join('\n');
  return `<LANGUAGE>${request.languageId}</LANGUAGE>
<PREFIX>
${lastLines}
</PREFIX>
<SUFFIX>
${request.suffix.split('\n').slice(0, 5).join('\n')}
</SUFFIX>
INSTRUCTION: The previous completion was cut off. Continue exactly where it stopped. Complete the remaining code to close all open braces, brackets, and parentheses. Raw code only.`;
}

async function callProvider(
  config: ExtensionConfig,
  prompt: string,
  signal: AbortSignal
): Promise<string> {
  return config.provider === 'anthropic'
    ? await requestAnthropicCompletion(config, prompt, signal)
    : await requestOpenAICompletion(config, prompt, signal);
}

function buildFallbackPrompt(request: CompletionRequest): string {
  const lastLines = request.prefix.split('\n').slice(-8).join('\n');
  const nextLines = request.suffix.split('\n').slice(0, 5).join('\n');
  return `<LANGUAGE>${request.languageId}</LANGUAGE>
<PREFIX>
${lastLines}
</PREFIX>
<SUFFIX>
${nextLines}
</SUFFIX>
INSTRUCTION: Return the single most likely next line. MUST return at least one suggestion. Raw code only.`;
}
