import React, { useState, useEffect } from 'react';
import type { Conversation, PeerUser } from './chatTypes';
import { searchUsers, updateGroupParticipants } from './chatApi';

interface GroupMembersModalProps {
    conversation: Conversation;
    currentUserId: string;
    currentUserRole?: string;
    onClose: () => void;
    onConversationUpdated: (updated: Conversation) => void;
}

const GROUP_MANAGER_ROLES = [
    'admin',
    'superadmin',
    'project_manager',
    'assistant_project_manager',
    'team_lead',
    'assistant_team_lead',
];

export const GroupMembersModal: React.FC<GroupMembersModalProps> = ({
    conversation,
    currentUserId,
    currentUserRole,
    onClose,
    onConversationUpdated,
}) => {
    const canManage = Boolean(
        !conversation.isDeletedGroup &&
        (
            (conversation.createdBy && String(conversation.createdBy) === String(currentUserId)) ||
            GROUP_MANAGER_ROLES.includes(String(currentUserRole || '').toLowerCase())
        )
    );

    const [allUsers, setAllUsers] = useState<PeerUser[]>([]);
    const [searchQuery, setSearchQuery] = useState('');
    const [loadingUsers, setLoadingUsers] = useState(false);
    const [busyUserId, setBusyUserId] = useState<string | null>(null);
    const [error, setError] = useState('');

    useEffect(() => {
        if (!canManage) return;
        setLoadingUsers(true);
        searchUsers('')
            .then(list => setAllUsers(list))
            .catch(err => setError(err?.message || 'Failed to load users'))
            .finally(() => setLoadingUsers(false));
    }, [canManage]);

    const currentMemberIds = new Set(
        (conversation.participantMeta || []).map(m => String(m.id))
    );

    const availableUsers = allUsers.filter(u => {
        if (currentMemberIds.has(String(u.id))) return false;
        if (!searchQuery.trim()) return true;
        const q = searchQuery.toLowerCase();
        return (
            (u.displayName || '').toLowerCase().includes(q) ||
            (u.username || '').toLowerCase().includes(q) ||
            (u.email || '').toLowerCase().includes(q)
        );
    });

    const handleAddMember = async (userId: string) => {
        try {
            setBusyUserId(userId);
            setError('');
            const updated = await updateGroupParticipants(conversation._id, { addUserIds: [userId] });
            onConversationUpdated(updated);
        } catch (err: any) {
            setError(err?.message || 'Failed to add member.');
        } finally {
            setBusyUserId(null);
        }
    };

    const handleRemoveMember = async (userId: string) => {
        try {
            setBusyUserId(userId);
            setError('');
            const updated = await updateGroupParticipants(conversation._id, { removeUserIds: [userId] });
            onConversationUpdated(updated);
        } catch (err: any) {
            setError(err?.message || 'Failed to remove member.');
        } finally {
            setBusyUserId(null);
        }
    };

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
                padding: 14,
            }}
            onClick={onClose}
        >
            <div
                style={{
                    background: '#ffffff',
                    borderRadius: 12,
                    width: '100%',
                    maxWidth: 360,
                    maxHeight: '85%',
                    display: 'flex',
                    flexDirection: 'column',
                    boxShadow: '0 16px 40px rgba(0, 0, 0, 0.22)',
                    border: '1px solid #e2e8f0',
                    overflow: 'hidden',
                }}
                onClick={(e) => e.stopPropagation()}
            >
                <div style={{
                    padding: '12px 16px',
                    borderBottom: '1px solid #e2e8f0',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    background: '#f8fafc',
                }}>
                    <div>
                        <div style={{ fontSize: 14, fontWeight: 700, color: '#0f172a' }}>
                            {conversation.name || 'Group Members'}
                        </div>
                        <div style={{ fontSize: 11.5, color: '#64748b' }}>
                            {conversation.participantMeta?.length || 0} member{(conversation.participantMeta?.length || 0) === 1 ? '' : 's'}
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        style={{
                            border: 'none',
                            background: 'transparent',
                            fontSize: 16,
                            cursor: 'pointer',
                            color: '#64748b',
                            padding: '2px 6px',
                        }}
                    >
                        ✕
                    </button>
                </div>

                <div style={{ padding: 14, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
                    {error && (
                        <div style={{ fontSize: 12, color: '#b91c1c', background: '#fef2f2', padding: '6px 10px', borderRadius: 6 }}>
                            {error}
                        </div>
                    )}

                    {/* Current Members */}
                    <div>
                        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: '#64748b', marginBottom: 8 }}>
                            Current Members
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            {(conversation.participantMeta || []).map(member => {
                                const mId = String(member.id);
                                const isSelf = mId === String(currentUserId);
                                const canRemoveThis = canManage && !isSelf && (conversation.participantMeta?.length || 0) > 1;
                                return (
                                    <div
                                        key={mId}
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between',
                                            padding: '7px 10px',
                                            borderRadius: 8,
                                            background: '#f8fafc',
                                            border: '1px solid #e2e8f0',
                                        }}
                                    >
                                        <div style={{ minWidth: 0 }}>
                                            <div style={{ fontSize: 12.5, fontWeight: 600, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                {member.displayName || member.username}{isSelf ? ' (You)' : ''}
                                            </div>
                                            <div style={{ fontSize: 11, color: '#64748b' }}>
                                                {(member.role || 'user').replace(/_/g, ' ')}
                                            </div>
                                        </div>
                                        {canRemoveThis && (
                                            <button
                                                type="button"
                                                disabled={busyUserId === mId}
                                                onClick={() => handleRemoveMember(mId)}
                                                style={{
                                                    padding: '4px 8px',
                                                    borderRadius: 6,
                                                    border: '1px solid #fecaca',
                                                    background: '#fef2f2',
                                                    color: '#b91c1c',
                                                    fontSize: 11,
                                                    fontWeight: 600,
                                                    cursor: busyUserId === mId ? 'not-allowed' : 'pointer',
                                                }}
                                            >
                                                {busyUserId === mId ? '...' : 'Remove'}
                                            </button>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    {/* Add People */}
                    {canManage && (
                        <div>
                            <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: '#64748b', marginBottom: 6 }}>
                                Add People
                            </div>
                            <input
                                type="text"
                                placeholder="Search colleague by name or email..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                style={{
                                    width: '100%',
                                    padding: '7px 10px',
                                    borderRadius: 6,
                                    border: '1px solid #cbd5e1',
                                    fontSize: 12.5,
                                    marginBottom: 8,
                                    boxSizing: 'border-box',
                                }}
                            />
                            {loadingUsers ? (
                                <div style={{ fontSize: 12, color: '#64748b' }}>Loading users...</div>
                            ) : availableUsers.length === 0 ? (
                                <div style={{ fontSize: 12, color: '#64748b' }}>No more users to add.</div>
                            ) : (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 160, overflowY: 'auto' }}>
                                    {availableUsers.map(u => (
                                        <div
                                            key={u.id}
                                            style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'space-between',
                                                padding: '6px 10px',
                                                borderRadius: 8,
                                                border: '1px solid #e2e8f0',
                                                background: '#ffffff',
                                            }}
                                        >
                                            <div style={{ minWidth: 0 }}>
                                                <div style={{ fontSize: 12.5, fontWeight: 600, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                    {u.displayName || u.username}
                                                </div>
                                                <div style={{ fontSize: 11, color: '#64748b' }}>
                                                    {(u.role || 'user').replace(/_/g, ' ')}
                                                </div>
                                            </div>
                                            <button
                                                type="button"
                                                disabled={busyUserId === u.id}
                                                onClick={() => handleAddMember(u.id)}
                                                style={{
                                                    padding: '4px 10px',
                                                    borderRadius: 6,
                                                    border: 'none',
                                                    background: '#2563eb',
                                                    color: '#ffffff',
                                                    fontSize: 11,
                                                    fontWeight: 600,
                                                    cursor: busyUserId === u.id ? 'not-allowed' : 'pointer',
                                                }}
                                            >
                                                {busyUserId === u.id ? '...' : '+ Add'}
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};
