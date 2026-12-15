function takeChunk(buffer, minChars, maxChars) {
  if (buffer.length < minChars) return null;
  const boundary = buffer.search(/[.!?。！？](?:\s|$)/);
  if (boundary >= minChars - 1) return buffer.slice(0, boundary + 1);
  if (buffer.length >= maxChars) {
    const space = buffer.lastIndexOf(' ', maxChars);
    const cut = space > minChars ? space : maxChars;
    return buffer.slice(0, cut);
  }
  return null;
}

export function createSentenceChunker({ minChars = 20, maxChars = 200 } = {}) {
  let buffer = '';
  return {
    push(token) {
      buffer += token;
      const out = [];
      for (;;) {
        const chunk = takeChunk(buffer, minChars, maxChars);
        if (!chunk) break;
        out.push(chunk.trim());
        buffer = buffer.slice(chunk.length);
      }
      return out.filter(Boolean);
    },
    flush() {
      const text = buffer.trim();
      buffer = '';
      return text ? [text] : [];
    },
  };
}
