// Copyright (c) 2026 Roshni. All rights reserved.
import process from 'node:process';

type FetchResponse = {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
};

declare const fetch: (
  input: string | URL,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  },
) => Promise<FetchResponse>;

type OllamaMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string;
};

type OllamaChatRequest = {
  model: string;
  messages: OllamaMessage[];
  stream: boolean;
  options?: {
    temperature?: number;
    num_predict?: number;
  };
};

type OllamaChatResponse = {
  message?: {
    content?: string;
  };
  error?: string;
};

export type GenerateWithOllamaInput = {
  prompt: string;
  systemPrompt?: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
};

const defaultOllamaHost = process.env.OLLAMA_HOST ?? 'http://127.0.0.1:11434';

// Llama is a safer default here for NL2SQL-style reasoning and instruction following.
const defaultOllamaModel = process.env.OLLAMA_MODEL ?? 'llama3.2:latest';

const buildMessages = ({
  prompt,
  systemPrompt,
}: {
  prompt: string;
  systemPrompt: string | undefined;
}): OllamaMessage[] => {
  const messages: OllamaMessage[] = [];

  if (systemPrompt) {
    messages.push({
      role: 'system',
      content: systemPrompt,
    });
  }

  messages.push({
    role: 'user',
    content: prompt,
  });

  return messages;
};

export const generateWithOllama = async ({
  prompt,
  systemPrompt,
  model = defaultOllamaModel,
  temperature = 0.1,
  maxTokens = 512,
}: GenerateWithOllamaInput): Promise<string> => {
  const requestBody: OllamaChatRequest = {
    model,
    messages: buildMessages({ prompt, systemPrompt }),
    stream: false,
    options: {
      temperature,
      num_predict: maxTokens,
    },
  };

  const response = await fetch(`${defaultOllamaHost}/api/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(
      `Ollama request failed with status ${response.status}: ${errorBody}`,
    );
  }

  const data = (await response.json()) as OllamaChatResponse;
  const content = data.message?.content?.trim();

  if (!content) {
    throw new Error(data.error ?? 'Ollama returned an empty response.');
  }

  return content;
};

export const ollamaConfig = {
  host: defaultOllamaHost,
  model: defaultOllamaModel,
};
