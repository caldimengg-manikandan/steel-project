/**
 * ============================================================
 * Storage Gateway — Hybrid Client (Remote Agent + Local Disk)
 * ============================================================
 * When STORAGE_AGENT_URL is set (e.g. http://<windows-ip>:4500 or tunnel),
 * this module communicates over HTTP with the Storage Agent running on
 * the Windows Server to manage files on I:\storage\projects directly.
 *
 * If STORAGE_AGENT_URL is not set or set to 'local', it falls back to
 * local server disk storage (backend/uploads/storage) for development.
 * ============================================================
 */
const fs = require('fs');
const fsPromises = fs.promises;
const path = require('path');
const { Readable } = require('stream');

// ── Configuration ──────────────────────────────────────────
const AGENT_URL = (process.env.STORAGE_AGENT_URL || '').replace(/\/+$/, '');
const AGENT_API_KEY = process.env.STORAGE_AGENT_API_KEY || '';
const STORAGE_ENABLED = process.env.STORAGE_ENABLED !== 'false';

// Local uploads folder fallback
const STORAGE_DIR = path.join(__dirname, '../../uploads/storage');
if (!fs.existsSync(STORAGE_DIR)) {
    fs.mkdirSync(STORAGE_DIR, { recursive: true });
}

function isRemoteAgent() {
    return STORAGE_ENABLED && Boolean(AGENT_URL && AGENT_URL !== 'local');
}

function isEnabled() {
    return STORAGE_ENABLED;
}

function getTimeoutSignal(ms) {
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
        return AbortSignal.timeout(ms);
    }
    const controller = new AbortController();
    setTimeout(() => controller.abort(), ms);
    return controller.signal;
}

const MIME_MAP = {
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.xls': 'application/vnd.ms-excel',
    '.csv': 'text/csv',
    '.txt': 'text/plain',
};

function getMimeType(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    return MIME_MAP[ext] || 'application/octet-stream';
}

function getLocalPath(relativePath) {
    if (!relativePath) return STORAGE_DIR;
    const safePath = relativePath.replace(/\.\./g, '').replace(/^[\/\\]+/, '');
    const directPath = path.join(STORAGE_DIR, safePath);
    if (fs.existsSync(directPath)) return directPath;

    const alt1 = path.join(STORAGE_DIR, safePath.replace(/_/g, ' '));
    if (fs.existsSync(alt1)) return alt1;

    const alt2 = path.join(STORAGE_DIR, safePath.replace(/ /g, '_'));
    if (fs.existsSync(alt2)) return alt2;

    return directPath;
}

let agentOfflineUntil = 0;
const AGENT_OFFLINE_COOLDOWN_MS = 30000; // 30s cooldown when Windows Storage Agent is offline

async function agentFetch(endpoint, options = {}) {
    if (Date.now() < agentOfflineUntil) {
        throw new Error('Cannot reach Storage Agent (cached offline)');
    }

    const url = `${AGENT_URL}${endpoint}`;
    const isReadProbe = !options.method || options.method === 'GET';
    const timeoutMs = options.timeoutMs || (isReadProbe ? 3000 : 8000);
    const signal = options.signal || getTimeoutSignal(timeoutMs);
    const start = Date.now();

    console.log(`[StorageGateway] agentFetch START -> ${options.method || 'GET'} ${url} (timeout: ${timeoutMs}ms)`);

    const headers = {
        'X-API-Key': AGENT_API_KEY,
        ...(options.headers || {}),
    };

    try {
        const response = await fetch(url, {
            ...options,
            headers,
            signal,
        });

        if (response.status >= 500) {
            agentOfflineUntil = Date.now() + AGENT_OFFLINE_COOLDOWN_MS;
        } else {
            agentOfflineUntil = 0;
        }

        const duration = Date.now() - start;
        console.log(`[StorageGateway] agentFetch SUCCESS -> ${options.method || 'GET'} ${url} HTTP ${response.status} (${duration}ms)`);
        return response;
    } catch (err) {
        if (isAgentUnavailableError(err)) {
            agentOfflineUntil = Date.now() + AGENT_OFFLINE_COOLDOWN_MS;
        }
        const duration = Date.now() - start;
        console.error(`[StorageGateway] agentFetch ERROR -> ${options.method || 'GET'} ${url} after ${duration}ms:`, err.message);
        throw err;
    }
}

async function validateRoot() {
    if (!STORAGE_ENABLED) {
        return { ok: true, skipped: true };
    }

    if (isRemoteAgent()) {
        try {
            const response = await fetch(`${AGENT_URL}/health`, {
                method: 'GET',
                signal: getTimeoutSignal(10000),
            });

            if (!response.ok) {
                return { ok: false, error: `Agent health check returned HTTP ${response.status}` };
            }

            const data = await response.json();
            return {
                ok: true,
                storageRoot: data.storageRoot,
                readOnly: data.readOnly,
            };
        } catch (err) {
            return {
                ok: false,
                error: `Cannot reach Storage Agent at ${AGENT_URL}: ${err.message}`,
            };
        }
    }

    return { ok: true, storageRoot: STORAGE_DIR, readOnly: false };
}

function isAgentUnavailableError(err, status) {
    if (typeof status === 'number' && status >= 500) return true;
    const msg = (err && err.message) ? err.message.toLowerCase() : '';
    return (
        msg.includes('fetch failed') ||
        msg.includes('timeout') ||
        msg.includes('aborted') ||
        msg.includes('econnrefused') ||
        msg.includes('enotfound') ||
        msg.includes('cannot reach storage agent') ||
        /http 5\d\d/.test(msg)
    );
}

async function listLocalDirectory(relativePath = '') {
    const dirPath = getLocalPath(relativePath);
    try {
        const dirents = await fsPromises.readdir(dirPath, { withFileTypes: true });
        const entries = [];
        for (const dirent of dirents) {
            const fullPath = path.join(dirPath, dirent.name);
            try {
                const stat = await fsPromises.stat(fullPath);
                entries.push({
                    name: dirent.name,
                    type: dirent.isDirectory() ? 'directory' : 'file',
                    size: dirent.isFile() ? stat.size : null,
                    modified: stat.mtime.toISOString(),
                });
            } catch {
                // Ignore stat errors for individual files
            }
        }
        return entries;
    } catch (err) {
        if (err.code === 'ENOENT') return [];
        throw err;
    }
}

async function listDirectory(relativePath = '') {
    if (isRemoteAgent()) {
        try {
            const response = await agentFetch(`/browse?path=${encodeURIComponent(relativePath)}`);
            if (!response.ok) {
                const err = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
                const error = new Error(err.error || `Failed to browse: HTTP ${response.status}`);
                if (isAgentUnavailableError(error, response.status)) {
                    console.warn(`[StorageGateway] Remote browse unavailable (${error.message}), falling back to local disk for "${relativePath}"`);
                    return listLocalDirectory(relativePath);
                }
                throw error;
            }
            const data = await response.json();
            const remoteEntries = data.entries || [];
            const localEntries = await listLocalDirectory(relativePath);
            if (localEntries.length === 0) return remoteEntries;

            const merged = new Map();
            for (const entry of remoteEntries) {
                merged.set(entry.name, entry);
            }
            for (const entry of localEntries) {
                if (!merged.has(entry.name)) {
                    merged.set(entry.name, entry);
                }
            }
            return Array.from(merged.values());
        } catch (err) {
            if (isAgentUnavailableError(err)) {
                console.warn(`[StorageGateway] Remote browse error (${err.message}), falling back to local disk for "${relativePath}"`);
                return listLocalDirectory(relativePath);
            }
            throw err;
        }
    }

    return listLocalDirectory(relativePath);
}

async function fileExists(relativePath) {
    if (isRemoteAgent()) {
        try {
            const response = await agentFetch(`/info?path=${encodeURIComponent(relativePath)}`);
            if (response.ok) return true;
        } catch {
            // Fall through to local disk check
        }
    }
    try {
        await fsPromises.stat(getLocalPath(relativePath));
        return true;
    } catch {
        return false;
    }
}

async function getLocalFileInfo(relativePath) {
    const filePath = getLocalPath(relativePath);
    try {
        const stat = await fsPromises.stat(filePath);
        return {
            name: path.basename(filePath),
            size: stat.size,
            mimeType: getMimeType(filePath),
            modified: stat.mtime.toISOString(),
            created: stat.birthtime.toISOString(),
        };
    } catch (err) {
        throw new Error(`Failed to get info: ${err.message}`);
    }
}

async function getFileInfo(relativePath) {
    if (isRemoteAgent()) {
        try {
            const response = await agentFetch(`/info?path=${encodeURIComponent(relativePath)}`);
            if (response.ok) {
                return response.json();
            }
            const err = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
            const error = new Error(err.error || `Failed to get info: HTTP ${response.status}`);
            try {
                return await getLocalFileInfo(relativePath);
            } catch {
                throw error;
            }
        } catch (err) {
            try {
                return await getLocalFileInfo(relativePath);
            } catch {
                throw err;
            }
        }
    }

    return getLocalFileInfo(relativePath);
}

async function getLocalFileStream(relativePath) {
    const filePath = getLocalPath(relativePath);
    try {
        const stat = await fsPromises.stat(filePath);
        const stream = fs.createReadStream(filePath);
        const resolvedType = getMimeType(filePath);
        return {
            stream,
            contentType: resolvedType,
            contentLength: stat.size,
            contentDisposition: `inline; filename="${path.basename(filePath)}"`,
        };
    } catch (err) {
        throw new Error(`Failed to download: ${err.message}`);
    }
}

async function getFileStream(relativePath) {
    if (isRemoteAgent()) {
        try {
            const response = await agentFetch(
                `/download?path=${encodeURIComponent(relativePath)}&disposition=inline`,
                { timeoutMs: 15000 }
            );

            if (response.ok) {
                const fileName = path.basename(relativePath);
                const resolvedType = response.headers.get('content-type') || getMimeType(relativePath);

                return {
                    stream: Readable.fromWeb(response.body),
                    contentType: resolvedType,
                    contentLength: response.headers.get('content-length'),
                    contentDisposition: response.headers.get('content-disposition') || `inline; filename="${fileName}"`,
                };
            }

            const err = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
            const error = new Error(err.error || `Failed to download: HTTP ${response.status}`);
            try {
                return await getLocalFileStream(relativePath);
            } catch {
                throw error;
            }
        } catch (err) {
            try {
                return await getLocalFileStream(relativePath);
            } catch {
                throw err;
            }
        }
    }

    return getLocalFileStream(relativePath);
}

async function _searchRecursive(dir, queryLower, results) {
    const dirents = await fsPromises.readdir(dir, { withFileTypes: true });
    for (const dirent of dirents) {
        const fullPath = path.join(dir, dirent.name);
        if (dirent.name.toLowerCase().includes(queryLower)) {
            const stat = await fsPromises.stat(fullPath);
            const relPath = path.relative(STORAGE_DIR, fullPath).replace(/\\/g, '/');
            results.push({
                name: dirent.name,
                path: relPath,
                type: dirent.isDirectory() ? 'directory' : 'file',
                size: dirent.isFile() ? stat.size : null,
                modified: stat.mtime.toISOString(),
            });
        }
        if (dirent.isDirectory()) {
            await _searchRecursive(fullPath, queryLower, results);
        }
    }
}

async function searchLocalFiles(query, searchRoot = '') {
    const results = [];
    const rootPath = getLocalPath(searchRoot);
    if (!fs.existsSync(rootPath)) return { results, count: 0 };

    await _searchRecursive(rootPath, query.toLowerCase(), results);
    return { results, count: results.length };
}

async function searchFiles(query, searchRoot = '') {
    if (isRemoteAgent()) {
        try {
            const params = new URLSearchParams({ q: query });
            if (searchRoot) params.set('path', searchRoot);

            const response = await agentFetch(`/search?${params.toString()}`);
            if (!response.ok) {
                const err = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
                const error = new Error(err.error || `Search failed: HTTP ${response.status}`);
                if (isAgentUnavailableError(error, response.status)) {
                    console.warn(`[StorageGateway] Remote search unavailable (${error.message}), falling back to local disk`);
                    return searchLocalFiles(query, searchRoot);
                }
                throw error;
            }
            return response.json();
        } catch (err) {
            if (isAgentUnavailableError(err)) {
                console.warn(`[StorageGateway] Remote search error (${err.message}), falling back to local disk`);
                return searchLocalFiles(query, searchRoot);
            }
            throw err;
        }
    }

    return searchLocalFiles(query, searchRoot);
}

function isLogFile(filename) {
    if (!filename) return false;
    const lower = filename.toLowerCase();
    return lower.includes('transmittal') || lower.includes('drawing_log') || lower.includes('drawing log') || lower.includes('master_log') || lower.includes('master log');
}

function sanitizeUploadTargetDir(targetDir, filename) {
    if (!targetDir) return targetDir;
    const cleanDir = targetDir.replace(/\\/g, '/');
    const isLogsDir = /\/Logs($|\/)/i.test(cleanDir) || /^Logs($|\/)/i.test(cleanDir);

    if (isLogsDir && !isLogFile(filename)) {
        let redirected = cleanDir
            .replace(/\/Logs($|\/)/gi, '/')
            .replace(/^Logs($|\/)/gi, '')
            .replace(/\/+/g, '/')
            .replace(/\/$/, '');
        return redirected;
    }
    return targetDir;
}

async function uploadFile(targetDir, filename, buffer) {
    const finalTargetDir = sanitizeUploadTargetDir(targetDir, filename);

    // 1. ALWAYS save a copy to Local Disk (VPS) so files are NEVER wiped out
    let localSaved = false;
    try {
        const dirPath = getLocalPath(finalTargetDir);
        await fsPromises.mkdir(dirPath, { recursive: true });
        const filePath = path.join(dirPath, filename);
        await fsPromises.writeFile(filePath, buffer);
        localSaved = true;
        console.log(`[StorageGateway] Saved "${filename}" to local server disk at "${filePath}"`);
    } catch (localErr) {
        console.warn(`[StorageGateway] Local write warning: ${localErr.message}`);
    }

    // 2. ALSO save to Remote Windows Storage Agent (I:\storage\projects)
    if (isRemoteAgent()) {
        try {
            const formData = new FormData();
            formData.append('targetPath', finalTargetDir);
            formData.append('files', new Blob([buffer]), filename);

            const response = await agentFetch('/upload', {
                method: 'POST',
                body: formData,
                timeoutMs: 60000,
                signal: getTimeoutSignal(60000), // 60s timeout for large uploads
            });

            if (!response.ok) {
                const err = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
                const error = new Error(err.error || `Upload to Storage Agent failed: HTTP ${response.status}`);
                if (localSaved && isAgentUnavailableError(error, response.status)) {
                    console.warn(`[StorageGateway] Remote upload unavailable (${error.message}), preserved "${filename}" on local server disk`);
                    return { message: 'File saved to local server disk (remote agent unavailable).', localFallback: true };
                }
                throw error;
            }

            console.log(`[StorageGateway] Successfully synced "${filename}" to Windows Storage Agent at "${finalTargetDir}"`);
            return response.json();
        } catch (err) {
            if (localSaved && isAgentUnavailableError(err)) {
                console.warn(`[StorageGateway] Remote upload error (${err.message}), preserved "${filename}" on local server disk`);
                return { message: 'File saved to local server disk (remote agent unavailable).', localFallback: true };
            }
            throw err;
        }
    }

    return { message: 'File saved successfully to local server disk.' };
}

async function getRemoteItemsRecursively(dirPath) {
    const files = [];
    const dirs = [];
    const queue = [dirPath];

    while (queue.length > 0) {
        const current = queue.shift();
        try {
            const res = await agentFetch(`/browse?path=${encodeURIComponent(current)}`);
            if (!res.ok) continue;
            const data = await res.json();
            const entries = data.entries || [];
            for (const entry of entries) {
                const entryPath = current ? `${current}/${entry.name}` : entry.name;
                if (entry.type === 'directory') {
                    dirs.push(entryPath);
                    queue.push(entryPath);
                } else {
                    files.push(entryPath);
                }
            }
        } catch (err) {
            console.warn(`[StorageGateway] Error browsing "${current}" during recursive delete:`, err.message);
        }
    }
    return { files, dirs };
}

async function deleteFile(relativePath) {
    if (!relativePath) return false;

    const cleanPath = relativePath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
    if (!cleanPath) return false;

    // Both the original path and its space/underscore alternative
    const pathsToDelete = [cleanPath];
    const altPath = cleanPath.includes('_') ? cleanPath.replace(/_/g, ' ') : cleanPath.replace(/ /g, '_');
    if (altPath !== cleanPath) {
        pathsToDelete.push(altPath);
    }

    let remoteSuccess = false;
    let localSuccess = false;
    let lastError = null;

    for (const p of pathsToDelete) {
        // 1. Delete from Remote Windows Storage Agent if active
        if (isRemoteAgent()) {
            try {
                const response = await agentFetch(
                    `/delete?path=${encodeURIComponent(p)}`,
                    { method: 'DELETE', timeoutMs: 30000 }
                );

                if (response.ok || response.status === 404) {
                    remoteSuccess = true;
                } else {
                    const errJson = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
                    const errMsg = errJson.error || '';

                    // If direct delete failed (directory, locked file, or older agent), recursively delete contents
                    console.log(`[StorageGateway] Direct delete failed on remote agent for "${p}" (${errMsg}). Attempting recursive delete...`);
                    const { files, dirs } = await getRemoteItemsRecursively(p);
                    if (files.length > 0 || dirs.length > 0) {
                        console.log(`[StorageGateway] Found ${files.length} file(s) and ${dirs.length} directory/ies to delete.`);

                        for (const f of files) {
                            try {
                                await agentFetch(`/delete?path=${encodeURIComponent(f)}`, { method: 'DELETE', timeoutMs: 15000 });
                            } catch (nestedErr) {
                                console.warn(`[StorageGateway] Failed to delete nested file "${f}":`, nestedErr.message);
                            }
                        }

                        // Delete subdirectories deepest first
                        for (const d of dirs.reverse()) {
                            try {
                                await agentFetch(`/delete?path=${encodeURIComponent(d)}`, { method: 'DELETE', timeoutMs: 15000 });
                            } catch (dErr) {
                                console.warn(`[StorageGateway] Failed to delete nested dir "${d}":`, dErr.message);
                            }
                        }

                        // Delete the directory itself
                        try {
                            const finalRes = await agentFetch(`/delete?path=${encodeURIComponent(p)}`, { method: 'DELETE', timeoutMs: 15000 });
                            if (finalRes.ok || finalRes.status === 404) {
                                remoteSuccess = true;
                            }
                        } catch (_) {}

                        remoteSuccess = true;
                    } else if (errMsg.includes('Directory deletion is not allowed') || errMsg.includes('not a file')) {
                        // Empty directory on older storage agent: contents already cleaned up, treat as deleted
                        remoteSuccess = true;
                    } else {
                        lastError = new Error(errMsg || `Delete failed on remote agent: HTTP ${response.status}`);
                    }
                }
            } catch (err) {
                console.warn(`[StorageGateway] Remote agent delete error for "${p}":`, err.message);
                lastError = err;
            }
        }

        // 2. ALWAYS delete from Local Server Disk (VPS / hosted application server)
        const targetPath = getLocalPath(p);
        const localCandidates = [
            targetPath,
            path.join(STORAGE_DIR, p),
            path.join(STORAGE_DIR, p.replace(/_/g, ' ')),
            path.join(STORAGE_DIR, p.replace(/ /g, '_'))
        ];

        for (const locPath of localCandidates) {
            try {
                if (fs.existsSync(locPath)) {
                    try {
                        await fsPromises.rm(locPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
                    } catch (rmErr) {
                        if (process.platform === 'win32') {
                            const { execSync } = require('child_process');
                            const isDir = fs.existsSync(locPath) && fs.statSync(locPath).isDirectory();
                            if (isDir) {
                                execSync(`rmdir /s /q "${locPath}"`, { stdio: 'ignore' });
                            } else {
                                execSync(`del /f /q "${locPath}"`, { stdio: 'ignore' });
                            }
                        } else {
                            throw rmErr;
                        }
                    }
                    console.log(`[StorageGateway] Successfully removed from local server disk: "${locPath}"`);
                }
                localSuccess = true;
            } catch (err) {
                console.warn(`[StorageGateway] Local server disk delete error for "${locPath}":`, err.message);
                if (!lastError) lastError = err;
            }
        }
    }

    // If remote storage is active and remote delete failed (and not an older agent directory warning or offline fallback), throw error
    if (isRemoteAgent() && !remoteSuccess && lastError) {
        const msg = lastError.message || '';
        if (
            !msg.includes('Directory deletion is not allowed') &&
            !msg.includes('not a file') &&
            !(localSuccess && isAgentUnavailableError(lastError))
        ) {
            throw lastError;
        }
    }

    // If local only and local delete failed, throw error
    if (!isRemoteAgent() && !localSuccess && lastError) {
        throw lastError;
    }

    return true;
}

module.exports = {
    AGENT_URL: isRemoteAgent() ? AGENT_URL : 'local',
    isEnabled,
    isRemoteAgent,
    validateRoot,
    listDirectory,
    fileExists,
    getFileInfo,
    getFileStream,
    searchFiles,
    uploadFile,
    deleteFile,
};
