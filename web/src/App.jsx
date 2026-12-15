import { useEffect, useState } from 'react';
import {
  Button, Header, HeaderGlobalBar, HeaderMenuItem, HeaderName, HeaderNavigation,
  InlineNotification, Loading, Tag,
} from '@carbon/react';
import {
  getClaims, getToken, handleRedirect, signIn, signOut,
} from './auth.js';
import {
  AiConsolePage, ApprovalsPage, InboxPage, KnowledgePage, PostCallPage, QueuesPage,
  WallboardPage,
} from './pages.jsx';

const PAGES = [
  ['inbox', 'Inbox'],
  ['wallboard', 'Wallboard'],
  ['queues', 'Queues'],
  ['approvals', 'Approvals'],
  ['knowledge', 'Knowledge'],
  ['postcall', 'Post Call'],
  ['ai', 'AI Console'],
];

export default function App() {
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState(getToken());
  const [error, setError] = useState('');
  const [page, setPage] = useState('inbox');

  useEffect(() => {
    let cancelled = false;
    handleRedirect()
      .then((result) => {
        if (cancelled) return;
        setToken(result || getToken());
        setReady(true);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err.message);
        setReady(true);
      });
    return () => { cancelled = true; };
  }, []);

  if (!ready) {
    return (
      <div className="signin">
        <Loading description="Loading" withOverlay={false} />
      </div>
    );
  }

  if (!token) {
    return (
      <div className="signin">
        <h1>Omni-Foni CCaaS</h1>
        <p className="muted">Sign in with Keycloak to open the agent workspace.</p>
        <Button onClick={() => signIn().catch((err) => setError(err.message))}>
          Sign in with Keycloak
        </Button>
        {error ? (
          <InlineNotification
            kind="error"
            title="Sign-in failed"
            subtitle={error}
            lowContrast
            onCloseButtonClick={() => setError('')}
          />
        ) : null}
      </div>
    );
  }

  const claims = getClaims();
  const current = PAGES.find(([id]) => id === page);

  return (
    <>
      <Header aria-label="Omni-Foni CCaaS">
        <HeaderName href="/" prefix="Omni-Foni">CCaaS</HeaderName>
        <HeaderNavigation aria-label="Platform">
          {PAGES.map(([id, label]) => (
            <HeaderMenuItem
              key={id}
              href={`#${id}`}
              isCurrentPage={page === id}
              onClick={(event) => { event.preventDefault(); setPage(id); }}
            >
              {label}
            </HeaderMenuItem>
          ))}
        </HeaderNavigation>
        <HeaderGlobalBar>
          <span className="header-meta">
            {(claims?.tenant_id || 'tenant').slice(0, 8)}
            {' · '}
            {(claims?.roles || []).join(', ') || 'no roles'}
          </span>
          <button type="button" className="signout" onClick={signOut}>Sign out</button>
        </HeaderGlobalBar>
      </Header>
      <main className="page">
        <div className="page-head">
          <h1>{current?.[1] || 'Workspace'}</h1>
          <Tag type="gray">{claims?.tenant_id || 'tenant'}</Tag>
        </div>
        {page === 'inbox' ? <InboxPage /> : null}
        {page === 'wallboard' ? <WallboardPage /> : null}
        {page === 'queues' ? <QueuesPage /> : null}
        {page === 'approvals' ? <ApprovalsPage /> : null}
        {page === 'knowledge' ? <KnowledgePage /> : null}
        {page === 'postcall' ? <PostCallPage /> : null}
        {page === 'ai' ? <AiConsolePage /> : null}
      </main>
    </>
  );
}
