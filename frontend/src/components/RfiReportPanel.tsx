import { useState, useEffect, useRef } from 'react';
import { useMessage } from '../context/MessageContext';
import { fetchRfiReports, fetchRfiReportDraft, saveRfiReportDraft, submitRfiReport, getRfiReportDownloadUrl } from '../services/rfiReportApi';
import DateInput from './DateInput';

interface GroupedSkRow {
    key: string;
    indices: number[];
    firstIdx: number;
    firstRow: any;
}

function groupRowsBySk(rows: any[], getSk: (row: any) => string): GroupedSkRow[] {
    const groups: GroupedSkRow[] = [];
    const map = new Map<string, GroupedSkRow>();
    rows.forEach((row, idx) => {
        const rawSk = String(getSk(row) || '').trim();
        const key = rawSk ? rawSk.toUpperCase() : `__EMPTY_${idx}`;
        if (!map.has(key)) {
            const grp: GroupedSkRow = { key, indices: [idx], firstIdx: idx, firstRow: row };
            map.set(key, grp);
            groups.push(grp);
        } else {
            map.get(key)!.indices.push(idx);
        }
    });
    return groups;
}

function AutoTextarea({
    value,
    onChange,
    disabled,
    placeholder,
}: {
    value: string;
    onChange: (val: string) => void;
    disabled: boolean;
    placeholder?: string;
}) {
    const ref = useRef<HTMLTextAreaElement>(null);

    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = `${Math.max(el.scrollHeight, 38)}px`;
    }, [value]);

    return (
        <textarea
            ref={ref}
            rows={1}
            className="form-control"
            style={{
                padding: '6px 8px',
                width: '100%',
                minWidth: 240,
                resize: 'vertical',
                overflow: 'hidden',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
                lineHeight: 1.4,
                minHeight: 38,
                background: disabled ? 'transparent' : undefined,
            }}
            value={value}
            placeholder={placeholder}
            onChange={(e) => onChange(e.target.value)}
            disabled={disabled}
        />
    );
}

interface RfiReportPanelProps {
    projectId: string;
    projectName?: string;
    initialMode?: 'view' | 'edit';
    canEdit?: boolean;
    onModeChange?: (mode: 'view' | 'edit') => void;
    onClose?: () => void;
}

export default function RfiReportPanel({ projectId, projectName, initialMode = 'view', canEdit = true, onModeChange, onClose }: RfiReportPanelProps) {
    const { showMessage } = useMessage();
    const [loading, setLoading] = useState(false);
    
    const [currentReportId, setCurrentReportId] = useState<string | null>(null);
    const [activeTab, setActiveTab] = useState('RFI LOG');
    const [editMode, setEditMode] = useState(initialMode === 'edit');
    const [reportDate, setReportDate] = useState(new Date().toISOString().split('T')[0]);
    
    const [cdrfiData, setCdrfiData] = useState<any[]>([]);
    const [rfiData, setRfiData] = useState<any[]>([]);
    const [dragRowIdx, setDragRowIdx] = useState<number | null>(null);
    const [dragOverRowIdx, setDragOverRowIdx] = useState<number | null>(null);
    
    // Auto fetch state
    // removed autoFetchData to fix TS error

    useEffect(() => {
        setEditMode(initialMode === 'edit');
    }, [initialMode]);

    useEffect(() => {
        loadAndInitialize();
    }, [projectId]);

    // Auto-sync with RFI / CDRFI modules when window regains focus or periodically in view mode
    useEffect(() => {
        if (editMode) return;
        const onFocus = () => {
            fetchLiveAutoData(currentReportId || 'new');
        };
        window.addEventListener('focus', onFocus);
        const timer = setInterval(() => {
            fetchLiveAutoData(currentReportId || 'new');
        }, 30000);
        return () => {
            window.removeEventListener('focus', onFocus);
            clearInterval(timer);
        };
    }, [projectId, currentReportId, editMode]);

    const loadAndInitialize = async () => {
        try {
            setLoading(true);
            const res = await fetchRfiReports(projectId);
            
            if (res.reports && res.reports.length > 0) {
                const draft = res.reports.find((r: any) => r.status === 'Draft');
                if (draft) {
                    setCurrentReportId(draft._id || draft.id);
                    fetchLiveAutoData(draft._id || draft.id);
                } else {
                    const latest = res.reports[0];
                    setCurrentReportId(latest._id || latest.id);
                    fetchLiveAutoData(latest._id || latest.id);
                }
            } else {
                handleCreateNew();
            }
        } catch (err) {
            console.error(err);
            handleCreateNew();
        } finally {
            setLoading(false);
        }
    };

    const handleCreateNew = () => {
        setCurrentReportId(null);
        setReportDate(new Date().toISOString().split('T')[0]);
        setCdrfiData([]);
        setRfiData([]);
        setActiveTab('RFI LOG');
        fetchLiveAutoData('new');
    };

    const fetchLiveAutoData = async (reportId: string) => {
        try {
            const res = await fetchRfiReportDraft(projectId, reportId === 'new' ? 'dummy' : reportId);
            const formatIsoDate = (d?: string) => {
                if (!d) return '';
                if (d.includes('T')) return d.split('T')[0];
                try {
                    const parsed = new Date(d);
                    if (!isNaN(parsed.getTime())) return parsed.toISOString().split('T')[0];
                } catch {}
                return d;
            };

            const mapRfi = (r: any) => ({
                isCustomRow: Boolean(r.isCustomRow),
                extractionId: r.extractionId || '',
                itemId: r.itemId || (r._id ? String(r._id) : ''),
                caldimSk: r.caldimSk || r.skNumber || r.rfiNumber || '',
                rfiNumber: r.caldimSk || r.skNumber || r.rfiNumber || '',
                clientRfiNumber: r.clientRfiNumber || '',
                status: (r.status || 'OPEN').toUpperCase(),
                priority: r.priority || '',
                sentDate: formatIsoDate(r.sentDate || r.sentOn),
                seqArea: r.seqArea || '',
                description: r.question || r.description || '',
                response: r.response || '',
                receivedDate: formatIsoDate(r.receivedDate || r.closedOn),
                remarks: r.remarks || ''
            });

            const mapCdrfi = (c: any) => ({
                isCustomRow: Boolean(c.isCustomRow),
                extractionId: c.extractionId || '',
                itemId: c.itemId || (c._id ? String(c._id) : ''),
                caldimCdrfiNo: c.caldimCdrfiNo || c.skNumber || c.rfiNumber || c.id || '',
                clientCdrfiNo: c.clientCdrfiNo || c.clientRfiNumber || '',
                status: (c.status || 'OPEN').toUpperCase(),
                priority: c.priority || '',
                sentDate: formatIsoDate(c.sentDate || c.sentOn),
                seqArea: c.seqArea || '',
                description: c.description || '',
                response: c.response || '',
                receivedDate: formatIsoDate(c.receivedDate || c.closedOn),
                remarks: c.remarks || ''
            });

            const liveRfis = (res.autoFetch?.rfis || []).map(mapRfi);
            const liveCdrfis = (res.autoFetch?.cdrfis || []).map(mapCdrfi);

            if (reportId !== 'new' && res.report) {
                setReportDate(res.report.reportDate);

                const savedRfis = (res.report.rfiData || []).map(mapRfi);
                const customRfis = savedRfis.filter((r: any) => r.isCustomRow);
                setRfiData(liveRfis.length > 0 ? [...liveRfis, ...customRfis] : savedRfis);

                const savedCdrfis = (res.report.cdrfiData || []).map(mapCdrfi);
                const customCdrfis = savedCdrfis.filter((c: any) => c.isCustomRow);
                setCdrfiData(liveCdrfis.length > 0 ? [...liveCdrfis, ...customCdrfis] : savedCdrfis);

                setCurrentReportId(res.report._id);
            } else if (res.autoFetch) {
                setRfiData(liveRfis);
                setCdrfiData(liveCdrfis);
            }
        } catch (e) {
            console.error('Failed to fetch auto data', e);
        }
    };

    const handleSaveDraft = async () => {
        try {
            const data = {
                reportId: currentReportId,
                reportDate,
                rfiData,
                cdrfiData,
                status: 'Draft'
            };
            const res = await saveRfiReportDraft(projectId, data);
            setCurrentReportId(res.report._id);
            showMessage('Draft saved successfully', 'success');
            setEditMode(false);
            if (onModeChange) onModeChange('view');
        } catch (error: any) {
            showMessage(error.message || 'Failed to save draft', 'error');
        }
    };

    const handleSubmitReport = async () => {
        try {
            if (!currentReportId) {
                const data = {
                    reportId: currentReportId,
                    reportDate,
                    rfiData,
                    cdrfiData,
                    status: 'Draft'
                };
                const res = await saveRfiReportDraft(projectId, data);
                await submitRfiReport(projectId, res.report._id, { reportDate, rfiData, cdrfiData });
            } else {
                await submitRfiReport(projectId, currentReportId, { reportDate, rfiData, cdrfiData });
            }
            showMessage('Report submitted successfully', 'success');
            setEditMode(false);
            if (onModeChange) onModeChange('view');
            loadAndInitialize();
        } catch (error: any) {
            showMessage(error.message || 'Failed to submit report', 'error');
        }
    };

    if (loading) {
        return <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-muted)' }}>Loading RFI data...</div>;
    }

    return (
        <div className="weekly-progress-panel" style={{ width: '100%', maxWidth: '100%', minWidth: 0, boxSizing: 'border-box', display: 'flex', flexDirection: 'column' }}>
            <style>{`
                /* Global overrides to prevent the main page from scrolling horizontally */
                .page-content {
                    max-width: 100% !important;
                    overflow-x: hidden !important;
                    display: flex;
                    flex-direction: column;
                }
                .main-content {
                    max-width: 100% !important;
                    overflow-x: hidden !important;
                }
            `}</style>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
                <h3 style={{ fontSize: 18, color: 'var(--color-text-primary)' }}>RFI Module - {projectName}</h3>
                <div style={{ display: 'flex', gap: 12 }}>
                    {!editMode && canEdit && <button className="btn btn-secondary" onClick={handleCreateNew}>Create New Report</button>}
                    {editMode ? (
                        <>
                            {currentReportId && currentReportId !== 'new' && (
                                <button className="btn btn-secondary" onClick={() => window.open(getRfiReportDownloadUrl(projectId, currentReportId), '_blank')}>
                                    <svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" strokeWidth="2" fill="none" style={{ marginRight: 6, verticalAlign: 'text-bottom' }}>
                                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                                        <polyline points="7 10 12 15 17 10"></polyline>
                                        <line x1="12" y1="15" x2="12" y2="3"></line>
                                    </svg>
                                    Download Excel
                                </button>
                            )}
                            <button className="btn btn-secondary" onClick={handleSaveDraft}>Save Draft</button>
                            <button className="btn btn-primary" onClick={handleSubmitReport}>Submit Report</button>
                            <button className="btn btn-ghost" onClick={() => { setEditMode(false); if (onModeChange) onModeChange('view'); }}>Cancel</button>
                        </>
                    ) : (
                        <>
                            {currentReportId && currentReportId !== 'new' && (
                                <button className="btn btn-secondary" onClick={() => window.open(getRfiReportDownloadUrl(projectId, currentReportId), '_blank')}>
                                    <svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" strokeWidth="2" fill="none" style={{ marginRight: 6, verticalAlign: 'text-bottom' }}>
                                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                                        <polyline points="7 10 12 15 17 10"></polyline>
                                        <line x1="12" y1="15" x2="12" y2="3"></line>
                                    </svg>
                                    Download Excel
                                </button>
                            )}
                            {canEdit && <button className="btn btn-secondary" onClick={() => { setEditMode(true); if (onModeChange) onModeChange('edit'); }}>Edit Draft</button>}
                        </>
                    )}
                </div>
            </div>

            <div className="card" style={{ width: '100%', maxWidth: '100%', minWidth: 0, boxSizing: 'border-box' }}>
                <div className="tabs">
                    {['RFI LOG', 'CDRFI LOG'].map(tab => (
                        <button key={tab} className={`tab-item ${activeTab === tab ? 'active' : ''}`} onClick={() => setActiveTab(tab)}>{tab}</button>
                    ))}
                </div>
                
                <div className="tab-content" style={{ padding: 20, width: '100%', maxWidth: '100%', minWidth: 0, boxSizing: 'border-box' }}>
                    {activeTab === 'RFI LOG' && (
                        <>
                            <div className="table-wrapper" style={{ overflowX: 'auto', width: '100%', maxWidth: '100%', minWidth: 0, boxSizing: 'border-box' }}>
                                <table className="excel-table" style={{ width: '100%', minWidth: 'max-content', borderCollapse: 'collapse' }}>
                                <thead>
                                    <tr>
                                        {editMode && <th style={{ width: 34, minWidth: 34 }}></th>}
                                        <th style={{ width: 130, minWidth: 130, position: 'sticky', left: 0, zIndex: 10, background: 'var(--color-bg-card, #1e2533)' }}>CALDIM SK</th>
                                        <th style={{ width: 130, minWidth: 130, position: 'sticky', left: 130, zIndex: 10, background: 'var(--color-bg-card, #1e2533)', boxShadow: '2px 0 5px -2px rgba(0,0,0,0.3)' }}>CLIENT RFI</th>
                                        <th style={{ minWidth: 110 }}>STATUS</th>
                                        <th style={{ minWidth: 110 }}>PRIORITY</th>
                                        <th style={{ minWidth: 130 }}>SENT DATE</th>
                                        <th style={{ minWidth: 120 }}>SEQ/AREA</th>
                                        <th style={{ minWidth: 260 }}>DESCRIPTION</th>
                                        <th style={{ minWidth: 220 }}>RESPONSE</th>
                                        <th style={{ minWidth: 130 }}>RECEIVED DATE</th>
                                        <th style={{ minWidth: 180 }}>REMARKS</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {groupRowsBySk(rfiData, (r) => r.caldimSk || r.rfiNumber || '').flatMap((grp) =>
                                        grp.indices.map((idx, subIdx) => {
                                            const row = rfiData[idx];
                                            return (
                                                <tr
                                                    key={idx}
                                                    draggable={editMode}
                                                    onDragStart={(e) => {
                                                        if (!editMode) return;
                                                        setDragRowIdx(idx);
                                                        e.dataTransfer.effectAllowed = 'move';
                                                    }}
                                                    onDragOver={(e) => {
                                                        if (!editMode || dragRowIdx === null) return;
                                                        e.preventDefault();
                                                        setDragOverRowIdx(idx);
                                                    }}
                                                    onDrop={(e) => {
                                                        e.preventDefault();
                                                        if (!editMode || dragRowIdx === null || dragRowIdx === idx) {
                                                            setDragRowIdx(null);
                                                            setDragOverRowIdx(null);
                                                            return;
                                                        }
                                                        const next = [...rfiData];
                                                        const [moved] = next.splice(dragRowIdx, 1);
                                                        next.splice(idx, 0, moved);
                                                        setRfiData(next);
                                                        setDragRowIdx(null);
                                                        setDragOverRowIdx(null);
                                                    }}
                                                    onDragEnd={() => {
                                                        setDragRowIdx(null);
                                                        setDragOverRowIdx(null);
                                                    }}
                                                    style={{
                                                        borderTop: dragOverRowIdx === idx ? '2px solid #2563eb' : undefined,
                                                    }}
                                                >
                                                    {editMode && (
                                                        <td style={{ textAlign: 'center', cursor: 'grab', color: '#94a3b8', userSelect: 'none' }} title="Drag to reorder">
                                                            ⋮⋮
                                                        </td>
                                                    )}
                                                    {subIdx === 0 && (
                                                        <td
                                                            rowSpan={grp.indices.length}
                                                            style={{ position: 'sticky', left: 0, zIndex: 5, background: 'var(--color-bg-card, #fff)', verticalAlign: 'middle' }}
                                                        >
                                                            <input
                                                                type="text"
                                                                className="form-control"
                                                                style={{ padding: 4, width: '100%', background: 'transparent' }}
                                                                value={row.caldimSk || row.rfiNumber || ''}
                                                                onChange={(e) => {
                                                                    const nd = [...rfiData];
                                                                    grp.indices.forEach((i) => {
                                                                        nd[i] = { ...nd[i], caldimSk: e.target.value, rfiNumber: e.target.value };
                                                                    });
                                                                    setRfiData(nd);
                                                                }}
                                                                disabled={!editMode}
                                                            />
                                                        </td>
                                                    )}
                                                    <td style={{ position: 'sticky', left: 130, zIndex: 5, background: 'var(--color-bg-card, #fff)', boxShadow: '2px 0 5px -2px rgba(0,0,0,0.3)' }}><input type="text" className="form-control" style={{ padding: 4, width: '100%', background: 'transparent' }} value={row.clientRfiNumber || ''} onChange={e => { const nd = [...rfiData]; nd[idx].clientRfiNumber = e.target.value; setRfiData(nd); }} disabled={!editMode} /></td>
                                                    <td>
                                                        <select className="form-control" style={{ padding: '4px 24px 4px 8px', width: '100%', minWidth: 100 }} value={row.status || 'OPEN'} onChange={e => { const nd = [...rfiData]; nd[idx].status = e.target.value; setRfiData(nd); }} disabled={!editMode}>
                                                            <option value="OPEN">OPEN</option>
                                                            <option value="CLOSED">CLOSED</option>
                                                        </select>
                                                    </td>
                                                    <td>
                                                        <select className="form-control" style={{ padding: '4px 24px 4px 8px', width: '100%', minWidth: 100 }} value={row.priority || ''} onChange={e => { const nd = [...rfiData]; nd[idx].priority = e.target.value; setRfiData(nd); }} disabled={!editMode}>
                                                            <option value="">—</option>
                                                            <option value="High">High</option>
                                                            <option value="Medium">Medium</option>
                                                            <option value="Low">Low</option>
                                                        </select>
                                                    </td>
                                                    <td><DateInput className="form-control" style={{ padding: 4, width: '100%' }} value={row.sentDate || ''} onChange={val => { const nd = [...rfiData]; nd[idx].sentDate = val; setRfiData(nd); }} disabled={!editMode} /></td>
                                                    <td><input type="text" className="form-control" style={{ padding: 4, width: '100%' }} value={row.seqArea || ''} onChange={e => { const nd = [...rfiData]; nd[idx].seqArea = e.target.value; setRfiData(nd); }} disabled={!editMode} /></td>
                                                    <td><AutoTextarea value={row.description || ''} onChange={val => { const nd = [...rfiData]; nd[idx].description = val; setRfiData(nd); }} disabled={!editMode} /></td>
                                                    <td><AutoTextarea value={row.response || ''} onChange={val => { const nd = [...rfiData]; nd[idx].response = val; nd[idx].status = val.trim() ? 'CLOSED' : 'OPEN'; setRfiData(nd); }} disabled={!editMode} /></td>
                                                    <td><DateInput className="form-control" style={{ padding: 4, width: '100%' }} value={row.receivedDate || ''} onChange={val => { const nd = [...rfiData]; nd[idx].receivedDate = val; setRfiData(nd); }} disabled={!editMode} /></td>
                                                    <td><AutoTextarea value={row.remarks || ''} onChange={val => { const nd = [...rfiData]; nd[idx].remarks = val; setRfiData(nd); }} disabled={!editMode} /></td>
                                                </tr>
                                            );
                                        })
                                    )}
                                    {rfiData.length === 0 && (
                                        <tr>
                                            <td colSpan={10} style={{ textAlign: 'center', padding: '24px 0', color: 'var(--color-text-muted)' }}>No RFIs found. Add a custom row below.</td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                        {canEdit && <div style={{ margin: 16, marginTop: 16 }}><button className="btn btn-primary btn-sm" onClick={() => { setRfiData([...rfiData, { isCustomRow: true, caldimSk: '', rfiNumber: '', clientRfiNumber: '', status: 'OPEN', priority: '', sentDate: '', seqArea: '', description: '', response: '', receivedDate: '', remarks: '' }]); if (!editMode) { setEditMode(true); if (onModeChange) onModeChange('edit'); } }}>+ Add Custom RFI</button></div>}
                        </>
                    )}

                    {activeTab === 'CDRFI LOG' && (
                        <>
                            <div className="table-wrapper" style={{ overflowX: 'auto', width: '100%', maxWidth: '100%', minWidth: 0, boxSizing: 'border-box' }}>
                                <table className="excel-table" style={{ width: '100%', minWidth: 'max-content', borderCollapse: 'collapse' }}>
                                <thead>
                                    <tr>
                                        {editMode && <th style={{ width: 34, minWidth: 34 }}></th>}
                                        <th style={{ width: 140, minWidth: 140, position: 'sticky', left: 0, zIndex: 10, background: 'var(--color-bg-card, #1e2533)' }}>CALDIM CDRFI</th>
                                        <th style={{ width: 140, minWidth: 140, position: 'sticky', left: 140, zIndex: 10, background: 'var(--color-bg-card, #1e2533)', boxShadow: '2px 0 5px -2px rgba(0,0,0,0.3)' }}>CLIENT CDRFI</th>
                                        <th style={{ minWidth: 110 }}>STATUS</th>
                                        <th style={{ minWidth: 110 }}>PRIORITY</th>
                                        <th style={{ minWidth: 130 }}>SENT DATE</th>
                                        <th style={{ minWidth: 120 }}>SEQ/AREA</th>
                                        <th style={{ minWidth: 260 }}>DESCRIPTION</th>
                                        <th style={{ minWidth: 220 }}>RESPONSE</th>
                                        <th style={{ minWidth: 130 }}>RECEIVED DATE</th>
                                        <th style={{ minWidth: 180 }}>REMARKS</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {groupRowsBySk(cdrfiData, (r) => r.caldimCdrfiNo || '').flatMap((grp) =>
                                        grp.indices.map((idx, subIdx) => {
                                            const row = cdrfiData[idx];
                                            return (
                                                <tr
                                                    key={idx}
                                                    draggable={editMode}
                                                    onDragStart={(e) => {
                                                        if (!editMode) return;
                                                        setDragRowIdx(idx);
                                                        e.dataTransfer.effectAllowed = 'move';
                                                    }}
                                                    onDragOver={(e) => {
                                                        if (!editMode || dragRowIdx === null) return;
                                                        e.preventDefault();
                                                        setDragOverRowIdx(idx);
                                                    }}
                                                    onDrop={(e) => {
                                                        e.preventDefault();
                                                        if (!editMode || dragRowIdx === null || dragRowIdx === idx) {
                                                            setDragRowIdx(null);
                                                            setDragOverRowIdx(null);
                                                            return;
                                                        }
                                                        const next = [...cdrfiData];
                                                        const [moved] = next.splice(dragRowIdx, 1);
                                                        next.splice(idx, 0, moved);
                                                        setCdrfiData(next);
                                                        setDragRowIdx(null);
                                                        setDragOverRowIdx(null);
                                                    }}
                                                    onDragEnd={() => {
                                                        setDragRowIdx(null);
                                                        setDragOverRowIdx(null);
                                                    }}
                                                    style={{
                                                        borderTop: dragOverRowIdx === idx ? '2px solid #2563eb' : undefined,
                                                    }}
                                                >
                                                    {editMode && (
                                                        <td style={{ textAlign: 'center', cursor: 'grab', color: '#94a3b8', userSelect: 'none' }} title="Drag to reorder">
                                                            ⋮⋮
                                                        </td>
                                                    )}
                                                    {subIdx === 0 && (
                                                        <td
                                                            rowSpan={grp.indices.length}
                                                            style={{ position: 'sticky', left: 0, zIndex: 5, background: 'var(--color-bg-card, #fff)', verticalAlign: 'middle' }}
                                                        >
                                                            <input
                                                                type="text"
                                                                className="form-control"
                                                                style={{ padding: 4, width: '100%', background: 'transparent' }}
                                                                value={row.caldimCdrfiNo || ''}
                                                                onChange={(e) => {
                                                                    const nd = [...cdrfiData];
                                                                    grp.indices.forEach((i) => {
                                                                        nd[i] = { ...nd[i], caldimCdrfiNo: e.target.value };
                                                                    });
                                                                    setCdrfiData(nd);
                                                                }}
                                                                disabled={!editMode}
                                                            />
                                                        </td>
                                                    )}
                                                    <td style={{ position: 'sticky', left: 140, zIndex: 5, background: 'var(--color-bg-card, #fff)', boxShadow: '2px 0 5px -2px rgba(0,0,0,0.3)' }}><input type="text" className="form-control" style={{ padding: 4, width: '100%', background: 'transparent' }} value={row.clientCdrfiNo || ''} onChange={e => { const nd = [...cdrfiData]; nd[idx].clientCdrfiNo = e.target.value; setCdrfiData(nd); }} disabled={!editMode} /></td>
                                                    <td>
                                                        <select className="form-control" style={{ padding: '4px 24px 4px 8px', width: '100%', minWidth: 100 }} value={row.status || 'OPEN'} onChange={e => { const nd = [...cdrfiData]; nd[idx].status = e.target.value; setCdrfiData(nd); }} disabled={!editMode}>
                                                            <option value="OPEN">OPEN</option>
                                                            <option value="CLOSED">CLOSED</option>
                                                        </select>
                                                    </td>
                                                    <td>
                                                        <select className="form-control" style={{ padding: '4px 24px 4px 8px', width: '100%', minWidth: 100 }} value={row.priority || ''} onChange={e => { const nd = [...cdrfiData]; nd[idx].priority = e.target.value; setCdrfiData(nd); }} disabled={!editMode}>
                                                            <option value="">—</option>
                                                            <option value="High">High</option>
                                                            <option value="Medium">Medium</option>
                                                            <option value="Low">Low</option>
                                                        </select>
                                                    </td>
                                                    <td><DateInput className="form-control" style={{ padding: 4, width: '100%' }} value={row.sentDate || ''} onChange={val => { const nd = [...cdrfiData]; nd[idx].sentDate = val; setCdrfiData(nd); }} disabled={!editMode} /></td>
                                                    <td><input type="text" className="form-control" style={{ padding: 4, width: '100%' }} value={row.seqArea || ''} onChange={e => { const nd = [...cdrfiData]; nd[idx].seqArea = e.target.value; setCdrfiData(nd); }} disabled={!editMode} /></td>
                                                    <td><AutoTextarea value={row.description || ''} onChange={val => { const nd = [...cdrfiData]; nd[idx].description = val; setCdrfiData(nd); }} disabled={!editMode} /></td>
                                                    <td><AutoTextarea value={row.response || ''} onChange={val => { const nd = [...cdrfiData]; nd[idx].response = val; nd[idx].status = val.trim() ? 'CLOSED' : 'OPEN'; setCdrfiData(nd); }} disabled={!editMode} /></td>
                                                    <td><DateInput className="form-control" style={{ padding: 4, width: '100%' }} value={row.receivedDate || ''} onChange={val => { const nd = [...cdrfiData]; nd[idx].receivedDate = val; setCdrfiData(nd); }} disabled={!editMode} /></td>
                                                    <td><AutoTextarea value={row.remarks || ''} onChange={val => { const nd = [...cdrfiData]; nd[idx].remarks = val; setCdrfiData(nd); }} disabled={!editMode} /></td>
                                                </tr>
                                            );
                                        })
                                    )}
                                    {cdrfiData.length === 0 && (
                                        <tr>
                                            <td colSpan={10} style={{ textAlign: 'center', padding: '24px 0', color: 'var(--color-text-muted)' }}>No CDRFIs found. Add a custom row below.</td>
                                        </tr>
                                    )}
                                </tbody>
                            </table>
                        </div>
                        {canEdit && <div style={{ margin: 16, marginTop: 16 }}><button className="btn btn-primary btn-sm" onClick={() => { setCdrfiData([...cdrfiData, { isCustomRow: true, caldimCdrfiNo: '', clientCdrfiNo: '', status: 'OPEN', priority: '', sentDate: '', seqArea: '', description: '', response: '', receivedDate: '', remarks: '' }]); if (!editMode) { setEditMode(true); if (onModeChange) onModeChange('edit'); } }}>+ Add Custom CDRFI</button></div>}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}
