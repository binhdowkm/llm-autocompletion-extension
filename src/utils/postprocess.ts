function stripCodeFences(text: string): string {
  return text
    .replace(/^```[\w-]*\s*/g, '')
    .replace(/```$/g, '');
}

function stripCommonLeadIn(text: string): string {
  return text.replace(/^(Here'?s the completion:|Here is the completion:|Completion:)\s*/i, '');
}

function stripXmlLikeTags(text: string): string {
  return text
    .replace(/^<(CODE|COMPLETION|LANGUAGE|CURRENT_LINE|PREFIX|SUFFIX|CURRENT_LINE_PREFIX|CURRENT_LINE_SUFFIX)>\s*/gi, '')
    .replace(/\s*<\/(CODE|COMPLETION|LANGUAGE|CURRENT_LINE|PREFIX|SUFFIX|CURRENT_LINE_PREFIX|CURRENT_LINE_SUFFIX)>$/gi, '');
}

function stripInstructionLeak(text: string): string {
  const idx = text.indexOf('INSTRUCTION:');
  return idx >= 0 ? text.slice(0, idx) : text;
}

function longestOverlapSuffixPrefix(left: string, right: string): number {
  const max = Math.min(left.length, right.length);
  for (let size = max; size > 0; size -= 1) {
    if (left.slice(-size) === right.slice(0, size)) {
      return size;
    }
  }
  return 0;
}

function trimRepeatedSuffix(text: string, suffix: string): string {
  const trimmedSuffix = suffix.trimStart();
  if (!text || !trimmedSuffix) {
    return text;
  }

  const overlap = longestOverlapSuffixPrefix(text, trimmedSuffix);
  if (overlap > 0) {
    return text.slice(0, -overlap);
  }

  const lines = text.split('\n');
  const suffixLines = trimmedSuffix.split('\n').filter(Boolean);
  while (lines.length > 0 && suffixLines.length > 0 && suffixLines[0].trim() === lines[lines.length - 1].trim()) {
    lines.pop();
  }
  return lines.join('\n');
}

function trimRepeatedPrefix(text: string, prefix: string): string {
  const trimmedPrefix = prefix.trimEnd();
  const overlap = longestOverlapSuffixPrefix(trimmedPrefix, text);
  return overlap > 0 ? text.slice(overlap) : text;
}

function normalizeIndentation(text: string, indentation: string): string {
  const lines = text.split('\n');

  if (lines.length <= 1) {
    return text.trim();
  }

  return lines
    .map((line, index) => (index === 0 || line.length === 0 ? line : `${indentation}${line}`))
    .join('\n')
    .trim();
}

function isLikelyCommentContinuation(prefix: string, completion: string): boolean {
  const currentLine = prefix.split('\n').pop() ?? '';
  const commentPattern = /^\s*(\/\/|#|--|;|\/\*|\*)/;
  if (!commentPattern.test(currentLine)) {
    return false;
  }

  const trimmed = completion.trimStart();
  if (!trimmed || trimmed.startsWith('\n')) {
    return false;
  }

  const codeStartPattern = /^(const |let |var |if |if\(|for |for\(|while |while\(|return |return;|function |class |interface |type |import |export |async |await |switch |switch\(|try |try\{|catch |catch\(|\{|\}|\(|\))/;
  return !codeStartPattern.test(trimmed);
}

function shouldForceLeadingNewline(prefix: string, completion: string): boolean {
  const trimmedCompletion = completion.trimStart();
  if (!trimmedCompletion || completion.startsWith('\n')) {
    return false;
  }

  const currentLine = prefix.split('\n').pop() ?? '';

  // After closing braces/brackets/parens — next code should be on a new line
  const endsWithCloser = /[}\])];\s*$|[}\])]\s*$/.test(currentLine.trim());
  if (endsWithCloser) {
    return true;
  }

  // After semicolon at end of statement — next code should be on a new line
  const endsWithSemicolon = /;\s*$/.test(currentLine.trim());
  if (endsWithSemicolon && trimmedCompletion.length > 1) {
    return true;
  }

  // Comment line → code should start on new line
  const commentPattern = /^\s*(\/\/|#|--|;|\/\*)/;
  if (!commentPattern.test(currentLine)) {
    return false;
  }

  const codeStartPattern = /^(const |let |var |if |if\(|for |for\(|while |while\(|return |return;|function |class |interface |type |import |export |async |await |switch |switch\(|try |try\{|catch |catch\(|\{|\})/;
  return codeStartPattern.test(trimmedCompletion);
}

export function normalizeCompletion(raw: string, indentation: string, prefix: string, suffix: string): string {
  const cleaned = stripInstructionLeak(
    stripXmlLikeTags(stripCommonLeadIn(stripCodeFences(raw)))
  )
    .replace(/\r\n/g, '\n')
    .replace(/^\s*```[\s\S]*?```\s*$/m, '')
    .trim();

  if (!cleaned) {
    return '';
  }

  const withoutPrefix = trimRepeatedPrefix(cleaned, prefix);
  const withoutSuffix = trimRepeatedSuffix(withoutPrefix, suffix).trimEnd();

  if (!withoutSuffix) {
    return '';
  }

  const normalized = normalizeIndentation(withoutSuffix, indentation);

  if (isLikelyCommentContinuation(prefix, normalized)) {
    return normalized;
  }

  if (shouldForceLeadingNewline(prefix, normalized)) {
    return `\n${indentation}${normalized.trimStart()}`;
  }

  return normalized;
}
