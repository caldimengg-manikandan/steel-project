import { useState, useEffect, useCallback } from 'react';
import { adminGetDashboardStats } from '../../services/adminUserApi';
import { adminListClients } from '../../services/adminClientApi';
import { useNavigate } from 'react-router-dom';
import { useSettings } from '../../context/SettingsContext';
import { useAuth } from '../../context/AuthContext';
import { formatDate } from '../../utils/dateUtils';
import type { Client } from '../../types';
import { DelayedTasksPopover } from '../../components/DelayedTasksCard';
import { getProjectDelayedTasks } from '../../utils/delayedTasks';

function StatusBadge({ status, rawStatus }: { status: string, rawStatus?: string }) {
    const map: Record<string, string> = {
        in_progress: 'badge-success', on_hold: 'badge-danger', completed: 'badge-info', archived: 'badge-warning',
    };
    const labels: Record<string, string> = {
        in_progress: 'In-progress', on_hold: 'On Hold', completed: 'Completed', archived: 'Archived',
    };
    
    const displayStatus = rawStatus || labels[status] || status;
    const s = (displayStatus || '').toLowerCase();
    
    let cls = map[status] ?? 'badge-success';
    if (s.includes('hold')) cls = 'badge-danger';
    else if (s.includes('complete')) cls = 'badge-info';
    else if (s.includes('archiv')) cls = 'badge-warning';
    else if (s.includes('progress')) cls = 'badge-success';

    let formatted = displayStatus.replace(/_/g, ' ');
    if (formatted.toLowerCase() === 'in progress') formatted = 'In-progress';
    else formatted = formatted.charAt(0).toUpperCase() + formatted.slice(1);

    return <span className={`badge ${cls}`}>{formatted}</span>;
}

export default function AdminDashboard() {
    const [stats, setStats] = useState<any>(null);
    const [clients, setClients] = useState<Client[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [clientFilter, setClientFilter] = useState('ALL');
    const [showDelayedDetails, setShowDelayedDetails] = useState(false);
    const navigate = useNavigate();
    const { settings } = useSettings();
    const { user } = useAuth();

    const fetchStats = useCallback(async () => {
        try {
            setLoading(true);
            const [data, clientsData] = await Promise.all([
                adminGetDashboardStats(),
                adminListClients()
            ]);
            setStats(data);
            setClients(clientsData.clients || []);
        } catch (err: any) {
            setError(err.message || 'Failed to load dashboard');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchStats();
    }, [fetchStats]);

    if (loading) return (
        <div style={{ padding: '60px 0', textAlign: 'center' }}>
            <div className="spinner mb-sm"></div>
            <p>Loading overview stats...</p>
        </div>
    );

    if (error) return (
        <div className="info-box danger">
            <strong>Error:</strong> {error}
            <button onClick={fetchStats} className="btn btn-ghost btn-sm" style={{ marginLeft: 12 }}>Retry</button>
        </div>
    );

    if (!stats) return null;

    const today = new Date().toISOString().split('T')[0];

    const handleProjectNavigation = (project: any) => {
        const projectId = String(project?._id || project?.id || '').trim();
        if (!projectId || projectId === 'undefined') return;

        navigate(`/admin/projects/${projectId}`);
    };

    const delayedTasks = (stats?.allProjects || stats?.recentProjects || []).flatMap((p: any) =>
        getProjectDelayedTasks(p)
    );

    return (
        <div>
            <div className="page-header">
                <div className="page-header-left">
                    <h2 className="page-title">Welcome back, {user?.username}</h2>
                    <p className="page-subtitle">Overview of your projects, users, and drawings</p>
                </div>
            </div>

            {/* ── Stat Cards ── */}
            <div className="stats-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
                <div className="stat-card accent-blue">
                    <div className="stat-card-label">Total Clients</div>
                    <div className="stat-card-value text-primary">{stats.totalClients || 0}</div>
                    <div className="stat-card-meta">Registered organizations</div>
                </div>

                {settings.moduleProjects && (
                    <div className="stat-card accent-green">
                        <div className="stat-card-label">Total Projects</div>
                        <div className="stat-card-value text-success">{stats.totalProjects || 0}</div>
                        <div className="stat-card-meta">Active & Pending projects</div>
                    </div>
                )}

                <div className="stat-card accent-amber">
                    <div className="stat-card-label">Total Users</div>
                    <div className="stat-card-value text-amber">{stats.totalUsers || 0}</div>
                    <div className="stat-card-meta">Registered platform users</div>
                </div>

                {settings.moduleProjects && (
                    <div className="stat-card accent-violet">
                        <div className="stat-card-label">Active Projects</div>
                        <div className="stat-card-value text-violet">{stats.activeProjects || 0}</div>
                        <div className="stat-card-meta">Projects currently in progress</div>
                    </div>
                )}

                {settings.moduleProjects && (
                    <div style={{ position: 'relative' }}>
                        <div
                            className="stat-card"
                            onClick={() => delayedTasks.length > 0 && setShowDelayedDetails((prev) => !prev)}
                            style={{
                                borderTop: '3px solid #dc2626',
                                cursor: delayedTasks.length > 0 ? 'pointer' : 'default',
                                userSelect: 'none',
                            }}
                        >
                            <div className="stat-card-label" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                <span>Delayed Tasks</span>
                                {delayedTasks.length > 0 && (
                                    <span style={{ fontSize: 11, fontWeight: 700, color: '#dc2626' }}>
                                        {showDelayedDetails ? '▲' : '▼'}
                                    </span>
                                )}
                            </div>
                            <div className="stat-card-value" style={{ color: '#dc2626' }}>
                                {delayedTasks.length}
                            </div>
                            <div className="stat-card-meta">Overdue without uploads</div>
                        </div>
                        <DelayedTasksPopover
                            tasks={delayedTasks}
                            isAdminView
                            isOpen={showDelayedDetails}
                            onClose={() => setShowDelayedDetails(false)}
                        />
                    </div>
                )}
            </div>

            {/* ── Content grid ── */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-lg)' }}>
                {/* My Projects Table */}
                {settings.moduleProjects && (
                    <div className="card">
                        <div className="card-header" style={{ display: 'flex', alignItems: 'center', gap: 15 }}>
                            <span className="card-header-title">My Projects</span>
                            <button className="btn btn-ghost btn-sm" onClick={() => navigate('/admin/projects')}>View All Projects →</button>

                            {/* Client Filter Dropdown */}
                            <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8 }}>
                                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-muted)' }}>Filter by Client:</span>
                                <select
                                    className="form-control form-control-sm"
                                    style={{ width: 'auto', minWidth: 140, height: 32, fontSize: 12 }}
                                    value={clientFilter}
                                    onChange={(e) => setClientFilter(e.target.value)}
                                >
                                    <option value="ALL">All Clients ({stats.totalProjects})</option>
                                    {clients
                                        .map(c => c.name)
                                        .sort()
                                        .map((client: string) => (
                                            <option key={client} value={client}>{client}</option>
                                        ))
                                    }
                                </select>
                            </div>
                        </div>
                        <div className="table-wrapper" style={{ border: 'none', boxShadow: 'none', borderRadius: 0 }}>
                            <table>
                                <thead>
                                    <tr>
                                        <th>Client</th>
                                        <th>Project Name</th>
                                        <th>Approval %</th>
                                        <th>Fabrication %</th>
                                        <th>Sequence %</th>
                                        <th>Status</th>
                                        <th>Updated</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {!stats.recentProjects || stats.recentProjects.length === 0 ? (
                                        <tr>
                                            <td colSpan={7} className="table-empty">
                                                No projects yet. Create your first project.
                                            </td>
                                        </tr>
                                    ) : (
                                        (stats.recentProjects || [])
                                            .filter((p: any) => clientFilter === 'ALL' || p.clientName === clientFilter)
                                            .map((p: any) => (
                                                    <tr key={p._id || p.id}>
                                                        <td style={{ color: 'var(--color-text-secondary)' }}>{p.clientName}</td>
                                                        <td 
                                                            style={{ 
                                                                fontWeight: 600, 
                                                                color: 'var(--color-primary)', 
                                                                cursor: 'pointer',
                                                                textDecoration: 'underline',
                                                                textUnderlineOffset: '2px'
                                                            }}
                                                            onClick={() => handleProjectNavigation(p)}
                                                        >
                                                            {p.name}
                                                        </td>
                                                        <td>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                                                <div style={{width: 40, height: 4, background: '#e2e8f0', borderRadius: 2, overflow: 'hidden'}}>
                                                                    <div style={{width: `${p.approvalPercentage || 0}%`, height: '100%', background: 'var(--color-primary)'}} />
                                                                </div>
                                                                <span style={{fontSize: 11, fontWeight: 700}}>{p.approvalPercentage || 0}%</span>
                                                            </div>
                                                        </td>
                                                        <td>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                                                <div style={{width: 40, height: 4, background: '#e2e8f0', borderRadius: 2, overflow: 'hidden'}}>
                                                                    <div style={{width: `${p.fabricationPercentage || 0}%`, height: '100%', background: 'var(--color-success-mid)'}} />
                                                                </div>
                                                                <span style={{fontSize: 11, fontWeight: 700}}>{p.fabricationPercentage || 0}%</span>
                                                            </div>
                                                        </td>
                                                        <td>
                                                            {(() => {
                                                                const s = p.sequences || [];
                                                                const total = s.length;
                                                                const done = s.filter((seq: any) => seq.status === 'Completed').length;
                                                                const pct = total > 0 ? Math.round((done / total) * 100) : 0;
                                                                return (
                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                                                        <div style={{ width: 40, height: 4, background: '#e2e8f0', borderRadius: 2, overflow: 'hidden' }}>
                                                                            <div style={{ width: `${pct}%`, height: '100%', background: 'var(--accent-violet)' }} />
                                                                        </div>
                                                                        <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent-violet)' }}>{pct}%</span>
                                                                    </div>
                                                                );
                                                            })()}
                                                        </td>
                                                        <td><StatusBadge status={p.status} rawStatus={p.rawStatus} /></td>
                                                        <td style={{ color: 'var(--color-text-muted)', fontSize: 12.5 }}>
                                                            {new Date(p.updatedAt).toLocaleDateString('en-US', {
                                                                day: '2-digit', month: 'short', year: 'numeric',
                                                                hour: '2-digit', minute: '2-digit',
                                                            })}
                                                        </td>
                                                    </tr>
                                            ))
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

            </div>
        </div>
    );
}
