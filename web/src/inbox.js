export function normalizeInboxItems({ conversations = [], messages = [] } = {}) {
  const items = [
    ...conversations.map((conversation) => ({
      key: `chat:${conversation.id}`,
      kind: 'chat',
      id: conversation.id,
      channel: conversation.channel || 'chat',
      title: `Chat ${String(conversation.id).slice(0, 8)}`,
      preview: '',
      timestamp: conversation.created_at || null,
      status: conversation.status || '',
      source: conversation,
    })),
    ...messages.map((message) => ({
      key: `msg:${message.id}`,
      kind: 'message',
      id: message.id,
      channel: message.channel || 'message',
      title: message.contactRef || 'Unknown contact',
      preview: message.body || '',
      timestamp: message.receivedAt || null,
      status: message.deliveryStatus || message.direction || '',
      source: message,
    })),
  ];
  return items.sort((a, b) => (
    (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0)
  ));
}
