/**
 * ============================================================
 * Chat Module: Socket.IO & Notification Hook
 * ============================================================
 * Single socket connection per user session.
 * Manages presence, typing events, audio chime, and desktop alerts.
 */
import { useEffect, useRef, useState, useCallback } from 'react';
import { io, Socket } from 'socket.io-client';
import type { ChatMessage, Conversation } from './chatTypes';
import { getSocketToken } from './chatApi';

// Web Audio API Synthesized Chime (zero external asset dependency)
export function playChatChime() {
    try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = 'sine';
        // Two-tone pleasant ping
        osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
        osc.frequency.setValueAtTime(880, ctx.currentTime + 0.08); // A5

        gain.gain.setValueAtTime(0.12, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.32);

        osc.connect(gain);
        gain.connect(ctx.destination);

        osc.start();
        osc.stop(ctx.currentTime + 0.32);
    } catch { }
}

export async function requestNotificationPermission(): Promise<NotificationPermission | null> {
    if (!('Notification' in window)) return null;
    if (Notification.permission === 'default') {
        try {
            return await Notification.requestPermission();
        } catch {
            return Notification.permission;
        }
    }
    return Notification.permission;
}

export function showDesktopNotification(
    title: string,
    body: string,
    tag?: string,
    onClick?: () => void
) {
    if ('Notification' in window && Notification.permission === 'granted') {
        try {
            const notif = new Notification(title, {
                body,
                tag,
                silent: false,
            });
            notif.onclick = () => {
                window.focus();
                notif.close();
                onClick?.();
            };
        } catch { }
    }
}

let globalSocket: Socket | null = null;
let activeSocketPath: string | null = null;

function resolveInitialSocketPath(): string {
    if (import.meta.env.VITE_SOCKET_PATH) {
        return import.meta.env.VITE_SOCKET_PATH;
    }
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/steel')) {
        return '/steel/socket.io';
    }
    return '/socket.io';
}

export function useChatSocket(
    userId: string | undefined,
    currentConversationId: string | null,
    isPanelOpen: boolean,
    isMuted: boolean,
    onNewMessage?: (message: ChatMessage) => void,
    onConversationUpdated?: (update: { conversationId: string; lastMessage: ChatMessage; unreadCount: number }) => void,
    onConversationCreated?: (conv: Conversation) => void,
    onMessagesRead?: (data: { conversationId: string; readerId: string }) => void,
    onMessageDeleted?: (data: { conversationId: string; messageId: string }) => void,
    onGroupDeleted?: (data: { conversationId: string; isDeletedGroup: boolean; deletedGroupAt?: string; lastMessagePreview?: string }) => void,
    onParticipantsUpdated?: (conv: Conversation) => void,
    onIncomingPopup?: (message: ChatMessage) => void
) {
    const [isConnected, setIsConnected] = useState(false);
    const [onlineUsers, setOnlineUsers] = useState<Set<string>>(new Set());
    const [typingUsers, setTypingUsers] = useState<{ [conversationId: string]: { [userId: string]: string } }>({});
    const typingTimeoutsRef = useRef<{ [key: string]: number }>({});

    const currentConvRef = useRef(currentConversationId);
    currentConvRef.current = currentConversationId;

    const isPanelOpenRef = useRef(isPanelOpen);
    isPanelOpenRef.current = isPanelOpen;

    const isMutedRef = useRef(isMuted);
    isMutedRef.current = isMuted;

    // Keep latest callbacks in refs to avoid stale closures on long-lived socket listeners
    const onNewMessageRef = useRef(onNewMessage);
    onNewMessageRef.current = onNewMessage;

    const onConversationUpdatedRef = useRef(onConversationUpdated);
    onConversationUpdatedRef.current = onConversationUpdated;

    const onConversationCreatedRef = useRef(onConversationCreated);
    onConversationCreatedRef.current = onConversationCreated;

    const onMessagesReadRef = useRef(onMessagesRead);
    onMessagesReadRef.current = onMessagesRead;

    const onMessageDeletedRef = useRef(onMessageDeleted);
    onMessageDeletedRef.current = onMessageDeleted;

    const onGroupDeletedRef = useRef(onGroupDeleted);
    onGroupDeletedRef.current = onGroupDeleted;

    const onParticipantsUpdatedRef = useRef(onParticipantsUpdated);
    onParticipantsUpdatedRef.current = onParticipantsUpdated;

    const onIncomingPopupRef = useRef(onIncomingPopup);
    onIncomingPopupRef.current = onIncomingPopup;

    const notifiedMsgIdsRef = useRef<Set<string>>(new Set());

    useEffect(() => {
        if (!userId) {
            if (globalSocket) {
                globalSocket.disconnect();
                globalSocket = null;
                activeSocketPath = null;
            }
            setIsConnected(false);
            return;
        }

        let isMounted = true;
        let hasTriedFallbackPath = false;

        const refreshOnlineUsers = () => {
            if (!globalSocket?.connected) return;
            globalSocket.emit('get_online_users', (onlineIds: string[]) => {
                if (isMounted && Array.isArray(onlineIds)) {
                    setOnlineUsers(new Set(onlineIds));
                }
            });
        };

        function handlePresence({ userId: targetUserId, status }: { userId: string; status: 'online' | 'offline' }) {
            setOnlineUsers(prev => {
                const next = new Set(prev);
                if (status === 'online') {
                    next.add(targetUserId);
                } else {
                    next.delete(targetUserId);
                }
                return next;
            });
        }

        function clearTypingUser(conversationId: string, targetUserId: string) {
            const key = `${conversationId}:${targetUserId}`;
            if (typingTimeoutsRef.current[key]) {
                window.clearTimeout(typingTimeoutsRef.current[key]);
                delete typingTimeoutsRef.current[key];
            }
            setTypingUsers(prev => {
                const convTyping = prev[conversationId];
                if (!convTyping || !(targetUserId in convTyping)) return prev;
                const nextConv = { ...convTyping };
                delete nextConv[targetUserId];
                return { ...prev, [conversationId]: nextConv };
            });
        }

        function handleTyping({ conversationId, userId: typingUserId, username }: { conversationId: string; userId: string; username: string }) {
            if (!conversationId || !typingUserId || typingUserId === userId) return;
            setTypingUsers(prev => ({
                ...prev,
                [conversationId]: {
                    ...(prev[conversationId] || {}),
                    [typingUserId]: username,
                },
            }));

            // Auto-expire typing indicator after 4s in case stop_typing is missed
            const key = `${conversationId}:${typingUserId}`;
            if (typingTimeoutsRef.current[key]) {
                window.clearTimeout(typingTimeoutsRef.current[key]);
            }
            typingTimeoutsRef.current[key] = window.setTimeout(() => {
                clearTypingUser(conversationId, typingUserId);
            }, 4000);
        }

        function handleStopTyping({ conversationId, userId: stoppedUserId }: { conversationId: string; userId: string }) {
            if (!conversationId || !stoppedUserId) return;
            clearTypingUser(conversationId, stoppedUserId);
        }

        function notifyIncomingMessage(message: ChatMessage) {
            if (!message || String(message.senderId) === String(userId)) return;

            const msgId = message._id ? String(message._id) : '';
            if (msgId) {
                if (notifiedMsgIdsRef.current.has(msgId)) return;
                notifiedMsgIdsRef.current.add(msgId);
                if (notifiedMsgIdsRef.current.size > 100) {
                    const first = notifiedMsgIdsRef.current.values().next().value;
                    if (first) notifiedMsgIdsRef.current.delete(first);
                }
            }

            if (!isMutedRef.current) {
                playChatChime();
            }

            const isCurrentConv = currentConvRef.current === message.conversationId;
            if (!isPanelOpenRef.current || !isCurrentConv || document.hidden) {
                showDesktopNotification(
                    `Message from ${message.senderName}`,
                    message.content || 'Sent an attachment',
                    msgId || undefined,
                    () => onIncomingPopupRef.current?.(message)
                );
                if (!isPanelOpenRef.current || !isCurrentConv) {
                    onIncomingPopupRef.current?.(message);
                }
            }
        }

        function handleNewMessage(message: ChatMessage) {
            if (message.conversationId && message.senderId) {
                clearTypingUser(message.conversationId, message.senderId);
            }

            notifyIncomingMessage(message);
            onNewMessageRef.current?.(message);
        }

        function handleConvUpdate(update: { conversationId: string; lastMessage: ChatMessage; unreadCount: number }) {
            if (update?.lastMessage) {
                notifyIncomingMessage(update.lastMessage);
            }
            onConversationUpdatedRef.current?.(update);
        }

        function handleConvCreated(conv: Conversation) {
            onConversationCreatedRef.current?.(conv);
        }

        function handleRead(data: { conversationId: string; readerId: string }) {
            onMessagesReadRef.current?.(data);
        }

        function handleMessageDeleted(data: { conversationId: string; messageId: string }) {
            onMessageDeletedRef.current?.(data);
        }

        function handleGroupDeletedEvent(data: { conversationId: string; isDeletedGroup: boolean; deletedGroupAt?: string; lastMessagePreview?: string }) {
            onGroupDeletedRef.current?.(data);
        }

        function handleParticipantsUpdatedEvent(conv: Conversation) {
            onParticipantsUpdatedRef.current?.(conv);
        }

        function handleConnect() {
            setIsConnected(true);
            refreshOnlineUsers();
            if (currentConvRef.current) {
                globalSocket?.emit('join_conversation', { conversationId: currentConvRef.current });
            }
        }

        function handleDisconnect() {
            setIsConnected(false);
        }

        function attachListeners(socket: Socket) {
            socket.on('connect', handleConnect);
            socket.on('disconnect', handleDisconnect);
            socket.on('connect_error', handleConnectError);
            socket.on('user_presence', handlePresence);
            socket.on('user_typing', handleTyping);
            socket.on('user_stopped_typing', handleStopTyping);
            socket.on('new_message', handleNewMessage);
            socket.on('conversation_updated', handleConvUpdate);
            socket.on('conversation_created', handleConvCreated);
            socket.on('messages_read', handleRead);
            socket.on('message_deleted', handleMessageDeleted);
            socket.on('conversation_group_deleted', handleGroupDeletedEvent);
            socket.on('conversation_participants_updated', handleParticipantsUpdatedEvent);
        }

        function detachListeners(socket: Socket) {
            socket.off('connect', handleConnect);
            socket.off('disconnect', handleDisconnect);
            socket.off('connect_error', handleConnectError);
            socket.off('user_presence', handlePresence);
            socket.off('user_typing', handleTyping);
            socket.off('user_stopped_typing', handleStopTyping);
            socket.off('new_message', handleNewMessage);
            socket.off('conversation_updated', handleConvUpdate);
            socket.off('conversation_created', handleConvCreated);
            socket.off('messages_read', handleRead);
            socket.off('message_deleted', handleMessageDeleted);
            socket.off('conversation_group_deleted', handleGroupDeletedEvent);
            socket.off('conversation_participants_updated', handleParticipantsUpdatedEvent);
        }

        async function handleConnectError(err: Error) {
            console.warn('[ChatSocket] Connect error:', err.message);
            setIsConnected(false);
            if (err.message && err.message.toLowerCase().includes('authentication')) {
                const freshToken = await getSocketToken();
                if (freshToken && globalSocket) {
                    globalSocket.auth = { token: freshToken };
                    globalSocket.connect();
                }
                return;
            }

            // If running under /steel/ and /socket.io fails (e.g. Nginx proxies /steel/socket.io),
            // automatically fall back to /steel/socket.io once.
            if (
                !hasTriedFallbackPath &&
                !import.meta.env.VITE_SOCKET_PATH &&
                window.location.pathname.startsWith('/steel')
            ) {
                hasTriedFallbackPath = true;
                const nextPath = activeSocketPath === '/steel/socket.io' ? '/socket.io' : '/steel/socket.io';
                const socketUrl = import.meta.env.VITE_SOCKET_URL || window.location.origin;
                const token = localStorage.getItem('token') || (await getSocketToken());
                if (!isMounted) return;
                if (globalSocket) {
                    detachListeners(globalSocket);
                    globalSocket.disconnect();
                }
                activeSocketPath = nextPath;
                globalSocket = io(socketUrl, {
                    path: nextPath,
                    transports: ['polling', 'websocket'],
                    auth: { token },
                    withCredentials: true,
                    reconnection: true,
                    reconnectionAttempts: 25,
                    reconnectionDelay: 1000,
                });
                attachListeners(globalSocket);
            }
        }

        async function init() {
            let token = localStorage.getItem('token') || '';
            if (!token) {
                token = await getSocketToken();
            }

            if (!isMounted) return;

            const socketUrl = import.meta.env.VITE_SOCKET_URL || window.location.origin;
            const socketPath = activeSocketPath || resolveInitialSocketPath();

            if (!globalSocket) {
                activeSocketPath = socketPath;
                globalSocket = io(socketUrl, {
                    path: socketPath,
                    transports: ['polling', 'websocket'],
                    auth: { token },
                    withCredentials: true,
                    reconnection: true,
                    reconnectionAttempts: 25,
                    reconnectionDelay: 1000,
                });
            } else if (token) {
                globalSocket.auth = { token };
                if (!globalSocket.connected) {
                    globalSocket.connect();
                }
            }

            const socket = globalSocket;
            attachListeners(socket);

            if (socket.connected) {
                handleConnect();
            }
        }

        init();

        const presenceInterval = window.setInterval(refreshOnlineUsers, 30000);
        const handleVisibility = () => {
            if (document.visibilityState === 'visible') {
                if (globalSocket && !globalSocket.connected) {
                    globalSocket.connect();
                }
                refreshOnlineUsers();
            }
        };
        document.addEventListener('visibilitychange', handleVisibility);
        window.addEventListener('focus', handleVisibility);

        return () => {
            isMounted = false;
            window.clearInterval(presenceInterval);
            document.removeEventListener('visibilitychange', handleVisibility);
            window.removeEventListener('focus', handleVisibility);
            if (globalSocket) {
                detachListeners(globalSocket);
            }
        };
    }, [userId]);

    // Room join/leave for active conversation (re-runs when socket connects)
    useEffect(() => {
        if (!globalSocket?.connected || !currentConversationId) return;

        globalSocket.emit('join_conversation', { conversationId: currentConversationId });

        return () => {
            globalSocket?.emit('leave_conversation', { conversationId: currentConversationId });
        };
    }, [currentConversationId, isConnected]);

    const emitTyping = useCallback((conversationId: string) => {
        if (globalSocket?.connected) {
            globalSocket.emit('typing', { conversationId });
        }
    }, []);

    const emitStopTyping = useCallback((conversationId: string) => {
        if (globalSocket?.connected) {
            globalSocket.emit('stop_typing', { conversationId });
        }
    }, []);

    return {
        isConnected,
        onlineUsers,
        typingUsers: currentConversationId ? Object.values(typingUsers[currentConversationId] || {}) : [],
        emitTyping,
        emitStopTyping,
    };
}
