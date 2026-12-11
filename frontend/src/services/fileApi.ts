

const BASE = import.meta.env.VITE_API_URL || '/steel/api';



function getAuthHeaders(extra: Record<string, string> = {}): Record<string, string> {
    const token = localStorage.getItem('token') || (sessionStorage.getItem('sdms_user') ? JSON.parse(sessionStorage.getItem('sdms_user')!).token : '');
    return {
        ...extra,
        ...(token ? { 'Authorization': `Bearer ${token}` } : {})
    };
}

async function handleResponse(res: Response) {
    const text = await res.text();
    let data;
    try {
        data = text ? JSON.parse(text) : {};
    } catch (e) {
        if (!res.ok) throw new Error(`API Error ${res.status}: ${text || res.statusText}`);
        throw new Error('Malformed JSON response from server');
    }

    if (!res.ok) {
        throw new Error(data.error || data.message || `API Request failed (${res.status})`);
    }
    return data;
}

export interface FileEntry {
    name: string;
    type: 'directory' | 'file';
    size: number | null;
    modified: string;
}

/**
 * List files and directories at a specific path
 */
export async function browseFiles(path: string = ''): Promise<{ path: string; entries: FileEntry[]; count: number }> {
    const params = new URLSearchParams();
    if (path) params.append('path', path);

    const token = localStorage.getItem('token');
    if (token) params.append('token', token);

    const res = await fetch(`${BASE}/files/browse?${params.toString()}`, {
        credentials: 'include',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    });
    return handleResponse(res);
}

/**
 * Get info for a specific file
 */
export async function getFileInfo(path: string): Promise<FileEntry> {
    const params = new URLSearchParams();
    params.append('path', path);

    const token = localStorage.getItem('token');
    if (token) params.append('token', token);

    const res = await fetch(`${BASE}/files/info?${params.toString()}`, {
        credentials: 'include',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    });
    return handleResponse(res);
}

/**
 * Search files by name
 */
export async function searchFiles(query: string, path: string = ''): Promise<{ results: FileEntry[]; count: number; truncated: boolean }> {
    const params = new URLSearchParams();
    params.append('q', query);
    if (path) params.append('path', path);

    const token = localStorage.getItem('token');
    if (token) params.append('token', token);

    const res = await fetch(`${BASE}/files/search?${params.toString()}`, {
        credentials: 'include',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    });
    return handleResponse(res);
}

/**
 * Upload multiple files to a target path
 */
export async function uploadFiles(files: File[], targetPath: string = ''): Promise<{ message: string; results: any[] }> {
    const formData = new FormData();
    if (targetPath) {
        formData.append('targetPath', targetPath);
    }
    files.forEach(f => formData.append('files', f));

    const res = await fetch(`${BASE}/files/upload`, {
        method: 'POST',
        credentials: 'include',
        headers: getAuthHeaders(),
        body: formData,
    });
    return handleResponse(res);
}

/**
 * Delete a file or directory
 */
export async function deleteFile(path: string): Promise<{ message: string; path: string }> {
    const params = new URLSearchParams();
    params.append('path', path);

    const token = localStorage.getItem('token');
    if (token) params.append('token', token);

    const res = await fetch(`${BASE}/files/remove?${params.toString()}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
    });
    return handleResponse(res);
}

/**
 * Helper to download a file in the browser
 */
export async function downloadFile(path: string): Promise<void> {
    const params = new URLSearchParams();
    params.append('path', path);

    const token = localStorage.getItem('token');
    if (token) params.append('token', token);

    const res = await fetch(`${BASE}/files/download?${params.toString()}`, {
        credentials: 'include',
        headers: getAuthHeaders(),
    });


    if (!res.ok) {
        const err = await res.json().catch(() => ({ error: res.statusText }));
        throw new Error(err.error || 'Failed to download file');
    }

    // Extract filename from disposition or path
    const disposition = res.headers.get('content-disposition') || '';
    const match = disposition.match(/filename="?([^"]+)"?/);
    const filename = match ? match[1] : path.split('/').pop() || 'download';

    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objectUrl);
}

/**
 * Upload an entire folder to a project, preserving directory structure.
 * The backend will:
 *  1. Store all files on the Windows server mirroring the folder structure.
 *  2. Auto-detect PDFs under Drawings/Detail sheets & Drawings/E-Sheets.
 *  3. Queue those PDFs for AI extraction linked to the transmittalNumber.
 */
export async function uploadFolder(
    projectId: string,
    files: File[],
    transmittalNumber: number | null | undefined,
    sequences: string[] | undefined,
    targetPath: string | undefined,
    onProgress?: (progress: { loaded: number; total: number; percentage: number; speed: number }) => void,
    uploadPurpose?: 'Fabrication' | 'Approval'
): Promise<{
    message: string;
    storedCount: number;
    drawingsQueued: number;
    extractionIds: string[];
    transmittalNumber: number | null;
    failedCount: number;
    results?: Array<{ name: string; path: string; status: 'stored' | 'failed'; error?: string }>;
    drawings?: Array<{ name: string; folder: string; id: string }>;
}> {
    return new Promise((resolve, reject) => {
        const stored = sessionStorage.getItem('sdms_user');
        const token = localStorage.getItem('token') || (stored ? JSON.parse(stored).token : '');

        const formData = new FormData();
        if (targetPath) {
            formData.append('targetPath', targetPath);
        }
        if (transmittalNumber != null) {
            formData.append('transmittalNumber', String(transmittalNumber));
        }
        if (uploadPurpose) {
            formData.append('uploadPurpose', uploadPurpose);
        }
        if (sequences && sequences.length > 0) {
            sequences.forEach(s => formData.append('sequences', s));
        }

        files.forEach(file => {
            const relativePath = (file as any).webkitRelativePath || file.name;
            formData.append('paths', relativePath);
        });

        files.forEach(file => {
            formData.append('files', file, file.name);
        });

        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${BASE}/admin/projects/${String(projectId)}/upload-folder`);
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
        xhr.timeout = 300000; // 5 minute timeout per file so large PDFs/binders don't time out, while dropped connections don't freeze forever

        let lastLoaded = 0;
        let lastTime = Date.now();

        xhr.upload.onprogress = (event) => {
            if (event.lengthComputable && onProgress) {
                const now = Date.now();
                const elapsedSeconds = (now - lastTime) / 1000;
                
                let speed = 0;
                if (elapsedSeconds > 0) {
                    const loadedDiff = event.loaded - lastLoaded;
                    speed = loadedDiff / elapsedSeconds; // bytes per second
                }

                // Update tracker values for next tick
                lastLoaded = event.loaded;
                lastTime = now;

                const percentage = Math.round((event.loaded / event.total) * 100);
                onProgress({
                    loaded: event.loaded,
                    total: event.total,
                    percentage,
                    speed,
                });
            }
        };

        xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
                try {
                    resolve(JSON.parse(xhr.responseText));
                } catch (e) {
                    reject(new Error('Malformed response from server'));
                }
            } else {
                try {
                    const err = JSON.parse(xhr.responseText);
                    reject(new Error(err.error || xhr.statusText));
                } catch {
                    reject(new Error(`API Request failed (${xhr.status})`));
                }
            }
        };

        xhr.onerror = () => {
            reject(new Error('Network error occurred'));
        };

        xhr.ontimeout = () => {
            reject(new Error('Upload timed out. Please retry.'));
        };

        xhr.onabort = () => {
            reject(new Error('Upload was aborted.'));
        };

        xhr.send(formData);
    });
}

