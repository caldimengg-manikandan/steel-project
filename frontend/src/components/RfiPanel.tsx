import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useMessage } from '../context/MessageContext';
import { useAuth } from '../context/AuthContext';
import {
    uploadRfiDrawing,
    listRfiExtractions,
    getRfiExcelDownloadUrl,
    deleteRfiExtraction,
    getRfiAttachmentUrl,
    updateRfiQuestion,
    reorderRfiQuestions
} from '../services/rfiApi';
import { IconUpload, IconTrash } from './Icons';
import { isFullAccessUser } from '../types';
import DateInput from './DateInput';

interface RfiExtractionPanelProps {
    projectId: string;
    projectName?: string;
    canUpload: boolean;
    sequences?: any[];
}

export default function RfiExtractionPanel({
    projectId,
    projectName = '',
    canUpload,
    sequences = [],
}: RfiExtractionPanelProps) {

    const { user } = useAuth();
    const isAdmin = isFullAccessUser(user?.role);

    const [extractions, setExtractions] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [uploadError, setUploadError] = useState('');
    const [expanded, setExpanded] = useState<string | null>(null);
    const [pendingFiles, setPendingFiles] = useState<File[]>([]);
    const [localSavePath, setLocalSavePath] = useState('');
    const [searchTerm, setSearchTerm] = useState('');
    const [sequenceFilter, setSequenceFilter] = useState('');
    const [selectedSequences, setSelectedSequences] = useState<string[]>([]);
    const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
    const [sentDate, setSentDate] = useState(() => new Date().toISOString().split('T')[0]);
    const [draggedQuestion, setDraggedQuestion] = useState<{ extId: string; index: number } | null>(null);
    const [dragOverQuestion, setDragOverQuestion] = useState<{ extId: string; index: number } | null>(null);
    const [editingKey, setEditingKey] = useState<string | null>(null);
    const [editRfiNumber, setEditRfiNumber] = useState('');
    const [editDescription, setEditDescription] = useState('');
    const [savingEdit, setSavingEdit] = useState(false);
    
    const { showMessage, showConfirm } = useMessage();

    const fileInputRef = useRef<HTMLInputElement>(null);
    const pollRef = useRef<any>(null);

    const fetchExtractions = useCallback(async (isBg = false) => {
        if (!projectId) return;
        if (!isBg) setLoading(true);

        try {
            const data = await listRfiExtractions(projectId);
            
            setExtractions((prev) => {
                // 1. Create a map of server items by their ID
                const serverMap = new Map();
                data.extractions.forEach((e: any) => serverMap.set(e._id, e));

                // 2. Identify which optimistic entries are still truly unknown to the server
                const pendingOptimistic = prev.filter(e => {
                    if (!e._id || !String(e._id).startsWith('opt_')) return false;

                    // Match by filename within this project.
                    const matchedServerRecord = data.extractions.find((s: any) =>
                        s.originalFileName === e.originalFileName
                    );

                    // Failsafe: older than 45 seconds
                    const ageMs = Date.now() - new Date(e.createdAt).getTime();
                    const isStale = ageMs > 45 * 1000;

                    return !matchedServerRecord && !isStale;
                });

                // 3. Combine server items + actually pending optimistic ones
                // Prioritize server records; sort by createdAt descending
                const combined = [...data.extractions, ...pendingOptimistic];
                return combined.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
            });
        } catch (err) {
            console.error('[RfiPanel] Fetch failed:', err);
        } finally {
            if (!isBg) setLoading(false);
        }
    }, [projectId]);

    useEffect(() => {
        fetchExtractions();
    }, [fetchExtractions]);

    useEffect(() => {
        const hasActive = extractions.some(e => e.status === 'queued' || e.status === 'processing') || uploading;
        if (hasActive && !pollRef.current) {
            pollRef.current = setInterval(() => fetchExtractions(true), 2000);
        } else if (!hasActive && pollRef.current) {
            clearInterval(pollRef.current);
            pollRef.current = null;
        }
        return () => {
            if (pollRef.current) clearInterval(pollRef.current);
        };
    }, [extractions, fetchExtractions, uploading]);

    const handleUploads = async (files: FileList | File[]) => {
        const fileArray = Array.from(files).filter(f => f.name.toLowerCase().endsWith('.pdf'));
        if (fileArray.length === 0) {
            setUploadError('No valid PDF files found.');
            return;
        }

        // Project Name Validation: Filename must contain at least one word from the project name
        if (projectName) {
            const projectWords: string[] = (projectName || '')
                .toLowerCase()
                .split(/[\s_\-#.,/()\[\]]+/)
                .map((w: string) => w.trim())
                .filter((w: string) => w.length >= 2 || (w.length === 1 && /[a-z0-9]/i.test(w)));

            const invalidFiles = fileArray.filter(f => {
                const fileLower = f.name.toLowerCase();
                return false;
            });

            if (invalidFiles.length > 0) {
                showMessage('Naming Validation Error', `The following files do not match any word from the project name "${projectName}":\n\n` + 
                          invalidFiles.map(f => `• ${f.name}`).join(', ') + 
                          `\n\nPlease ensure your drawing filenames include at least one word from the project name.`, 'error');
                setUploadError(`Drawing filenames must include at least one word from the project name "${projectName}".`);
                return;
            }
        }

        // Sequence or Criteria Validation
        const hasSelection = selectedSequences.length > 0 || selectedCategories.length > 0;
        if (!hasSelection) {
            showMessage('Selection Required', 'Please select at least one Sequence or Category (General, Scope, Grids) before uploading.', 'error');
            setUploadError('Please select at least one Sequence or Category (General, Scope, Grids).');
            return;
        }

        setUploadError('');
        setUploading(true);

        // Optimistic UI — add queued entries immediately
        const optimisticEntries = fileArray.map(file => ({
            _id: `opt_${Math.random().toString(36).substr(2, 9)}_${Date.now()}`,
            projectId,
            originalFileName: file.name,
            uploadedBy: user?.username || 'You',
            status: 'queued',
            rfis: [],
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        }));
        setExtractions(prev => [...optimisticEntries, ...prev]);

        try {
            // Upload in parallel batches of 5 (RFIs involve more AI processing, better to keep batches smaller than drawings)
            const CHUNK_SIZE = 5;
            const CONCURRENCY = 2;

            const chunks: File[][] = [];
            for (let i = 0; i < fileArray.length; i += CHUNK_SIZE) {
                chunks.push(fileArray.slice(i, i + CHUNK_SIZE));
            }

            const executing = new Set<Promise<any>>();
            const combinedSequences = Array.from(new Set([...selectedCategories, ...selectedSequences]));
            for (const chunk of chunks) {
                const p = uploadRfiDrawing(projectId, chunk, localSavePath, combinedSequences, sentDate)
                    .then(() => fetchExtractions(true));
                executing.add(p);
                p.finally(() => executing.delete(p));

                if (executing.size >= CONCURRENCY) {
                    await Promise.race(executing);
                }
            }
            await Promise.all(executing);

            setPendingFiles([]);
            setLocalSavePath('');
            setSelectedSequences([]);
            setSelectedCategories([]);
            if (fileInputRef.current) fileInputRef.current.value = '';
            fetchExtractions(true);
        } catch (err: any) {
            setUploadError(err.response?.data?.error || err.message || 'Upload failed');
        } finally {
            setUploading(false);
            fetchExtractions(true);
        }
    };

    const handleDelete = async (id: string, e: React.MouseEvent) => {
        e.stopPropagation();
        showConfirm('Delete RFI', 'Are you sure you want to delete this RFI extraction? This action cannot be undone.', async () => {
            try {
                await deleteRfiExtraction(projectId, id);
                setExtractions(prev => prev.filter(x => x._id !== id));
                showMessage('Deleted', 'RFI extraction deleted successfully.', 'success');
            } catch (err) {
                console.error(err);
                showMessage('Delete Failed', 'Failed to delete the extraction. Please try again.', 'error');
            }
        });
    };

    const isRfiClosed = (r: any): boolean => {
        if ((r?.status || '').toUpperCase() === 'CLOSED') return true;
        if (r?.responseAttachmentUrl || r?.responseAttachmentName || r?.responseAttachmentGridFsId || r?.responseAttachmentStorageGatewayPath) return true;
        return false;
    };

    const StatusBadge = ({ status, rfis }: { status: string; rfis?: any[] }) => {
        if (status === 'processing') return <span className="badge badge-warning">Parsing...</span>;
        if (status === 'queued') return <span className="badge badge-neutral">Queued</span>;
        if (status === 'failed') return <span className="badge badge-danger">Failed</span>;

        const items = rfis || [];
        if (items.length === 0) {
            return <span style={{ color: 'var(--color-text-muted)', fontSize: 13 }}>—</span>;
        }

        const allClosed = items.length > 0 && items.every(isRfiClosed);

        if (allClosed) {
            return (
                <span title="All Responses Closed" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 22, height: 22, borderRadius: '50%', background: '#dcfce7', color: '#16a34a' }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#16a34a" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="20 6 9 17 4 12" />
                    </svg>
                </span>
            );
        }

        return (
            <span title="Open Questions Pending" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 22, height: 22, borderRadius: '50%', background: '#fee2e2', color: '#dc2626' }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#dc2626" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
            </span>
        );
    };

    const completedCount = extractions.filter(e => e.status === 'completed').length;

    return (
        <div style={{ padding: 'var(--space-md)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
                <div>
                    <h3 style={{ margin: 0, fontSize: 16 }}>RFI Extraction</h3>
                    <p className="text-muted" style={{ fontSize: 13, margin: 0 }}>Automatically extract RFI annotations from drawings</p>
                </div>
                {completedCount > 0 && (
                    <a
                        href={getRfiExcelDownloadUrl(projectId, undefined, window.location.origin + (import.meta.env.VITE_API_URL || '/steel/api'))}
                        download
                        className="btn btn-secondary"
                        style={{ display: 'flex', gap: 6, alignItems: 'center' }}
                    >
                        Download RFI Excel
                    </a>
                )}
            </div>


            {canUpload && (
                <div style={{ marginBottom: 20, padding: 16, background: '#fafbfc', border: '1px dashed var(--color-border)', borderRadius: 8 }}>
                    <h4 style={{ margin: '0 0 10px 0', fontSize: 14 }}>Upload RFI Drawing (PDF)</h4>
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                        <input
                            type="file"
                            accept=".pdf"
                            multiple
                            ref={fileInputRef}
                            onChange={(e) => {
                                if (e.target.files) setPendingFiles(Array.from(e.target.files));
                            }}
                            style={{ display: 'none' }}
                        />
                        <button className="btn btn-secondary" disabled={uploading} onClick={() => fileInputRef.current?.click()}>
                            Choose Files
                        </button>

                        <button
                            className="btn btn-primary"
                            disabled={uploading}
                            onClick={() => {
                                if (pendingFiles.length === 0) {
                                    showMessage('No Files Selected', 'Please select at least one PDF file (RFI drawing) to upload and extract.', 'error');
                                    return;
                                }
                                const hasSelection = selectedSequences.length > 0 || selectedCategories.length > 0;
                                if (!hasSelection) {
                                    showMessage('Selection Required', 'Please select at least one Sequence or Category (General, Scope, Grids) before continuing with the RFI extraction.', 'error');
                                    return;
                                }

                                handleUploads(pendingFiles);
                            }}
                        >
                            <IconUpload /> {uploading ? 'Uploading...' : 'Upload & Extract'}
                        </button>
                    </div>

                    {/* Criteria & Sequence Selection Box */}
                    <div style={{
                        marginTop: 18,
                        background: 'transparent',
                        borderRadius: 10,
                        border: '1px solid var(--color-border)',
                        overflow: 'hidden',
                        boxShadow: '0 1px 3px rgba(0, 0, 0, 0.03)'
                    }}>
                        {/* Box Header */}
                        <div style={{
                            padding: '10px 16px',
                            background: 'rgba(0, 0, 0, 0.025)',
                            borderBottom: '1px solid var(--color-border)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            flexWrap: 'wrap',
                            gap: 8
                        }}>
                            <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-text-secondary)', textTransform: 'uppercase', letterSpacing: 0.6 }}>
                                Categories & Target Sequences
                            </span>
                            <span style={{ fontSize: 11, color: 'var(--color-text-muted)' }}>
                                Select any category or target sequence below
                            </span>
                        </div>

                        <div style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 16 }}>
                            <div>
                                <div style={{ fontSize: 11, fontWeight: 700, color: '#64748b', marginBottom: 10, textTransform: 'uppercase', letterSpacing: 0.6 }}>Categories / Criteria</div>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                                    {['General', 'Scope', 'Grids'].map((cat) => {
                                        const isChecked = selectedCategories.includes(cat);
                                        return (
                                            <label key={cat} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '7px 14px', borderRadius: 8, cursor: 'pointer', fontSize: 13, fontWeight: isChecked ? 600 : 500, userSelect: 'none', border: `1.5px solid ${isChecked ? '#2563eb' : '#cbd5e1'}`, background: isChecked ? 'rgba(37,99,235,0.08)' : '#f8fafc', color: isChecked ? '#1d4ed8' : '#1e293b', transition: 'all 0.15s' }}>
                                                <input
                                                    type="checkbox"
                                                    checked={isChecked}
                                                    onChange={(e) => {
                                                        if (e.target.checked) setSelectedCategories(prev => [...prev, cat]);
                                                        else setSelectedCategories(prev => prev.filter(c => c !== cat));
                                                    }}
                                                    style={{ width: 16, height: 16, cursor: 'pointer', accentColor: '#2563eb' }}
                                                />
                                                {cat}
                                            </label>
                                        );
                                    })}
                                </div>
                            </div>

                            {sequences && sequences.length > 0 && (
                                <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 14 }}>
                                    <div style={{ fontSize: 11, fontWeight: 700, color: '#64748b', marginBottom: 10, textTransform: 'uppercase', letterSpacing: 0.6 }}>Target Sequences</div>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                                        {sequences.map((seq, idx) => {
                                            const isChecked = selectedSequences.includes(seq.name);
                                            return (
                                                <label key={idx} style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '6px 12px', borderRadius: 8, cursor: 'pointer', fontSize: 13, fontWeight: isChecked ? 600 : 500, userSelect: 'none', border: `1px solid ${isChecked ? '#2563eb' : '#cbd5e1'}`, background: isChecked ? 'rgba(37,99,235,0.08)' : '#f8fafc', color: isChecked ? '#1d4ed8' : '#1e293b', transition: 'all 0.15s' }}>
                                                    <input
                                                        type="checkbox"
                                                        checked={isChecked}
                                                        onChange={(e) => {
                                                            if (e.target.checked) setSelectedSequences(prev => [...prev, seq.name]);
                                                            else setSelectedSequences(prev => prev.filter(s => s !== seq.name));
                                                        }}
                                                        style={{ width: 16, height: 16, cursor: 'pointer', accentColor: '#2563eb' }}
                                                    />
                                                    {seq.name}
                                                </label>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            {/* Sent Date */}
                            <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 14, display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                                <div style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.6 }}>
                                    Sent Date <span style={{ color: '#dc2626' }}>*</span>
                                </div>
                                <div style={{ width: 185 }}>
                                    <DateInput
                                        value={sentDate}
                                        onChange={(val) => setSentDate(val)}
                                        style={{
                                            padding: '7px 10px',
                                            borderRadius: 8,
                                            border: '1.5px solid #cbd5e1',
                                            fontSize: 13,
                                            fontWeight: 500,
                                            color: '#1e293b',
                                            background: '#f8fafc',
                                        }}
                                    />
                                </div>
                            </div>
                        </div>
                    </div>

                    {pendingFiles.length > 0 && (
                        <div style={{ marginTop: 10, fontSize: 12, color: 'var(--color-primary)' }}>
                            {pendingFiles.length} file(s) ready to upload.
                        </div>
                    )}
                    {uploadError && <div style={{ color: 'red', fontSize: 13, marginTop: 10 }}>{uploadError}</div>}
                </div>
            )}

            <div style={{ marginBottom: 20, display: 'flex', alignItems: 'center', gap: 12, maxWidth: 800 }}>
                <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 10, background: '#f8f9fa', border: '1px solid var(--color-border)', borderRadius: 8, padding: '8px 14px' }}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ color: 'var(--color-text-muted)' }}>
                        <circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>
                    </svg>
                    <input 
                        type="text" 
                        placeholder="Search RFI questions or drawings..." 
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        style={{ border: 'none', background: 'transparent', outline: 'none', fontSize: 13, width: '100%', color: 'var(--color-text-primary)' }}
                    />
                    {searchTerm && (
                        <button onClick={() => setSearchTerm('')} style={{ border: 'none', background: 'none', padding: 0.5, cursor: 'pointer', color: 'var(--color-text-muted)' }}>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                        </button>
                    )}
                </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, borderLeft: '1px solid #ddd', paddingLeft: 12 }}>
                        <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: 0.5 }}>Filter:</span>
                        <select
                            value={sequenceFilter}
                            onChange={(e) => setSequenceFilter(e.target.value)}
                            style={{
                                fontSize: 12,
                                fontWeight: 600,
                                padding: '6px 28px 6px 12px',
                                borderRadius: 6,
                                border: '1px solid var(--color-border)',
                                background: 'white',
                                color: 'var(--color-text-primary)',
                                outline: 'none',
                                cursor: 'pointer',
                                appearance: 'none',
                                backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 24 24' fill='none' stroke='%236B7280' stroke-width='3'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E")`,
                                backgroundRepeat: 'no-repeat',
                                backgroundPosition: 'right 10px center',
                                minWidth: 140
                            }}
                        >
                            <option value="">All Items</option>
                            <optgroup label="Categories">
                                <option value="General">General</option>
                                <option value="Scope">Scope</option>
                                <option value="Grids">Grids</option>
                            </optgroup>
                            {sequences && sequences.length > 0 && (
                                <optgroup label="Sequences">
                                    {sequences.map((s, idx) => (
                                        <option key={idx} value={s.name}>{s.name}</option>
                                    ))}
                                </optgroup>
                            )}
                        </select>
                    </div>
            </div>

            {loading ? (
                <div style={{ textAlign: 'center', padding: 40 }}>Loading RFIs...</div>
            ) : extractions.length === 0 ? (
                <div style={{ textAlign: 'center', padding: 40, border: '1px solid var(--color-border-light)', borderRadius: 8, background: '#fafbfc', color: 'var(--color-text-secondary)' }}>
                    No RFI extractions yet. Upload a drawing to get started.
                </div>
            ) : (
                <div className="table-wrapper">
                    <table>
                        <thead>
                            <tr>
                                <th>Drawing File</th>
                                <th>Status</th>
                                <th>RFIs Found</th>
                                <th>Unanswered</th>
                                <th>Uploaded By</th>
                                <th>Created</th>
                                {isAdmin && <th>Actions</th>}
                            </tr>
                        </thead>
                        <tbody>
                            {extractions.filter(ext => {
                                // Filter by sequence
                                if (sequenceFilter && (!ext.sequences || !ext.sequences.includes(sequenceFilter))) {
                                    return false;
                                }

                                // Search by term
                                if (!searchTerm) return true;
                                const s = searchTerm.toLowerCase();
                                return (ext.originalFileName || '').toLowerCase().includes(s) || 
                                       (ext.rfis || []).some((rfi: any) => 
                                           (rfi.description || '').toLowerCase().includes(s) || 
                                           (rfi.rfiNumber || '').toLowerCase().includes(s) ||
                                           (rfi.clientRfiNumber || '').toLowerCase().includes(s) ||
                                           (rfi.response || '').toLowerCase().includes(s)
                                       );
                            }).map((ext, _) => {
                                const rfiMatches = searchTerm ? (ext.rfis || []).filter((rfi: any) => {
                                    const s = searchTerm.toLowerCase();
                                    return (rfi.description || '').toLowerCase().includes(s) || 
                                           (rfi.rfiNumber || '').toLowerCase().includes(s) ||
                                           (rfi.clientRfiNumber || '').toLowerCase().includes(s) ||
                                           (rfi.response || '').toLowerCase().includes(s);
                                }) : (ext.rfis || []);

                                const isExp = expanded === ext._id || (searchTerm !== '' && rfiMatches.length > 0);
                                return (
                                    <React.Fragment key={ext._id}>
                                        <tr
                                            onClick={() => setExpanded(isExp ? null : ext._id)}
                                            style={{ cursor: 'pointer', background: isExp ? '#fafbfc' : 'transparent' }}
                                        >
                                            <td style={{ fontWeight: 500, color: 'var(--color-primary)' }}>{ext.originalFileName || 'Unknown'}</td>
                                            <td><StatusBadge status={ext.status} rfis={ext.rfis} /></td>
                                            <td>{ext.rfis ? ext.rfis.length : 0}</td>
                                            <td>
                                                <span style={{ fontWeight: 700, color: (ext.rfis || []).filter((r: any) => !isRfiClosed(r)).length > 0 ? '#dc2626' : '#16a34a' }}>
                                                    {(ext.rfis || []).filter((r: any) => !isRfiClosed(r)).length}
                                                </span>
                                            </td>
                                            <td className="text-muted">{ext.uploadedBy}</td>
                                            <td className="text-muted">{new Date(ext.createdAt).toLocaleString('en-US', { month: '2-digit', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
                                            {isAdmin && (
                                                <td>
                                                    <button className="btn btn-ghost btn-icon btn-sm" onClick={(e) => handleDelete(ext._id, e)}>
                                                        <IconTrash />
                                                    </button>
                                                </td>
                                            )}
                                        </tr>
                                        {isExp && ext.rfis && ext.rfis.length > 0 && (
                                            <tr>
                                                <td colSpan={isAdmin ? 7 : 6} style={{ padding: 0, background: '#f8f9fa' }}>
                                                    <div style={{ padding: '10px 20px' }}>
                                                        {/* Sequence Labels */}
                                                        {ext.sequences && ext.sequences.length > 0 && (
                                                            <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: 10 }}>
                                                                <span style={{ fontSize: 11, fontWeight: 800, color: '#4b5563', textTransform: 'uppercase', letterSpacing: 0.5, opacity: 0.8 }}>
                                                                    Sequences:
                                                                </span>
                                                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                                                    {ext.sequences.map((s: string, idx: number) => (
                                                                        <span key={idx} style={{ 
                                                                            padding: '2px 10px', 
                                                                            borderRadius: 20, 
                                                                            background: '#ede9fe', 
                                                                            color: '#6d28d9', 
                                                                            fontSize: 11, 
                                                                            fontWeight: 700,
                                                                            border: '1px solid #ddd6fe'
                                                                        }}>
                                                                            {s}
                                                                        </span>
                                                                    ))}
                                                                </div>
                                                            </div>
                                                        )}
                                                        <table style={{ margin: 0, background: 'white', border: '1px solid #e1e4e8', borderRadius: 4 }}>
                                                            <thead style={{ background: '#f6f8fa' }}>
                                                                <tr>
                                                                    {canUpload && !searchTerm && <th style={{ width: 32 }} title="Drag to reorder"></th>}
                                                                    <th>RFI # {searchTerm && <span style={{ color: 'var(--color-primary)', fontWeight: 'normal', fontSize: 11 }}>({rfiMatches.length} matches)</span>}</th>
                                                                    <th>Description</th>
                                                                    <th>Client RFI #</th>
                                                                    <th>Response</th>
                                                                    <th>Received Date</th>
                                                                    <th>Status</th>
                                                                    {canUpload && <th style={{ width: 80 }}>Edit</th>}
                                                                </tr>
                                                            </thead>
                                                            <tbody>
                                                                {rfiMatches.map((rfi: any, idx: number) => {
                                                                    const realIdx = ext.rfis.indexOf(rfi);
                                                                    const rowKey = `${ext._id}:${realIdx}`;
                                                                    const isEditing = editingKey === rowKey;
                                                                    const isDragTarget = dragOverQuestion?.extId === ext._id && dragOverQuestion?.index === realIdx;
                                                                    return (
                                                                    <tr
                                                                        key={rfi._id || idx}
                                                                        draggable={canUpload && !searchTerm && !isEditing}
                                                                        onDragStart={(e) => {
                                                                            if (!canUpload || searchTerm || isEditing) return;
                                                                            setDraggedQuestion({ extId: ext._id, index: realIdx });
                                                                            e.dataTransfer.effectAllowed = 'move';
                                                                        }}
                                                                        onDragOver={(e) => {
                                                                            if (!draggedQuestion || draggedQuestion.extId !== ext._id) return;
                                                                            e.preventDefault();
                                                                            setDragOverQuestion({ extId: ext._id, index: realIdx });
                                                                        }}
                                                                        onDragLeave={() => {
                                                                            if (isDragTarget) setDragOverQuestion(null);
                                                                        }}
                                                                        onDrop={async (e) => {
                                                                            e.preventDefault();
                                                                            if (!draggedQuestion || draggedQuestion.extId !== ext._id) return;
                                                                            const fromIdx = draggedQuestion.index;
                                                                            const toIdx = realIdx;
                                                                            setDraggedQuestion(null);
                                                                            setDragOverQuestion(null);
                                                                            if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;

                                                                            // Optimistically reorder in UI
                                                                            setExtractions(prev => prev.map(item => {
                                                                                if (item._id !== ext._id) return item;
                                                                                const nextRfis = [...(item.rfis || [])];
                                                                                const [moved] = nextRfis.splice(fromIdx, 1);
                                                                                nextRfis.splice(toIdx, 0, moved);
                                                                                return { ...item, rfis: nextRfis };
                                                                            }));

                                                                            try {
                                                                                await reorderRfiQuestions(projectId, ext._id, fromIdx, toIdx);
                                                                            } catch (err: any) {
                                                                                showMessage('Error', err?.message || 'Failed to save question order', 'error');
                                                                                fetchExtractions(true);
                                                                            }
                                                                        }}
                                                                        onDragEnd={() => {
                                                                            setDraggedQuestion(null);
                                                                            setDragOverQuestion(null);
                                                                        }}
                                                                        style={{
                                                                            borderTop: isDragTarget ? '2px solid #2563eb' : undefined,
                                                                            background: isDragTarget ? '#eff6ff' : undefined,
                                                                        }}
                                                                    >
                                                                        {canUpload && !searchTerm && (
                                                                            <td
                                                                                title="Drag to reorder"
                                                                                style={{ width: 32, textAlign: 'center', cursor: 'grab', color: '#94a3b8', userSelect: 'none', fontSize: 14 }}
                                                                            >
                                                                                ⋮⋮
                                                                            </td>
                                                                        )}
                                                                        <td style={{ width: 90, fontWeight: 'bold' }}>
                                                                            {isEditing ? (
                                                                                <input
                                                                                    type="text"
                                                                                    className="form-control"
                                                                                    style={{ padding: '4px 6px', fontSize: 12, width: 75 }}
                                                                                    value={editRfiNumber}
                                                                                    onChange={e => setEditRfiNumber(e.target.value)}
                                                                                />
                                                                            ) : (
                                                                                rfi.rfiNumber
                                                                            )}
                                                                        </td>
                                                                        <td style={{ whiteSpace: 'pre-wrap' }}>
                                                                            {isEditing ? (
                                                                                <textarea
                                                                                    rows={3}
                                                                                    className="form-control"
                                                                                    style={{ padding: '6px 8px', fontSize: 12.5, width: '100%', minWidth: 280, resize: 'vertical', lineHeight: 1.4 }}
                                                                                    value={editDescription}
                                                                                    onChange={e => setEditDescription(e.target.value)}
                                                                                />
                                                                            ) : (
                                                                                rfi.description
                                                                            )}
                                                                        </td>
                                                                        <td style={{ color: 'var(--color-text-secondary)', fontWeight: 600 }}>{rfi.clientRfiNumber || '-'}</td>
                                                                        <td style={{ whiteSpace: 'pre-wrap', color: 'var(--color-text-secondary)' }}>
                                                                            {rfi.response || '-'}
                                                                            {rfi.responseAttachmentUrl && (
                                                                                <div style={{ marginTop: 4 }}>
                                                                                    <a 
                                                                                        href={getRfiAttachmentUrl(projectId, ext._id, realIdx, rfi.responseAttachmentUrl)} 
                                                                                        target="_blank" 
                                                                                        rel="noreferrer"
                                                                                        style={{ fontSize: 11, color: '#2563eb', fontWeight: 600, textDecoration: 'none' }}
                                                                                    >
                                                                                        📎 {rfi.responseAttachmentName || 'View Attachment'}
                                                                                    </a>
                                                                                </div>
                                                                            )}
                                                                        </td>
                                                                        <td>
                                                                            <DateInput
                                                                                value={rfi.closedOn ? new Date(rfi.closedOn).toISOString().split('T')[0] : ''}
                                                                                disabled={!canUpload}
                                                                                onChange={async (val) => {
                                                                                    try {
                                                                                        const res = await updateRfiQuestion(projectId, ext._id, realIdx, { receivedDate: val } as any);
                                                                                        setExtractions(prev => prev.map(item =>
                                                                                            item._id === ext._id ? { ...item, rfis: res.rfis || item.rfis } : item
                                                                                        ));
                                                                                    } catch (err: any) {
                                                                                        showMessage('Error', err?.message || 'Failed to update received date', 'error');
                                                                                    }
                                                                                }}
                                                                                style={{ padding: '4px 6px', fontSize: 12, borderRadius: 6, border: '1px solid #cbd5e1', minWidth: 155 }}
                                                                            />
                                                                        </td>
                                                                        <td>
                                                                            {isRfiClosed(rfi) ? (
                                                                                <span title="Closed" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 8px', borderRadius: 20, background: '#dcfce7', color: '#16a34a', fontSize: 11, fontWeight: 700 }}>
                                                                                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#16a34a" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                                                                                        <polyline points="20 6 9 17 4 12" />
                                                                                    </svg>
                                                                                    Closed
                                                                                </span>
                                                                            ) : (
                                                                                <span title="Open" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 8px', borderRadius: 20, background: '#fee2e2', color: '#dc2626', fontSize: 11, fontWeight: 700 }}>
                                                                                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#dc2626" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                                                                                        <line x1="18" y1="6" x2="6" y2="18" />
                                                                                        <line x1="6" y1="6" x2="18" y2="18" />
                                                                                    </svg>
                                                                                    Open
                                                                                </span>
                                                                            )}
                                                                        </td>
                                                                        {canUpload && (
                                                                            <td style={{ whiteSpace: 'nowrap' }}>
                                                                                {isEditing ? (
                                                                                    <div style={{ display: 'flex', gap: 4 }}>
                                                                                        <button
                                                                                            type="button"
                                                                                            className="btn btn-primary btn-sm"
                                                                                            disabled={savingEdit}
                                                                                            onClick={async () => {
                                                                                                setSavingEdit(true);
                                                                                                try {
                                                                                                    const res = await updateRfiQuestion(projectId, ext._id, realIdx, {
                                                                                                        rfiNumber: editRfiNumber.trim(),
                                                                                                        description: editDescription.trim(),
                                                                                                    });
                                                                                                    setExtractions(prev => prev.map(item =>
                                                                                                        item._id === ext._id ? { ...item, rfis: res.rfis || item.rfis } : item
                                                                                                    ));
                                                                                                    setEditingKey(null);
                                                                                                } catch (err: any) {
                                                                                                    showMessage('Error', err?.message || 'Failed to update question', 'error');
                                                                                                } finally {
                                                                                                    setSavingEdit(false);
                                                                                                }
                                                                                            }}
                                                                                        >
                                                                                            {savingEdit ? '...' : 'Save'}
                                                                                        </button>
                                                                                        <button
                                                                                            type="button"
                                                                                            className="btn btn-ghost btn-sm"
                                                                                            onClick={() => setEditingKey(null)}
                                                                                        >
                                                                                            Cancel
                                                                                        </button>
                                                                                    </div>
                                                                                ) : (
                                                                                    <button
                                                                                        type="button"
                                                                                        className="btn btn-ghost btn-sm"
                                                                                        title="Edit question"
                                                                                        onClick={() => {
                                                                                            setEditingKey(rowKey);
                                                                                            setEditRfiNumber(rfi.rfiNumber || '');
                                                                                            setEditDescription(rfi.description || '');
                                                                                        }}
                                                                                    >
                                                                                        Edit
                                                                                    </button>
                                                                                )}
                                                                            </td>
                                                                        )}
                                                                    </tr>
                                                                    );
                                                                })}
                                                            </tbody>
                                                        </table>
                                                    </div>
                                                </td>
                                            </tr>
                                        )}
                                        {isExp && ext.status === 'failed' && (
                                            <tr>
                                                <td colSpan={isAdmin ? 7 : 6} style={{ padding: '10px 20px', color: 'red', background: '#fff0f0' }}>
                                                    <strong>Error:</strong> {ext.errorDetails || 'Unknown error occurred'}
                                                </td>
                                            </tr>
                                        )}
                                    </React.Fragment>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
}
