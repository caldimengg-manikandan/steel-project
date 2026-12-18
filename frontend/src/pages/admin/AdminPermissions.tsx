import { useState, useEffect, useCallback, useMemo } from 'react';
import { adminListProjects, adminAssignUser, adminRemoveUserAssignment } from '../../services/projectApi';
import { adminListUsers } from '../../services/adminUserApi';
import { adminListTeams, type Team } from '../../services/adminTeamApi';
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
    const [teams, setTeams] = useState<Team[]>([]);

    const [searchQuery, setSearchQuery] = useState('');
    const [selectedProjectFilter, setSelectedProjectFilter] = useState('all');
    const [selectedPermFilter, setSelectedPermFilter] = useState<'all' | Permission>('all');
    const [expandedUserIds, setExpandedUserIds] = useState<Record<string, boolean>>({});

    const toggleUserExpanded = (uid: string) => {
        setExpandedUserIds((prev) => ({ ...prev, [uid]: !prev[uid] }));
    };

    const [showAssignModal, setShowAssignModal] = useState(false);
    const [assignProjectId, setAssignProjectId] = useState('');
    const [assignTeamFilter, setAssignTeamFilter] = useState('all');
    const [assignUserIds, setAssignUserIds] = useState<string[]>([]);
    const [assignUserSearch, setAssignUserSearch] = useState('');
    const [assignPerm, setAssignPerm] = useState<Permission>('viewer');

    const fetchData = useCallback(async () => {
        try {
            setLoading(true);
            setError('');
            const [projData, userData, teamsData] = await Promise.all([
                adminListProjects(),
                adminListUsers().catch(() => ({ users: [] as User[] })),
                adminListTeams().catch(() => [] as Team[]),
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
            setTeams(Array.isArray(teamsData) ? teamsData : []);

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
                        email: matchedUser?.email || a?.userId?.email || '',
                        userRole: matchedUser?.role || a?.userId?.role || '',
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
        if (!assignProjectId || assignUserIds.length === 0) return;
        try {
            setSaving(true);
            setError('');
            await Promise.all(
                assignUserIds.map((uid) =>
                    adminAssignUser(assignProjectId, {
                        userId: uid,
                        permission: assignPerm,
                    })
                )
            );
            setShowAssignModal(false);
            setAssignProjectId('');
            setAssignTeamFilter('all');
            setAssignUserIds([]);
            setAssignUserSearch('');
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
                            setAssignTeamFilter('all');
                            setAssignUserIds([]);
                            setAssignUserSearch('');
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

            <div style={{ maxWidth: '1200px', margin: '0 auto', paddingBottom: 'var(--space-xl)' }}>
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
                        style={{ flex: '0 1 240px', height: 38, borderRadius: 8 }}
                    >
                        <option value="all">All Projects ({projects.length})</option>
                        {projects.map((p) => (
                            <option key={p.id} value={p.id}>{p.name}</option>
                        ))}
                    </select>
                    <div style={{
                        display: 'inline-flex',
                        backgroundColor: '#f1f5f9',
                        padding: 3,
                        borderRadius: 8,
                        border: '1px solid var(--color-border-light)',
                        gap: 2
                    }}>
                        {(['all', 'viewer', 'editor', 'admin'] as const).map((perm) => {
                            const count = perm === 'all'
                                ? filteredAssignments.length
                                : filteredAssignments.filter(a => a.permission === perm).length;
                            const isActive = selectedPermFilter === perm;
                            return (
                                <button
                                    key={perm}
                                    type="button"
                                    onClick={() => setSelectedPermFilter(perm)}
                                    style={{
                                        border: 'none',
                                        borderRadius: 6,
                                        padding: '5px 12px',
                                        fontSize: 12.5,
                                        fontWeight: isActive ? 600 : 500,
                                        cursor: 'pointer',
                                        backgroundColor: isActive ? '#ffffff' : 'transparent',
                                        color: isActive ? 'var(--color-primary)' : 'var(--color-text-secondary)',
                                        boxShadow: isActive ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                                        transition: 'all 0.15s ease',
                                    }}
                                >
                                    {perm === 'all' ? 'All' : PERM_LABEL[perm]} <span style={{ opacity: 0.75, fontSize: 11.5 }}>({count})</span>
                                </button>
                            );
                        })}
                    </div>
                </div>

                {loading ? (
                    <div className="card" style={{ padding: '40px', textAlign: 'center', color: 'var(--color-text-muted)' }}>
                        Loading original project and user permissions...
                    </div>
                ) : (() => {
                    const visibleAssignments = selectedPermFilter === 'all'
                        ? filteredAssignments
                        : filteredAssignments.filter((a) => a.permission === selectedPermFilter);

                    // Group visible assignments by user so the table stays compact (1 row per user)
                    const userGroupsMap = new Map<string, {
                        userId: string;
                        displayName: string;
                        username: string;
                        email: string;
                        userRole: string;
                        items: Assignment[];
                    }>();

                    for (const a of visibleAssignments) {
                        const existing = userGroupsMap.get(a.userId);
                        if (existing) {
                            existing.items.push(a);
                        } else {
                            userGroupsMap.set(a.userId, {
                                userId: a.userId,
                                displayName: a.displayName,
                                username: a.username,
                                email: a.email || '',
                                userRole: a.userRole || '',
                                items: [a],
                            });
                        }
                    }

                    const userGroups = Array.from(userGroupsMap.values()).sort((a, b) =>
                        a.displayName.localeCompare(b.displayName)
                    );

                    return (
                        <div className="card" style={{ margin: 0, borderRadius: '10px', boxShadow: '0 1px 4px rgba(15, 23, 42, 0.05)', border: '1px solid var(--color-border)', overflow: 'hidden', backgroundColor: '#fff' }}>
                            <div style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                padding: '10px 18px',
                                backgroundColor: '#f8fafc',
                                borderBottom: '1px solid var(--color-border-light)',
                                fontSize: 12.5,
                                color: 'var(--color-text-muted)'
                            }}>
                                <span>
                                    <strong style={{ color: 'var(--color-text-primary)', fontWeight: 600 }}>{userGroups.length}</strong> user{userGroups.length !== 1 ? 's' : ''} &middot; {visibleAssignments.length} project assignment{visibleAssignments.length !== 1 ? 's' : ''}
                                </span>
                                {userGroups.length > 0 && (
                                    <div style={{ display: 'flex', gap: 6 }}>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const next: Record<string, boolean> = {};
                                                userGroups.forEach(g => { next[g.userId] = true; });
                                                setExpandedUserIds(next);
                                            }}
                                            style={{
                                                background: 'none',
                                                border: 'none',
                                                color: 'var(--color-primary)',
                                                fontSize: 12,
                                                fontWeight: 600,
                                                cursor: 'pointer',
                                                padding: '2px 6px',
                                            }}
                                        >
                                            Expand all
                                        </button>
                                        <span style={{ color: 'var(--color-border)' }}>|</span>
                                        <button
                                            type="button"
                                            onClick={() => setExpandedUserIds({})}
                                            style={{
                                                background: 'none',
                                                border: 'none',
                                                color: 'var(--color-text-muted)',
                                                fontSize: 12,
                                                fontWeight: 500,
                                                cursor: 'pointer',
                                                padding: '2px 6px',
                                            }}
                                        >
                                            Collapse all
                                        </button>
                                    </div>
                                )}
                            </div>
                            <div className="table-wrapper" style={{ border: 'none', boxShadow: 'none', borderRadius: 0 }}>
                                <table style={{ borderCollapse: 'collapse' }}>
                                    <thead>
                                        <tr style={{ backgroundColor: '#ffffff', borderBottom: '1px solid var(--color-border-light)' }}>
                                            <th style={{ width: 48, textAlign: 'center', fontSize: 11, fontWeight: 600, letterSpacing: '0.04em', color: 'var(--color-text-muted)' }}>#</th>
                                            <th style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.04em', color: 'var(--color-text-muted)' }}>USER</th>
                                            <th style={{ width: 200, fontSize: 11, fontWeight: 600, letterSpacing: '0.04em', color: 'var(--color-text-muted)' }}>ROLE</th>
                                            <th style={{ fontSize: 11, fontWeight: 600, letterSpacing: '0.04em', color: 'var(--color-text-muted)' }}>ASSIGNED PROJECTS</th>
                                            <th style={{ width: 110, textAlign: 'right', fontSize: 11, fontWeight: 600, letterSpacing: '0.04em', color: 'var(--color-text-muted)' }}>ACCESS</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {userGroups.length === 0 ? (
                                            <tr>
                                                <td colSpan={5} className="table-empty" style={{ padding: '40px', textAlign: 'center', color: 'var(--color-text-muted)' }}>
                                                    No users with permissions match the current filter.
                                                </td>
                                            </tr>
                                        ) : (
                                            userGroups.map((grp, idx) => {
                                                const isExpanded = !!expandedUserIds[grp.userId];
                                                const permSummary = [
                                                    grp.items.filter(i => i.permission === 'admin').length > 0 && `${grp.items.filter(i => i.permission === 'admin').length} Admin`,
                                                    grp.items.filter(i => i.permission === 'editor').length > 0 && `${grp.items.filter(i => i.permission === 'editor').length} Editor`,
                                                    grp.items.filter(i => i.permission === 'viewer').length > 0 && `${grp.items.filter(i => i.permission === 'viewer').length} Viewer`,
                                                ].filter(Boolean).join(' · ');

                                                return (
                                                    <>
                                                        <tr
                                                            key={grp.userId}
                                                            onClick={() => toggleUserExpanded(grp.userId)}
                                                            style={{
                                                                cursor: 'pointer',
                                                                backgroundColor: isExpanded ? '#f8fafc' : '#ffffff',
                                                                transition: 'background-color 0.12s ease',
                                                            }}
                                                        >
                                                            <td style={{ textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 12.5 }}>
                                                                {idx + 1}
                                                            </td>
                                                            <td>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
                                                                    <div style={{
                                                                        width: 34, height: 34,
                                                                        borderRadius: '50%',
                                                                        background: '#eff6ff',
                                                                        color: '#1d4ed8',
                                                                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                                                                        fontSize: 11.5, fontWeight: 700,
                                                                        border: '1px solid #bfdbfe',
                                                                        flexShrink: 0,
                                                                    }}>
                                                                        {getInitials(grp.displayName)}
                                                                    </div>
                                                                    <div style={{ minWidth: 0 }}>
                                                                        <div style={{ fontWeight: 600, fontSize: 13.5, color: 'var(--color-text-primary)', lineHeight: 1.3 }}>
                                                                            {grp.displayName}
                                                                            {grp.username && grp.username !== grp.displayName && (
                                                                                <span style={{ fontSize: 12, fontWeight: 400, color: 'var(--color-text-muted)', marginLeft: 5 }}>
                                                                                    @{grp.username}
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                        {grp.email && (
                                                                            <div style={{ fontSize: 12, color: 'var(--color-text-muted)', marginTop: 1 }}>
                                                                                {grp.email}
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            </td>
                                                            <td>
                                                                {grp.userRole ? (
                                                                    <span style={{
                                                                        fontSize: 11.5,
                                                                        fontWeight: 500,
                                                                        padding: '3px 9px',
                                                                        borderRadius: 6,
                                                                        backgroundColor: '#f1f5f9',
                                                                        color: '#334155',
                                                                        border: '1px solid #e2e8f0',
                                                                        display: 'inline-block',
                                                                    }}>
                                                                        {formatRoleLabel(grp.userRole)}
                                                                    </span>
                                                                ) : (
                                                                    <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>—</span>
                                                                )}
                                                            </td>
                                                            <td>
                                                                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                                                    <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text-primary)' }}>
                                                                        {grp.items.length === 1
                                                                            ? grp.items[0].projectName
                                                                            : `${grp.items.length} Projects`}
                                                                    </span>
                                                                    <span style={{ fontSize: 11.5, color: 'var(--color-text-muted)' }}>
                                                                        {permSummary}
                                                                    </span>
                                                                </div>
                                                            </td>
                                                            <td style={{ textAlign: 'right' }}>
                                                                <button
                                                                    type="button"
                                                                    style={{
                                                                        display: 'inline-flex',
                                                                        alignItems: 'center',
                                                                        gap: 5,
                                                                        padding: '5px 10px',
                                                                        fontSize: 12,
                                                                        fontWeight: 600,
                                                                        borderRadius: 6,
                                                                        border: '1px solid var(--color-border)',
                                                                        backgroundColor: isExpanded ? 'var(--color-primary)' : '#ffffff',
                                                                        color: isExpanded ? '#ffffff' : 'var(--color-text-primary)',
                                                                        cursor: 'pointer',
                                                                        transition: 'all 0.12s ease',
                                                                    }}
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        toggleUserExpanded(grp.userId);
                                                                    }}
                                                                >
                                                                    <span>{isExpanded ? 'Close' : 'Manage'}</span>
                                                                    <svg
                                                                        viewBox="0 0 24 24"
                                                                        fill="none"
                                                                        stroke="currentColor"
                                                                        strokeWidth="2.2"
                                                                        width="13"
                                                                        height="13"
                                                                        style={{
                                                                            transform: isExpanded ? 'rotate(180deg)' : 'rotate(0deg)',
                                                                            transition: 'transform 0.15s ease',
                                                                        }}
                                                                    >
                                                                        <polyline points="6 9 12 15 18 9" />
                                                                    </svg>
                                                                </button>
                                                            </td>
                                                        </tr>
                                                        {isExpanded && (
                                                            <tr key={`${grp.userId}-details`}>
                                                                <td colSpan={5} style={{ padding: '4px 18px 16px 64px', backgroundColor: '#f8fafc', borderBottom: '1px solid var(--color-border-light)' }}>
                                                                    <div style={{
                                                                        borderLeft: '3px solid var(--color-primary)',
                                                                        backgroundColor: '#ffffff',
                                                                        borderRadius: '0 8px 8px 0',
                                                                        boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
                                                                        borderTop: '1px solid var(--color-border-light)',
                                                                        borderRight: '1px solid var(--color-border-light)',
                                                                        borderBottom: '1px solid var(--color-border-light)',
                                                                        overflow: 'hidden',
                                                                    }}>
                                                                        <table style={{ width: '100%', margin: 0 }}>
                                                                            <tbody>
                                                                                {grp.items.map((a, pIdx) => (
                                                                                    <tr key={a.id} style={{ borderTop: pIdx === 0 ? 'none' : '1px solid var(--color-border-light)' }}>
                                                                                        <td style={{ padding: '9px 14px', fontWeight: 500, fontSize: 13, color: 'var(--color-text-primary)' }}>
                                                                                            {a.projectName}
                                                                                        </td>
                                                                                        <td style={{ padding: '9px 12px', width: 150 }}>
                                                                                            {a.projectRoleLabel ? (
                                                                                                <span style={{
                                                                                                    fontSize: 11,
                                                                                                    fontWeight: 600,
                                                                                                    padding: '2px 8px',
                                                                                                    borderRadius: 6,
                                                                                                    backgroundColor: '#eff6ff',
                                                                                                    color: '#1d4ed8',
                                                                                                }}>
                                                                                                    {a.projectRoleLabel}
                                                                                                </span>
                                                                                            ) : (
                                                                                                <span style={{ fontSize: 11.5, color: 'var(--color-text-muted)' }}>Direct Assignment</span>
                                                                                            )}
                                                                                        </td>
                                                                                        <td style={{ padding: '9px 12px', width: 150 }}>
                                                                                            <select
                                                                                                className="form-control form-control-sm"
                                                                                                value={a.permission}
                                                                                                onChange={(e) => handlePermissionChange(a.projectId, a.userId, e.target.value as Permission)}
                                                                                                style={{ padding: '4px 10px', fontSize: 12, minWidth: 115, height: 30, borderRadius: 6 }}
                                                                                                title="Change permission level"
                                                                                            >
                                                                                                <option value="viewer">Viewer</option>
                                                                                                <option value="editor">Editor</option>
                                                                                                <option value="admin">Admin</option>
                                                                                            </select>
                                                                                        </td>
                                                                                        <td style={{ padding: '9px 14px', width: 110, textAlign: 'right' }}>
                                                                                            {a.source === 'assignment' ? (
                                                                                                <button
                                                                                                    className="btn btn-danger btn-sm"
                                                                                                    style={{ padding: '4px 10px', fontSize: 11.5, fontWeight: 500, borderRadius: 6 }}
                                                                                                    onClick={() => handleRemove(a.projectId, a.userId)}
                                                                                                >
                                                                                                    Revoke
                                                                                                </button>
                                                                                            ) : (
                                                                                                <span style={{ fontSize: 11.5, color: 'var(--color-text-muted)' }}>Project Role</span>
                                                                                            )}
                                                                                        </td>
                                                                                    </tr>
                                                                                ))}
                                                                            </tbody>
                                                                        </table>
                                                                    </div>
                                                                </td>
                                                            </tr>
                                                        )}
                                                    </>
                                                );
                                            })
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    );
                })()}
            </div>

            {showAssignModal && (
                <div className="modal-overlay" onClick={() => setShowAssignModal(false)}>
                    <div className="modal" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
                        <div className="modal-header">
                            <h3 className="modal-title">Assign Project Permission</h3>
                            <button className="modal-close" onClick={() => setShowAssignModal(false)}>×</button>
                        </div>
                        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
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
                            {(() => {
                                const getUid = (val: any): string => {
                                    if (!val) return '';
                                    if (typeof val === 'string') return val.trim();
                                    return String(val._id || val.id || '').trim();
                                };
                                const userById = new Map<string, User>();
                                users.forEach(u => userById.set(u.id, u));

                                const pmUsers = users.filter(u => u.role === 'project_manager');

                                // Filter users by selected team or project manager
                                let teamScopedUsers = users;
                                if (assignTeamFilter.startsWith('team:')) {
                                    const tid = assignTeamFilter.slice(5);
                                    const team = teams.find(t => String(t._id || t.id) === tid);
                                    if (team) {
                                        const allowedIds = new Set<string>();
                                        const tMembers = Array.isArray(team.members) ? team.members : (Array.isArray(team.users) ? team.users : []);
                                        const tLeads = Array.isArray(team.lead) ? team.lead : (team.lead ? [team.lead] : []);
                                        tMembers.concat(tLeads).forEach((m: any) => {
                                            const mid = getUid(m);
                                            if (mid) allowedIds.add(mid);
                                        });
                                        const pmId = getUid(team.project_manager);
                                        if (pmId) allowedIds.add(pmId);
                                        const apmId = getUid(team.assistant_project_manager);
                                        if (apmId) allowedIds.add(apmId);
                                        users.forEach(u => {
                                            if (getUid((u as any).team) === tid) allowedIds.add(u.id);
                                        });
                                        teamScopedUsers = users.filter(u => allowedIds.has(u.id));
                                    }
                                } else if (assignTeamFilter.startsWith('pm:')) {
                                    const pmId = assignTeamFilter.slice(3);
                                    const allowedIds = new Set<string>([pmId]);
                                    teams.forEach(t => {
                                        if (getUid(t.project_manager) === pmId) {
                                            const tMembers = Array.isArray(t.members) ? t.members : (Array.isArray(t.users) ? t.users : []);
                                            const tLeads = Array.isArray(t.lead) ? t.lead : (t.lead ? [t.lead] : []);
                                            tMembers.concat(tLeads).forEach((m: any) => {
                                                const mid = getUid(m);
                                                if (mid) allowedIds.add(mid);
                                            });
                                        }
                                    });
                                    users.forEach(u => {
                                        if (getUid((u as any).project_manager) === pmId) allowedIds.add(u.id);
                                    });
                                    teamScopedUsers = users.filter(u => allowedIds.has(u.id));
                                }

                                const visibleModalUsers = teamScopedUsers.filter((u) => {
                                    const q = assignUserSearch.trim().toLowerCase();
                                    if (!q) return true;
                                    return (
                                        (u.displayName || '').toLowerCase().includes(q) ||
                                        (u.username || '').toLowerCase().includes(q) ||
                                        (u.email || '').toLowerCase().includes(q) ||
                                        formatRoleLabel(u.role).toLowerCase().includes(q)
                                    );
                                });

                                const allVisibleSelected = visibleModalUsers.length > 0 && visibleModalUsers.every(u => assignUserIds.includes(u.id));

                                return (
                                    <>
                                        <div className="form-group">
                                            <label className="form-label">Team / Project Manager</label>
                                            <select
                                                className="form-control"
                                                value={assignTeamFilter}
                                                onChange={(e) => setAssignTeamFilter(e.target.value)}
                                            >
                                                <option value="all">All Teams &amp; Users ({users.length})</option>
                                                {teams.length > 0 && (
                                                    <optgroup label="Teams">
                                                        {teams.map((t) => {
                                                            const tid = String(t._id || t.id);
                                                            const pmId = getUid(t.project_manager);
                                                            const pmName = (typeof t.project_manager === 'object' ? (t.project_manager?.displayName || t.project_manager?.username) : '') || userById.get(pmId)?.displayName || userById.get(pmId)?.username || '';
                                                            return (
                                                                <option key={tid} value={`team:${tid}`}>
                                                                    {t.name}{pmName ? ` — PM: ${pmName}` : ''}
                                                                </option>
                                                            );
                                                        })}
                                                    </optgroup>
                                                )}
                                                {pmUsers.length > 0 && (
                                                    <optgroup label="Project Managers">
                                                        {pmUsers.map((pm) => (
                                                            <option key={pm.id} value={`pm:${pm.id}`}>
                                                                PM: {pm.displayName || pm.username}
                                                            </option>
                                                        ))}
                                                    </optgroup>
                                                )}
                                            </select>
                                        </div>

                                        <div className="form-group">
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                                                <label className="form-label" style={{ margin: 0 }}>
                                                    Users {assignUserIds.length > 0 && <span style={{ color: 'var(--color-primary)', fontWeight: 600 }}>({assignUserIds.length} selected)</span>}
                                                </label>
                                                <div style={{ display: 'flex', gap: 10 }}>
                                                    {visibleModalUsers.length > 0 && (
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                if (allVisibleSelected) {
                                                                    const visibleSet = new Set(visibleModalUsers.map(u => u.id));
                                                                    setAssignUserIds(prev => prev.filter(id => !visibleSet.has(id)));
                                                                } else {
                                                                    setAssignUserIds(prev => Array.from(new Set([...prev, ...visibleModalUsers.map(u => u.id)])));
                                                                }
                                                            }}
                                                            style={{ background: 'none', border: 'none', color: 'var(--color-primary)', fontSize: 12, fontWeight: 600, cursor: 'pointer', padding: 0 }}
                                                        >
                                                            {allVisibleSelected ? 'Deselect All' : `Select All (${visibleModalUsers.length})`}
                                                        </button>
                                                    )}
                                                    {assignUserIds.length > 0 && (
                                                        <button
                                                            type="button"
                                                            onClick={() => setAssignUserIds([])}
                                                            style={{ background: 'none', border: 'none', color: 'var(--color-text-muted)', fontSize: 12, cursor: 'pointer', padding: 0 }}
                                                        >
                                                            Clear
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                            <input
                                                type="text"
                                                className="form-control"
                                                placeholder="Search users by name, email, or role..."
                                                value={assignUserSearch}
                                                onChange={(e) => setAssignUserSearch(e.target.value)}
                                                style={{ marginBottom: 8, height: 34, fontSize: 13 }}
                                            />
                                            <div style={{
                                                maxHeight: 200,
                                                overflowY: 'auto',
                                                border: '1px solid var(--color-border)',
                                                borderRadius: 8,
                                                backgroundColor: '#fff',
                                            }}>
                                                {visibleModalUsers.length === 0 ? (
                                                    <div style={{ padding: '18px 12px', textAlign: 'center', fontSize: 12.5, color: 'var(--color-text-muted)' }}>
                                                        No users found for this team/filter.
                                                    </div>
                                                ) : (
                                                    visibleModalUsers.map((u) => {
                                                        const checked = assignUserIds.includes(u.id);
                                                        return (
                                                            <label
                                                                key={u.id}
                                                                style={{
                                                                    display: 'flex',
                                                                    alignItems: 'center',
                                                                    gap: 10,
                                                                    padding: '8px 12px',
                                                                    cursor: 'pointer',
                                                                    borderBottom: '1px solid var(--color-border-light)',
                                                                    backgroundColor: checked ? '#eff6ff' : 'transparent',
                                                                    margin: 0,
                                                                    fontSize: 13,
                                                                }}
                                                            >
                                                                <input
                                                                    type="checkbox"
                                                                    checked={checked}
                                                                    onChange={() => {
                                                                        setAssignUserIds((prev) =>
                                                                            prev.includes(u.id)
                                                                                ? prev.filter((id) => id !== u.id)
                                                                                : [...prev, u.id]
                                                                        );
                                                                    }}
                                                                />
                                                                <div style={{ minWidth: 0, flex: 1 }}>
                                                                    <div style={{ fontWeight: 600, color: 'var(--color-text-primary)' }}>
                                                                        {u.displayName || u.username}
                                                                        <span style={{ fontWeight: 400, color: 'var(--color-text-muted)', marginLeft: 6, fontSize: 12 }}>
                                                                            {formatRoleLabel(u.role)}
                                                                        </span>
                                                                    </div>
                                                                    {u.email && (
                                                                        <div style={{ fontSize: 11.5, color: 'var(--color-text-muted)' }}>
                                                                            {u.email}
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            </label>
                                                        );
                                                    })
                                                )}
                                            </div>
                                        </div>
                                    </>
                                );
                            })()}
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
                            <div className="form-actions" style={{ marginTop: 6, paddingTop: 14, borderTop: '1px solid var(--color-border-light)' }}>
                                <button className="btn btn-secondary" onClick={() => setShowAssignModal(false)} disabled={saving}>
                                    Cancel
                                </button>
                                <button className="btn btn-primary" onClick={handleCreateAssignment} disabled={saving || !assignProjectId || assignUserIds.length === 0}>
                                    {saving ? 'Saving...' : `Save Permission${assignUserIds.length > 1 ? ` (${assignUserIds.length})` : ''}`}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
