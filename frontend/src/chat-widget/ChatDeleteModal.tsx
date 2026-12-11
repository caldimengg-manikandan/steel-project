import React, { useState, useEffect } from 'react';
import type { Conversation } from './chatTypes';

interface ChatDeleteModalProps {
    conversation: Conversation | null;
    currentUserId: string;
    currentUserRole?: string;
    onClose: () => void;
    onConfirmDelete: (conversationId: string, mode: 'chat' | 'group') => Promise<void>;
}

const GROUP_MANAGER_ROLES = [
    'admin',
    'superadmin',
    'project_manager',
    'assistant_project_manager',
    'team_lead',
    'assistant_team_lead',
];

export const ChatDeleteModal: React.FC<ChatDeleteModalProps> = ({
    conversation,
    currentUserId,
    currentUserRole,
    onClose,
    onConfirmDelete,
}) => {
    const isGroup = conversation?.type === 'group';
    const canDeleteGroupForAll = Boolean(
        conversation &&
        isGroup &&
        !conversation.isDeletedGroup &&
        (
            (conversation.createdBy && String(conversation.createdBy) === String(currentUserId)) ||
            GROUP_MANAGER_ROLES.includes(String(currentUserRole || '').toLowerCase())
        )
    );

    const [selectedMode, setSelectedMode] = useState<'chat' | 'group' | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        if (!conversation) return;
        setError('');
        setSubmitting(false);
        setSelectedMode(canDeleteGroupForAll ? null : 'chat');
    }, [conversation?._id, canDeleteGroupForAll]);

    if (!conversation) return null;

    const handleConfirm = async () => {
        if (!selectedMode) return;
        try {
            setSubmitting(true);
            setError('');
            await onConfirmDelete(conversation._id, selectedMode);
            onClose();
        } catch (err: any) {
            setError(err?.message || 'Delete failed.');
        } finally {
            setSubmitting(false);
        }
    };

    const convName = isGroup ? (conversation.name || 'Group Chat') : 'this chat';

    return (
        <div
            style={{
                position: 'absolute',
                inset: 0,
                background: 'rgba(15, 23, 42, 0.55)',
                zIndex: 50,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 16,
            }}
            onClick={onClose}
        >
            <div
                style={{
                    background: '#ffffff',
                    borderRadius: 12,
                    width: '100%',
                    maxWidth: 340,
                    padding: 18,
                    boxShadow: '0 16px 40px rgba(0, 0, 0, 0.22)',
                    border: '1px solid #e2e8f0',
                }}
                onClick={(e) => e.stopPropagation()}
            >
                {selectedMode === null ? (
                    <>
                        <div style={{ fontSize: 15, fontWeight: 700, color: '#0f172a', marginBottom: 6 }}>
                            Delete "{convName}"
                        </div>
                        <div style={{ fontSize: 12.5, color: '#475569', marginBottom: 14, lineHeight: 1.45 }}>
                            Choose whether to remove only your chat view or delete the group/team for all members:
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                            <button
                                type="button"
                                onClick={() => setSelectedMode('chat')}
                                style={{
                                    textAlign: 'left',
                                    padding: '10px 12px',
                                    borderRadius: 8,
                                    border: '1px solid #cbd5e1',
                                    background: '#f8fafc',
                                    cursor: 'pointer',
                                }}
                            >
                                <div style={{ fontSize: 13, fontWeight: 700, color: '#1e293b' }}>
                                    Delete Chat Alone
                                </div>
                                <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 2 }}>
                                    Removes this chat from your list. Other members stay in the group.
                                </div>
                            </button>

                            <button
                                type="button"
                                onClick={() => setSelectedMode('group')}
                                style={{
                                    textAlign: 'left',
                                    padding: '10px 12px',
                                    borderRadius: 8,
                                    border: '1px solid #fecaca',
                                    background: '#fef2f2',
                                    cursor: 'pointer',
                                }}
                            >
                                <div style={{ fontSize: 13, fontWeight: 700, color: '#b91c1c' }}>
                                    Delete Team / Group for Everyone
                                </div>
                                <div style={{ fontSize: 11.5, color: '#991b1b', marginTop: 2 }}>
                                    Deletes the group for all members. Past messages remain visible, but nobody can send new messages.
                                </div>
                            </button>
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
                            <button
                                type="button"
                                onClick={onClose}
                                style={{
                                    padding: '6px 14px',
                                    borderRadius: 6,
                                    border: '1px solid #cbd5e1',
                                    background: '#ffffff',
                                    fontSize: 12.5,
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                }}
                            >
                                Cancel
                            </button>
                        </div>
                    </>
                ) : (
                    <>
                        <div style={{ fontSize: 15, fontWeight: 700, color: '#b91c1c', marginBottom: 8 }}>
                            {selectedMode === 'group' ? 'Confirm Delete Team / Group' : 'Confirm Delete Chat'}
                        </div>
                        <div style={{ fontSize: 12.5, color: '#334155', marginBottom: 14, lineHeight: 1.5 }}>
                            {selectedMode === 'group'
                                ? `Are you sure you want to delete the group "${convName}" for all team members? The chat history will remain, but no one will be able to send messages.`
                                : `Are you sure you want to delete "${convName}" from your messages?`}
                        </div>

                        {error && (
                            <div style={{ fontSize: 12, color: '#b91c1c', background: '#fef2f2', padding: '6px 10px', borderRadius: 6, marginBottom: 10 }}>
                                {error}
                            </div>
                        )}

                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                            <button
                                type="button"
                                disabled={submitting}
                                onClick={() => (canDeleteGroupForAll ? setSelectedMode(null) : onClose())}
                                style={{
                                    padding: '6px 12px',
                                    borderRadius: 6,
                                    border: '1px solid #cbd5e1',
                                    background: '#ffffff',
                                    fontSize: 12.5,
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                }}
                            >
                                {canDeleteGroupForAll ? 'Back' : 'Cancel'}
                            </button>
                            <button
                                type="button"
                                disabled={submitting}
                                onClick={handleConfirm}
                                style={{
                                    padding: '6px 14px',
                                    borderRadius: 6,
                                    border: 'none',
                                    background: '#dc2626',
                                    color: '#ffffff',
                                    fontSize: 12.5,
                                    fontWeight: 700,
                                    cursor: submitting ? 'not-allowed' : 'pointer',
                                }}
                            >
                                {submitting ? 'Deleting...' : 'Yes, Delete'}
                            </button>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
};
