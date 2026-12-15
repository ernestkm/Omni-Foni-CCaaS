async function* ndjson(body) {
  let buffer = '';
  for await (const chunk of body) {
    buffer += Buffer.from(chunk).toString('utf8');
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (line) yield line;
    }
  }
  if (buffer.trim()) yield buffer.trim();
}

function combinedSignal(signal, timeoutMs) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export class OllamaClient {
  constructor({
    baseUrl = 'http://127.0.0.1:11434', model = 'qwen2.5:7b-instruct',
    embedModel = 'nomic-embed-text', timeoutMs = 30_000, fetchImpl = globalThis.fetch,
  }) {
    this.baseUrl = String(baseUrl).replace(/\/$/, '');
    this.model = model;
    this.embedModel = embedModel;
    this.timeoutMs = timeoutMs;
    this.fetchImpl = fetchImpl;
  }

  async *streamChat({ system, messages, maxTokens = 160, signal }) {
    const payload = {
      model: this.model,
      stream: true,
      messages: [
        ...(system ? [{ role: 'system', content: system }] : []),
        ...messages,
      ],
      options: { num_predict: maxTokens, temperature: 0.2 },
    };
    const res = await this.fetchImpl(`${this.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: combinedSignal(signal, this.timeoutMs),
    });
    if (!res.ok) throw new Error(`ollama chat failed: ${res.status}`);
    for await (const line of ndjson(res.body)) {
      let data;
      try { data = JSON.parse(line); } catch { continue; }
      if (data.error) throw new Error(`ollama error: ${data.error}`);
      if (data.message?.content) yield data.message.content;
      if (data.done) break;
    }
  }

  async embed(input) {
    const res = await this.fetchImpl(`${this.baseUrl}/api/embed`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: this.embedModel, input }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`ollama embed failed: ${res.status}`);
    const data = await res.json();
    const vector = data.embeddings?.[0];
    if (!Array.isArray(vector) || vector.length === 0) throw new Error('ollama returned no embedding');
    return vector;
  }
}
