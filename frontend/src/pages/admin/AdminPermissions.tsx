import { useState, useEffect, useCallback, useMemo } from 'react';
import { adminListProjects, adminAssignUser, adminRemoveUserAssignment } from '../../services/projectApi';
import { adminListUsers } from '../../services/adminUserApi';
import type { Project, User } from '../../types';

type Permission = 'viewer' | 'editor' | 'admin';

interface Assignment {
    id: string;
    projectId: string;
    projectName: string;
    userId: string;
    displayName: string;
    username: string;
    email?: string;
    userRole?: string;
    permission: Permission;
    assignedAt: string;
    source: 'assignment' | 'project_role';
    projectRoleLabel?: string;
}

const PERM_LABEL: Record<Permission, string> = {
    viewer: 'Viewer',
    editor: 'Editor',
    admin: 'Admin',
};

const PERM_DESC: Record<Permission, string> = {
    viewer: 'Read-only access to all drawings and revision history.',
    editor: 'Can upload new drawings and edit drawing metadata.',
    admin: 'Full control: upload, edit, delete drawings, manage project settings.',
};

function getInitials(name: string): string {
    const parts = (name || '').trim().split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return (name || 'U').slice(0, 2).toUpperCase();
}

function formatRoleLabel(role?: string): string {
    if (!role) return '';
    return role.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function AdminPermissions() {
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [assignments, setAssignments] = useState<Assignment[]>([]);
    const [projects, setProjects] = useState<Project[]>([]);
    const [users, setUsers] = useState<User[]>([]);

    const [searchQuery, setSearchQuery] = useState('');
    const [selectedProjectFilter, setSelectedProjectFilter] = useState('all');

    const [showAssignModal, setShowAssignModal] = useState(false);
    const [assignProjectId, setAssignProjectId] = useState('');
    const [assignUserId, setAssignUserId] = useState('');
    const [assignPerm, setAssignPerm] = useState<Permission>('viewer');

    const fetchData = useCallback(async () => {
        try {
            setLoading(true);
            setError('');
            const [projData, userData] = await Promise.all([
                adminListProjects(),
                adminListUsers().catch(() => ({ users: [] as User[] })),
            ]);

            const mappedProj: Project[] = (projData.projects || []).map((p: any) => ({
                ...p,
                id: String(p._id || p.id),
            }));
            const mappedUsers: User[] = (userData.users || []).map((u: any) => ({
                ...u,
                id: String(u._id || u.id),
            }));

            setProjects(mappedProj);
            setUsers(mappedUsers);

            const userMap = new Map<string, User>();
            mappedUsers.forEach((u) => {
                userMap.set(String(u.id), u);
                if (u._id) userMap.set(String(u._id), u);
            });

            const allAssignments: Assignment[] = [];

            for (const p of mappedProj) {
                const seenUserIds = new Set<string>();
                const rawAssignments = Array.isArray(p.assignments) ? p.assignments : [];

                for (const a of rawAssignments as any[]) {
                    const uid = String(a?.userId?._id || a?.userId || '');
                    if (!uid || seenUserIds.has(uid)) continue;
                    seenUserIds.add(uid);

                    const matchedUser = userMap.get(uid);
                    const displayName =
                        matchedUser?.displayName ||
                        matchedUser?.username ||
                        a?.userId?.displayName ||
                        a?.userId?.username ||
                        a?.username ||
                        'Unknown User';
                    const username =
                        matchedUser?.username ||
                        a?.userId?.username ||
                        a?.username ||
                        '';

                    const perm: Permission =
                        a?.permission === 'admin' || a?.permission === 'editor' || a?.permission === 'viewer'
                            ? a.permission
                            : 'viewer';

                    allAssignments.push({
                        id: `${p.id}_${uid}`,
                        projectId: p.id,
                        projectName: p.name,
                        userId: uid,
                        displayName,
                        username,
                        email: matchedUser?.email || '',
                        userRole: matchedUser?.role || '',
                        permission: perm,
                        assignedAt: a?.assignedAt || p.updatedAt,
                        source: 'assignment',
                    });
                }

                // Also include project leadership roles (PM, APM, Team Lead) if not already in assignments
                const roleEntries: Array<{ rawId: any; fallbackName?: string; label: string; perm: Permission }> = [
                    {
                        rawId: p.caldimProjectManager,
                        fallbackName: p.caldimProjectManagerName,
                        label: 'Project Manager',
                        perm: 'admin',
                    },
                    {
                        rawId: p.caldimAssistantProjectManager,
                        fallbackName: p.caldimAssistantProjectManagerName,
                        label: 'Assistant PM',
                        perm: 'editor',
                    },
                    {
                        rawId: p.caldimTeamLead,
                        fallbackName: p.caldimTeamLeadName,
                        label: 'Team Lead',
                        perm: 'editor',
                    },
                ];

                for (const entry of roleEntries) {
                    const uid = String((entry.rawId as any)?._id || entry.rawId || '');
                    if (!uid || seenUserIds.has(uid)) continue;
                    seenUserIds.add(uid);

                    const matchedUser = userMap.get(uid);
                    const displayName =
                        matchedUser?.displayName ||
                        entry.fallbackName ||
                        matchedUser?.username ||
                        'Assigned Lead';

                    allAssignments.push({
                        id: `${p.id}_role_${uid}`,
                        projectId: p.id,
                        projectName: p.name,
                        userId: uid,
                        displayName,
                        username: matchedUser?.username || '',
                        email: matchedUser?.email || '',
                        userRole: matchedUser?.role || '',
                        permission: entry.perm,
                        assignedAt: p.updatedAt,
                        source: 'project_role',
                        projectRoleLabel: entry.label,
                    });
                }
            }

            setAssignments(allAssignments);
        } catch (err: any) {
            setError(err.message || 'Failed to load data');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchData();
    }, [fetchData]);

    const filteredAssignments = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return assignments.filter((a) => {
            if (selectedProjectFilter !== 'all' && a.projectId !== selectedProjectFilter) return false;
            if (!q) return true;
            return (
                a.displayName.toLowerCase().includes(q) ||
                a.username.toLowerCase().includes(q) ||
                (a.email || '').toLowerCase().includes(q) ||
                a.projectName.toLowerCase().includes(q)
            );
        });
    }, [assignments, searchQuery, selectedProjectFilter]);

    async function handleRemove(projectId: string, userId: string) {
        try {
            setError('');
            await adminRemoveUserAssignment(projectId, userId);
            await fetchData();
        } catch (err: any) {
            setError(`Removal failed: ${err.message}`);
        }
    }

    async function handlePermissionChange(projectId: string, userId: string, permission: Permission) {
        try {
            setError('');
            await adminAssignUser(projectId, { userId, permission });
            await fetchData();
        } catch (err: any) {
            setError(`Update failed: ${err.message}`);
        }
    }

    async function handleCreateAssignment() {
        if (!assignProjectId || !assignUserId) return;
        try {
            setSaving(true);
            setError('');
            await adminAssignUser(assignProjectId, {
                userId: assignUserId,
                permission: assignPerm,
            });
            setShowAssignModal(false);
            setAssignProjectId('');
            setAssignUserId('');
            setAssignPerm('viewer');
            await fetchData();
        } catch (err: any) {
            setError(`Assignment failed: ${err.message}`);
        } finally {
            setSaving(false);
        }
    }

    return (
        <div>
            <div className="page-header">
                <div className="page-header-left">
                    <h2 className="page-title">Permission Assignment</h2>
                    <p className="page-subtitle">Control which users access which projects and at what permission level</p>
                </div>
                <div className="page-header-actions" style={{ display: 'flex', gap: 10 }}>
                    <button
                        className="btn btn-secondary"
                        onClick={fetchData}
                        disabled={loading}
                    >
                        {loading ? 'Refreshing...' : 'Refresh'}
                    </button>
                    <button
                        className="btn btn-primary"
                        onClick={() => {
                            if (!assignProjectId && projects.length > 0) setAssignProjectId(projects[0].id);
                            if (!assignUserId && users.length > 0) setAssignUserId(users[0].id);
                            setShowAssignModal(true);
                        }}
                        disabled={projects.length === 0 || users.length === 0}
                    >
                        + Assign Permission
                    </button>
                </div>
            </div>

            {error && (
                <div className="info-box danger mb-md">
                    <strong>Error:</strong> {error}
                </div>
            )}

            <div style={{ maxWidth: '900px', margin: '0 auto', paddingBottom: 'var(--space-xl)' }}>
                <div style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    marginBottom: 'var(--space-lg)',
                    paddingBottom: 'var(--space-md)',
                    borderBottom: '2px solid var(--color-border-light)'
                }}>
                    <div>
                        <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: 'var(--color-text-primary)' }}>
                            Active Permission Modules
                        </h3>
                        <p style={{ fontSize: 13, color: 'var(--color-text-muted)', margin: '4px 0 0 0' }}>
                            Review current user access levels and assigned roles across all projects
                        </p>
                    </div>
                    <span style={{
                        fontSize: 13,
                        fontWeight: 600,
                        color: 'var(--color-primary)',
                        backgroundColor: 'var(--color-primary-light)',
                        padding: '6px 14px',
                        borderRadius: '20px'
                    }}>
                        {filteredAssignments.length} Active Assignment{filteredAssignments.length !== 1 ? 's' : ''}
                    </span>
                </div>

                {/* Search & Filter */}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginBottom: 'var(--space-lg)', alignItems: 'center' }}>
                    <div style={{ position: 'relative', flex: '1 1 260px' }}>
                        <svg
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            width="15"
                            height="15"
                            style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-muted)', pointerEvents: 'none' }}
                        >
                            <circle cx="11" cy="11" r="8" />
                            <line x1="21" y1="21" x2="16.65" y2="16.65" />
                        </svg>
                        <input
                            type="text"
                            className="form-control"
                            placeholder="Search by user name, email, or project..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            style={{ width: '100%', paddingLeft: 36, height: 38, borderRadius: 8 }}
                        />
                    </div>
                    <select
                        className="form-control"
                        value={selectedProjectFilter}
                        onChange={(e) => setSelectedProjectFilter(e.target.value)}
                        style={{ flex: '0 1 260px', height: 38, borderRadius: 8 }}
                    >
                        <option value="all">All Projects ({projects.length})</option>
                        {projects.map((p) => (
                            <option key={p.id} value={p.id}>{p.name}</option>
                        ))}
                    </select>
                </div>

                {loading ? (
                    <div className="card" style={{ padding: '40px', textAlign: 'center', color: 'var(--color-text-muted)' }}>
                        Loading original project and user permissions...
                    </div>
                ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-xl)' }}>
                        {(['viewer', 'editor', 'admin'] as Permission[]).map((perm) => {
                            const moduleAssignments = filteredAssignments.filter((a) => a.permission === perm);
                            return (
                                <div key={perm} className="card" style={{ margin: 0, borderRadius: '12px', boxShadow: '0 4px 16px rgba(0,0,0,0.03)', border: '1px solid var(--color-border)' }}>
                                    <div className="card-header" style={{ paddingTop: 16, paddingBottom: 16, backgroundColor: 'var(--color-bg-subtle, #f8fafc)', borderBottom: '1px solid var(--color-border-light)' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                                            <span className={`role-chip ${perm}`} style={{ fontSize: 13, padding: '4px 10px' }}>{PERM_LABEL[perm]}</span>
                                            <span style={{ fontSize: 14, color: 'var(--color-text-secondary)' }}>
                                                {PERM_DESC[perm]}
                                            </span>
                                        </div>
                                        <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--color-text-muted)' }}>
                                            {moduleAssignments.length} assigned
                                        </span>
                                    </div>
                                    <div style={{ padding: '8px var(--space-lg) 12px' }}>
                                        {moduleAssignments.length === 0 ? (
                                            <p style={{
                                                fontSize: 13,
                                                color: 'var(--color-text-muted)',
                                                fontStyle: 'italic',
                                                margin: '12px 0',
                                                padding: '8px 0',
                                                textAlign: 'center'
                                            }}>
                                                No users currently have this permission role.
                                            </p>
                                        ) : (
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 8 }}>
                                                {moduleAssignments.map((a) => (
                                                    <div key={a.id} style={{
                                                        display: 'flex',
                                                        flexWrap: 'wrap',
                                                        alignItems: 'center',
                                                        justifyContent: 'space-between',
                                                        gap: 12,
                                                        padding: '12px 16px',
                                                        borderRadius: '8px',
                                                        background: 'var(--color-bg-subtle, #f8faff)',
                                                        border: '1px solid var(--color-border-light)',
                                                        transition: 'all 0.2s ease',
                                                    }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                                                            <div style={{
                                                                width: 34, height: 34,
                                                                borderRadius: '50%',
                                                                background: 'var(--color-primary-light)',
                                                                color: 'var(--color-primary)',
                                                                display: 'flex', alignItems: 'center', justifyContent: 'center',
                                                                fontSize: 12, fontWeight: 700,
                                                                border: '1px solid #93c5fd',
                                                                flexShrink: 0,
                                                            }}>
                                                                {getInitials(a.displayName)}
                                                            </div>
                                                            <div style={{ minWidth: 0 }}>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                                                    <span style={{ fontWeight: 600, fontSize: 14, color: 'var(--color-text-primary)' }}>
                                                                        {a.displayName}
                                                                    </span>
                                                                    {a.username && a.username !== a.displayName && (
                                                                        <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
                                                                            (@{a.username})
                                                                        </span>
                                                                    )}
                                                                    {a.userRole && (
                                                                        <span style={{
                                                                            fontSize: 11,
                                                                            fontWeight: 600,
                                                                            padding: '2px 7px',
                                                                            borderRadius: '10px',
                                                                            backgroundColor: '#e2e8f0',
                                                                            color: '#334155',
                                                                        }}>
                                                                            {formatRoleLabel(a.userRole)}
                                                                        </span>
                                                                    )}
                                                                    {a.projectRoleLabel && (
                                                                        <span style={{
                                                                            fontSize: 11,
                                                                            fontWeight: 600,
                                                                            padding: '2px 7px',
                                                                            borderRadius: '10px',
                                                                            backgroundColor: '#dbeafe',
                                                                            color: '#1d4ed8',
                                                                        }}>
                                                                            {a.projectRoleLabel}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 2 }}>
                                                                    Project: <span style={{ fontWeight: 500, color: 'var(--color-text-secondary)' }}>{a.projectName}</span>
                                                                    {a.email ? ` • ${a.email}` : ''}
                                                                </div>
                                                            </div>
                                                        </div>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                                            <select
                                                                className="form-control form-control-sm"
                                                                value={a.permission}
                                                                onChange={(e) => handlePermissionChange(a.projectId, a.userId, e.target.value as Permission)}
                                                                style={{ padding: '4px 10px', fontSize: 12.5, minWidth: 105, height: 32, borderRadius: 6 }}
                                                                title="Change permission level"
                                                            >
                                                                <option value="viewer">Viewer</option>
                                                                <option value="editor">Editor</option>
                                                                <option value="admin">Admin</option>
                                                            </select>
                                                            {a.source === 'assignment' && (
                                                                <button
                                                                    className="btn btn-danger btn-sm"
                                                                    style={{ padding: '6px 12px', fontSize: 13, fontWeight: 500 }}
                                                                    onClick={() => handleRemove(a.projectId, a.userId)}
                                                                >
                                                                    Revoke Access
                                                                </button>
                                                            )}
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>

            {showAssignModal && (
                <div className="modal-backdrop" onClick={() => setShowAssignModal(false)}>
                    <div className="modal" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
                        <div className="modal-header">
                            <h3>Assign Project Permission</h3>
                            <button className="btn btn-ghost btn-sm" onClick={() => setShowAssignModal(false)}>✕</button>
                        </div>
                        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                            <div className="form-group">
                                <label className="form-label">Project</label>
                                <select
                                    className="form-control"
                                    value={assignProjectId}
                                    onChange={(e) => setAssignProjectId(e.target.value)}
                                >
                                    {projects.map((p) => (
                                        <option key={p.id} value={p.id}>{p.name}</option>
                                    ))}
                                </select>
                            </div>
                            <div className="form-group">
                                <label className="form-label">User</label>
                                <select
                                    className="form-control"
                                    value={assignUserId}
                                    onChange={(e) => setAssignUserId(e.target.value)}
                                >
                                    {users.map((u) => (
                                        <option key={u.id} value={u.id}>
                                            {u.displayName || u.username} ({u.email || u.username}) — {formatRoleLabel(u.role)}
                                        </option>
                                    ))}
                                </select>
                            </div>
                            <div className="form-group">
                                <label className="form-label">Permission Level</label>
                                <select
                                    className="form-control"
                                    value={assignPerm}
                                    onChange={(e) => setAssignPerm(e.target.value as Permission)}
                                >
                                    <option value="viewer">Viewer — Read-only access</option>
                                    <option value="editor">Editor — Upload and edit drawings</option>
                                    <option value="admin">Admin — Full project control</option>
                                </select>
                            </div>
                        </div>
                        <div className="modal-footer">
                            <button className="btn btn-secondary" onClick={() => setShowAssignModal(false)} disabled={saving}>
                                Cancel
                            </button>
                            <button className="btn btn-primary" onClick={handleCreateAssignment} disabled={saving || !assignProjectId || !assignUserId}>
                                {saving ? 'Saving...' : 'Save Permission'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
