import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../services/api';

export default function useListingChat(enabled) {
    const listeners = useRef(new Set());
    const [connected, setConnected] = useState(false);
    const [unread, setUnread] = useState(0);
    const subscribe = useCallback((listener) => {
        listeners.current.add(listener);
        return () => listeners.current.delete(listener);
    }, []);

    useEffect(() => {
        if (!enabled) return;

        let socket;
        let retry;
        let refreshTimer;
        let stopped = false;
        let delay = 750;
        let requestNumber = 0;
        const controller = new AbortController();
        const token = localStorage.getItem('token');

        function onSessionChange(event) {
            if (event.storageArea !== localStorage || (event.key !== 'token' && event.key !== null)) return;
            if (localStorage.getItem('token') === token) return;
            stopped = true;
            if (socket && socket.readyState !== WebSocket.CLOSED) socket.close();
            window.location.reload();
        }

        function refreshBadge() {
            clearTimeout(refreshTimer);
            refreshTimer = setTimeout(async () => {
                const currentRequest = ++requestNumber;
                try {
                    const { data } = await api.get('/chat/unread', { signal: controller.signal });
                    if (!stopped && requestNumber === currentRequest) setUnread(data.count);
                } catch {
                    // A later socket event or reconnect refreshes the badge.
                }
            }, 125);
        }

        function connect() {
            if (stopped || !token) return;
            const url = new URL(api.defaults.baseURL, window.location.origin);
            url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
            url.pathname = url.pathname.replace(/\/api\/?$/, '/ws/chat');
            url.search = '';
            url.hash = '';
            socket = new WebSocket(url);
            socket.onopen = () => socket.send(JSON.stringify({ type: 'auth', token }));
            socket.onmessage = ({ data }) => {
                let event;
                try { event = JSON.parse(data); } catch { return; }
                if (event.type === 'chat.ready') {
                    setConnected(true);
                    delay = 750;
                }
                refreshBadge();
                for (const listener of listeners.current) listener(event);
            };
            socket.onclose = ({ code }) => {
                if (stopped) return;
                setConnected(false);
                if (code === 4001) {
                    refreshBadge();
                    return;
                }
                retry = setTimeout(connect, delay + Math.random() * 250);
                delay = Math.min(delay * 2, 20000);
            };
        }

        refreshBadge();
        connect();
        window.addEventListener('storage', onSessionChange);
        const fallback = setInterval(() => {
            if (document.visibilityState === 'visible' && socket?.readyState !== WebSocket.OPEN) refreshBadge();
        }, 20000);
        return () => {
            stopped = true;
            window.removeEventListener('storage', onSessionChange);
            controller.abort();
            clearInterval(fallback);
            clearTimeout(retry);
            clearTimeout(refreshTimer);
            if (socket && socket.readyState !== WebSocket.CLOSED) socket.close();
        };
    }, [enabled]);

    return { connected, subscribe, unread };
}
