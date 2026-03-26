export interface PromptContext {
  languageId: string;
  prefix: string;
  suffix: string;
  currentLinePrefix: string;
  currentLineSuffix: string;
  isCommentLine: boolean;
}

export const FIM_SYSTEM_PROMPT = [
  'You are a code completion engine for Fill-In-The-Middle (FIM). Output only raw code to insert between <PREFIX> and <SUFFIX>.',
  '',
  'RULES:',
  '1. Raw code only. No markdown, fences, backticks, explanations, or conversational text.',
  '2. Never repeat text already at the end of <PREFIX> or start of <SUFFIX>.',
  '3. Match the indentation, style, and conventions of the surrounding code.',
  '4. Complete the current logical unit: finish the statement, block, function body, or expression. Generate multiple lines if needed.',
  '5. If <PREFIX> ends with a partial token, complete that token and continue with the full logical unit.',
  '6. If the cursor is after a comment describing intent, generate the complete code implementation that the comment describes.',
  '7. If the cursor is on an empty line inside a function/block, generate the next meaningful statement(s) to complete the block logic.',
  '8. If the cursor is after an opening brace, function signature, class declaration, or block start, generate the full body.',
  '9. On comment lines: if incomplete, finish the comment. If complete, generate the full code it describes.',
  '10. ALWAYS return a useful, meaningful suggestion. Generate as many lines as needed to complete the logical unit. Never return empty or trivially short responses.'
].join('\n');

export function buildFimPrompt(context: PromptContext): string {
  // Send full context from config — don't trim here, already trimmed by extension.ts
  const commentHint = context.isCommentLine
    ? '\nThe cursor is on a comment line. If the comment describes intent, generate the code that implements it on the next line.'
    : '';

  return `<LANGUAGE>${context.languageId}</LANGUAGE>
<CURRENT_LINE>${context.currentLinePrefix}█${context.currentLineSuffix}</CURRENT_LINE>
<PREFIX>
${context.prefix}
</PREFIX>
<SUFFIX>
${context.suffix}
</SUFFIX>${commentHint}
INSTRUCTION: Generate the missing code at the cursor. Complete the full logical unit the developer is writing — finish the statement, expression, block body, or function implementation. If after a comment, implement what the comment describes. You may generate multiple lines or an entire code block if that is the natural completion. If the cursor is right after a closing brace, bracket, semicolon, or end of a statement, the next suggestion must start on a new line. Return meaningful, useful code. Raw code only. No markdown.`;
}
