/**
 * RFI API Service (Frontend)
 * Wraps all backend RFI endpoints.
 */

const BASE = import.meta.env.VITE_API_URL || '/steel/api';

const getAuthHeaders = (): Record<string, string> => {
    const token = localStorage.getItem('token');
    return token ? { 'Authorization': `Bearer ${token}` } : {};
};

export const uploadRfiDrawing = async (projectId: string, files: File[], localSavePath?: string, sequences?: string[], sentDate?: string) => {
    const formData = new FormData();
    files.forEach(f => formData.append('files', f));
    if (localSavePath) formData.append('localSavePath', localSavePath);
    if (sentDate) formData.append('sentDate', sentDate);
    if (sequences && sequences.length > 0) {
        sequences.forEach(s => formData.append('sequences', s));
    }

    const res = await fetch(`${BASE}/rfis/${String(projectId)}/upload`, {
        method: 'POST',
        credentials: 'include',
        headers: { ...getAuthHeaders() },
        body: formData,
    });
    if (!res.ok) {
        const text = await res.text().catch(() => '');
        let errDetails = 'Upload failed';
        try {
            const parsed = JSON.parse(text);
            errDetails = parsed.error || parsed.message || `Error ${res.status}`;
        } catch (e) {
            errDetails = `HTTP ${res.status}: ${res.statusText || 'Server Error'}`;
        }
        throw new Error(errDetails);
    }
    return res.json();
};

export const listRfiExtractions = async (projectId: string) => {
    const res = await fetch(`${BASE}/rfis/${String(projectId)}`, {
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to list RFIs');
    }
    return res.json();
};

export const getRfiExcelDownloadUrl = (projectId: string, extractionId?: string, baseUrl?: string, status?: string): string => {
    let url = `${BASE}/rfis/${String(projectId)}/excel/download`;
    const params = [];
    if (extractionId) params.push(`extractionId=${String(extractionId)}`);
    if (baseUrl && baseUrl.trim()) params.push(`baseUrl=${encodeURIComponent(baseUrl.trim())}`);
    if (status) params.push(`status=${status}`);
    const token = localStorage.getItem('token');
    if (token) params.push(`token=${encodeURIComponent(token)}`);
    
    if (params.length > 0) {
        url += '?' + params.join('&');
    }
    return url;
};

export const deleteRfiExtraction = async (projectId: string, extractionId: string) => {
    const res = await fetch(`${BASE}/rfis/${String(projectId)}/${String(extractionId)}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to delete');
    }
    return res.json();
};

export const updateRfiResponse = async (
    projectId: string,
    extractionId: string,
    rfiIndex: number,
    response: string,
    remarks: string,
    clientRfiNumber?: string,
    receivedDate?: string
) => {
    const res = await fetch(`${BASE}/rfis/${String(projectId)}/${String(extractionId)}/response/${rfiIndex}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ response, remarks, clientRfiNumber, ...(receivedDate !== undefined ? { receivedDate } : {}) }),
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to save response');
    }
    return res.json();
};

export const updateRfiStatus = async (
    projectId: string,
    extractionId: string,
    rfiIndex: number,
    status: 'OPEN' | 'CLOSED'
) => {
    const res = await fetch(`${BASE}/rfis/${String(projectId)}/${String(extractionId)}/status/${rfiIndex}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ status }),
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to update status');
    }
    return res.json();
};

export const uploadRfiResponseAttachment = async (
    projectId: string,
    extractionId: string,
    rfiIndex: number,
    file: File
) => {
    const formData = new FormData();
    formData.append('file', file);

    const res = await fetch(`${BASE}/rfis/${String(projectId)}/${String(extractionId)}/response/${rfiIndex}/attachment`, {
        method: 'POST',
        credentials: 'include',
        body: formData,
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to upload response attachment');
    }
    return res.json();
};

export const getRfiViewPdfUrl = (projectId: string, extractionId: string): string => {
    const token = localStorage.getItem('token');
    const tokenParam = token ? `?token=${encodeURIComponent(token)}` : '';
    return `${BASE}/rfis/${String(projectId)}/${String(extractionId)}/view.pdf${tokenParam}`;
};

export const getRfiAttachmentUrl = (projectId: string, extractionId?: string, rfiIndex?: number, rawUrl?: string): string => {
    const token = localStorage.getItem('token');
    const tokenParam = token ? `?token=${encodeURIComponent(token)}` : '';
    if (projectId && extractionId && rfiIndex !== undefined && rfiIndex >= 0) {
        return `${BASE}/rfis/${String(projectId)}/${String(extractionId)}/attachment/${rfiIndex}${tokenParam}`;
    }
    if (rawUrl) {
        if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) return rawUrl;
        const cleanBase = BASE.replace(/\/api$/, '');
        return `${cleanBase}${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`;
    }
    return '#';
};

export const deleteRfiResponseAttachment = async (
    projectId: string,
    extractionId: string,
    rfiIndex: number
) => {
    const res = await fetch(`${BASE}/rfis/${String(projectId)}/${String(extractionId)}/response/${rfiIndex}/attachment`, {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to delete response attachment');
    }
    return res.json();
};

export const deleteRfiQuestion = async (
    projectId: string,
    extractionId: string,
    rfiIndex: number
) => {
    const res = await fetch(`${BASE}/rfis/${String(projectId)}/${String(extractionId)}/question/${rfiIndex}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to delete question');
    }
    return res.json();
};

export const updateRfiQuestion = async (
    projectId: string,
    extractionId: string,
    rfiIndex: number,
    payload: {
        rfiNumber?: string;
        description?: string;
        clientRfiNumber?: string;
        response?: string;
        remarks?: string;
        priority?: string;
        seqArea?: string;
        status?: string;
        receivedDate?: string;
    }
) => {
    const res = await fetch(`${BASE}/rfis/${String(projectId)}/${String(extractionId)}/question/${rfiIndex}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify(payload),
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to update question');
    }
    return res.json();
};

export const reorderRfiQuestions = async (
    projectId: string,
    extractionId: string,
    fromIndex: number,
    toIndex: number
) => {
    const res = await fetch(`${BASE}/rfis/${String(projectId)}/${String(extractionId)}/questions/reorder`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ fromIndex, toIndex }),
    });
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to reorder questions');
    }
    return res.json();
};
