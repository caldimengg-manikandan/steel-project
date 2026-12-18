import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMessage } from '../../context/MessageContext';
import {
    IconUsers, IconNotification,
    IconActivity, IconSettings,
    IconPlus, IconEdit, IconSearch
} from '../../components/Icons';
import { useSettings } from '../../context/SettingsContext';
import { useAuth } from '../../context/AuthContext';

type TabId = 'access' | 'email' | 'ui' | 'branding' | 'security' | 'audit';

interface TabItem {
    id: TabId;
    label: string;
    icon: React.ReactNode;
    desc: string;
}

const TABS: TabItem[] = [
    { id: 'access', label: 'User & Access', icon: <IconUsers />, desc: 'Roles, permissions and user management' },
    { id: 'email', label: 'Email Settings', icon: <IconNotification />, desc: 'SMTP sender config and recipient lists' },
    { id: 'ui', label: 'System Preference', icon: <IconSettings />, desc: 'Theme, timezone and language' },
    { id: 'branding', label: 'Company Profile', icon: <IconSettings />, desc: 'Logo and branding' },
    { id: 'security', label: 'Security', icon: <IconActivity />, desc: 'Change your account password' },
    { id: 'audit', label: 'Logs & Audit', icon: <IconActivity />, desc: 'System activity and change history' },
];

// ─── Sub-components ───

const Toggle = ({ enabled, onChange, disabled = false }: { enabled: boolean, onChange: (v: boolean) => void, disabled?: boolean }) => (
    <div
        onClick={() => !disabled && onChange(!enabled)}
        style={{
            width: 38,
            height: 20,
            borderRadius: 10,
            background: disabled ? 'var(--color-bg-page)' : (enabled ? 'var(--color-primary)' : 'var(--color-border)'),
            position: 'relative',
            cursor: disabled ? 'not-allowed' : 'pointer',
            transition: 'background 0.2s',
            flexShrink: 0,
            opacity: disabled ? 0.5 : 1
        }}
    >
        <div style={{
            width: 14,
            height: 14,
            background: 'white',
            borderRadius: '50%',
            position: 'absolute',
            top: 3,
            left: enabled ? 21 : 3,
            transition: 'left 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
            boxShadow: '0 1px 2px rgba(0,0,0,0.1)'
        }} />
    </div>
);

const SettingRow = ({ title, desc, children }: { title: string, desc: string, children: React.ReactNode }) => (
    <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '16px 0',
        borderBottom: '1px solid var(--color-border-light)'
    }}>
        <div style={{ paddingRight: 24 }}>
            <div style={{ fontSize: 14.5, fontWeight: 600, color: 'var(--color-text-primary)' }}>{title}</div>
            <div style={{ fontSize: 13, color: 'var(--color-text-muted)', marginTop: 2 }}>{desc}</div>
        </div>
        {children}
    </div>
);

const Card = ({ title, children, action }: { title: string, children: React.ReactNode, action?: React.ReactNode }) => (
    <div className="card mb-lg">
        <div className="card-header">
            <span className="card-header-title">{title}</span>
            {action}
        </div>
        <div className="card-body">
            {children}
        </div>
    </div>
);

// ─── Main Page ───

const BASE = import.meta.env.VITE_API_URL || '/steel/api';

export default function AdminSettings() {
    const { user } = useAuth();
    const isSuperAdmin = user?.role === 'superadmin' || user?.role === 'admin';
    const [activeTab, setActiveTab] = useState<TabId>('access');
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
    const [roleForm, setRoleForm] = useState<{
        name: string;
        description: string;
        projects: 'Full' | 'Editor' | 'Viewer' | 'None';
        rfi: 'Full' | 'Editor' | 'Viewer' | 'None';
        drawings: 'Full' | 'Editor' | 'Viewer' | 'None';
    }>({
        name: '',
        description: '',
        projects: 'Full',
        rfi: 'Full',
        drawings: 'Full',
    });
    const [logSearch, setLogSearch] = useState('');
    const [logCategory, setLogCategory] = useState<'all' | 'auth' | 'config' | 'projects' | 'modules'>('all');
    const [logs, setLogs] = useState<any[]>([]);
    const [loadingLogs, setLoadingLogs] = useState(false);
    const [logoFile, setLogoFile] = useState<File | null>(null);
    const [uploadingLogo, setUploadingLogo] = useState(false);
    const { settings, updateSettings, refreshSettings } = useSettings();
    const { showMessage } = useMessage();
    const navigate = useNavigate();

    // Email settings state
    const [emailForm, setEmailForm] = useState({
        emailEnabled: false,
        smtpHost: '',
        smtpPort: 587,
        smtpUser: '',
        smtpPass: '',
        smtpFromName: 'Steel Project',
        superAdminEmails: [] as string[],
        projectManagerEmails: [] as string[],
        teamLeadEmails: [] as string[],
    });
    const [emailInputs, setEmailInputs] = useState({ superAdmin: '', projectManager: '', teamLead: '' });
    const [savingEmail, setSavingEmail] = useState(false);
    // Change password state
    const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
    const [savingPw, setSavingPw] = useState(false);
    const [showPw, setShowPw] = useState({ current: false, newPw: false, confirm: false });
    const [triggeringWeeklyReport, setTriggeringWeeklyReport] = useState(false);

    const handleTriggerWeeklyReport = async () => {
        try {
            setTriggeringWeeklyReport(true);
            const res = await fetch(`${BASE}/settings/trigger-weekly-report`, {
                method: 'POST',
                credentials: 'include'
            });
            const data = await res.json();
            if (res.ok) {
                showMessage('Report Sent', data.message || 'Weekly report email sent successfully!', 'success');
            } else {
                showMessage('Error Sending Report', data.error || 'Failed to send weekly report email.', 'error');
            }
        } catch (err: any) {
            showMessage('Error', err.message || 'Network error occurred.', 'error');
        } finally {
            setTriggeringWeeklyReport(false);
        }
    };



    useEffect(() => {
        // Load email settings from existing settings
        if (settings) {
            setEmailForm(prev => ({
                ...prev,
                emailEnabled: (settings as any).emailEnabled || false,
                smtpHost: (settings as any).smtpHost || '',
                smtpPort: (settings as any).smtpPort || 587,
                smtpUser: (settings as any).smtpUser || '',
                smtpPass: (settings as any).smtpPass || '',
                smtpFromName: (settings as any).smtpFromName || 'Steel Project',
                superAdminEmails: (settings as any).superAdminEmails || [],
                projectManagerEmails: (settings as any).projectManagerEmails || [],
                teamLeadEmails: (settings as any).teamLeadEmails || [],
            }));
        }
    }, [settings]);

    useEffect(() => {
        if (activeTab === 'audit') {
            if (!isSuperAdmin) {
                setActiveTab('access');
            } else {
                fetchLogs();
            }
        }
    }, [activeTab, isSuperAdmin]);

    const fetchLogs = async () => {
        setLoadingLogs(true);
        try {
            const res = await fetch(`${BASE}/admin/activity-logs?limit=5000`, {
                credentials: 'include'
            });
            if (res.ok) {
                const data = await res.json();





                setLogs(data.logs || []);
            } else {
                showMessage('Error', 'Failed to fetch logs', 'error');
            }
        } catch (error) {
            console.error('Fetch logs error:', error);
            showMessage('Error', 'An unexpected error occurred while fetching logs', 'error');
        } finally {
            setLoadingLogs(false);
        }
    };

    const handleSettingChange = (key: string, value: any) => {
        updateSettings({ [key]: value });
    };

    const handleLogoUpload = async () => {
        if (!logoFile) return;
        setUploadingLogo(true);
        try {
            const formData = new FormData();
            formData.append('logo', logoFile);

            const res = await fetch(`${BASE}/settings/logo`, {
                method: 'POST',
                body: formData,
                credentials: 'include'
            });

            if (res.ok) {
                showMessage('Success', 'Logo updated successfully!', 'success');
                setLogoFile(null);
                refreshSettings();
            } else {
                const err = await res.json();
                showMessage('Upload Failed', err.error || 'Unknown error occurred during logo upload.', 'error');
            }
        } catch (err) {
            console.error('Logo upload error:', err);
            showMessage('Error', 'An unexpected error occurred during the upload process. Please try again.', 'error');
        } finally {
            setUploadingLogo(false);
        }
    };

    return (
        <div>
            <style>{`
                .settings-layout {
                    display: grid;
                    grid-template-columns: 260px 1fr;
                    gap: 32px;
                    align-items: flex-start;
                }
                .settings-nav {
                    background: var(--color-bg-card);
                    border: 1px solid var(--color-border);
                    border-radius: var(--radius-lg);
                    padding: 8px 0;
                    box-shadow: var(--shadow-sm);
                    position: sticky;
                    top: 80px;
                }
                .settings-nav-item {
                    display: flex;
                    align-items: center;
                    gap: 12px;
                    padding: 12px 20px;
                    font-size: 14px;
                    color: var(--color-text-secondary);
                    cursor: pointer;
                    transition: all 0.2s;
                    border-left: 3px solid transparent;
                }
                .settings-nav-item:hover {
                    background: var(--color-bg-page);
                    color: var(--color-text-primary);
                }
                .settings-nav-item.active {
                    background: var(--color-primary-glow);
                    color: var(--color-primary);
                    border-left-color: var(--color-primary);
                    font-weight: 600;
                }
                .settings-nav-item svg {
                    width: 16px;
                    height: 16px;
                    opacity: 0.7;
                    flex-shrink: 0;
                }
                .settings-nav-item.active svg {
                    opacity: 1;
                }
                .settings-content {
                    min-width: 0;
                }
            `}</style>

            <div className="page-header">
                <div className="page-header-left">
                    <h2 className="page-title">System Settings</h2>
                    <p className="page-subtitle">Turn menu options on or off and manage your preferences</p>
                </div>
            </div>

            <div className="settings-layout">
                {/* Navigation */}
                <aside className="settings-nav">
                    {TABS.filter(tab => tab.id !== 'audit' || isSuperAdmin).map(tab => (
                        <div
                            key={tab.id}
                            className={`settings-nav-item ${activeTab === tab.id ? 'active' : ''}`}
                            onClick={() => setActiveTab(tab.id)}
                        >
                            {tab.icon}
                            <span>{tab.label}</span>
                        </div>
                    ))}
                </aside>

                {/* Content */}
                <main className="settings-content">
                    {activeTab === 'access' && (
                        <>
                            <Card title="Role-Based Access Control" action={
                                <button className="btn btn-primary btn-sm" onClick={() => {
                                    setEditingRoleId(null);
                                    setRoleForm({
                                        name: '',
                                        description: '',
                                        projects: 'Editor',
                                        rfi: 'Editor',
                                        drawings: 'Editor',
                                    });
                                    setIsModalOpen(true);
                                }}><IconPlus /> Create Role</button>
                            }>
                                <div className="table-wrapper">
                                    <table>
                                        <thead>
                                            <tr>
                                                <th>Role Name</th>
                                                <th>Projects</th>
                                                <th>RFI</th>
                                                <th>Drawings</th>
                                                <th>Actions</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {(() => {
                                                const defaultRoles = [
                                                    { id: 'super_admin', name: 'Super Admin', description: 'Full system access — all modules', projects: 'Full', rfi: 'Full', drawings: 'Full' },
                                                    { id: 'project_manager', name: 'Project Manager', description: 'Full system access — all modules', projects: 'Full', rfi: 'Full', drawings: 'Full' },
                                                    { id: 'team_lead', name: 'Team Lead', description: 'Full system access — all modules', projects: 'Full', rfi: 'Full', drawings: 'Full' },
                                                    { id: 'assistant_project_manager', name: 'Assistant Project Manager', description: 'Full system access — all modules', projects: 'Full', rfi: 'Full', drawings: 'Full' },
                                                    { id: 'assistant_team_lead', name: 'Asst. Team Lead', description: 'Full system access — all modules', projects: 'Full', rfi: 'Full', drawings: 'Full' },
                                                    { id: 'team_member', name: 'Team Member', description: 'Editor access — assigned projects only', projects: 'Editor', rfi: 'Editor', drawings: 'Editor' },
                                                ];
                                                const rolesList: any[] = Array.isArray((settings as any)?.rolePermissions) && (settings as any).rolePermissions.length > 0
                                                    ? (settings as any).rolePermissions
                                                    : defaultRoles;
                                                const badgeCls = (lvl: string) =>
                                                    lvl === 'Full' ? 'badge-success' : lvl === 'Editor' ? 'badge-info' : lvl === 'Viewer' ? 'badge-warning' : 'badge-danger';

                                                return rolesList.map((role) => (
                                                    <tr key={role.id || role.name}>
                                                        <td>
                                                            <div style={{ fontWeight: 700, fontSize: 14 }}>{role.name}</div>
                                                            {role.description && (
                                                                <div style={{ fontSize: 11, color: 'var(--color-text-muted)', marginTop: 2 }}>{role.description}</div>
                                                            )}
                                                        </td>
                                                        <td><span className={`badge ${badgeCls(role.projects)}`}>{role.projects}</span></td>
                                                        <td><span className={`badge ${badgeCls(role.rfi)}`}>{role.rfi}</span></td>
                                                        <td><span className={`badge ${badgeCls(role.drawings)}`}>{role.drawings}</span></td>
                                                        <td>
                                                            <button
                                                                className="btn btn-ghost btn-sm btn-icon"
                                                                title={`Edit ${role.name} access`}
                                                                onClick={() => {
                                                                    setEditingRoleId(role.id || role.name);
                                                                    setRoleForm({
                                                                        name: role.name || '',
                                                                        description: role.description || '',
                                                                        projects: role.projects || 'Full',
                                                                        rfi: role.rfi || 'Full',
                                                                        drawings: role.drawings || 'Full',
                                                                    });
                                                                    setIsModalOpen(true);
                                                                }}
                                                            >
                                                                <IconEdit />
                                                            </button>
                                                        </td>
                                                    </tr>
                                                ));
                                            })()}
                                        </tbody>
                                    </table>
                                </div>
                            </Card>

                        </>
                    )}


                    {activeTab === 'email' && (() => {
                        const addEmail = (role: 'superAdmin' | 'projectManager' | 'teamLead') => {
                            const key = role === 'superAdmin' ? 'superAdminEmails' : role === 'projectManager' ? 'projectManagerEmails' : 'teamLeadEmails';
                            const val = emailInputs[role].trim();
                            if (!val || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(val)) {
                                showMessage('Invalid', 'Please enter a valid email address.', 'error');
                                return;
                            }
                            if (emailForm[key].includes(val)) {
                                showMessage('Duplicate', 'This email is already in the list.', 'error');
                                return;
                            }
                            setEmailForm(prev => ({ ...prev, [key]: [...prev[key as keyof typeof prev] as string[], val] }));
                            setEmailInputs(prev => ({ ...prev, [role]: '' }));
                        };

                        const removeEmail = (role: string, email: string) => {
                            setEmailForm(prev => ({ ...prev, [role]: (prev[role as keyof typeof prev] as string[]).filter(e => e !== email) }));
                        };

                        const handleSaveEmail = async () => {
                            setSavingEmail(true);
                            try {
                                const res = await fetch(`${BASE}/settings/email`, {
                                    method: 'PATCH',
                                    headers: { 'Content-Type': 'application/json' },
                                    credentials: 'include',
                                    body: JSON.stringify(emailForm)
                                });

                                if (res.ok) {
                                    showMessage('Saved', 'Email settings saved successfully.', 'success');
                                    refreshSettings();
                                } else {
                                    const err = await res.json();
                                    showMessage('Error', err.error || 'Failed to save.', 'error');
                                }
                            } catch (e) {
                                showMessage('Error', 'Network error.', 'error');
                            } finally {
                                setSavingEmail(false);
                            }
                        };



                        const renderEmailList = (role: 'superAdmin' | 'projectManager' | 'teamLead', label: string, roleKey: string) => (
                            <div style={{ marginBottom: 28 }}>
                                <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 10, color: 'var(--color-text-primary)' }}>{label} Recipients</div>
                                <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                                    <input
                                        type="email"
                                        className="form-control"
                                        placeholder={`Add ${label} email...`}
                                        value={emailInputs[role]}
                                        onChange={e => setEmailInputs(prev => ({ ...prev, [role]: e.target.value }))}
                                        onKeyDown={e => e.key === 'Enter' && addEmail(role)}
                                        style={{ flex: 1 }}
                                    />
                                    <button className="btn btn-primary btn-sm" onClick={() => addEmail(role)}>
                                        <IconPlus /> Add
                                    </button>
                                </div>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                                    {(emailForm[roleKey as keyof typeof emailForm] as string[]).map(email => (
                                        <div key={email} style={{
                                            display: 'inline-flex', alignItems: 'center', gap: 6,
                                            background: 'var(--color-primary-glow)', border: '1px solid var(--color-primary)',
                                            borderRadius: 20, padding: '4px 12px', fontSize: 13
                                        }}>
                                            <span style={{ color: 'var(--color-primary)' }}>{email}</span>
                                            <span
                                                onClick={() => removeEmail(roleKey, email)}
                                                style={{ cursor: 'pointer', color: 'var(--color-text-muted)', fontWeight: 700, lineHeight: 1 }}
                                            >×</span>
                                        </div>
                                    ))}
                                    {(emailForm[roleKey as keyof typeof emailForm] as string[]).length === 0 && (
                                        <span style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>No emails added yet.</span>
                                    )}
                                </div>
                            </div>
                        );

                        return (
                            <>
                                <Card title="System Reports">
                                    <SettingRow title="Weekly Summary Progress" desc="Automatically compile and email the consolidated Project Status Excel sheet to Project Managers.">
                                        <Toggle
                                            enabled={settings.weeklyProgresss}
                                            onChange={(v) => handleSettingChange('weeklyProgresss', v)}
                                        />
                                    </SettingRow>
                                    {settings.weeklyProgresss && (
                                        <div style={{ display: 'flex', gap: 16, alignItems: 'center', marginTop: 16, padding: '16px 20px', background: 'var(--color-bg-page)', borderRadius: 8 }}>
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                                <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-muted)' }}>Trigger Day</label>
                                                <select
                                                    className="form-control"
                                                    style={{ width: 140 }}
                                                    value={settings.weeklyProgressDay ?? 4}
                                                    onChange={(e) => handleSettingChange('weeklyProgressDay', Number(e.target.value))}
                                                >
                                                    <option value={0}>Sunday</option>
                                                    <option value={1}>Monday</option>
                                                    <option value={2}>Tuesday</option>
                                                    <option value={3}>Wednesday</option>
                                                    <option value={4}>Thursday</option>
                                                    <option value={5}>Friday</option>
                                                    <option value={6}>Saturday</option>
                                                </select>
                                            </div>
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                                <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--color-text-muted)' }}>Trigger Time</label>
                                                <input
                                                    type="time"
                                                    className="form-control"
                                                    style={{ width: 120 }}
                                                    value={settings.weeklyProgressTime || '11:45'}
                                                    onChange={(e) => handleSettingChange('weeklyProgressTime', e.target.value)}
                                                />
                                            </div>
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginLeft: 'auto' }}>
                                                <label style={{ fontSize: 12, fontWeight: 600, color: 'transparent' }}>Action</label>
                                                <button
                                                    type="button"
                                                    className="btn btn-secondary"
                                                    onClick={handleTriggerWeeklyReport}
                                                    disabled={triggeringWeeklyReport}
                                                    style={{ display: 'flex', alignItems: 'center', gap: 6, height: 38, padding: '0 14px' }}
                                                    title="Compile and send the latest Project Status Excel sheet to Project Managers right now"
                                                >
                                                    <svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" strokeWidth="2" fill="none">
                                                        <line x1="22" y1="2" x2="11" y2="13"></line>
                                                        <polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>
                                                    </svg>
                                                    {triggeringWeeklyReport ? 'Sending...' : 'Send Report Now'}
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </Card>



                                <Card title="Recipient Email Lists">
                                    {renderEmailList("superAdmin", "Super Admin", "superAdminEmails")}
                                    {renderEmailList("projectManager", "Project Manager", "projectManagerEmails")}
                                    {renderEmailList("teamLead", "Team Lead", "teamLeadEmails")}
                                    <div style={{ paddingTop: 16, borderTop: '1px solid var(--color-border-light)' }}>
                                        <button className="btn btn-primary" onClick={handleSaveEmail} disabled={savingEmail}>
                                            {savingEmail ? 'Saving...' : 'Save Recipient Lists'}
                                        </button>
                                    </div>
                                </Card>
                            </>
                        );
                    })()}

                    {activeTab === 'ui' && (
                        <Card title="Regional & Appearance">
                            <SettingRow title="System Timezone" desc="Set the default timezone for logs and deadlines">
                                <select
                                    className="form-control"
                                    style={{ width: 220 }}
                                    value={settings.timezone}
                                    onChange={(e) => handleSettingChange('timezone', e.target.value)}
                                >
                                    <option value="Asia/Kolkata">(GMT+05:30) India Standard Time</option>
                                    <option value="UTC">(GMT+00:00) UTC</option>
                                    <option value="America/New_York">(GMT-05:00) Eastern Time</option>
                                    <option value="Europe/London">(GMT+00:00) London</option>
                                </select>
                            </SettingRow>
                            <SettingRow title="Date Format" desc="Preferred display for dates system-wide">
                                <select
                                    className="form-control"
                                    style={{ width: 220 }}
                                    value={settings.dateFormat}
                                    onChange={(e) => handleSettingChange('dateFormat', e.target.value)}
                                >
                                    <option value="DD/MM/YYYY">DD/MM/YYYY</option>
                                    <option value="MM/DD/YYYY">MM/DD/YYYY</option>
                                    <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                                </select>
                            </SettingRow>
                            <SettingRow title="Dark Mode" desc="Enable high-contrast dark interface">
                                <Toggle enabled={settings.darkMode} onChange={(v) => handleSettingChange('darkMode', v)} />
                            </SettingRow>
                        </Card>
                    )}

                    {activeTab === 'branding' && (
                        <Card title="Company Branding">
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
                                    <div style={{
                                        width: 100, height: 60,
                                        border: '2px dashed var(--color-border)',
                                        borderRadius: 8,
                                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                                        overflow: 'hidden', background: 'var(--color-bg-page)'
                                    }}>
                                        {settings.logoPath ? (
                                            <img
                                                src={settings.logoPath.startsWith('http') ? settings.logoPath : `${(import.meta.env.VITE_API_URL || '/steel/api').replace(/\/$/, '')}${settings.logoPath.replace(/^\/steel/, '').startsWith('/') ? '' : '/'}${settings.logoPath.replace(/^\/steel/, '')}`}
                                                alt="Logo"
                                                style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }}
                                                onError={(e) => {
                                                    const target = e.target as HTMLImageElement;
                                                    if (!target.dataset.retried) {
                                                        target.dataset.retried = 'true';
                                                        // Fallback to absolute relative if base logic fails
                                                        target.src = settings.logoPath.startsWith('/') ? settings.logoPath : `/${settings.logoPath}`;
                                                    }
                                                }}
                                            />
                                        ) : (
                                            <span style={{ fontSize: 10, color: 'var(--color-text-muted)' }}>No Logo</span>
                                        )}
                                    </div>
                                    <div>
                                        <div style={{ fontSize: 14, fontWeight: 600 }}>System Logo</div>
                                        <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>This logo will appear in Transmittals and Drawing Logs.</div>
                                    </div>
                                </div>

                                <div style={{ display: 'flex', gap: 12, alignItems: 'center', marginTop: 8 }}>
                                    <input
                                        type="file"
                                        id="logo-upload"
                                        accept="image/*"
                                        style={{ display: 'none' }}
                                        onChange={(e) => setLogoFile(e.target.files?.[0] || null)}
                                    />
                                    <label htmlFor="logo-upload" className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
                                        {logoFile ? 'Change File' : 'Select Logo'}
                                    </label>
                                    {logoFile && (
                                        <>
                                            <div style={{ fontSize: 12, color: 'var(--color-primary)', fontWeight: 500 }}>
                                                {logoFile.name}
                                            </div>
                                            <button
                                                className="btn btn-primary btn-sm"
                                                disabled={uploadingLogo}
                                                onClick={handleLogoUpload}
                                            >
                                                {uploadingLogo ? 'Uploading...' : 'Upload & Save'}
                                            </button>
                                        </>
                                    )}
                                </div>
                            </div>
                        </Card>
                    )}



                    {activeTab === 'security' && (
                        <Card title="Change Your Password">
                            <div style={{ maxWidth: 480 }}>
                                <p style={{ fontSize: 13, color: 'var(--color-text-muted)', marginBottom: 24 }}>
                                    Update the password for your admin account. You will need to use the new password next time you log in.
                                </p>
                                <div className="form-group">
                                    <label className="form-label required">Current Password</label>
                                    <div style={{ position: 'relative' }}>
                                        <input
                                            id="admin-current-password"
                                            type={showPw.current ? 'text' : 'password'}
                                            className="form-control"
                                            placeholder="Enter current password"
                                            value={pwForm.currentPassword}
                                            onChange={e => setPwForm(p => ({ ...p, currentPassword: e.target.value }))}
                                            style={{ paddingRight: '2.5rem' }}
                                        />
                                        <button type="button" onClick={() => setShowPw(p => ({ ...p, current: !p.current }))}
                                            style={{ position: 'absolute', right: '0.75rem', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--color-text-muted)', padding: 4, display: 'flex' }}>
                                            {showPw.current
                                                ? <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" /><line x1="1" y1="1" x2="23" y2="23" /></svg>
                                                : <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>}
                                        </button>
                                    </div>
                                </div>
                                <div className="form-group">
                                    <label className="form-label required">New Password</label>
                                    <div style={{ position: 'relative' }}>
                                        <input
                                            id="admin-new-password"
                                            type={showPw.newPw ? 'text' : 'password'}
                                            className="form-control"
                                            placeholder="Minimum 6 characters"
                                            value={pwForm.newPassword}
                                            onChange={e => setPwForm(p => ({ ...p, newPassword: e.target.value }))}
                                            style={{ paddingRight: '2.5rem' }}
                                        />
                                        <button type="button" onClick={() => setShowPw(p => ({ ...p, newPw: !p.newPw }))}
                                            style={{ position: 'absolute', right: '0.75rem', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--color-text-muted)', padding: 4, display: 'flex' }}>
                                            {showPw.newPw
                                                ? <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" /><line x1="1" y1="1" x2="23" y2="23" /></svg>
                                                : <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>}
                                        </button>
                                    </div>
                                </div>
                                <div className="form-group">
                                    <label className="form-label required">Confirm New Password</label>
                                    <div style={{ position: 'relative' }}>
                                        <input
                                            id="admin-confirm-password"
                                            type={showPw.confirm ? 'text' : 'password'}
                                            className="form-control"
                                            placeholder="Re-enter new password"
                                            value={pwForm.confirmPassword}
                                            onChange={e => setPwForm(p => ({ ...p, confirmPassword: e.target.value }))}
                                            style={{ paddingRight: '2.5rem' }}
                                        />
                                        <button type="button" onClick={() => setShowPw(p => ({ ...p, confirm: !p.confirm }))}
                                            style={{ position: 'absolute', right: '0.75rem', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--color-text-muted)', padding: 4, display: 'flex' }}>
                                            {showPw.confirm
                                                ? <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" /><line x1="1" y1="1" x2="23" y2="23" /></svg>
                                                : <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></svg>}
                                        </button>
                                    </div>
                                    {pwForm.confirmPassword && pwForm.newPassword !== pwForm.confirmPassword && (
                                        <div style={{ fontSize: 12, color: 'var(--color-danger, #ef4444)', marginTop: 4 }}>Passwords do not match.</div>
                                    )}
                                </div>
                                <button
                                    className="btn btn-primary"
                                    disabled={savingPw || !pwForm.currentPassword || !pwForm.newPassword || pwForm.newPassword !== pwForm.confirmPassword}
                                    onClick={async () => {
                                        if (pwForm.newPassword.length < 6) {
                                            showMessage('Validation', 'New password must be at least 6 characters.', 'error');
                                            return;
                                        }
                                        setSavingPw(true);
                                        try {
                                            const res = await fetch(`${BASE}/auth/change-password`, {
                                                method: 'PATCH',
                                                headers: { 'Content-Type': 'application/json' },
                                                credentials: 'include',
                                                body: JSON.stringify({ currentPassword: pwForm.currentPassword, newPassword: pwForm.newPassword })
                                            });

                                            const data = await res.json();
                                            if (res.ok) {
                                                showMessage('Success', 'Password updated successfully! Use it next time you log in.', 'success');
                                                setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
                                            } else {
                                                showMessage('Failed', data.error || 'Failed to update password.', 'error');
                                            }
                                        } catch {
                                            showMessage('Error', 'Network error. Please try again.', 'error');
                                        } finally {
                                            setSavingPw(false);
                                        }
                                    }}
                                >
                                    {savingPw ? 'Updating...' : 'Update Password'}
                                </button>
                            </div>
                        </Card>
                    )}

                    {activeTab === 'audit' && isSuperAdmin && (
                        <Card title="System Activity & Login Audit" action={
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                                <div style={{ display: 'flex', background: 'var(--color-bg-page)', borderRadius: 20, padding: 3, border: '1px solid var(--color-border-light)' }}>
                                    <button
                                        type="button"
                                        onClick={() => setLogCategory('all')}
                                        style={{
                                            background: logCategory === 'all' ? 'var(--color-primary)' : 'transparent',
                                            color: logCategory === 'all' ? '#fff' : 'var(--color-text-muted)',
                                            border: 'none', borderRadius: 16, padding: '4px 12px', fontSize: 12, fontWeight: 500, cursor: 'pointer'
                                        }}
                                    >
                                        All ({logs.length})
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setLogCategory('auth')}
                                        style={{
                                            background: logCategory === 'auth' ? 'var(--color-primary)' : 'transparent',
                                            color: logCategory === 'auth' ? '#fff' : 'var(--color-text-muted)',
                                            border: 'none', borderRadius: 16, padding: '4px 12px', fontSize: 12, fontWeight: 500, cursor: 'pointer'
                                        }}
                                    >
                                        Logins & Auth ({logs.filter(l => (l.module || '').toLowerCase() === 'auth' || (l.event || '').toLowerCase().includes('log')).length})
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setLogCategory('config')}
                                        style={{
                                            background: logCategory === 'config' ? 'var(--color-primary)' : 'transparent',
                                            color: logCategory === 'config' ? '#fff' : 'var(--color-text-muted)',
                                            border: 'none', borderRadius: 16, padding: '4px 12px', fontSize: 12, fontWeight: 500, cursor: 'pointer'
                                        }}
                                    >
                                        Settings & Config ({logs.filter(l => (l.module || '').toLowerCase() === 'config').length})
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setLogCategory('projects')}
                                        style={{
                                            background: logCategory === 'projects' ? 'var(--color-primary)' : 'transparent',
                                            color: logCategory === 'projects' ? '#fff' : 'var(--color-text-muted)',
                                            border: 'none', borderRadius: 16, padding: '4px 12px', fontSize: 12, fontWeight: 500, cursor: 'pointer'
                                        }}
                                    >
                                        Projects ({logs.filter(l => (l.module || '').toLowerCase() === 'projects').length})
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setLogCategory('modules')}
                                        style={{
                                            background: logCategory === 'modules' ? 'var(--color-primary)' : 'transparent',
                                            color: logCategory === 'modules' ? '#fff' : 'var(--color-text-muted)',
                                            border: 'none', borderRadius: 16, padding: '4px 12px', fontSize: 12, fontWeight: 500, cursor: 'pointer'
                                        }}
                                    >
                                        All Modules ({logs.filter(l => !['auth', 'config'].includes((l.module || '').toLowerCase())).length})
                                    </button>
                                </div>
                                <div className="search-input-wrapper" style={{ width: 180, background: 'var(--color-bg-page)', border: '1px solid var(--color-border-light)', borderRadius: 20, display: 'flex', alignItems: 'center', padding: '0 12px' }}>
                                    <span style={{ opacity: 0.5, flexShrink: 0, display: 'inline-flex', alignItems: 'center' }}><IconSearch /></span>
                                    <input
                                        type="text"
                                        className="form-control"
                                        placeholder="Search logs..."
                                        style={{ border: 'none', background: 'transparent', height: 32, fontSize: 13 }}
                                        value={logSearch}
                                        onChange={(e) => setLogSearch(e.target.value)}
                                    />
                                </div>
                                <button
                                    type="button"
                                    onClick={fetchLogs}
                                    title="Refresh logs"
                                    className="btn btn-secondary btn-sm"
                                    style={{ height: 32, padding: '0 10px', borderRadius: 16, cursor: 'pointer' }}
                                >
                                    ↻ Refresh
                                </button>
                            </div>
                        }>
                            <div className="table-wrapper">
                                <table>
                                    <thead>
                                        <tr>
                                            <th style={{ width: 180 }}>Timestamp</th>
                                            <th style={{ width: 220 }}>User / Actor</th>
                                            <th style={{ width: 130 }}>Category</th>
                                            <th>Activity Details</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {loadingLogs ? (
                                            <tr><td colSpan={4} style={{ textAlign: 'center', padding: '24px 0' }}>Loading logs...</td></tr>
                                        ) : logs.length === 0 ? (
                                            <tr><td colSpan={4} style={{ textAlign: 'center', padding: '24px 0' }}>No activity logs found.</td></tr>
                                        ) : logs.filter(l => {
                                            if (logCategory === 'auth') {
                                                const isAuth = (l.module || '').toLowerCase() === 'auth' || (l.event || '').toLowerCase().includes('log');
                                                if (!isAuth) return false;
                                            } else if (logCategory === 'config') {
                                                if ((l.module || '').toLowerCase() !== 'config') return false;
                                            } else if (logCategory === 'projects') {
                                                if ((l.module || '').toLowerCase() !== 'projects') return false;
                                            } else if (logCategory === 'modules') {
                                                if (['auth', 'config'].includes((l.module || '').toLowerCase())) return false;
                                            }
                                            if (!logSearch.trim()) return true;
                                            const term = logSearch.toLowerCase();
                                            return (
                                                (l.user && l.user.toLowerCase().includes(term)) ||
                                                (l.module && l.module.toLowerCase().includes(term)) ||
                                                (l.event && l.event.toLowerCase().includes(term))
                                            );
                                        }).map((l, i) => {
                                            const isAuth = (l.module || '').toLowerCase() === 'auth';
                                            const isLogin = (l.event || '').toLowerCase().includes('logged in') || (l.event || '').toLowerCase().includes('login');
                                            const isLogout = (l.event || '').toLowerCase().includes('logged out') || (l.event || '').toLowerCase().includes('logout');

                                            return (
                                                <tr key={i}>
                                                    <td className="font-mono" style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
                                                        {new Date(l.timestamp).toLocaleString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                                                    </td>
                                                    <td>
                                                        <span style={{ fontWeight: 600 }}>{l.user}</span>
                                                    </td>
                                                    <td>
                                                        <span style={{
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            fontSize: 11,
                                                            fontWeight: 600,
                                                            padding: '2px 8px',
                                                            borderRadius: 12,
                                                            background: isAuth ? (isLogout ? 'rgba(239, 68, 68, 0.1)' : 'rgba(16, 185, 129, 0.12)') : 'rgba(99, 102, 241, 0.12)',
                                                            color: isAuth ? (isLogout ? '#ef4444' : '#10b981') : '#6366f1'
                                                        }}>
                                                            {isAuth ? (isLogin ? 'Login' : (isLogout ? 'Logout' : 'Auth')) : (l.module || 'System')}
                                                        </span>
                                                    </td>
                                                    <td style={{ fontSize: 13 }}>{l.event}</td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        </Card>
                    )}

                </main>
            </div>

            {isModalOpen && (
                <div className="modal-overlay" onClick={() => setIsModalOpen(false)}>
                    <div className="modal" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
                        <div className="modal-header">
                            <h3 className="modal-title">{editingRoleId ? `Edit Role Access — ${roleForm.name}` : 'Create New System Role'}</h3>
                            <button className="modal-close" onClick={() => setIsModalOpen(false)}>×</button>
                        </div>
                        <div className="modal-body">
                            <div className="form-group">
                                <label className="form-label required">Role Name</label>
                                <input
                                    type="text"
                                    className="form-control"
                                    placeholder="e.g. Quality Inspector"
                                    value={roleForm.name}
                                    onChange={(e) => setRoleForm(prev => ({ ...prev, name: e.target.value }))}
                                />
                            </div>
                            <div className="form-group" style={{ marginTop: 12 }}>
                                <label className="form-label">Description</label>
                                <input
                                    type="text"
                                    className="form-control"
                                    placeholder="e.g. Full system access — all modules"
                                    value={roleForm.description}
                                    onChange={(e) => setRoleForm(prev => ({ ...prev, description: e.target.value }))}
                                />
                            </div>

                            <div style={{ marginTop: 20 }}>
                                <label className="form-label">Permission Matrix</label>
                                <table style={{ marginTop: 8 }}>
                                    <thead>
                                        <tr>
                                            <th style={{ background: 'none', border: 'none', fontSize: 11 }}>Module</th>
                                            <th style={{ background: 'none', border: 'none', fontSize: 11 }}>Level</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {(['projects', 'rfi', 'drawings'] as const).map((modKey) => (
                                            <tr key={modKey}>
                                                <td style={{ border: 'none', padding: '8px 0', textTransform: modKey === 'rfi' ? 'uppercase' : 'capitalize' }}>
                                                    {modKey}
                                                </td>
                                                <td style={{ border: 'none', padding: '8px 0' }}>
                                                    <select
                                                        className="form-control btn-sm"
                                                        value={roleForm[modKey]}
                                                        onChange={(e) => setRoleForm(prev => ({ ...prev, [modKey]: e.target.value as 'Full' | 'Editor' | 'Viewer' | 'None' }))}
                                                    >
                                                        <option value="Full">Full</option>
                                                        <option value="Editor">Editor</option>
                                                        <option value="Viewer">Viewer</option>
                                                        <option value="None">None</option>
                                                    </select>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            <div className="form-actions">
                                <button className="btn btn-secondary" onClick={() => setIsModalOpen(false)}>Cancel</button>
                                <button
                                    className="btn btn-primary"
                                    disabled={!roleForm.name.trim()}
                                    onClick={async () => {
                                        const defaultRoles = [
                                            { id: 'super_admin', name: 'Super Admin', description: 'Full system access — all modules', projects: 'Full', rfi: 'Full', drawings: 'Full' },
                                            { id: 'project_manager', name: 'Project Manager', description: 'Full system access — all modules', projects: 'Full', rfi: 'Full', drawings: 'Full' },
                                            { id: 'team_lead', name: 'Team Lead', description: 'Full system access — all modules', projects: 'Full', rfi: 'Full', drawings: 'Full' },
                                            { id: 'assistant_project_manager', name: 'Assistant Project Manager', description: 'Full system access — all modules', projects: 'Full', rfi: 'Full', drawings: 'Full' },
                                            { id: 'assistant_team_lead', name: 'Asst. Team Lead', description: 'Full system access — all modules', projects: 'Full', rfi: 'Full', drawings: 'Full' },
                                            { id: 'team_member', name: 'Team Member', description: 'Editor access — assigned projects only', projects: 'Editor', rfi: 'Editor', drawings: 'Editor' },
                                        ];
                                        const currentRoles: any[] = Array.isArray((settings as any)?.rolePermissions) && (settings as any).rolePermissions.length > 0
                                            ? (settings as any).rolePermissions
                                            : defaultRoles;

                                        let nextRoles: any[];
                                        if (editingRoleId) {
                                            nextRoles = currentRoles.map(r =>
                                                (r.id || r.name) === editingRoleId
                                                    ? { ...r, ...roleForm, name: roleForm.name.trim() }
                                                    : r
                                            );
                                        } else {
                                            const newId = roleForm.name.trim().toLowerCase().replace(/\s+/g, '_') + '_' + Date.now();
                                            nextRoles = [...currentRoles, { id: newId, ...roleForm, name: roleForm.name.trim() }];
                                        }

                                        await updateSettings({ rolePermissions: nextRoles } as any);
                                        setIsModalOpen(false);
                                        showMessage('Success', editingRoleId ? 'Role access updated successfully!' : 'Role created successfully!', 'success');
                                    }}
                                >
                                    Save Role
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
