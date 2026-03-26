# LLM Autocompletion

VS Code extension for inline code completion using OpenAI and Anthropic chat APIs.

## Features

- Inline ghost-text code suggestions
- OpenAI-compatible `/v1/chat/completions` support
- Anthropic `/v1/messages` support
- Configurable model, API key, timeout, and token limits
- Output cleanup for Markdown fences and indentation

## Development

Install dependencies:

```bash
npm install
```

Build:

```bash
npm run build
```

Package as VSIX:

```bash
npm run package
```

Run in Extension Development Host:

1. Open this workspace in VS Code.
2. Press `F5` and choose `Run LLM Autocompletion Extension` if prompted.
3. In the new Extension Development Host window, run one of these commands:
	- click the `LLM: ...` item in the bottom-right status bar
	- `LLM Autocompletion: Open Settings GUI`
	- `LLM Autocompletion: Set OpenAI API Key`
	- `LLM Autocompletion: Select OpenAI Model`
	- `LLM Autocompletion: Set Anthropic API Key`
	- `LLM Autocompletion: Select Anthropic Model`
4. Configure model/provider settings.
5. Open a code file and start typing to test inline suggestions.

## Configuration

Open VS Code settings and search for `LLM Autocompletion`.

## Notes

API keys can be stored securely with the provided commands. Settings still support fallback plaintext keys for development only.

## Testing checklist

- Confirm the extension builds before launch.
- Set a provider and API key.
- Use the model selection command to fetch supported models from the provider.
- Use a supported code file such as `.ts`, `.js`, `.py`, or `.java`.
- Type at least a few characters on a non-empty line.
- Wait for ghost text and accept it with `Tab`.
- If no suggestion appears, check the `LLM Autocompletion` output channel.
