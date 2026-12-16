/**
 * ============================================================
 * Chat Module: Chat Widget Panel Component
 * ============================================================
 * Zoho Cliq–style floating panel container with header, views,
 * real-time socket events, sound alerts, and unread counts.
 */
import React, { useState, useEffect, useCallback, useRef } from 'react';
import type { Conversation, ChatMessage } from './chatTypes';
import { fetchConversations, deleteConversation } from './chatApi';
import { useChatSocket, requestNotificationPermission, playChatChime, showDesktopNotification } from './useChatSocket';
import { ConversationList } from './ConversationList';
import { ConversationView } from './ConversationView';
import { NewChatModal } from './NewChatModal';
import { ChatDeleteModal } from './ChatDeleteModal';

interface ChatWidgetPanelProps {
    currentUserId: string;
    currentUserRole?: string;
    isOpen: boolean;
    onClose: () => void;
    onMinimize: () => void;
    onUnreadCountChange: (count: number) => void;
    onIncomingPopup?: (message: ChatMessage) => void;
    requestedConversationId?: string | null;
    onHandledRequestedConversation?: () => void;
}

export const ChatWidgetPanel: React.FC<ChatWidgetPanelProps> = ({
    currentUserId,
    currentUserRole,
    isOpen,
    onClose,
    onMinimize,
    onUnreadCountChange,
    onIncomingPopup,
    requestedConversationId,
    onHandledRequestedConversation,
}) => {
    const [view, setView] = useState<'list' | 'view' | 'new'>('list');
    const [conversations, setConversations] = useState<Conversation[]>([]);
    const [activeConversation, setActiveConversation] = useState<Conversation | null>(null);
    const [deleteTargetConv, setDeleteTargetConv] = useState<Conversation | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [deletedMessageEvent, setDeletedMessageEvent] = useState<{ conversationId: string; messageId: string } | null>(null);
    const [notifPermission, setNotifPermission] = useState<NotificationPermission>(() =>
        typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'granted'
    );
    const [notifBannerDismissed, setNotifBannerDismissed] = useState(false);
    const [isMuted, setIsMuted] = useState(() => {
        try {
            return localStorage.getItem('cw_is_muted') === 'true';
        } catch {
            return false;
        }
    });

    const toggleMute = () => {
        setIsMuted(prev => {
            const next = !prev;
            try {
                localStorage.setItem('cw_is_muted', String(next));
            } catch { }
            return next;
        });
    };

    // Calculate total unread count
    const calculateTotalUnread = useCallback((convs: Conversation[]) => {
        const total = convs.reduce((sum, c) => sum + (c.unreadCount || 0), 0);
        onUnreadCountChange(total);
    }, [onUnreadCountChange]);

    const seenPollMsgIdsRef = useRef<Set<string>>(new Set());
    const hasLoadedOnceRef = useRef(false);

    // Refresh conversation list from backend
    const loadConversations = useCallback(async () => {
        try {
            const list = await fetchConversations();

            if (!hasLoadedOnceRef.current) {
                hasLoadedOnceRef.current = true;
                list.forEach(c => {
                    if (c.lastMessage?._id) seenPollMsgIdsRef.current.add(String(c.lastMessage._id));
                });
            } else {
                list.forEach(c => {
                    const lm = c.lastMessage;
                    if (!lm?._id) return;
                    const msgId = String(lm._id);
                    if (seenPollMsgIdsRef.current.has(msgId)) return;
                    seenPollMsgIdsRef.current.add(msgId);

                    if ((c.unreadCount || 0) > 0 && String(lm.senderId) !== String(currentUserId)) {
                        if (!isMuted) playChatChime();
                        showDesktopNotification(
                            `Message from ${lm.senderName}`,
                            lm.content || 'Sent an attachment',
                            msgId,
                            () => onIncomingPopup?.(lm)
                        );
                        onIncomingPopup?.(lm);
                    }
                });
            }

            setConversations(list);
            calculateTotalUnread(list);
        } catch (err) {
            console.error('Failed to load conversations:', err);
        }
    }, [calculateTotalUnread, currentUserId, isMuted, onIncomingPopup]);

    useEffect(() => {
        loadConversations();
    }, [loadConversations]);

    useEffect(() => {
        if (isOpen) {
            loadConversations();
            if (typeof window !== 'undefined' && 'Notification' in window) {
                setNotifPermission(Notification.permission);
            }
        }
    }, [isOpen, loadConversations]);

    const handleEnableNotifications = async () => {
        const result = await requestNotificationPermission();
        if (result) {
            setNotifPermission(result);
        }
    };

    // Socket Event Callbacks
    const handleNewMessage = useCallback((message: ChatMessage) => {
        if (message._id) seenPollMsgIdsRef.current.add(String(message._id));
        setConversations(prev => {
            const index = prev.findIndex(c => c._id === message.conversationId);
            if (index === -1) {
                // Not in current list, reload from API
                loadConversations();
                return prev;
            }

            const updated = [...prev];
            const target = { ...updated[index] };
            target.lastMessage = message;
            target.lastMessagePreview = message.content || '📎 Attachment';
            target.lastMessageAt = message.createdAt;

            // If message is from someone else and this conversation is not currently open/active, increment unread
            const isViewingThisConv = isOpen && activeConversation?._id === message.conversationId;
            if (message.senderId !== currentUserId && !isViewingThisConv) {
                target.unreadCount = (target.unreadCount || 0) + 1;
            } else if (isViewingThisConv) {
                target.unreadCount = 0;
            }
            if (message.senderId !== currentUserId) {
                window.dispatchEvent(new CustomEvent('steel-notification-refresh'));
            }

            // Move to top of list
            updated.splice(index, 1);
            updated.unshift(target);

            calculateTotalUnread(updated);
            return updated;
        });

        // Also update active conversation state if current
        setActiveConversation(prev => {
            if (prev && prev._id === message.conversationId) {
                return {
                    ...prev,
                    lastMessage: message,
                    lastMessagePreview: message.content || '📎 Attachment',
                    lastMessageAt: message.createdAt,
                    unreadCount: 0,
                };
            }
            return prev;
        });
    }, [currentUserId, isOpen, activeConversation?._id, loadConversations, calculateTotalUnread]);

    const handleConversationUpdated = useCallback((update: { conversationId: string; lastMessage: ChatMessage; unreadCount: number }) => {
        if (update.lastMessage?._id) seenPollMsgIdsRef.current.add(String(update.lastMessage._id));
        const isViewingThisConv = isOpen && activeConversation?._id === update.conversationId;
        setConversations(prev => {
            const index = prev.findIndex(c => c._id === update.conversationId);
            if (index === -1) {
                loadConversations();
                return prev;
            }
            const updated = [...prev];
            const target = { ...updated[index] };
            target.lastMessage = update.lastMessage;
            target.lastMessagePreview = update.lastMessage.content || '📎 Attachment';
            target.lastMessageAt = update.lastMessage.createdAt;
            target.unreadCount = isViewingThisConv ? 0 : update.unreadCount;

            updated.splice(index, 1);
            updated.unshift(target);

            calculateTotalUnread(updated);
            return updated;
        });

        if (isViewingThisConv) {
            setActiveConversation(prev => {
                if (!prev || prev._id !== update.conversationId) return prev;
                if (prev.lastMessage?._id === update.lastMessage._id) return prev;
                return {
                    ...prev,
                    lastMessage: update.lastMessage,
                    lastMessagePreview: update.lastMessage.content || '📎 Attachment',
                    lastMessageAt: update.lastMessage.createdAt,
                    unreadCount: 0,
                };
            });
        }
        window.dispatchEvent(new CustomEvent('steel-notification-refresh'));
    }, [isOpen, activeConversation?._id, loadConversations, calculateTotalUnread]);

    const handleConversationCreated = useCallback((newConv: Conversation) => {
        setConversations(prev => {
            const exists = prev.some(c => c._id === newConv._id);
            if (exists) return prev;
            const updated = [newConv, ...prev];
            calculateTotalUnread(updated);
            return updated;
        });
    }, [calculateTotalUnread]);

    const handleMessageDeleted = useCallback((data: { conversationId: string; messageId: string }) => {
        setDeletedMessageEvent(data);
        setConversations(prev => {
            const index = prev.findIndex(c => c._id === data.conversationId);
            if (index === -1) return prev;
            const target = prev[index];
            if (target.lastMessage?._id === data.messageId) {
                loadConversations();
            }
            return prev;
        });
    }, [loadConversations]);

    const handleGroupDeleted = useCallback((data: { conversationId: string; isDeletedGroup: boolean; deletedGroupAt?: string; lastMessagePreview?: string }) => {
        setConversations(prev =>
            prev.map(c =>
                c._id === data.conversationId
                    ? { ...c, isDeletedGroup: true, deletedGroupAt: data.deletedGroupAt, lastMessagePreview: data.lastMessagePreview || 'This group was deleted' }
                    : c
            )
        );
        setActiveConversation(prev =>
            prev && prev._id === data.conversationId
                ? { ...prev, isDeletedGroup: true, deletedGroupAt: data.deletedGroupAt, lastMessagePreview: data.lastMessagePreview || 'This group was deleted' }
                : prev
        );
    }, []);

    const handleParticipantsUpdated = useCallback((updatedConv: Conversation) => {
        const stillParticipant = (updatedConv.participants || []).some(p => String(p) === String(currentUserId));
        setConversations(prev => {
            if (!stillParticipant) {
                const filtered = prev.filter(c => c._id !== updatedConv._id);
                calculateTotalUnread(filtered);
                return filtered;
            }
            const exists = prev.some(c => c._id === updatedConv._id);
            const next = exists
                ? prev.map(c => (c._id === updatedConv._id ? { ...c, ...updatedConv } : c))
                : [updatedConv, ...prev];
            calculateTotalUnread(next);
            return next;
        });
        setActiveConversation(prev => {
            if (!prev || prev._id !== updatedConv._id) return prev;
            if (!stillParticipant) {
                setView('list');
                return null;
            }
            return { ...prev, ...updatedConv };
        });
    }, [currentUserId, calculateTotalUnread]);

    const handleConfirmDeleteConversation = async (conversationId: string, mode: 'chat' | 'group') => {
        await deleteConversation(conversationId, mode);
        if (mode === 'group') {
            handleGroupDeleted({
                conversationId,
                isDeletedGroup: true,
                deletedGroupAt: new Date().toISOString(),
                lastMessagePreview: 'This group was deleted',
            });
        } else {
            setConversations(prev => {
                const filtered = prev.filter(c => c._id !== conversationId);
                calculateTotalUnread(filtered);
                return filtered;
            });
            if (activeConversation?._id === conversationId) {
                setActiveConversation(null);
                setView('list');
            }
        }
    };

    // Socket Hook
    const { isConnected, onlineUsers, typingUsers, emitTyping, emitStopTyping } = useChatSocket(
        currentUserId,
        isOpen ? (activeConversation?._id || null) : null,
        isOpen,
        isMuted,
        handleNewMessage,
        handleConversationUpdated,
        handleConversationCreated,
        undefined,
        handleMessageDeleted,
        handleGroupDeleted,
        handleParticipantsUpdated,
        onIncomingPopup
    );

    // Open specific conversation when user clicks an incoming notification/popup
    useEffect(() => {
        if (!requestedConversationId || !isOpen) return;
        const target = conversations.find(c => c._id === requestedConversationId);
        if (target) {
            setConversations(prev => {
                const updated = prev.map(c => (c._id === target._id ? { ...c, unreadCount: 0 } : c));
                calculateTotalUnread(updated);
                return updated;
            });
            setActiveConversation({ ...target, unreadCount: 0 });
            setView('view');
            onHandledRequestedConversation?.();
        }
    }, [requestedConversationId, isOpen, conversations, calculateTotalUnread, onHandledRequestedConversation]);

    // Fallback background sync so unread badge & conversations stay fresh even if socket reconnects or is blocked
    useEffect(() => {
        const intervalMs = isConnected ? 60000 : 10000;
        const timer = window.setInterval(() => {
            if (document.visibilityState === 'visible') {
                loadConversations();
            }
        }, intervalMs);

        const handleFocusOrVisible = () => {
            if (document.visibilityState === 'visible') {
                loadConversations();
            }
        };
        window.addEventListener('focus', handleFocusOrVisible);
        document.addEventListener('visibilitychange', handleFocusOrVisible);

        return () => {
            window.clearInterval(timer);
            window.removeEventListener('focus', handleFocusOrVisible);
            document.removeEventListener('visibilitychange', handleFocusOrVisible);
        };
    }, [isConnected, loadConversations]);

    const handleSelectConversation = (conv: Conversation) => {
        // Reset unread count locally
        setConversations(prev => {
            const updated = prev.map(c => (c._id === conv._id ? { ...c, unreadCount: 0 } : c));
            calculateTotalUnread(updated);
            return updated;
        });
        setActiveConversation({ ...conv, unreadCount: 0 });
        setView('view');
    };

    const handleBackToList = () => {
        setView('list');
        setActiveConversation(null);
        loadConversations();
    };

    if (!isOpen) return null;

    return (
        <div className="cw-panel" role="dialog" aria-label="Messages Panel">
            {/* Header */}
            <div className="cw-header">
                <div className="cw-header-title-box">
                    <div className="cw-header-icon">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" width="16" height="16">
                            <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
                        </svg>
                    </div>
                    <div>
                        <div className="cw-header-title">Messages</div>
                        <div className="cw-header-subtitle">
                            <span
                                className={`cw-status-dot ${isConnected ? 'cw-status-online' : 'cw-status-offline'}`}
                                style={!isConnected ? { background: '#f59e0b' } : {}}
                            />
                            <span>{isConnected ? 'Connected' : 'Connecting...'}</span>
                        </div>
                    </div>
                </div>

                <div className="cw-header-actions">
                    {/* Mute Chime Toggle */}
                    <button
                        className="cw-header-btn"
                        onClick={toggleMute}
                        title={isMuted ? 'Unmute notification sound' : 'Mute notification sound'}
                        aria-label={isMuted ? 'Unmute' : 'Mute'}
                    >
                        {isMuted ? (
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="15" height="15">
                                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                                <line x1="23" y1="9" x2="17" y2="15" />
                                <line x1="17" y1="9" x2="23" y2="15" />
                            </svg>
                        ) : (
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" width="15" height="15">
                                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                                <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07" />
                            </svg>
                        )}
                    </button>

                    {/* Minimize */}
                    <button
                        className="cw-header-btn"
                        onClick={onMinimize}
                        title="Minimize chat"
                        aria-label="Minimize"
                    >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" width="14" height="14">
                            <line x1="5" y1="12" x2="19" y2="12" />
                        </svg>
                    </button>

                    {/* Close */}
                    <button
                        className="cw-header-btn"
                        onClick={onClose}
                        title="Close chat"
                        aria-label="Close"
                    >
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" width="14" height="14">
                            <line x1="18" y1="6" x2="6" y2="18" />
                            <line x1="6" y1="6" x2="18" y2="18" />
                        </svg>
                    </button>
                </div>
            </div>

            {/* Desktop Notification Permission Banner (for Edge/Safari when not yet granted) */}
            {notifPermission === 'default' && !notifBannerDismissed && (
                <div
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        padding: '8px 14px',
                        background: '#eff6ff',
                        borderBottom: '1px solid #bfdbfe',
                        fontSize: '12px',
                        color: '#1e3a8a',
                    }}
                >
                    <span>Turn on desktop notifications for new messages</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                        <button
                            type="button"
                            onClick={handleEnableNotifications}
                            style={{
                                background: '#2563eb',
                                color: '#fff',
                                border: 'none',
                                borderRadius: '6px',
                                padding: '4px 10px',
                                fontSize: '11.5px',
                                fontWeight: 600,
                                cursor: 'pointer',
                            }}
                        >
                            Allow
                        </button>
                        <button
                            type="button"
                            onClick={() => setNotifBannerDismissed(true)}
                            aria-label="Dismiss notification prompt"
                            style={{
                                background: 'transparent',
                                border: 'none',
                                color: '#64748b',
                                cursor: 'pointer',
                                fontSize: '14px',
                                lineHeight: 1,
                                padding: '2px 4px',
                            }}
                        >
                            ×
                        </button>
                    </div>
                </div>
            )}

            {/* Search Input when in list view */}
            {view === 'list' && (
                <div className="cw-search-wrap">
                    <div className="cw-search-input-box">
                        <svg
                            className="cw-search-icon"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            width="14"
                            height="14"
                        >
                            <circle cx="11" cy="11" r="8" />
                            <line x1="21" y1="21" x2="16.65" y2="16.65" />
                        </svg>
                        <input
                            type="text"
                            className="cw-search-input"
                            placeholder="Search recent conversations..."
                            value={searchQuery}
                            onChange={e => setSearchQuery(e.target.value)}
                        />
                    </div>
                </div>
            )}

            {/* Body Views */}
            <div style={{ flex: 1, minHeight: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
                {view === 'list' && (
                    <ConversationList
                        conversations={conversations}
                        currentUserId={currentUserId}
                        activeConversationId={activeConversation?._id || null}
                        onlineUsers={onlineUsers}
                        searchQuery={searchQuery}
                        onSelectConversation={handleSelectConversation}
                        onOpenNewChat={() => setView('new')}
                        onRequestDeleteConversation={(conv) => setDeleteTargetConv(conv)}
                    />
                )}

                {view === 'view' && activeConversation && (
                    <ConversationView
                        conversation={activeConversation}
                        currentUserId={currentUserId}
                        currentUserRole={currentUserRole}
                        isOnline={
                            activeConversation.type === 'direct' &&
                            Boolean(
                                activeConversation.participantMeta
                                    ?.filter(p => String(p.id) !== String(currentUserId))
                                    .some(p => onlineUsers.has(String(p.id)))
                            )
                        }
                        typingUsers={typingUsers}
                        onBack={handleBackToList}
                        onTyping={() => emitTyping(activeConversation._id)}
                        onStopTyping={() => emitStopTyping(activeConversation._id)}
                        onMessageSent={msg => {
                            // Update last message in list
                            setConversations(prev => {
                                const updated = prev.map(c =>
                                    c._id === activeConversation._id
                                        ? { ...c, lastMessage: msg, lastMessagePreview: msg.content || '📎 Attachment', lastMessageAt: msg.createdAt }
                                        : c
                                );
                                return updated;
                            });
                        }}
                        deletedMessageEvent={deletedMessageEvent}
                        onMessageDeleted={() => {
                            loadConversations();
                        }}
                        onRequestDeleteConversation={(conv) => setDeleteTargetConv(conv)}
                        onConversationUpdatedMeta={(updated) => handleParticipantsUpdated(updated)}
                    />
                )}

                {view === 'new' && (
                    <NewChatModal
                        onBack={() => setView('list')}
                        onConversationCreated={conv => {
                            handleConversationCreated(conv);
                            handleSelectConversation(conv);
                        }}
                    />
                )}
            </div>

            <ChatDeleteModal
                conversation={deleteTargetConv}
                currentUserId={currentUserId}
                currentUserRole={currentUserRole}
                onClose={() => setDeleteTargetConv(null)}
                onConfirmDelete={handleConfirmDeleteConversation}
            />
        </div>
    );
};
