import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { DelayedTaskItem } from '../utils/delayedTasks';

interface DelayedTasksCardProps {
    tasks: DelayedTaskItem[];
    isAdminView?: boolean;
    hideProjectCol?: boolean;
    defaultOpen?: boolean;
}

export default function DelayedTasksCard({
    tasks,
    isAdminView = false,
    hideProjectCol = false,
    defaultOpen = false,
}: DelayedTasksCardProps) {
    const navigate = useNavigate();
    const [isOpen, setIsOpen] = useState(defaultOpen);
    if (!tasks || tasks.length === 0) return null;

    return (
        <div className="card" style={{ border: '1px solid #fecaca', overflow: 'hidden' }}>
            <div
                className="card-header"
                onClick={() => setIsOpen((prev) => !prev)}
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
