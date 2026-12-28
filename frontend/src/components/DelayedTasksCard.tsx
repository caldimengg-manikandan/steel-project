import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { DelayedTaskItem } from '../utils/delayedTasks';

interface DelayedTasksCardProps {
    tasks: DelayedTaskItem[];
    isAdminView?: boolean;
    hideProjectCol?: boolean;
    defaultOpen?: boolean;
    controlledOpen?: boolean;
    hideHeader?: boolean;
}

export function DelayedTasksPopover({
    tasks,
    isAdminView = false,
    isOpen,
    onClose,
}: {
    tasks: DelayedTaskItem[];
    isAdminView?: boolean;
    isOpen: boolean;
    onClose: () => void;
}) {
    const navigate = useNavigate();
    if (!isOpen || !tasks || tasks.length === 0) return null;

    // Group by project for compact summary
    const byProject = new Map<string, { projectId: string; projectName: string; items: DelayedTaskItem[] }>();
    for (const t of tasks) {
        const key = t.projectId || t.projectName;
        if (!byProject.has(key)) {
            byProject.set(key, { projectId: t.projectId, projectName: t.projectName, items: [] });
        }
        byProject.get(key)!.items.push(t);
    }

    return (
        <div
            onClick={(e) => e.stopPropagation()}
            style={{
                position: 'absolute',
                top: 'calc(100% + 6px)',
                right: 0,
                width: 340,
                maxWidth: '90vw',
                maxHeight: 300,
                overflowY: 'auto',
                background: '#ffffff',
                border: '1px solid #fecaca',
                borderRadius: 10,
                boxShadow: '0 10px 25px rgba(15, 23, 42, 0.14)',
                zIndex: 50,
                padding: '8px 0',
            }}
        >
            <div
                style={{
                    padding: '4px 12px 8px',
                    borderBottom: '1px solid #fee2e2',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: 11,
                    fontWeight: 700,
                    color: '#991b1b',
                    textTransform: 'uppercase',
                }}
            >
                <span>Delayed Tasks ({tasks.length})</span>
                <button
                    type="button"
                    onClick={onClose}
                    style={{
                        border: 'none',
                        background: 'transparent',
                        color: '#991b1b',
                        cursor: 'pointer',
                        fontSize: 13,
                        fontWeight: 700,
                        padding: '0 4px',
                    }}
                >
                    ✕
                </button>
            </div>
            {Array.from(byProject.values()).map((grp) => (
                <div
                    key={grp.projectId || grp.projectName}
                    onClick={() => {
                        if (grp.projectId) {
                            onClose();
                            navigate(isAdminView ? `/admin/projects/${grp.projectId}` : `/projects/${grp.projectId}`);
                        }
                    }}
                    style={{
                        padding: '8px 12px',
                        borderBottom: '1px solid #f1f5f9',
                        cursor: grp.projectId ? 'pointer' : 'default',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <span style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--color-primary)' }}>
                            {grp.projectName}
                        </span>
                        <span
                            style={{
                                fontSize: 11,
                                fontWeight: 700,
                                padding: '1px 7px',
                                borderRadius: 99,
                                background: '#fee2e2',
                                color: '#991b1b',
                                whiteSpace: 'nowrap',
                            }}
                        >
                            {grp.items.length} delayed
                        </span>
                    </div>
                    <div style={{ marginTop: 4, display: 'flex', flexDirection: 'column', gap: 2 }}>
                        {grp.items.slice(0, 4).map((t, idx) => (
                            <div
                                key={`${t.seqName}_${t.sowName}_${idx}`}
                                style={{
                                    fontSize: 11.5,
                                    color: '#475569',
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    gap: 8,
                                }}
                            >
                                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {t.seqName !== '—' ? t.seqName : t.sowName}
                                    {' · '}
                                    {t.reasonText.includes('Approval') && t.reasonText.includes('Fabrication')
                                        ? 'App & Fab missing'
                                        : t.reasonText.includes('Fabrication')
                                          ? 'Fab missing'
                                          : 'App missing'}
                                </span>
                                <span style={{ color: '#b91c1c', fontWeight: 600, whiteSpace: 'nowrap' }}>
                                    {t.daysOverdue}d
                                </span>
                            </div>
                        ))}
                        {grp.items.length > 4 && (
                            <div style={{ fontSize: 11, color: '#64748b', fontStyle: 'italic' }}>
                                +{grp.items.length - 4} more (click to view)
                            </div>
                        )}
                    </div>
                </div>
            ))}
        </div>
    );
}

interface DelayedTasksCardProps {
    tasks: DelayedTaskItem[];
    isAdminView?: boolean;
    hideProjectCol?: boolean;
    defaultOpen?: boolean;
    controlledOpen?: boolean;
    hideHeader?: boolean;
}

export default function DelayedTasksCard({
    tasks,
    isAdminView = false,
    hideProjectCol = false,
    defaultOpen = false,
    controlledOpen,
    hideHeader = false,
}: DelayedTasksCardProps) {
    const navigate = useNavigate();
    const [internalOpen, setInternalOpen] = useState(defaultOpen);
    const isOpen = controlledOpen !== undefined ? controlledOpen : internalOpen;
    if (!tasks || tasks.length === 0) return null;
    if (hideHeader && !isOpen) return null;

    return (
        <div className="card" style={{ border: '1px solid #fecaca', overflow: 'hidden' }}>
            {!hideHeader && (
                <div
                    className="card-header"
                    onClick={() => setInternalOpen((prev) => !prev)}
                    style={{
                        backgroundColor: '#fef2f2',
                        borderBottom: isOpen ? '1px solid #fecaca' : 'none',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        cursor: 'pointer',
                        userSelect: 'none',
                    }}
                >
                    <span className="card-header-title" style={{ color: '#991b1b', display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span>Delayed Tasks</span>
                        <span
                            style={{
                                fontSize: 11,
                                fontWeight: 700,
                                padding: '2px 8px',
                                borderRadius: 99,
                                backgroundColor: '#dc2626',
                                color: '#ffffff',
                            }}
                        >
                            {tasks.length}
                        </span>
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span style={{ fontSize: 12, color: '#7f1d1d' }}>
                            Due date crossed without required drawing uploads
                        </span>
                        <span style={{ fontSize: 12, fontWeight: 700, color: '#991b1b' }}>
                            {isOpen ? '▲' : '▼'}
                        </span>
                    </div>
                </div>
            )}
            {isOpen && (
                <div className="table-wrapper" style={{ border: 'none', boxShadow: 'none', borderRadius: 0 }}>
                <table>
                    <thead>
                        <tr>
                            {!hideProjectCol && <th>Project</th>}
                            <th>Sequence / SOW</th>
                            <th style={{ width: 115 }}>Due Date</th>
                            <th style={{ width: 125 }}>Overdue</th>
                            <th>Reason</th>
                        </tr>
                    </thead>
                    <tbody>
                        {tasks.map((t, idx) => (
                            <tr
                                key={`${t.projectId}_${t.seqName}_${t.sowName}_${idx}`}
                                onClick={() => {
                                    if (!hideProjectCol && t.projectId) {
                                        navigate(isAdminView ? `/admin/projects/${t.projectId}` : `/projects/${t.projectId}`);
                                    }
                                }}
                                style={{ cursor: !hideProjectCol ? 'pointer' : undefined }}
                            >
                                {!hideProjectCol && (
                                    <td style={{ fontWeight: 600, color: 'var(--color-primary)' }}>
                                        {t.projectName}
                                    </td>
                                )}
                                <td style={{ fontWeight: 600 }}>
                                    {t.seqName !== '—' ? t.seqName : t.sowName}
                                    {t.seqName !== '—' && t.sowName !== '—' && (
                                        <span style={{ fontSize: 11.5, color: 'var(--color-text-muted)', marginLeft: 6 }}>
                                            ({t.sowName})
                                        </span>
                                    )}
                                </td>
                                <td style={{ fontSize: 12.5 }}>{t.dueDate || '—'}</td>
                                <td>
                                    <span
                                        style={{
                                            display: 'inline-block',
                                            whiteSpace: 'nowrap',
                                            fontSize: 11.5,
                                            fontWeight: 700,
                                            padding: '3px 9px',
                                            borderRadius: 99,
                                            backgroundColor: '#fee2e2',
                                            color: '#991b1b',
                                        }}
                                    >
                                        {t.daysOverdue}d overdue
                                    </span>
                                </td>
                                <td style={{ fontSize: 12.5, color: '#7f1d1d', lineHeight: 1.4 }}>
                                    {t.reasonText}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                </div>
            )}
        </div>
    );
}
