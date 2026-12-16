/**
 * ============================================================
 * Chat Module: Floating Launcher Component (Main Widget Export)
 * ============================================================
 * Circular message icon fixed at bottom-right corner.
 * Shows unread badge, toggles Zoho Cliq style chat panel,
 * and hides automatically on login/public routes or when unauthenticated.
 */
import React, { useState, useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { ChatWidgetPanel } from './ChatWidgetPanel';
import { requestNotificationPermission } from './useChatSocket';
import type { ChatMessage } from './chatTypes';
import './ChatWidget.css';

export const ChatWidgetLauncher: React.FC = () => {
    // Feature Flag Check
    const isEnabled = import.meta.env.VITE_ENABLE_CHAT_WIDGET !== 'false';
    if (!isEnabled) {
        return null;
    }

    const { user, isAuthenticated } = useAuth();
    const location = useLocation();
    const [isOpen, setIsOpen] = useState(false);
    const [unreadCount, setUnreadCount] = useState(0);
    const [popupMsg, setPopupMsg] = useState<ChatMessage | null>(null);
    const [requestedConversationId, setRequestedConversationId] = useState<string | null>(null);
    const popupTimerRef = useRef<number | null>(null);

    // Hide on login / public page or if user is not authenticated
    const isPublicPage = location.pathname === '/login' || location.pathname === '/';
    const shouldRender = isAuthenticated && Boolean(user) && !isPublicPage;

    // Update browser tab title when unread messages arrive
    useEffect(() => {
        const baseTitle = 'Steel DMS';
        if (unreadCount > 0) {
            document.title = `(${unreadCount}) New Message${unreadCount > 1 ? 's' : ''} — ${baseTitle}`;
        } else {
            document.title = baseTitle;
        }
        return () => {
            document.title = baseTitle;
        };
    }, [unreadCount]);

    // Ask for OS notification permission on first user interaction in the app so background alerts work
    useEffect(() => {
        if (!shouldRender) return;
        if (typeof window === 'undefined' || !('Notification' in window)) return;
        if (Notification.permission !== 'default') return;
        if (sessionStorage.getItem('cw_notif_prompted') === '1') return;

        const handleFirstClick = () => {
            sessionStorage.setItem('cw_notif_prompted', '1');
            requestNotificationPermission();
            window.removeEventListener('click', handleFirstClick, true);
        };
        window.addEventListener('click', handleFirstClick, true);
        return () => window.removeEventListener('click', handleFirstClick, true);
    }, [shouldRender]);

    const handleIncomingPopup = (message: ChatMessage) => {
        setPopupMsg(message);
        if (popupTimerRef.current) {
            window.clearTimeout(popupTimerRef.current);
        }
        popupTimerRef.current = window.setTimeout(() => {
            setPopupMsg(null);
        }, 7000);
    };

    const handleOpenFromPopup = (conversationId: string) => {
        setPopupMsg(null);
        setRequestedConversationId(conversationId);
        setIsOpen(true);
    };

    // Handle ESC key to close
    useEffect(() => {
        function handleKeyDown(e: KeyboardEvent) {
            if (e.key === 'Escape' && isOpen) {
                setIsOpen(false);
            }
        }
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isOpen]);

    if (!shouldRender || !user) {
        return null;
    }

    const userId = user.id || (user as unknown as { _id?: string })._id;
    if (!userId) {
        return null;
    }

    return (
        <>
            {/* Floating Incoming Message Popup Toast */}
            {popupMsg && !isOpen && (
                <div
                    role="alert"
                    onClick={() => handleOpenFromPopup(popupMsg.conversationId)}
                    style={{
                        position: 'fixed',
                        bottom: 92,
                        right: 24,
                        zIndex: 10000,
                        width: 310,
                        maxWidth: 'calc(100vw - 48px)',
                        background: '#ffffff',
                        border: '1px solid #cbd5e1',
                        borderLeft: '4px solid #2563eb',
                        borderRadius: 12,
                        boxShadow: '0 12px 30px rgba(15, 23, 42, 0.18)',
                        padding: '12px 14px',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 4,
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <span style={{ fontSize: 12.5, fontWeight: 700, color: '#0f172a' }}>
                            New message from {popupMsg.senderName || 'Colleague'}
                        </span>
                        <button
                            type="button"
                            aria-label="Dismiss message notification"
                            onClick={(e) => {
                                e.stopPropagation();
                                setPopupMsg(null);
                            }}
                            style={{
                                border: 'none',
                                background: 'transparent',
                                color: '#64748b',
                                cursor: 'pointer',
                                fontSize: 15,
                                lineHeight: 1,
                                padding: 2,
                            }}
                        >
                            ×
                        </button>
                    </div>
                    <div
                        style={{
                            fontSize: 12.5,
                            color: '#475569',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                        }}
                    >
                        {popupMsg.content || 'Sent an attachment'}
                    </div>
                    <div style={{ fontSize: 11, color: '#2563eb', fontWeight: 600, marginTop: 2 }}>
                        Click to open chat
                    </div>
                </div>
            )}

            {/* Floating Circular Launcher Button */}
            <button
                type="button"
                className="cw-launcher"
                onClick={() => {
                    if (!isOpen) {
                        // Must run synchronously inside user click so Edge/Safari show the permission prompt
                        requestNotificationPermission();
                    }
                    setIsOpen(prev => !prev);
                }}
                title={isOpen ? 'Close messages' : 'Messages'}
                aria-label="Toggle Messages Widget"
                aria-expanded={isOpen}
            >
                {isOpen ? (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" width="22" height="22">
                        <line x1="18" y1="6" x2="6" y2="18" />
                        <line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                ) : (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" width="24" height="24">
                        <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
                    </svg>
                )}

                {/* Unread badge on the launcher */}
                {unreadCount > 0 && !isOpen && (
                    <span className="cw-launcher-badge">
                        {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                )}
            </button>

            {/* Chat Panel */}
            <ChatWidgetPanel
                currentUserId={userId}
                currentUserRole={user.role}
                isOpen={isOpen}
                onClose={() => setIsOpen(false)}
                onMinimize={() => setIsOpen(false)}
                onUnreadCountChange={setUnreadCount}
                onIncomingPopup={handleIncomingPopup}
                requestedConversationId={requestedConversationId}
                onHandledRequestedConversation={() => setRequestedConversationId(null)}
            />
        </>
    );
};

export default ChatWidgetLauncher;
