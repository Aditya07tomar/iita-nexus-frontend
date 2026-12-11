import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, MessageSquare, Send } from 'lucide-react';
import api from '../../services/api';

const labels = { lost_found: 'Lost & Found', marketplace: 'Marketplace' };
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function mergeMessages(items, incoming) {
    const byId = new Map(items.map(item => [item.id, item]));
    for (const item of incoming) {
        const previous = byId.get(item.id);
        byId.set(item.id, { ...item, read_at: item.read_at || previous?.read_at });
    }
    return [...byId.values()].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id);
}

export default function ChatInbox({ selection, onSelection, connected, subscribe, userId }) {
    const [threads, setThreads] = useState([]);
    const [hasMore, setHasMore] = useState(false);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const request = useRef(0);
    const pageSize = useRef(0);
    const invalidateRequests = useCallback(() => { ++request.current; }, []);

    const loadPage = useCallback(async (offset = 0) => {
        const current = ++request.current;
        try {
            const { data } = await api.get('/chat/threads', { params: offset ? { offset } : {} });
            if (current !== request.current) return;
            setThreads(old => offset ? [...new Map([...old, ...data.threads].map(thread => [thread.id, thread])).values()] : data.threads);
            pageSize.current = offset + data.threads.length;
            setHasMore(data.hasMore);
            setError('');
        } catch {
            if (current === request.current) setError('Could not load your conversations.');
        } finally {
            if (current === request.current) setLoading(false);
        }
    }, []);

    useEffect(() => {
        let refresh;
        const schedule = () => {
            clearTimeout(refresh);
            refresh = setTimeout(loadPage, 125);
        };
        schedule();
        const unsubscribe = subscribe(schedule);
        const fallback = setInterval(() => { if (!connected) schedule(); }, 12000);
        return () => {
            invalidateRequests();
            clearTimeout(refresh);
            clearInterval(fallback);
            unsubscribe();
        };
    }, [connected, invalidateRequests, loadPage, subscribe]);

    const current = threads.find(thread => thread.id === selection?.threadId);

    return (
        <div className="grid min-h-[32rem] gap-4 md:grid-cols-[minmax(14rem,1fr)_minmax(0,2fr)]">
            <section aria-label="Conversations" className={`rounded-2xl border border-white/10 bg-[#1a1919] p-4 ${selection ? 'hidden md:block' : ''}`}>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-lg font-bold text-white">Inbox</h2>
                    <span role="status" className={`text-xs font-medium ${connected ? 'text-[#c0fe71]' : 'text-[#adaaaa]'}`}>
                        {connected ? 'Live' : 'Connecting to live updates'}
                    </span>
                </div>
                {error && <p role="alert" className="mb-3 text-sm text-[#ff7351]">{error} <button className="underline" onClick={() => loadPage()}>Retry</button></p>}
                {loading && <p className="text-sm">Loading conversations…</p>}
                {!loading && !threads.length && !error && <p className="text-sm">Start a conversation from a Lost &amp; Found or Marketplace listing.</p>}
                <ul className="space-y-2">
                    {threads.map(thread => (
                        <li key={thread.id}>
                            <button type="button" aria-current={selection?.threadId === thread.id ? 'true' : undefined}
                                onClick={() => onSelection({ threadId: thread.id, title: thread.listing_title, type: thread.listing_type, person: thread.other_name })}
                                className={`w-full rounded-xl px-3 py-3 text-left hover:bg-[#262626] ${selection?.threadId === thread.id ? 'bg-[#fd9d27]/10' : ''}`}>
                                <span className="flex items-center gap-2 text-sm font-bold text-white">
                                    {Boolean(thread.unread) && <span className="h-2 w-2 shrink-0 rounded-full bg-[#fd9d27]" aria-label="Unread" />}
                                    <span className="truncate">{thread.other_name}</span>
                                </span>
                                <span className="block truncate text-xs">{thread.listing_title}</span>
                                <span className="mt-1 block truncate text-xs opacity-75">{thread.last_message}</span>
                            </button>
                        </li>
                    ))}
                </ul>
                {hasMore && <button type="button" className="mt-3 text-sm underline" onClick={() => loadPage(pageSize.current)}>More conversations</button>}
            </section>
            {selection ? (
                <Conversation key={selection.threadId ?? `${selection.type}-${selection.listingId}`}
                    selection={selection} title={current?.listing_title ?? selection.title}
                    person={current?.other_name ?? selection.person} type={current?.listing_type ?? selection.type}
                    connected={connected} subscribe={subscribe} userId={userId}
                    onBack={() => onSelection(null)} onChanged={loadPage}
                    onCreated={threadId => onSelection({ ...selection, threadId })} />
            ) : (
                <div className="hidden place-content-center justify-items-center gap-3 rounded-2xl border border-white/10 bg-[#1a1919] p-8 text-sm md:grid">
                    <MessageSquare size={28} aria-hidden="true" />
                    Select a conversation to read and reply.
                </div>
            )}
        </div>
    );
}

function Conversation({ selection, title, person, type, connected, subscribe, userId, onBack, onChanged, onCreated }) {
    const { threadId, listingId } = selection;
    const [messages, setMessages] = useState([]);
    const [body, setBody] = useState('');
    const [sending, setSending] = useState(false);
    const [historyLoading, setHistoryLoading] = useState(Boolean(threadId));
    const [older, setOlder] = useState(false);
    const [error, setError] = useState('');
    const [visible, setVisible] = useState(document.visibilityState === 'visible');
    const sendId = useRef(null);
    const timeline = useRef(null);
    const nearEnd = useRef(true);

    useEffect(() => {
        const onVisibility = () => setVisible(document.visibilityState === 'visible');
        document.addEventListener('visibilitychange', onVisibility);
        return () => document.removeEventListener('visibilitychange', onVisibility);
    }, []);

    useEffect(() => {
        if (!threadId) return;
        const controller = new AbortController();
        let latest = 0;
        let queued = null;

        async function loadRecent(reset) {
            const revision = ++latest;
            if (reset) queued = [];
            try {
                const { data } = await api.get(`/chat/threads/${threadId}/messages`, { signal: controller.signal });
                if (controller.signal.aborted || revision !== latest) return;
                const buffered = queued;
                queued = null;
                setMessages(current => buffered ? mergeMessages(data.messages, buffered) : mergeMessages(current, data.messages));
                if (buffered) setOlder(data.hasMore);
            } catch {
                if (!controller.signal.aborted && revision === latest) {
                    queued = null;
                    setError('Could not load messages. Reopen the conversation to retry.');
                }
            } finally {
                if (!controller.signal.aborted && revision === latest) setHistoryLoading(false);
            }
        }

        const unsubscribe = subscribe(event => {
            if (event.type === 'chat.ready') loadRecent(true);
            if (event.type === 'chat.message' && event.message.thread_id === threadId) {
                if (queued) queued.push(event.message);
                setMessages(current => mergeMessages(current, [event.message]));
            }
            if (event.type === 'chat.read' && event.threadId === threadId) {
                setMessages(current => current.map(message => event.ids.includes(message.id)
                    ? { ...message, read_at: message.read_at || true } : message));
            }
        });

        loadRecent(true);
        const interval = setInterval(() => { if (!connected) loadRecent(false); }, 10000);
        return () => {
            controller.abort();
            clearInterval(interval);
            unsubscribe();
        };
    }, [threadId, subscribe, connected]);

    useEffect(() => {
        if (nearEnd.current && timeline.current) timeline.current.scrollTop = timeline.current.scrollHeight;
    }, [messages]);

    useEffect(() => {
        if (!threadId || !visible) return;
        const ids = messages.filter(message => message.sender_id !== userId && !message.read_at).slice(0, 100).map(message => message.id);
        if (!ids.length) return;
        let cancelled = false;
        const timer = setTimeout(async () => {
            try {
                await api.put(`/chat/threads/${threadId}/read`, { ids });
                if (!cancelled) {
                    setMessages(current => current.map(message => ids.includes(message.id) ? { ...message, read_at: true } : message));
                    // A socket event refreshes the inbox when connected.
                    if (!connected) onChanged();
                }
            } catch {
                // A later open, poll, or reconnect can retry.
            }
        }, 100);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [messages, threadId, userId, visible, connected, onChanged]);

    async function showOlder() {
        try {
            const { data } = await api.get(`/chat/threads/${threadId}/messages`, { params: { before: messages[0].id } });
            nearEnd.current = false;
            setMessages(current => mergeMessages(current, data.messages));
            setOlder(data.hasMore);
        } catch {
            setError('Could not load older messages. Try again.');
        }
    }

    async function send(event) {
        event.preventDefault();
        const text = body.trim();
        if (!text || sending) return;
        sendId.current ??= crypto.randomUUID();
        setSending(true);
        setError('');
        try {
            const endpoint = threadId ? `/chat/threads/${threadId}/messages` : '/chat/inquiries';
            const { data } = await api.post(endpoint, { body: text, clientId: sendId.current, listingId, listingType: type });
            sendId.current = null;
            setBody('');
            nearEnd.current = true;
            setMessages(current => mergeMessages(current, [data]));
            if (!threadId) {
                onChanged();
                onCreated(data.thread_id);
            } else if (!connected) {
                onChanged();
            }
        } catch (err) {
            setError(err.response?.data?.message || 'Could not send. Try again to retry the same message.');
        } finally {
            setSending(false);
        }
    }

    return (
        <section aria-label="Private conversation" className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#1a1919]">
            <header className="flex items-center gap-3 border-b border-white/10 p-4">
                <button type="button" aria-label="Back to inbox" className="rounded-lg p-2 hover:bg-[#262626]" onClick={onBack}><ArrowLeft size={18} /></button>
                <div className="min-w-0">
                    <h2 className="truncate font-bold text-white">{person ?? 'Private conversation'}</h2>
                    <p className="truncate text-xs">{labels[type]} · {title}</p>
                </div>
            </header>
            <div ref={timeline} role="log" aria-label="Chat messages" className="custom-scrollbar flex h-[min(52vh,30rem)] flex-col gap-3 overflow-y-auto p-4"
                onScroll={event => {
                    const element = event.currentTarget;
                    nearEnd.current = element.scrollHeight - element.scrollTop - element.clientHeight < 64;
                }}>
                {older && <button onClick={showOlder} className="self-center text-xs underline">Load earlier messages</button>}
                {historyLoading && <p className="text-sm">Loading messages…</p>}
                {!threadId && <p className="text-sm">{selection.checking ? 'Checking for an existing conversation…' : 'Send a private message about this listing.'}</p>}
                {messages.map(message => (
                    <article key={message.id} className={`max-w-[85%] rounded-2xl px-3 py-2 ${message.sender_id === userId ? 'self-end bg-[#fd9d27]/15' : 'self-start bg-[#262626]'}`}>
                        <p className="whitespace-pre-wrap break-words text-sm text-white">{message.body}</p>
                        <time dateTime={message.created_at} className="mt-1 block text-[10px]">{dateFormat.format(new Date(message.created_at))}</time>
                    </article>
                ))}
            </div>
            <form onSubmit={send} className="border-t border-white/10 p-3">
                {error && <p role="alert" className="mb-2 text-sm text-[#ff7351]">{error}</p>}
                <div className="flex items-center gap-2">
                    <textarea aria-label="Message" placeholder="Write a message…" value={body} disabled={sending || selection.checking} maxLength={2000} rows={2}
                        onChange={event => { sendId.current = null; setBody(event.target.value); }}
                        onKeyDown={event => {
                            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                                event.preventDefault();
                                event.currentTarget.form.requestSubmit();
                            }
                        }}
                        className="cf-input min-w-0 flex-1 resize-none text-sm" />
                    <button type="submit" aria-label="Send message" className="btn-primary p-3 disabled:opacity-50" disabled={sending || selection.checking || !body.trim()}>
                        <Send size={18} />
                    </button>
                </div>
            </form>
        </section>
    );
}
