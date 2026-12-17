import { getProjectTargetSequences } from '../../utils/sequenceUtils';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { adminListProjects } from '../../services/projectApi';
import { formatDate } from '../../utils/dateUtils';
import DateInput from '../../components/DateInput';
import {
    listRfiExtractions,
    uploadRfiDrawing,
    getRfiExcelDownloadUrl,
    deleteRfiExtraction,
    updateRfiResponse,
    uploadRfiResponseAttachment,
    deleteRfiResponseAttachment,
    deleteRfiQuestion,
    updateRfiQuestion,
    reorderRfiQuestions,
    getRfiAttachmentUrl,
    getRfiViewPdfUrl
} from '../../services/rfiApi';
import { useAuth } from '../../context/AuthContext';
import { useMessage } from '../../context/MessageContext';

// ── Inline SVG icons ──────────────────────────────────────
const IconQuestion = () => (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10" /><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" /><line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
);
const IconUpload2 = () => (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="16 16 12 12 8 16" /><line x1="12" y1="12" x2="12" y2="21" /><path d="M20.39 18.39A5 5 0 0018 9h-1.26A8 8 0 103 16.3" />
    </svg>
);
const IconDownload = () => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" />
    </svg>
);
const IconDelete = () => (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a1 1 0 011-1h4a1 1 0 011 1v2" />
    </svg>
);
const IconChevron = ({ open }: { open: boolean }) => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"
        style={{ transform: open ? 'rotate(90deg)' : 'rotate(0deg)', transition: 'transform 0.2s' }}>
        <polyline points="9 18 15 12 9 6" />
    </svg>
);
const IconPdf = () => (
    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#ef4444" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" /><polyline points="14 2 14 8 20 8" />
        <line x1="9" y1="13" x2="15" y2="13" /><line x1="9" y1="17" x2="12" y2="17" />
    </svg>
);
const IconClip = () => (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48" />
    </svg>
);

export default function AdminRfi() {
    const { user } = useAuth();
    const location = useLocation();

    const [projects, setProjects] = useState<any[]>([]);
    const [selectedProject, setSelectedProject] = useState<any | null>(null);
    const [extractions, setExtractions] = useState<any[]>([]);
    const [loadingProjects, setLoadingProjects] = useState(true);
    const [loadingExtractions, setLoadingExtractions] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [uploadError, setUploadError] = useState('');
    const [uploadSuccess, setUploadSuccess] = useState('');
    const [pendingFiles, setPendingFiles] = useState<File[]>([]);

    const getSowNameForSequence = (seqName: string) => {
        if (!seqName) return '';
        const name = seqName.trim().toLowerCase();
        if (selectedProject?.scopeOfWork) {
            for (const sow of selectedProject.scopeOfWork) {
                if (sow.sequences?.some((s: any) => s.name && s.name.trim().toLowerCase() === name)) return sow.name;
            }
        }
        if (selectedProject?.additionalScopeOfWork) {
            for (const sow of selectedProject.additionalScopeOfWork) {
                if (sow.sequences?.some((s: any) => s.name && s.name.trim().toLowerCase() === name)) return sow.name;
            }
        }
        return '';
    };

    const sequencesToDisplay = getProjectTargetSequences(selectedProject);
    const [expanded, setExpanded] = useState<string | null>(null);
    const [dragOver, setDragOver] = useState(false);
    const [searchTerm, setSearchTerm] = useState('');
    const fileInputRef = useRef<HTMLInputElement>(null);
    const FULL_ACCESS_ROLES = ['admin', 'superadmin', 'project_manager', 'team_lead', 'assistant_project_manager', 'assistant_team_lead'];
    const isAdmin = user?.role && FULL_ACCESS_ROLES.includes(user.role);
    const { showMessage, showConfirm } = useMessage();

    // response editing: key = `${extractionId}_${rfiIndex}`, value = draft text
    const [responseEdits, setResponseEdits] = useState<Record<string, string>>({});
    const [remarksEdits, setRemarksEdits] = useState<Record<string, string>>({});
    const [clientRfiEdits, setClientRfiEdits] = useState<Record<string, string>>({});
    // tracks which rfi is currently being saved
    const [savingResponse, setSavingResponse] = useState<Record<string, boolean>>({});
    const [savedResponse, setSavedResponse] = useState<Record<string, boolean>>({});
    const [selectedSequences, setSelectedSequences] = useState<string[]>([]);
    const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
    const [sequenceFilter, setSequenceFilter] = useState('');
    const [sentDate, setSentDate] = useState(() => new Date().toISOString().split('T')[0]);
    const [receivedDateEdits, setReceivedDateEdits] = useState<Record<string, string>>({});
    const [draggedQuestion, setDraggedQuestion] = useState<{ extId: string; index: number } | null>(null);
    const [dragOverQuestion, setDragOverQuestion] = useState<{ extId: string; index: number } | null>(null);
    const [editingQuestionKey, setEditingQuestionKey] = useState<string | null>(null);
    const [editRfiNumber, setEditRfiNumber] = useState('');
    const [editDescription, setEditDescription] = useState('');
    const [savingQuestionEdit, setSavingQuestionEdit] = useState(false);

    useEffect(() => {
        (async () => {
            try {
                const data = await adminListProjects();
                const fetchedProjects = data.projects || [];
                setProjects(fetchedProjects);

                if (fetchedProjects.length > 0) {
                    const stateProjectId = location.state?.projectId;
                    if (stateProjectId) {
                        const target = fetchedProjects.find((p: any) => String(p._id || p.id) === String(stateProjectId));
                        if (target) {
                            setSelectedProject(target);
                            setSelectedSequences([]); // Reset sequences when switching project
                            setSelectedCategories([]);
                        } else {
                            setSelectedProject(fetchedProjects[0]);
                            setSelectedSequences([]); // Reset sequences
                            setSelectedCategories([]);
                        }
                    } else {
                        setSelectedProject(fetchedProjects[0]);
                        setSelectedSequences([]); // Reset sequences
                        setSelectedCategories([]);
                    }
                }
            } catch (err) { console.error(err); }
            finally { setLoadingProjects(false); }
        })();
    }, [location.state]);

    const loadExtractions = useCallback(async (isBg = false) => {
        if (!selectedProject) return;
        if (!isBg) setLoadingExtractions(true);
        try {
            const data = await listRfiExtractions(String(selectedProject._id || selectedProject.id));

            setExtractions((prev) => {
                // 1. Identify which optimistic entries are still truly unknown to the server
                const pendingOptimistic = prev.filter(e => {
                    if (!e._id || !String(e._id).startsWith('opt_')) return false;

                    // Match by filename within this project.
                    const matchedServerRecord = data.extractions.find((s: any) =>
                        String(s.originalFileName) === String(e.originalFileName)
                    );

                    // Failsafe: older than 45 seconds
                    const ageMs = Date.now() - new Date(e.createdAt).getTime();
                    const isStale = ageMs > 45 * 1000;

                    return !matchedServerRecord && !isStale;
                });

                // 2. Combine server items + actually pending optimistic ones
                const combined = [...data.extractions, ...pendingOptimistic];
                return combined.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
            });
        } catch { }
        finally { if (!isBg) setLoadingExtractions(false); }
    }, [selectedProject]);

    useEffect(() => { loadExtractions(); }, [loadExtractions]);

    // Auto-poll while any extraction is pending
    useEffect(() => {
        const hasActive = extractions.some(e => e.status === 'queued' || e.status === 'processing') || uploading;
        if (!hasActive) return;
        const t = setInterval(() => loadExtractions(true), 2500);
        return () => clearInterval(t);
    }, [extractions, uploading, loadExtractions]);

    const doUpload = async (files: File[]) => {
        if (!selectedProject || files.length === 0) return;
        const projectId = String(selectedProject._id || selectedProject.id);
        const projectName = selectedProject.name;

        // Validation: Filename must contain at least one word from the project name
        const projectWords: string[] = (projectName || '')
            .toLowerCase()
            .split(/[\s_\-#.,/()\[\]]+/)
            .map((w: string) => w.trim())
            .filter((w: string) => w.length >= 2 || (w.length === 1 && /[a-z0-9]/i.test(w)));

        const invalidFiles = files.filter(f => {
            const fileLower = f.name.toLowerCase();
            return false;
        });

        if (invalidFiles.length > 0) {
            showMessage('Naming Validation Error', `The following files do not contain any word from the project name "${projectName}":\n\n` +
                invalidFiles.map(f => `• ${f.name}`).join(', ') +
                `\n\nPlease ensure your drawing filenames include at least one word from the project name.`, 'error');
            setUploadError(`Drawing filenames must include at least one word from the project name "${projectName}".`);
            return;
        }

        // Sequence or Criteria Validation
        const hasSelection = selectedSequences.length > 0 || selectedCategories.length > 0;
        if (!hasSelection) {
            showMessage('Selection Required', 'Please select at least one Sequence or Category (General, Scope, Grids) before uploading.', 'error');
            setUploadError('Please select at least one Sequence or Category (General, Scope, Grids).');
            return;
        }

        // Check for duplicate filenames
        const duplicates = extractions.filter(ext =>
            files.some(f => f.name === ext.originalFileName)
        );

        if (duplicates.length > 0) {
            const msg = duplicates.length === 1
                ? `File "${duplicates[0].originalFileName}" already exists in RFI. Should I replace the image?`
                : `${duplicates.length} files already exist in RFI. Should I replace the images?`;

            showConfirm('Duplicate Files Found', msg, async () => {
                // User clicked "Confirm": Delete duplicates first
                setUploading(true);
                try {
                    for (const dup of duplicates) {
                        await deleteRfiExtraction(projectId, dup._id);
                    }
                    // Remove deleted items from UI immediately
                    setExtractions(prev => prev.filter(x => !duplicates.some(d => d._id === x._id)));
                    // Now proceed with upload
                    await processActualUpload(files, projectId);
                } catch (err) {
                    setUploading(false);
                    showMessage('Error', 'Failed to remove existing file(s) for replacement.', 'error');
                }
            });
            return;
        } else {
            setUploading(true);
            await processActualUpload(files, projectId);
        }
    };

    const processActualUpload = async (files: File[], projectId: string) => {
        setUploadError(''); setUploadSuccess('');

        // Optimistic UI — add entries immediately
        const optimisticEntries = files.map(file => ({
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
            const CHUNK_SIZE = 5;
            const CONCURRENCY = 2;

            const fileArray = Array.from(files);
            const chunks: File[][] = [];
            for (let i = 0; i < fileArray.length; i += CHUNK_SIZE) {
                chunks.push(fileArray.slice(i, i + CHUNK_SIZE));
            }

            const executing = new Set<Promise<any>>();
            const combinedSequences = Array.from(new Set([...selectedCategories, ...selectedSequences]));
            for (const chunk of chunks) {
                const p = uploadRfiDrawing(projectId, chunk, undefined, combinedSequences, sentDate)
                    .then(() => loadExtractions(true));
                executing.add(p);
                p.finally(() => executing.delete(p));

                if (executing.size >= CONCURRENCY) {
                    await Promise.race(executing);
                }
            }
            await Promise.all(executing);

            setPendingFiles([]);
            setSelectedSequences([]);
            setSelectedCategories([]);
            if (fileInputRef.current) fileInputRef.current.value = '';
            loadExtractions(true);
        } catch (err: any) {
            setUploadError(err.message || 'Upload failed');
        } finally {
            setUploading(false);
            loadExtractions(true);
        }
    };

    const handleDelete = async (extractionId: string, e: React.MouseEvent) => {
        e.stopPropagation();
        showConfirm('Delete RFI', 'Are you sure you want to delete this RFI extraction? This action cannot be undone.', async () => {
            try {
                await deleteRfiExtraction(String(selectedProject._id || selectedProject.id), extractionId);
                setExtractions(prev => prev.filter(x => x._id !== extractionId));
                showMessage('Deleted', 'RFI extraction deleted successfully.', 'success');
            } catch {
                showMessage('Delete Failed', 'Failed to delete the extraction. Please try again.', 'error');
            }
        });
    };

    const handleSaveResponse = async (extractionId: string, rfiIndex: number, responseText: string, remarksText: string, clientRfiNo: string, receivedDate?: string) => {
        const key = `${extractionId}_${rfiIndex}`;
        setSavingResponse(prev => ({ ...prev, [key]: true }));
        try {
            const resData = await updateRfiResponse(
                String(selectedProject._id || selectedProject.id),
                extractionId,
                rfiIndex,
                responseText,
                remarksText,
                clientRfiNo,
                receivedDate
            );
            // Update local extractions state so the saved value is reflected
            setExtractions(prev => prev.map(ext => {
                if (ext._id !== extractionId) return ext;
                const updatedRfis = ext.rfis.map((rfi: any, i: number) =>
                    i === rfiIndex ? resData.rfi : rfi
                );
                return { ...ext, rfis: updatedRfis };
            }));
            setSavedResponse(prev => ({ ...prev, [key]: true }));
            setTimeout(() => setSavedResponse(prev => ({ ...prev, [key]: false })), 2000);
        } catch (err: any) {
            showMessage('Save Failed', `Failed to save response: ${err.message}`, 'error');
        } finally {
            setSavingResponse(prev => ({ ...prev, [key]: false }));
        }
    };

    const handleAttachmentUpload = async (extractionId: string, rfiIndex: number, file: File) => {
        const key = `${extractionId}_${rfiIndex}`;
        setSavingResponse(prev => ({ ...prev, [key]: true }));
        try {
            const resData = await uploadRfiResponseAttachment(
                String(selectedProject._id || selectedProject.id),
                extractionId,
                rfiIndex,
                file
            );
            // Update local extractions state without overwriting unsaved typed response
            setExtractions(prev => prev.map(ext => {
                if (ext._id !== extractionId) return ext;
                const updatedRfis = ext.rfis.map((rfi: any, i: number) =>
                    i === rfiIndex ? { ...resData.rfi, status: 'CLOSED' } : rfi
                );
                return { ...ext, rfis: updatedRfis };
            }));
            setSavedResponse(prev => ({ ...prev, [key]: true }));
            setTimeout(() => setSavedResponse(prev => ({ ...prev, [key]: false })), 2000);
        } catch (err: any) {
            showMessage('Upload Failed', `Failed to upload attachment: ${err.message}`, 'error');
        } finally {
            setSavingResponse(prev => ({ ...prev, [key]: false }));
        }
    };

    const handleDeleteAttachment = async (extractionId: string, rfiIndex: number) => {
        if (!window.confirm('Are you sure you want to delete this attachment?')) return;
        const key = `${extractionId}_${rfiIndex}`;
        setSavingResponse(prev => ({ ...prev, [key]: true }));
        try {
            const resData = await deleteRfiResponseAttachment(
                String(selectedProject._id || selectedProject.id),
                extractionId,
                rfiIndex
            );
            setExtractions(prev => prev.map(ext => {
                if (ext._id !== extractionId) return ext;
                const updatedRfis = ext.rfis.map((rfi: any, i: number) =>
                    i === rfiIndex ? resData.rfi : rfi
                );
                return { ...ext, rfis: updatedRfis };
            }));
            setResponseEdits(prev => ({ ...prev, [key]: resData.rfi?.response || '' }));
            showMessage('Attachment Deleted', 'Attachment removed successfully.', 'success');
        } catch (err: any) {
            showMessage('Delete Failed', `Failed to delete attachment: ${err.message}`, 'error');
        } finally {
            setSavingResponse(prev => ({ ...prev, [key]: false }));
        }
    };

    const handleDeleteQuestion = (extractionId: string, rfiIndex: number, qLabel: string) => {
        showConfirm('Delete Question', `Are you sure you want to delete this question (${qLabel})?`, async () => {
            const key = `${extractionId}_${rfiIndex}`;
            setSavingResponse(prev => ({ ...prev, [key]: true }));
            try {
                const resData = await deleteRfiQuestion(
                    String(selectedProject._id || selectedProject.id),
                    extractionId,
                    rfiIndex
                );
                setExtractions(prev => prev.map(ext => {
                    if (ext._id !== extractionId) return ext;
                    return { ...ext, rfis: resData.rfis || [] };
                }));
                showMessage('Question Deleted', 'Question removed successfully.', 'success');
            } catch (err: any) {
                showMessage('Delete Failed', `Failed to delete question: ${err.message}`, 'error');
            } finally {
                setSavingResponse(prev => ({ ...prev, [key]: false }));
            }
        });
    };

    // handleStatusChange removed since status is now auto-computed

    const completedCount = extractions.filter(e => e.status === 'completed').length;
    const projectId = selectedProject ? String(selectedProject._id || selectedProject.id) : null;

    const statusConfig: Record<string, { label: string; color: string; bg: string; dot: string }> = {
        completed: { label: 'Completed', color: '#166534', bg: '#dcfce7', dot: '#22c55e' },
        failed: { label: 'Failed', color: '#991b1b', bg: '#fee2e2', dot: '#ef4444' },
        processing: { label: 'Processing', color: '#92400e', bg: '#fef3c7', dot: '#f59e0b' },
        queued: { label: 'Queued', color: '#374151', bg: '#f3f4f6', dot: '#9ca3af' },
    };

    const isRfiClosed = (r: any): boolean => {
        if ((r?.status || '').toUpperCase() === 'CLOSED') return true;
        if (r?.responseAttachmentUrl || r?.responseAttachmentName || r?.responseAttachmentGridFsId || r?.responseAttachmentStorageGatewayPath) return true;
        return false;
    };

    const StatusChip = ({ status, rfis }: { status: string; rfis?: any[] }) => {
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
                <span title="All Responses Closed" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 24, height: 24, borderRadius: '50%', background: '#dcfce7', color: '#16a34a' }}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#16a34a" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="20 6 9 17 4 12" />
                    </svg>
                </span>
            );
        }

        return (
            <span title="Open Questions Pending" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 24, height: 24, borderRadius: '50%', background: '#fee2e2', color: '#dc2626' }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#dc2626" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
            </span>
        );
    };

    return (
        <div style={{ fontFamily: 'inherit' }}>
            {/* ── Page Header ── */}
            <div style={{ marginBottom: 28, display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
                <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
                        <div style={{ width: 38, height: 38, borderRadius: 10, background: 'linear-gradient(135deg,#2563eb,#7c3aed)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'white' }}>
                            <IconQuestion />
                        </div>
                        <h2 style={{ margin: 0, fontSize: 22, fontWeight: 700, color: 'var(--color-text-primary)' }}>RFI Log</h2>
                    </div>
                    <p style={{ margin: 0, fontSize: 13, color: 'var(--color-text-secondary)', paddingLeft: 48 }}>
                        Upload drawings, auto-extract RFI annotations, and generate a structured Excel log.
                    </p>
                </div>
                {projectId && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-end' }}>

                        <div style={{ display: 'flex', gap: 8 }}>
                            <a
                                href={getRfiExcelDownloadUrl(projectId, undefined, window.location.origin + (import.meta.env.VITE_API_URL || '/steel/api'))}
                                download
                                style={{
                                    display: 'inline-flex', alignItems: 'center', gap: 8,
                                    padding: '10px 18px', borderRadius: 8, fontSize: 13, fontWeight: 600,
                                    background: 'linear-gradient(135deg,#059669,#047857)', color: 'white',
                                    textDecoration: 'none', boxShadow: '0 2px 8px rgba(5,150,105,0.3)',
                                    transition: 'opacity 0.15s',
                                }}
                                title="Download All RFIs"
                            >
                                <IconDownload /> Download RFI Excel
                            </a>
                            <a
                                href={getRfiExcelDownloadUrl(projectId, undefined, window.location.origin + (import.meta.env.VITE_API_URL || '/steel/api'), 'OPEN')}
                                download
                                style={{
                                    display: 'inline-flex', alignItems: 'center', gap: 8,
                                    padding: '10px 18px', borderRadius: 8, fontSize: 13, fontWeight: 600,
                                    background: 'linear-gradient(135deg,#2563eb,#3b82f6)', color: 'white',
                                    textDecoration: 'none', boxShadow: '0 2px 8px rgba(37,99,235,0.3)',
                                    transition: 'opacity 0.15s',
                                }}
                            >
                                <IconDownload /> Download Open RFI
                            </a>
                            <a
                                href={getRfiExcelDownloadUrl(projectId, undefined, window.location.origin + (import.meta.env.VITE_API_URL || '/steel/api'), 'CLOSED')}
                                download
                                style={{
                                    display: 'inline-flex', alignItems: 'center', gap: 8,
                                    padding: '10px 18px', borderRadius: 8, fontSize: 13, fontWeight: 600,
                                    background: 'linear-gradient(135deg,#64748b,#475569)', color: 'white',
                                    textDecoration: 'none', boxShadow: '0 2px 8px rgba(100,116,139,0.3)',
                                    transition: 'opacity 0.15s',
                                }}
                            >
                                <IconDownload /> Download Closed RFI
                            </a>
                        </div>
                    </div>
                )}
            </div>

            <div style={{ display: 'flex', gap: 20, alignItems: 'flex-start', flexWrap: 'wrap' }}>

                {/* ── Project Picker ── */}
                <div style={{
                    width: 210, flexShrink: 0,
                    background: 'var(--color-surface)', border: '1px solid var(--color-border-light)',
                    borderRadius: 12, overflow: 'hidden',
                    boxShadow: '0 1px 4px rgba(0,0,0,0.06)'
                }}>
                    <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--color-border-light)', fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: 1 }}>
                        Projects
                    </div>
                    {loadingProjects ? (
                        <div style={{ padding: 20, fontSize: 13, color: 'var(--color-text-muted)', textAlign: 'center' }}>Loading...</div>
                    ) : projects.length === 0 ? (
                        <div style={{ padding: 20, fontSize: 13, color: 'var(--color-text-muted)', textAlign: 'center' }}>No projects</div>
                    ) : (
                        <div>
                            {projects.map((p: any) => {
                                const pid = String(p._id || p.id);
                                const active = selectedProject && pid === String(selectedProject._id || selectedProject.id);
                                return (
                                    <button
                                        key={pid}
                                        onClick={() => {
                                            setSelectedProject(p);
                                            setExpanded(null);
                                            setUploadError('');
                                            setUploadSuccess('');
                                            setSelectedSequences([]); // Reset selection
                                            setSelectedCategories([]);
                                        }}
                                        style={{
                                            width: '100%', textAlign: 'left', padding: '10px 14px',
                                            background: active ? 'linear-gradient(135deg,#2563eb,#7c3aed)' : 'transparent',
                                            color: active ? 'white' : 'var(--color-text-primary)',
                                            border: 'none', cursor: 'pointer',
                                            borderBottom: '1px solid var(--color-border-light)',
                                            fontSize: 13, fontWeight: active ? 600 : 400,
                                            display: 'flex', alignItems: 'center', gap: 10,
                                            transition: 'background 0.15s',
                                        }}
                                    >
                                        <span style={{
                                            width: 28, height: 28, borderRadius: 6,
                                            background: active ? 'rgba(255,255,255,0.2)' : 'var(--color-border-light)',
                                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                                            flexShrink: 0, fontSize: 11, fontWeight: 700,
                                            color: active ? 'white' : 'var(--color-text-secondary)',
                                        }}>
                                            {p.name.slice(0, 2).toUpperCase()}
                                        </span>
                                        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</span>
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>

                {/* ── Main Panel ── */}
                <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                    {!selectedProject ? (
                        <div style={{ padding: 50, textAlign: 'center', color: 'var(--color-text-muted)', background: 'var(--color-surface)', borderRadius: 12, border: '1px solid var(--color-border-light)' }}>
                            Select a project to start.
                        </div>
                    ) : (
                        <>
                            {/* Upload Card */}
                            <div style={{ background: 'var(--color-surface)', borderRadius: 12, border: '1px solid var(--color-border-light)', overflow: 'hidden', boxShadow: '0 1px 4px rgba(0,0,0,0.06)' }}>
                                {/* Card header */}
                                <div style={{ padding: '14px 20px', borderBottom: '1px solid var(--color-border-light)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                    <div>
                                        <span style={{ fontWeight: 700, fontSize: 14 }}>{selectedProject.name}</span>
                                        <span style={{ marginLeft: 8, fontSize: 12, color: 'var(--color-text-muted)' }}>
                                            {completedCount} completed extraction{completedCount !== 1 ? 's' : ''}
                                        </span>
                                    </div>
                                </div>

                                {/* Drop zone */}
                                <div style={{ padding: 20 }}>
                                    <div
                                        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                                        onDragLeave={() => setDragOver(false)}
                                        onDrop={(e) => {
                                            e.preventDefault(); setDragOver(false);
                                            const files = Array.from(e.dataTransfer.files).filter(f => f.name.endsWith('.pdf'));
                                            if (files.length > 0) { setPendingFiles(files); setUploadError(''); setUploadSuccess(''); }
                                            else setUploadError('Only PDF files are accepted.');
                                        }}
                                        onClick={() => fileInputRef.current?.click()}
                                        style={{
                                            border: `2px dashed ${dragOver ? '#2563eb' : 'var(--color-border)'}`,
                                            borderRadius: 10, padding: '32px 20px', textAlign: 'center',
                                            cursor: 'pointer', transition: 'all 0.2s',
                                            background: dragOver ? 'rgba(37,99,235,0.04)' : 'var(--color-background)',
                                        }}
                                    >
                                        <input
                                            type="file" accept=".pdf" multiple ref={fileInputRef} style={{ display: 'none' }}
                                            onChange={(e) => {
                                                if (e.target.files && e.target.files.length > 0) {
                                                    setPendingFiles(Array.from(e.target.files));
                                                    setUploadError(''); setUploadSuccess('');
                                                }
                                            }}
                                        />
                                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                                            {pendingFiles.length > 0 ? (
                                                <>
                                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
                                                        {pendingFiles.map((f, i) => (
                                                            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', background: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: 6, fontSize: 12 }}>
                                                                <IconPdf /><span style={{ color: '#0369a1', fontWeight: 500 }}>{f.name}</span>
                                                            </div>
                                                        ))}
                                                    </div>
                                                    <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>Click to change selection</span>
                                                </>
                                            ) : (
                                                <>
                                                    <div style={{ width: 52, height: 52, borderRadius: 12, background: 'rgba(37,99,235,0.08)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                                        <IconUpload2 />
                                                    </div>
                                                    <div>
                                                        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--color-text-primary)', marginBottom: 3 }}>
                                                            Drop PDF files here or <span style={{ color: '#2563eb' }}>browse</span>
                                                        </div>
                                                        <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>
                                                            Supports multiple PDF files — RFI annotations extracted automatically
                                                        </div>
                                                    </div>
                                                </>
                                            )}
                                        </div>
                                    </div>

                                    {/* Criteria & Sequences Box Structure Card */}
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
                                            {/* 3 Checkboxes: General, Scope, Grids */}
                                            <div>
                                                <div style={{ fontSize: 11, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 10 }}>
                                                    Categories / Criteria
                                                </div>
                                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                                                    {['General', 'Scope', 'Grids'].map((cat) => {
                                                        const isChecked = selectedCategories.includes(cat);
                                                        return (
                                                            <label
                                                                key={cat}
                                                                style={{
                                                                    display: 'inline-flex',
                                                                    alignItems: 'center',
                                                                    gap: 8,
                                                                    padding: '7px 14px',
                                                                    borderRadius: 8,
                                                                    cursor: 'pointer',
                                                                    background: isChecked ? 'rgba(37,99,235,0.08)' : '#f8fafc',
                                                                    border: `1.5px solid ${isChecked ? '#2563eb' : '#cbd5e1'}`,
                                                                    color: isChecked ? '#1d4ed8' : '#1e293b',
                                                                    fontSize: 13,
                                                                    fontWeight: isChecked ? 600 : 500,
                                                                    userSelect: 'none',
                                                                    transition: 'all 0.15s'
                                                                }}
                                                            >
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

                                            {/* Target Sequences */}
                                            {sequencesToDisplay.length > 0 && (
                                                <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: 14 }}>
                                                    <div style={{ fontSize: 11, fontWeight: 700, color: '#64748b', marginBottom: 10, textTransform: 'uppercase', letterSpacing: 0.6 }}>
                                                        Target Sequences
                                                    </div>
                                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                                                        {sequencesToDisplay.map((seq: any, idx: number) => {
                                                            const isChecked = selectedSequences.includes(seq.name);
                                                            return (
                                                                <label
                                                                    key={idx}
                                                                    style={{
                                                                        display: 'inline-flex',
                                                                        alignItems: 'center',
                                                                        gap: 8,
                                                                        padding: '6px 12px',
                                                                        borderRadius: 8,
                                                                        cursor: 'pointer',
                                                                        background: isChecked ? 'rgba(37,99,235,0.08)' : '#f8fafc',
                                                                        border: `1px solid ${isChecked ? '#2563eb' : '#cbd5e1'}`,
                                                                        color: isChecked ? '#1d4ed8' : '#1e293b',
                                                                        fontSize: 13,
                                                                        fontWeight: isChecked ? 600 : 500,
                                                                        userSelect: 'none',
                                                                        transition: 'all 0.15s'
                                                                    }}
                                                                >
                                                                    <input
                                                                        type="checkbox"
                                                                        checked={isChecked}
                                                                        onChange={(e) => {
                                                                            if (e.target.checked) setSelectedSequences(prev => [...prev, seq.name]);
                                                                            else setSelectedSequences(prev => prev.filter(s => s !== seq.name));
                                                                        }}
                                                                        style={{ width: 16, height: 16, cursor: 'pointer', accentColor: '#2563eb' }}
                                                                    />
                                                                    {seq.name}{getSowNameForSequence(seq.name) ? ` (${getSowNameForSequence(seq.name)})` : ''}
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

                                    {/* Action row */}
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 10 }}>
                                        {uploadError && (
                                            <span style={{ fontSize: 12, color: '#dc2626', flex: 1, display: 'flex', alignItems: 'center', gap: 4 }}>
                                                ⚠ {uploadError}
                                            </span>
                                        )}
                                        {!uploadError && !uploadSuccess && <span style={{ flex: 1 }} />}
                                        <button
                                            onClick={() => {
                                                if (pendingFiles.length === 0) {
                                                    showMessage('No Files Selected', 'Please select at least one PDF file to upload.', 'error');
                                                    return;
                                                }
                                                const hasSelection = selectedSequences.length > 0 || selectedCategories.length > 0;
                                                if (!hasSelection) {
                                                    showMessage('Selection Required', 'Please select at least one Sequence or Category (General, Scope, Grids) before uploading.', 'error');
                                                    return;
                                                }
                                                if (!sentDate) {
                                                    showMessage('Sent Date Required', 'Please select a Sent Date before uploading.', 'error');
                                                    return;
                                                }
                                                doUpload(pendingFiles);
                                            }}
                                            disabled={uploading}
                                            className="btn btn-primary"
                                            style={{
                                                padding: '9px 20px',
                                                fontSize: 13,
                                                fontWeight: 600,
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: 8,
                                                cursor: uploading ? 'not-allowed' : 'pointer',
                                                opacity: uploading ? 0.6 : 1
                                            }}
                                        >
                                            <IconUpload2 /> {uploading ? 'Uploading...' : 'Upload & Extract'}
                                        </button>
                                    </div>
                                </div>
                            </div>

                            {/* Search bar below upload */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: 12, background: 'var(--color-surface)', border: '1px solid var(--color-border-light)', borderRadius: 12, padding: '10px 16px', boxShadow: '0 1px 4px rgba(0,0,0,0.06)' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1 }}>
                                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ color: 'var(--color-text-muted)' }}>
                                        <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
                                    </svg>
                                    <input
                                        type="text"
                                        placeholder="Search by description, RFI #, or file name..."
                                        value={searchTerm}
                                        onChange={(e) => setSearchTerm(e.target.value)}
                                        style={{ border: 'none', background: 'transparent', outline: 'none', fontSize: 13, width: '100%', color: 'var(--color-text-primary)', fontWeight: 500 }}
                                    />
                                </div>

                                <div style={{ display: 'flex', alignItems: 'center', gap: 8, borderLeft: '1px solid var(--color-border-light)', paddingLeft: 12 }}>
                                    <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: 0.5 }}>Filter:</span>
                                    <select
                                        value={sequenceFilter}
                                        onChange={(e) => setSequenceFilter(e.target.value)}
                                        style={{
                                            fontSize: 12,
                                            fontWeight: 600,
                                            padding: '4px 24px 4px 10px',
                                            borderRadius: 6,
                                            border: '1px solid var(--color-border)',
                                            background: 'var(--color-background)',
                                            color: 'var(--color-text-primary)',
                                            outline: 'none',
                                            cursor: 'pointer',
                                            appearance: 'none',
                                            backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10' viewBox='0 0 24 24' fill='none' stroke='%236B7280' stroke-width='3'%3E%3Cpolyline points='6 9 12 15 18 9'/%3E%3C/svg%3E")`,
                                            backgroundRepeat: 'no-repeat',
                                            backgroundPosition: 'right 8px center',
                                        }}
                                    >
                                        <option value="">All Items</option>
                                        <optgroup label="Categories">
                                            <option value="General">General</option>
                                            <option value="Scope">Scope</option>
                                            <option value="Grids">Grids</option>
                                        </optgroup>
                                        {sequencesToDisplay.length > 0 && (
                                            <optgroup label="Sequences">
                                                {sequencesToDisplay.map((s: any, idx: number) => (
                                                    <option key={idx} value={s.name}>{s.name}{getSowNameForSequence(s.name) ? ` (${getSowNameForSequence(s.name)})` : ''}</option>
                                                ))}
                                            </optgroup>
                                        )}
                                    </select>
                                </div>

                                {searchTerm && (
                                    <button
                                        onClick={() => setSearchTerm('')}
                                        style={{ border: 'none', background: 'none', padding: 0.5, cursor: 'pointer', color: 'var(--color-text-muted)' }}
                                    >
                                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                                    </button>
                                )}
                            </div>

                            {/* Results */}
                            {loadingExtractions ? (
                                <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13 }}>Loading extractions...</div>
                            ) : extractions.length === 0 ? (
                                <div style={{ padding: 40, textAlign: 'center', color: 'var(--color-text-muted)', fontSize: 13, background: 'var(--color-surface)', borderRadius: 12, border: '1px solid var(--color-border-light)' }}>
                                    No RFI extractions yet — upload a drawing PDF above to get started.
                                </div>
                            ) : (
                                <div style={{ background: 'var(--color-surface)', borderRadius: 12, border: '1px solid var(--color-border-light)', overflow: 'hidden', boxShadow: '0 1px 4px rgba(0,0,0,0.06)' }}>
                                    {/* RESULTS LIST */}
                                    <div style={{ flex: 1, minHeight: 0 }}>
                                        {sequenceFilter ? (
                                            // ──────────────────────────────────────────────────────────────────
                                            // ── QUESTION VIEW (Flattened) ──
                                            // ──────────────────────────────────────────────────────────────────
                                            (() => {
                                                const allFiltered: any[] = [];
                                                extractions.filter((ext: any) => ext.sequences && ext.sequences.includes(sequenceFilter))
                                                    .forEach((ext: any) => {
                                                        const matches = (ext.rfis || []).filter((rfi: any) => {
                                                            if (!searchTerm) return true;
                                                            const s = searchTerm.toLowerCase();
                                                            return (rfi.description || '').toLowerCase().includes(s) ||
                                                                (rfi.rfiNumber || '').toLowerCase().includes(s) ||
                                                                (rfi.response || '').toLowerCase().includes(s) ||
                                                                (rfi.remarks || '').toLowerCase().includes(s);
                                                        });
                                                        matches.forEach((rfi: any) => allFiltered.push({ rfi, parent: ext }));
                                                    });

                                                if (allFiltered.length === 0) {
                                                    return <div style={{ padding: '60px 20px', textAlign: 'center', color: 'var(--color-text-muted)' }}>No RFIs found in sequence "{sequenceFilter}"</div>;
                                                }

                                                const hasAnyClientRfi = allFiltered.some(item => item.rfi.clientRfiNumber && item.rfi.clientRfiNumber.trim() !== '');
                                                const gridTemplate = hasAnyClientRfi
                                                    ? '85px 15px 1.2fr 110px 110px 140px 110px 105px 30px'
                                                    : '85px 15px 1.2fr 110px 140px 110px 105px 30px';

                                                return (
                                                    <>
                                                        {/* Header for Question View */}
                                                        <div style={{ display: 'grid', gridTemplateColumns: gridTemplate, padding: '12px 20px', background: 'var(--color-background)', borderBottom: '1px solid var(--color-border-light)', fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: 0.5 }}>
                                                            <span>SK #</span>
                                                            <span />
                                                            <span>Description</span>
                                                            <span>Status</span>
                                                            {hasAnyClientRfi && <span>Client RFI #</span>}
                                                            <span>Drawing Ref</span>
                                                            <span>Uploaded By</span>
                                                            <span>Date</span>
                                                            <span />
                                                        </div>
                                                        {allFiltered.map((item) => {
                                                            const { rfi, parent } = item;
                                                            const rfiIndexInOriginal = parent.rfis.findIndex((r: any) => r._id === rfi._id);
                                                            const key = `${parent._id}_${rfiIndexInOriginal}`;
                                                            const isExp = expanded === key;
                                                            const defaultResponse = rfi.response || '';
                                                            const draftText = responseEdits[key] !== undefined ? responseEdits[key] : defaultResponse;
                                                            const draftRemarks = remarksEdits[key] ?? rfi.remarks ?? '';
                                                            const draftClientRfi = clientRfiEdits[key] ?? rfi.clientRfiNumber ?? '';
                                                            const defaultReceived = rfi.closedOn ? new Date(rfi.closedOn).toISOString().split('T')[0] : '';
                                                            const draftReceivedDate = receivedDateEdits[key] !== undefined ? receivedDateEdits[key] : defaultReceived;
                                                            const isSaving = savingResponse[key] || false;
                                                            const justSaved = savedResponse[key] || false;
                                                            const rfiStatusConfig: Record<string, any> = {
                                                                OPEN: { label: 'Open', bg: '#fee2e2', color: '#991b1b', dot: '#ef4444' },
                                                                CLOSED: { label: 'Closed', bg: '#dcfce7', color: '#166534', dot: '#22c55e' }
                                                            };
                                                            const s = rfiStatusConfig[rfi.status] || rfiStatusConfig.OPEN;
                                                            return (
                                                                <div key={key} style={{ borderBottom: '1px solid var(--color-border-light)', transition: 'background 0.2s' }}>
                                                                    <div onClick={() => setExpanded(isExp ? null : key)} style={{ display: 'grid', gridTemplateColumns: gridTemplate, padding: '14px 20px', cursor: 'pointer', alignItems: 'center', background: isExp ? 'rgba(37,99,235,0.04)' : 'transparent' }}>
                                                                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, overflow: 'hidden' }}>
                                                                            <IconChevron open={isExp} />
                                                                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                                                                                <a
                                                                                    href={getRfiViewPdfUrl(String(selectedProject._id || selectedProject.id), parent._id)}
                                                                                    target="_blank"
                                                                                    rel="noopener noreferrer"
                                                                                    onClick={(e) => e.stopPropagation()}
                                                                                    style={{ fontSize: 13, fontWeight: 700, color: '#2563eb', whiteSpace: 'nowrap', textDecoration: 'underline' }}
                                                                                >
                                                                                    {rfi.rfiNumber}
                                                                                </a>
                                                                                {/* No colon after SK# here, or keep it if preferred */}
                                                                            </div>
                                                                        </div>
                                                                        <span /> {/* Spacer for the Description column if I split it */}
                                                                        <span style={{ fontSize: 13, color: 'var(--color-text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{rfi.description}</span>

                                                                        {isRfiClosed(rfi) ? (
                                                                            <span title="Closed" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px', borderRadius: 20, background: '#dcfce7', color: '#166534', fontSize: 11, fontWeight: 700, width: 'fit-content' }}>
                                                                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#16a34a" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                                                                                    <polyline points="20 6 9 17 4 12" />
                                                                                </svg>
                                                                                Closed
                                                                            </span>
                                                                        ) : (
                                                                            <span title="Open" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 10px', borderRadius: 20, background: '#fee2e2', color: '#991b1b', fontSize: 11, fontWeight: 700, width: 'fit-content' }}>
                                                                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#dc2626" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                                                                                    <line x1="18" y1="6" x2="6" y2="18" />
                                                                                    <line x1="6" y1="6" x2="18" y2="18" />
                                                                                </svg>
                                                                                Open
                                                                            </span>
                                                                        )}
                                                                        {hasAnyClientRfi && <span style={{ fontSize: 12, fontWeight: 600, color: '#475569' }}>{rfi.clientRfiNumber || '—'}</span>}
                                                                        <div style={{ fontSize: 12, fontWeight: 500, color: '#64748b', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                                            <span title={parent.originalFileName}>{parent.originalFileName.split('_').pop()?.replace('.pdf', '') || 'Drawing'}</span>
                                                                        </div>
                                                                        <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{parent.uploadedBy}</span>
                                                                        <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>{formatDate(parent.createdAt)}</span>
                                                                        <span />
                                                                    </div>
                                                                    {isExp && (
                                                                        <div style={{ background: '#f8fafc', borderTop: '1px solid #e2e8f0', padding: '24px 30px' }}>
                                                                            <div style={{ marginBottom: 16, display: 'flex', alignItems: 'center', gap: 12 }}>
                                                                                <div style={{ fontSize: 11, fontWeight: 800, color: '#4338ca', background: '#e0e7ff', padding: '4px 12px', borderRadius: 6, border: '1px solid #c7d2fe' }}>SEQUENCE: {sequenceFilter}</div>
                                                                                <div style={{ flex: 1, height: 1, background: '#e2e8f0' }} />
                                                                            </div>
                                                                            <div style={{ position: 'relative', display: 'grid', gridTemplateColumns: '1.5fr 1fr 1fr', gap: 24, background: 'white', border: '1px solid #e2e8f0', borderRadius: 12, padding: '24px 36px 24px 24px', boxShadow: '0 4px 12px rgba(0,0,0,0.05)' }}>
                                                                                <button
                                                                                    type="button"
                                                                                    title="Delete question"
                                                                                    onClick={(e) => {
                                                                                        e.stopPropagation();
                                                                                        handleDeleteQuestion(parent._id, rfiIndexInOriginal, rfi.rfiNumber || `Question`);
                                                                                    }}
                                                                                    style={{
                                                                                        position: 'absolute',
                                                                                        top: 12,
                                                                                        right: 12,
                                                                                        width: 26,
                                                                                        height: 26,
                                                                                        display: 'flex',
                                                                                        alignItems: 'center',
                                                                                        justifyContent: 'center',
                                                                                        background: '#f8fafc',
                                                                                        border: '1px solid #e2e8f0',
                                                                                        borderRadius: '50%',
                                                                                        color: '#94a3b8',
                                                                                        cursor: 'pointer',
                                                                                        fontSize: 14,
                                                                                        fontWeight: 'bold',
                                                                                        lineHeight: 1,
                                                                                        transition: 'all 0.15s ease',
                                                                                        zIndex: 5
                                                                                    }}
                                                                                    onMouseEnter={(e) => {
                                                                                        e.currentTarget.style.color = '#ef4444';
                                                                                        e.currentTarget.style.background = '#fee2e2';
                                                                                        e.currentTarget.style.borderColor = '#fca5a5';
                                                                                    }}
                                                                                    onMouseLeave={(e) => {
                                                                                        e.currentTarget.style.color = '#94a3b8';
                                                                                        e.currentTarget.style.background = '#f8fafc';
                                                                                        e.currentTarget.style.borderColor = '#e2e8f0';
                                                                                    }}
                                                                                >
                                                                                    ✕
                                                                                </button>
                                                                                <div style={{ gridColumn: 'span 3' }}>
                                                                                    <div style={{ fontSize: 11, fontWeight: 800, color: '#64748b', textTransform: 'uppercase', marginBottom: 8 }}>Full RFI Description</div>
                                                                                    <div style={{ fontSize: 14, color: '#1e293b', background: '#f8fafc', padding: 16, borderRadius: 10, border: '1px solid #e2e8f0', whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>{rfi.description}</div>
                                                                                </div>
                                                                                <div>
                                                                                    <div style={{ fontSize: 11, fontWeight: 800, color: '#64748b', textTransform: 'uppercase', marginBottom: 8 }}>Client RFI #</div>
                                                                                    <input type="text" value={draftClientRfi} onChange={(e) => setClientRfiEdits(prev => ({ ...prev, [key]: e.target.value }))} style={{ width: '100%', padding: '12px 16px', borderRadius: 8, border: '1px solid #d1d5db', fontSize: 14 }} placeholder="e.g. RFI-123" />
                                                                                    <div style={{ fontSize: 11, fontWeight: 800, color: '#64748b', textTransform: 'uppercase', marginTop: 12, marginBottom: 8 }}>Received Date</div>
                                                                                    <DateInput
                                                                                        value={draftReceivedDate}
                                                                                        onChange={async (val) => {
                                                                                            setReceivedDateEdits(prev => ({ ...prev, [key]: val }));
                                                                                            if (/^\d{4}-\d{2}-\d{2}$/.test(val) || val === '') {
                                                                                                try {
                                                                                                    const res = await updateRfiQuestion(String(selectedProject._id || selectedProject.id), parent._id, rfiIndexInOriginal, { receivedDate: val });
                                                                                                    setExtractions(prev => prev.map(item => item._id === parent._id ? { ...item, rfis: res.rfis || item.rfis } : item));
                                                                                                } catch { }
                                                                                            }
                                                                                        }}
                                                                                        style={{ width: '100%', padding: '10px 14px', borderRadius: 8, border: '1px solid #d1d5db', fontSize: 14 }}
                                                                                    />
                                                                                </div>
                                                                                <div>
                                                                                    <div style={{ fontSize: 11, fontWeight: 800, color: '#64748b', textTransform: 'uppercase', marginBottom: 8 }}>Response</div>
                                                                                    <textarea value={draftText} onChange={(e) => setResponseEdits(prev => ({ ...prev, [key]: e.target.value }))} rows={4} style={{ width: '100%', padding: '12px 16px', borderRadius: 8, border: '1px solid #d1d5db', fontSize: 14, resize: 'vertical' }} placeholder="Enter official response..." />
                                                                                    {rfi.responseAttachmentUrl && (
                                                                                        <div style={{ marginTop: 8, display: 'inline-flex', alignItems: 'center', gap: 8, background: '#eff6ff', padding: '6px 12px', borderRadius: 8, border: '1px solid #bfdbfe', maxWidth: '100%' }}>
                                                                                            <a href={getRfiAttachmentUrl(String(selectedProject._id || selectedProject.id), parent._id, rfiIndexInOriginal, rfi.responseAttachmentUrl)} target="_blank" rel="noopener noreferrer" style={{ fontSize: 13, color: '#1d4ed8', fontWeight: 600, textDecoration: 'underline', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={rfi.responseAttachmentName || 'View Attachment'}>
                                                                                                📎 {rfi.responseAttachmentName || 'View Attachment'}
                                                                                            </a>
                                                                                            <button type="button" title="Delete attachment" onClick={(e) => { e.stopPropagation(); handleDeleteAttachment(parent._id, rfiIndexInOriginal); }} style={{ background: 'transparent', border: 'none', color: '#ef4444', cursor: 'pointer', padding: '0 4px', fontSize: 14, lineHeight: 1, fontWeight: 'bold' }}>✕</button>
                                                                                        </div>
                                                                                    )}
                                                                                    <div style={{ marginTop: 14, display: 'flex', gap: 12 }}>
                                                                                        <button onClick={() => handleSaveResponse(parent._id, rfiIndexInOriginal, draftText, draftRemarks, draftClientRfi, draftReceivedDate)} style={{ background: justSaved ? '#22c55e' : '#2563eb', color: 'white', border: 'none', padding: '10px 24px', borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: 'pointer', transition: 'all 0.2s' }}>{isSaving ? 'Saving...' : justSaved ? '✓ Saved' : 'Save Changes'}</button>
                                                                                        <button onClick={() => document.getElementById(`att-${key}`)?.click()} style={{ background: '#f1f5f9', color: '#475569', border: '1px solid #cbd5e1', padding: '10px 18px', borderRadius: 8, fontSize: 13, display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}><IconClip /> Attach PDF</button>
                                                                                        <input type="file" id={`att-${key}`} style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; if (f) handleAttachmentUpload(parent._id, rfiIndexInOriginal, f); }} />
                                                                                    </div>
                                                                                </div>
                                                                                <div>
                                                                                    <div style={{ fontSize: 11, fontWeight: 800, color: '#64748b', textTransform: 'uppercase', marginBottom: 8 }}>Remarks</div>
                                                                                    <textarea value={draftRemarks} onChange={(e) => setRemarksEdits(prev => ({ ...prev, [key]: e.target.value }))} rows={4} style={{ width: '100%', padding: '12px 16px', borderRadius: 8, border: '1px solid #d1d5db', fontSize: 14, resize: 'vertical' }} placeholder="Internal remarks..." />
                                                                                </div>
                                                                            </div>
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            );
                                                        })}
                                                    </>
                                                );
                                            })()
                                        ) : (
                                            // ──────────────────────────────────────────────────────────────────
                                            // ── DRAWING VIEW (Default) ──
                                            // ──────────────────────────────────────────────────────────────────
                                            <>
                                                {/* Header for Drawing View */}
                                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px 80px 100px 110px 105px 40px', padding: '12px 20px', background: 'var(--color-background)', borderBottom: '1px solid var(--color-border-light)', fontSize: 11, fontWeight: 700, color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: 0.5 }}>
                                                    <span>Drawing File</span>
                                                    <span>Status</span>
                                                    <span style={{ textAlign: 'center' }}>RFIs</span>
                                                    <span style={{ textAlign: 'center' }}>Unanswered</span>
                                                    <span>Uploaded By</span>
                                                    <span>Date</span>
                                                    <span />
                                                </div>
                                                {extractions.filter((ext: any) => {
                                                    if (!searchTerm) return true;
                                                    const s = searchTerm.toLowerCase();
                                                    const fileMatch = (ext.originalFileName || '').toLowerCase().includes(s);
                                                    const rfisMatch = (ext.rfis || []).some((r: any) =>
                                                        (r.description || '').toLowerCase().includes(s) ||
                                                        (r.rfiNumber || '').toLowerCase().includes(s)
                                                    );
                                                    return fileMatch || rfisMatch;
                                                }).map((ext: any, idx: number, arr: any[]) => {
                                                    const rfiMatches = (ext.rfis || []);
                                                    const isExp = expanded === ext._id || (searchTerm !== '' && rfiMatches.some((r: any) => (r.description || '').toLowerCase().includes(searchTerm.toLowerCase())));
                                                    const isLast = idx === arr.length - 1;
                                                    const rfiCount = rfiMatches.length;
                                                    const unansweredCount = (ext.rfis || []).filter((r: any) => !isRfiClosed(r)).length;
                                                    return (
                                                        <div key={ext._id} style={{ borderBottom: isLast ? 'none' : '1px solid var(--color-border-light)' }}>
                                                            <div onClick={() => setExpanded(isExp ? null : ext._id)} style={{ display: 'grid', gridTemplateColumns: '1fr 110px 80px 100px 110px 105px 40px', padding: '14px 20px', cursor: 'pointer', alignItems: 'center', background: isExp ? 'rgba(37,99,235,0.03)' : 'transparent' }}>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: 10, overflow: 'hidden' }}>
                                                                    <IconChevron open={isExp} />
                                                                    <span style={{ fontSize: 13, fontWeight: 500, color: '#2563eb', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ext.originalFileName}</span>
                                                                </div>
                                                                <StatusChip status={ext.status} rfis={ext.rfis} />
                                                                <span style={{ textAlign: 'center', fontSize: 13, fontWeight: 700, color: rfiCount > 0 ? '#2563eb' : '#94a3b8' }}>{rfiCount}</span>
                                                                <span style={{ textAlign: 'center', fontSize: 13, fontWeight: 700, color: unansweredCount > 0 ? '#dc2626' : '#16a34a' }}>{unansweredCount}</span>
                                                                <span style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{ext.uploadedBy}</span>
                                                                <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>{formatDate(ext.createdAt)}</span>
                                                                {isAdmin && (
                                                                    <button onClick={(e) => handleDelete(ext._id, e)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#ef4444', padding: 4, opacity: 0.7 }} title="Delete"><IconDelete /></button>
                                                                )}
                                                            </div>
                                                            {isExp && ext.rfis && ext.rfis.length > 0 && (
                                                                <div style={{ background: '#f8fafc', borderTop: '1px solid #e2e8f0', padding: '16px 20px 24px 46px' }}>
                                                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                                                                        {ext.rfis.map((rfi: any, i: number) => {
                                                                            const key = `${ext._id}_${i}`;
                                                                            const defaultResponse = rfi.response || '';
                                                                            const draftText = responseEdits[key] !== undefined ? responseEdits[key] : defaultResponse;
                                                                            const draftRemarks = remarksEdits[key] ?? rfi.remarks ?? '';
                                                                            const draftClientRfi = clientRfiEdits[key] ?? rfi.clientRfiNumber ?? '';
                                                                            const defaultReceived = rfi.closedOn ? new Date(rfi.closedOn).toISOString().split('T')[0] : '';
                                                                            const draftReceivedDate = receivedDateEdits[key] !== undefined ? receivedDateEdits[key] : defaultReceived;
                                                                            const isSaving = savingResponse[key] || false;
                                                                            const justSaved = savedResponse[key] || false;
                                                                            const isEditingQ = editingQuestionKey === key;
                                                                            const isDragTarget = dragOverQuestion?.extId === ext._id && dragOverQuestion?.index === i;
                                                                            const pid = String(selectedProject._id || selectedProject.id);
                                                                            return (
                                                                                <div
                                                                                    key={rfi._id || i}
                                                                                    draggable={!isEditingQ}
                                                                                    onDragStart={(e) => {
                                                                                        if (isEditingQ) return;
                                                                                        setDraggedQuestion({ extId: ext._id, index: i });
                                                                                        e.dataTransfer.effectAllowed = 'move';
                                                                                    }}
                                                                                    onDragOver={(e) => {
                                                                                        if (!draggedQuestion || draggedQuestion.extId !== ext._id) return;
                                                                                        e.preventDefault();
                                                                                        setDragOverQuestion({ extId: ext._id, index: i });
                                                                                    }}
                                                                                    onDragLeave={() => {
                                                                                        if (isDragTarget) setDragOverQuestion(null);
                                                                                    }}
                                                                                    onDrop={async (e) => {
                                                                                        e.preventDefault();
                                                                                        if (!draggedQuestion || draggedQuestion.extId !== ext._id) return;
                                                                                        const fromIdx = draggedQuestion.index;
                                                                                        const toIdx = i;
                                                                                        setDraggedQuestion(null);
                                                                                        setDragOverQuestion(null);
                                                                                        if (fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;

                                                                                        setExtractions(prev => prev.map(item => {
                                                                                            if (item._id !== ext._id) return item;
                                                                                            const nextRfis = [...(item.rfis || [])];
                                                                                            const [moved] = nextRfis.splice(fromIdx, 1);
                                                                                            nextRfis.splice(toIdx, 0, moved);
                                                                                            return { ...item, rfis: nextRfis };
                                                                                        }));

                                                                                        try {
                                                                                            await reorderRfiQuestions(pid, ext._id, fromIdx, toIdx);
                                                                                        } catch (err: any) {
                                                                                            showMessage('Error', err?.message || 'Failed to reorder questions', 'error');
                                                                                            loadExtractions(true);
                                                                                        }
                                                                                    }}
                                                                                    onDragEnd={() => {
                                                                                        setDraggedQuestion(null);
                                                                                        setDragOverQuestion(null);
                                                                                    }}
                                                                                    style={{
                                                                                        position: 'relative',
                                                                                        background: isDragTarget ? '#eff6ff' : 'white',
                                                                                        border: isDragTarget ? '2px dashed #2563eb' : '1px solid #e2e8f0',
                                                                                        borderRadius: 10,
                                                                                        padding: '16px 36px 16px 14px',
                                                                                        display: 'grid',
                                                                                        gridTemplateColumns: '22px 76px 1.2fr 120px 1fr 1fr 155px 76px',
                                                                                        gap: 14,
                                                                                        alignItems: 'start',
                                                                                    }}
                                                                                >
                                                                                    <div
                                                                                        title="Drag to reorder question"
                                                                                        style={{ cursor: 'grab', color: '#94a3b8', userSelect: 'none', fontSize: 15, lineHeight: '24px', textAlign: 'center' }}
                                                                                    >
                                                                                        ⋮⋮
                                                                                    </div>
                                                                                    <button
                                                                                        type="button"
                                                                                        title="Delete question"
                                                                                        onClick={(e) => {
                                                                                            e.stopPropagation();
                                                                                            handleDeleteQuestion(ext._id, i, rfi.rfiNumber || `Q${i + 1}`);
                                                                                        }}
                                                                                        style={{
                                                                                            position: 'absolute',
                                                                                            top: 8,
                                                                                            right: 8,
                                                                                            width: 24,
                                                                                            height: 24,
                                                                                            display: 'flex',
                                                                                            alignItems: 'center',
                                                                                            justifyContent: 'center',
                                                                                            background: '#f8fafc',
                                                                                            border: '1px solid #e2e8f0',
                                                                                            borderRadius: '50%',
                                                                                            color: '#94a3b8',
                                                                                            cursor: 'pointer',
                                                                                            fontSize: 14,
                                                                                            fontWeight: 'bold',
                                                                                            lineHeight: 1,
                                                                                            transition: 'all 0.15s ease',
                                                                                            zIndex: 5
                                                                                        }}
                                                                                        onMouseEnter={(e) => {
                                                                                            e.currentTarget.style.color = '#ef4444';
                                                                                            e.currentTarget.style.background = '#fee2e2';
                                                                                            e.currentTarget.style.borderColor = '#fca5a5';
                                                                                        }}
                                                                                        onMouseLeave={(e) => {
                                                                                            e.currentTarget.style.color = '#94a3b8';
                                                                                            e.currentTarget.style.background = '#f8fafc';
                                                                                            e.currentTarget.style.borderColor = '#e2e8f0';
                                                                                        }}
                                                                                    >
                                                                                        ✕
                                                                                    </button>
                                                                                    {isEditingQ ? (
                                                                                        <input
                                                                                            type="text"
                                                                                            value={editRfiNumber}
                                                                                            onChange={(e) => setEditRfiNumber(e.target.value)}
                                                                                            style={{ width: '100%', fontSize: 12, fontWeight: 700, padding: '4px 6px', borderRadius: 6, border: '1px solid #2563eb', textAlign: 'center' }}
                                                                                        />
                                                                                    ) : (
                                                                                        <a
                                                                                            href={getRfiViewPdfUrl(String(selectedProject._id || selectedProject.id), ext._id)}
                                                                                            target="_blank"
                                                                                            rel="noopener noreferrer"
                                                                                            style={{
                                                                                                fontSize: 12, fontWeight: 800, background: '#2563eb', color: 'white',
                                                                                                borderRadius: 6, padding: '4px 8px', textAlign: 'center', display: 'block',
                                                                                                textDecoration: 'none'
                                                                                            }}
                                                                                        >
                                                                                            {rfi.rfiNumber}
                                                                                        </a>
                                                                                    )}
                                                                                    <div>
                                                                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                                                                                            <div style={{ fontSize: 10, fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Description</div>
                                                                                            {!isEditingQ && (
                                                                                                <button
                                                                                                    type="button"
                                                                                                    onClick={() => {
                                                                                                        setEditingQuestionKey(key);
                                                                                                        setEditRfiNumber(rfi.rfiNumber || '');
                                                                                                        setEditDescription(rfi.description || '');
                                                                                                    }}
                                                                                                    style={{ fontSize: 11, fontWeight: 600, color: '#2563eb', background: 'transparent', border: 'none', cursor: 'pointer', padding: 0 }}
                                                                                                >
                                                                                                    Edit
                                                                                                </button>
                                                                                            )}
                                                                                        </div>
                                                                                        {isEditingQ ? (
                                                                                            <div>
                                                                                                <textarea
                                                                                                    value={editDescription}
                                                                                                    onChange={(e) => setEditDescription(e.target.value)}
                                                                                                    rows={4}
                                                                                                    style={{ width: '100%', fontSize: 12, padding: '6px 10px', borderRadius: 6, border: '1px solid #2563eb', resize: 'vertical', lineHeight: 1.5 }}
                                                                                                />
                                                                                                <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                                                                                                    <button
                                                                                                        type="button"
                                                                                                        disabled={savingQuestionEdit}
                                                                                                        onClick={async () => {
                                                                                                            setSavingQuestionEdit(true);
                                                                                                            try {
                                                                                                                const res = await updateRfiQuestion(pid, ext._id, i, {
                                                                                                                    rfiNumber: editRfiNumber.trim(),
                                                                                                                    description: editDescription.trim(),
                                                                                                                });
                                                                                                                setExtractions(prev => prev.map(item =>
                                                                                                                    item._id === ext._id ? { ...item, rfis: res.rfis || item.rfis } : item
                                                                                                                ));
                                                                                                                setEditingQuestionKey(null);
                                                                                                            } catch (err: any) {
                                                                                                                showMessage('Error', err?.message || 'Failed to update question', 'error');
                                                                                                            } finally {
                                                                                                                setSavingQuestionEdit(false);
                                                                                                            }
                                                                                                        }}
                                                                                                        style={{ background: '#2563eb', color: 'white', border: 'none', padding: '4px 10px', borderRadius: 4, fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                                                                                                    >
                                                                                                        {savingQuestionEdit ? '...' : 'Save'}
                                                                                                    </button>
                                                                                                    <button
                                                                                                        type="button"
                                                                                                        onClick={() => setEditingQuestionKey(null)}
                                                                                                        style={{ background: '#f1f5f9', color: '#475569', border: '1px solid #cbd5e1', padding: '4px 10px', borderRadius: 4, fontSize: 11, cursor: 'pointer' }}
                                                                                                    >
                                                                                                        Cancel
                                                                                                    </button>
                                                                                                </div>
                                                                                            </div>
                                                                                        ) : (
                                                                                            <div style={{ fontSize: 12, color: '#1e293b', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{rfi.description}</div>
                                                                                        )}
                                                                                    </div>
                                                                                    <div>
                                                                                        <div style={{ fontSize: 10, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: 4 }}>Client RFI #</div>
                                                                                        <input type="text" value={draftClientRfi} onChange={(e) => setClientRfiEdits(prev => ({ ...prev, [key]: e.target.value }))} style={{ width: '100%', fontSize: 12, padding: '6px 10px', borderRadius: 6, border: '1px solid #d1d5db' }} />
                                                                                    </div>
                                                                                    <div>
                                                                                        <div style={{ fontSize: 10, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: 4 }}>Response</div>
                                                                                        <textarea value={draftText} onChange={(e) => setResponseEdits(prev => ({ ...prev, [key]: e.target.value }))} rows={3} style={{ width: '100%', fontSize: 12, padding: '6px 10px', borderRadius: 6, border: '1px solid #d1d5db' }} />
                                                                                        {rfi.responseAttachmentUrl && (
                                                                                            <div style={{ marginTop: 6, display: 'inline-flex', alignItems: 'center', gap: 6, background: '#eff6ff', padding: '3px 8px', borderRadius: 6, border: '1px solid #bfdbfe', maxWidth: '100%' }}>
                                                                                                <a href={getRfiAttachmentUrl(String(selectedProject._id || selectedProject.id), ext._id, i, rfi.responseAttachmentUrl)} target="_blank" rel="noopener noreferrer" style={{ fontSize: 11, color: '#1d4ed8', fontWeight: 600, textDecoration: 'underline', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={rfi.responseAttachmentName || 'View Attachment'}>
                                                                                                    📎 {rfi.responseAttachmentName || 'View Attachment'}
                                                                                                </a>
                                                                                                <button type="button" title="Delete attachment" onClick={(e) => { e.stopPropagation(); handleDeleteAttachment(ext._id, i); }} style={{ background: 'transparent', border: 'none', color: '#ef4444', cursor: 'pointer', padding: '0 4px', fontSize: 13, lineHeight: 1, fontWeight: 'bold' }}>✕</button>
                                                                                            </div>
                                                                                        )}
                                                                                        <div style={{ marginTop: 8, display: 'flex', gap: 6 }}>
                                                                                            <button onClick={() => handleSaveResponse(ext._id, i, draftText, draftRemarks, draftClientRfi, draftReceivedDate)} style={{ background: justSaved ? '#22c55e' : '#2563eb', color: 'white', border: 'none', padding: '4px 10px', borderRadius: 4, fontSize: 11, fontWeight: 700 }}>{isSaving ? '...' : justSaved ? 'OK' : 'Save'}</button>
                                                                                            <button onClick={() => document.getElementById(`att-${key}`)?.click()} style={{ background: '#f3f4f6', border: '1px solid #d1d5db', padding: '4px 8px', borderRadius: 4, fontSize: 11 }}><IconClip /></button>
                                                                                            <input type="file" id={`att-${key}`} style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; if (f) handleAttachmentUpload(ext._id, i, f); }} />
                                                                                        </div>
                                                                                    </div>
                                                                                    <div>
                                                                                        <div style={{ fontSize: 10, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: 4 }}>Remarks</div>
                                                                                        <textarea value={draftRemarks} onChange={(e) => setRemarksEdits(prev => ({ ...prev, [key]: e.target.value }))} rows={3} style={{ width: '100%', fontSize: 12, padding: '6px 10px', borderRadius: 6, border: '1px solid #d1d5db' }} />
                                                                                    </div>
                                                                                    <div>
                                                                                        <div style={{ fontSize: 10, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: 4 }}>Received Date</div>
                                                                                        <DateInput
                                                                                            value={draftReceivedDate}
                                                                                            onChange={async (val) => {
                                                                                                setReceivedDateEdits(prev => ({ ...prev, [key]: val }));
                                                                                                if (/^\d{4}-\d{2}-\d{2}$/.test(val) || val === '') {
                                                                                                    try {
                                                                                                        const res = await updateRfiQuestion(pid, ext._id, i, { receivedDate: val });
                                                                                                        setExtractions(prev => prev.map(item => item._id === ext._id ? { ...item, rfis: res.rfis || item.rfis } : item));
                                                                                                    } catch { }
                                                                                                }
                                                                                            }}
                                                                                            style={{ width: '100%', fontSize: 12, padding: '6px 8px', borderRadius: 6, border: '1px solid #d1d5db' }}
                                                                                        />
                                                                                    </div>
                                                                                    <div>
                                                                                        <div style={{ fontSize: 10, fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: 4 }}>Status</div>
                                                                                        <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5, padding: '3px 8px', borderRadius: 20, background: isRfiClosed(rfi) ? '#dcfce7' : '#fee2e2', color: isRfiClosed(rfi) ? '#16a34a' : '#dc2626', fontSize: 11, fontWeight: 700 }}>
                                                                                            {isRfiClosed(rfi) ? (
                                                                                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#16a34a" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                                                                                                    <polyline points="20 6 9 17 4 12" />
                                                                                                </svg>
                                                                                            ) : (
                                                                                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#dc2626" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                                                                                                    <line x1="18" y1="6" x2="6" y2="18" />
                                                                                                    <line x1="6" y1="6" x2="18" y2="18" />
                                                                                                </svg>
                                                                                            )}
                                                                                            {isRfiClosed(rfi) ? 'Closed' : 'Open'}
                                                                                        </div>
                                                                                    </div>
                                                                                </div>
                                                                            );
                                                                        })}
                                                                    </div>
                                                                </div>
                                                            )}
                                                            {isExp && ext.status === 'failed' && (
                                                                <div style={{ background: '#fef2f2', borderTop: '1px solid #fee2e2', padding: '12px 20px 14px 46px', fontSize: 13, color: '#dc2626' }}>
                                                                    <strong>Extraction failed:</strong> {ext.errorDetails || 'Unknown error'}
                                                                </div>
                                                            )}
                                                        </div>
                                                    );
                                                })}
                                            </>
                                        )}
                                    </div>
                                </div>
                            )}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}
