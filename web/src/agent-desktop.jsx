import { useEffect, useState } from 'react';
import {
  Button, InlineNotification, Loading, Tag, TextArea, TextInput, Tile,
} from '@carbon/react';
import { api } from './api.js';
import { normalizeInboxItems } from './inbox.js';

function Empty({ title, description }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {description ? <p className="muted">{description}</p> : null}
    </div>
  );
}

export default function AgentDesktopPage() {
  const [items, setItems] = useState([]);
  const [selected, setSelected] = useState(null);
  const [thread, setThread] = useState([]);
  const [contact, setContact] = useState(null);
  const [calls, setCalls] = useState([]);
  const [query, setQuery] = useState('');
  const [reply, setReply] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);

  async function load() {
    setLoading(true);
    setError('');
    const [conversations, messages, activeCalls] = await Promise.allSettled([
      api('/api/agent/conversations'),
      api('/platform/api/messages'),
      api('/platform/api/calls/active'),
    ]);
    setItems(normalizeInboxItems({
      conversations: conversations.status === 'fulfilled'
        ? conversations.value.conversations : [],
      messages: messages.status === 'fulfilled' ? messages.value.messages : [],
    }));
    setCalls(activeCalls.status === 'fulfilled' ? activeCalls.value.calls || [] : []);
    const failure = [conversations, messages].find((result) => result.status === 'rejected');
    if (failure) setError(failure.reason.message);
    setLoading(false);
  }

  async function open(item) {
    setSelected(item);
    setThread([]);
    setContact(null);
    setError('');
    try {
      if (item.kind === 'chat') {
        const result = await api(`/api/agent/conversations/${item.id}/messages`);
        setThread((result.messages || []).map((message) => ({
          id: message.id,
          sender: message.sender,
          body: message.body,
          createdAt: message.created_at,
        })));
        return;
      }
      setThread([{
        id: item.id,
        sender: item.source.direction === 'outbound' ? 'agent' : 'customer',
        body: item.source.body,
        createdAt: item.source.receivedAt,
      }]);
      const reference = item.source.contactRef || '';
      if (reference) {
        const params = reference.includes('@')
          ? `email=${encodeURIComponent(reference)}`
          : `phone=${encodeURIComponent(reference)}`;
        try {
          const result = await api(`/platform/api/contacts/lookup?${params}`);
          setContact(result.contact || null);
        } catch (err) {
          if (err.status !== 404) setError(err.message);
        }
      }
    } catch (err) {
      setError(err.message);
    }
  }

  async function send() {
    if (!selected || !reply.trim()) return;
    setSending(true);
    setError('');
    try {
      if (selected.kind === 'chat') {
        await api(`/api/agent/conversations/${selected.id}/messages`, {
          method: 'POST', body: { body: reply.trim() },
        });
      } else {
        await api(`/platform/api/messages/${selected.id}/reply`, {
          method: 'POST', body: { text: reply.trim() },
        });
      }
      setReply('');
      await Promise.all([load(), open(selected)]);
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  }

  async function control(call, action) {
    try {
      await api(`/platform/api/calls/${call.uuid}/control`, {
        method: 'POST', body: { action },
      });
      const result = await api('/platform/api/calls/active');
      setCalls(result.calls || []);
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => { load(); }, []);

  const needle = query.trim().toLowerCase();
  const filtered = items.filter((item) => (
    !needle
    || item.title.toLowerCase().includes(needle)
    || item.channel.toLowerCase().includes(needle)
    || item.preview.toLowerCase().includes(needle)
  ));

  return (
    <div className="inbox">
      <aside className="panel inbox-list">
        <div className="row">
          <h2>Agent desktop</h2>
          <Button size="sm" kind="tertiary" onClick={load}>Refresh</Button>
        </div>
        <TextInput
          id="desktop-search"
          labelText="Search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {error ? (
          <InlineNotification
            kind="error"
            title="Request failed"
            subtitle={error}
            lowContrast
            onCloseButtonClick={() => setError('')}
          />
        ) : null}
        {loading ? <Loading small description="Loading" withOverlay={false} /> : null}
        <div className="inbox-scroll">
          {filtered.map((item) => (
            <button
              type="button"
              key={item.key}
              className={`conversation ${selected?.key === item.key ? 'active' : ''}`}
              onClick={() => open(item)}
            >
              <div className="row">
                <Tag type={item.kind === 'chat' ? 'blue' : 'green'}>{item.channel}</Tag>
                <strong>{item.title}</strong>
              </div>
              <span className="muted">{item.preview || item.status}</span>
            </button>
          ))}
          {filtered.length === 0 && !loading ? <p className="muted">No conversations.</p> : null}
        </div>
      </aside>

      <section className="panel inbox-thread">
        {selected ? (
          <>
            <div className="row thread-head">
              <h2>{selected.title}</h2>
              <Tag type="gray">{selected.kind}</Tag>
              <Tag type="blue">{selected.channel}</Tag>
            </div>
            <div className="messages">
              {thread.map((message) => (
                <div
                  key={message.id}
                  className={`bubble ${message.sender === 'agent' ? 'outbound' : 'inbound'}`}
                >
                  <span className="bubble-meta">
                    {message.sender}
                    {message.createdAt
                      ? ` · ${new Date(message.createdAt).toLocaleTimeString()}` : ''}
                  </span>
                  <span>{message.body}</span>
                </div>
              ))}
              {thread.length === 0 ? <p className="muted">No messages.</p> : null}
            </div>
            <div className="composer">
              <TextArea
                id="desktop-reply"
                labelText="Reply"
                rows={2}
                value={reply}
                onChange={(event) => setReply(event.target.value)}
              />
              <Button size="sm" onClick={send} disabled={sending || !reply.trim()}>
                {sending ? 'Sending' : 'Send'}
              </Button>
            </div>
          </>
        ) : (
          <Empty
            title="Select a conversation"
            description="Chat and omnichannel messages appear in one list."
          />
        )}
      </section>

      <aside className="panel inbox-context">
        <h2>Context</h2>
        {contact ? (
          <Tile className="approval">
            <div className="row">
              <Tag type="teal">CRM</Tag>
              <strong>{contact.display_name || 'Contact'}</strong>
            </div>
            {contact.email ? <span>{contact.email}</span> : null}
            {contact.phone ? <span>{contact.phone}</span> : null}
          </Tile>
        ) : null}
        {selected ? (
          <dl className="context-list">
            <dt>Kind</dt><dd>{selected.kind}</dd>
            <dt>Channel</dt><dd>{selected.channel}</dd>
            <dt>Status</dt><dd>{selected.status || '-'}</dd>
            <dt>ID</dt><dd>{selected.id}</dd>
          </dl>
        ) : null}
        <h3>Active calls</h3>
        {calls.map((call) => (
          <Tile key={call.uuid} className="queue">
            <div className="row">
              <Tag type="blue">{call.direction}</Tag>
              <strong>{call.uuid.slice(0, 8)}</strong>
            </div>
            <span className="muted">{call.callstate} · {call.destination || ''}</span>
            <div className="row">
              <Button size="sm" kind="tertiary" onClick={() => control(call, 'hold')}>Hold</Button>
              <Button size="sm" kind="danger" onClick={() => control(call, 'hangup')}>Hang up</Button>
            </div>
          </Tile>
        ))}
        {calls.length === 0 ? <p className="muted">No active calls.</p> : null}
      </aside>
    </div>
  );
}
