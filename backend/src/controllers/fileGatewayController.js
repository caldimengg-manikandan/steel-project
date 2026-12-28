/**
 * ============================================================
 * File Gateway Controller
 * ============================================================
 * API Gateway endpoints for browsing, downloading, uploading,
 * and deleting files on the remote Windows storage drive.
 *
 * All access goes through the storageGateway HTTP client which
 * calls the Storage Agent running on the Windows server.
 *
 * Security:
 *   - JWT authentication via middleware (verifyToken)
 *   - Project scope enforcement where applicable
 *   - Path traversal prevention on the agent side
 *   - API key authentication between cloud app and agent
 */
const storageGateway = require('../utils/storageGateway');

function getErrorStatus(err) {
    const msg = err.message || '';
    if (msg.includes('Access denied')) return 403;
    if (msg.includes('not found')) return 404;
    if (msg.includes('Cannot reach Storage Agent') || msg.includes('fetch failed') || msg.includes('timeout')) return 504;
    return 400;
}

const DrawingExtraction = require('../models/DrawingExtraction');
const RfiExtraction = require('../models/RfiExtraction');
const CdrfiExtraction = require('../models/CdrfiExtraction');
const Project = require('../models/Project');
const DeletedStoragePath = require('../models/DeletedStoragePath');
const mongoose = require('mongoose');
const path = require('path');
const fs = require('fs');
const { logActivity, getActorFromReq } = require('../utils/logger');

/**
 * Removes any DeletedStoragePath entries that match a newly uploaded path or its ancestor folders
 * so re-uploaded files and folders are never hidden in the Storage UI.
 */
async function clearDeletedPathMarkers(targetDir, fileName) {
    try {
        const cleanDir = (targetDir || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
        const fullPath = cleanDir ? `${cleanDir}/${fileName}` : fileName;
        const segments = fullPath.split('/').filter(Boolean);
        const candidates = [];
        for (let i = 1; i <= segments.length; i++) {
            candidates.push(segments.slice(0, i).join('/'));
        }
        if (candidates.length === 0) return;
        const regexes = candidates.map(
            p => new RegExp('^' + p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i')
        );
        await DeletedStoragePath.deleteMany({ path: { $in: regexes } });
    } catch (err) {
        console.warn('[FileGateway] Failed clearing DeletedStoragePath markers:', err.message);
    }
}

/**
 * GET /api/files/browse?path=<relativePath>
 * ──────────────────────────────────────────
 * List directory contents at the given path on the storage drive.
 */
exports.browse = async (req, res) => {
    try {
        const requestedPath = req.query.path || '';
        let entries = [];
        let agentBrowseFailed = false;
        try {
            entries = await storageGateway.listDirectory(requestedPath);
        } catch(err) {
            agentBrowseFailed = true;
            console.warn('[FileGateway] Storage Agent browse failed, falling back to DB:', err.message);
        }

        // Ensure Extraction records (Drawings, RFIs, CDRFIs) are always seamlessly merged into the folder view
        if (requestedPath) {
            const cleanReqPath = requestedPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
            const pathRegex = new RegExp('^' + cleanReqPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '/', 'i');
            
            const [drawingDocs, rfiDocs, cdrfiDocs] = await Promise.all([
                DrawingExtraction.find({ storageGatewayPath: { $regex: pathRegex } }).lean(),
                RfiExtraction.find({ storageGatewayPath: { $regex: pathRegex } }).lean(),
                CdrfiExtraction.find({ storageGatewayPath: { $regex: pathRegex } }).lean()
            ]);
            
            const dbEntriesMap = {};
            entries.forEach(e => { dbEntriesMap[e.name] = e; });

            if (agentBrowseFailed) {
                const mergeDocs = (docs) => {
                    docs.forEach(d => {
                        if (!d.storageGatewayPath) return;
                        const cleanStoragePath = d.storageGatewayPath.replace(/\\/g, '/');
                        if (!cleanStoragePath.toLowerCase().startsWith(cleanReqPath.toLowerCase() + '/')) return;
                        
                        const relPath = cleanStoragePath.slice(cleanReqPath.length + 1);
                        if (!relPath) return;
                        
                        const parts = relPath.split('/').filter(Boolean);
                        if (parts.length === 0) return;
                        const name = parts[0];
                        const isFile = parts.length === 1;

                        if (!dbEntriesMap[name]) {
                            dbEntriesMap[name] = {
                                name: name,
                                type: isFile ? 'file' : 'directory',
                                size: isFile ? (d.fileSize || 0) : null,
                                modified: (d.createdAt || new Date()).toISOString(),
                                uploadedBy: d.uploadedBy
                            };
                        }
                    });
                };
                
                mergeDocs(drawingDocs);
                mergeDocs(rfiDocs);
                mergeDocs(cdrfiDocs);
            }

            // Also merge files stored in GridFS (only when Storage Agent is unreachable)
            try {
                if (agentBrowseFailed && mongoose.connection.readyState === 1 && mongoose.connection.db) {
                    const gridfsDirRegex = new RegExp('^' + cleanReqPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(/|$)', 'i');
                    const gridfsFiles = await mongoose.connection.db
                        .collection('uploads.files')
                        .find({ 'metadata.path': { $regex: gridfsDirRegex } })
                        .project({ filename: 1, length: 1, uploadDate: 1, metadata: 1 })
                        .toArray();

                    gridfsFiles.forEach(gf => {
                        const metaPath = (gf.metadata?.path || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
                        const fileName = gf.metadata?.originalName || gf.filename;
                        if (!metaPath || !fileName) return;

                        if (metaPath.toLowerCase() === cleanReqPath.toLowerCase()) {
                            if (!dbEntriesMap[fileName]) {
                                dbEntriesMap[fileName] = {
                                    name: fileName,
                                    type: 'file',
                                    size: gf.length || 0,
                                    modified: (gf.uploadDate || new Date()).toISOString(),
                                    uploadedBy: gf.metadata?.uploadedBy
                                };
                            }
                        } else if (metaPath.toLowerCase().startsWith(cleanReqPath.toLowerCase() + '/')) {
                            const relSub = metaPath.slice(cleanReqPath.length + 1);
                            const firstFolder = relSub.split('/').filter(Boolean)[0];
                            if (firstFolder && !dbEntriesMap[firstFolder]) {
                                dbEntriesMap[firstFolder] = {
                                    name: firstFolder,
                                    type: 'directory',
                                    size: null,
                                    modified: (gf.uploadDate || new Date()).toISOString()
                                };
                            }
                        }
                    });
                }
            } catch (gfsBrowseErr) {
                console.warn('[FileGateway] GridFS browse merge error:', gfsBrowseErr.message);
            }

            // Project-scoped RFI folder & file fallback + legacy relative storageGatewayPath recovery (only when Storage Agent is unreachable):
            const pathSegments = cleanReqPath.split('/').filter(Boolean);
            if (agentBrowseFailed && pathSegments.length >= 2 && pathSegments[0].toLowerCase() === 'projects') {
                const projFolderName = pathSegments[1];
                const projPattern = '^' + projFolderName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[_ ]/g, '[_ ]') + '$';
                const matchingProjects = await Project.find({ name: { $regex: new RegExp(projPattern, 'i') } }).select('_id name').lean();
                const projectIds = matchingProjects.map(p => p._id);

                if (projectIds.length > 0) {
                    const isProjectRoot = pathSegments.length === 2;
                    const isRfiFolder = pathSegments.length === 3 && pathSegments[2].toLowerCase() === 'rfis';

                    // Also include any project DrawingExtraction whose storageGatewayPath was saved without the "Projects/<name>/" prefix
                    const projDrawings = await DrawingExtraction.find({
                        projectId: { $in: projectIds },
                        storageGatewayPath: { $exists: true, $ne: '' }
                    }).select('storageGatewayPath originalFileName fileSize createdAt uploadedBy').lean();

                    const projectBasePrefix = `Projects/${projFolderName}`;
                    const subPathInsideProject = pathSegments.slice(2).join('/');

                    projDrawings.forEach(d => {
                        const rawP = (d.storageGatewayPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
                        if (!rawP || /^projects\//i.test(rawP)) return;
                        const normalizedP = `${projectBasePrefix}/${rawP}`;
                        if (!normalizedP.toLowerCase().startsWith(cleanReqPath.toLowerCase() + '/')) return;
                        const rel = normalizedP.slice(cleanReqPath.length + 1);
                        const parts = rel.split('/').filter(Boolean);
                        if (parts.length === 0) return;
                        const name = parts[0];
                        const isFile = parts.length === 1;
                        if (!dbEntriesMap[name]) {
                            dbEntriesMap[name] = {
                                name,
                                type: isFile ? 'file' : 'directory',
                                size: isFile ? (d.fileSize || 0) : null,
                                modified: (d.createdAt || new Date()).toISOString(),
                                uploadedBy: d.uploadedBy
                            };
                        }
                    });

                    if (isProjectRoot) {
                        const hasRfis = await RfiExtraction.exists({ projectId: { $in: projectIds } });
                        if (hasRfis && !dbEntriesMap['RFIs']) {
                            dbEntriesMap['RFIs'] = {
                                name: 'RFIs',
                                type: 'directory',
                                size: null,
                                modified: new Date().toISOString()
                            };
                        }
                    } else if (isRfiFolder) {
                        const projRfis = await RfiExtraction.find({ projectId: { $in: projectIds } }).lean();
                        projRfis.forEach(r => {
                            const fileName = r.originalFileName || `RFI_${r._id}.pdf`;
                            if (!dbEntriesMap[fileName]) {
                                dbEntriesMap[fileName] = {
                                    name: fileName,
                                    type: 'file',
                                    size: r.fileSize || 0,
                                    modified: (r.createdAt || new Date()).toISOString(),
                                    uploadedBy: r.uploadedBy
                                };
                            }
                        });
                    }
                }
            }
            
            entries = Object.values(dbEntriesMap);
        }

        // Fetch uploadedBy usernames from DB for file items that don't have it yet
        const fileNames = entries.filter(e => e.type !== 'directory' && !e.uploadedBy).map(e => e.name);
        if (fileNames.length > 0) {
            const cleanReqForMeta = (requestedPath || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
            const [drawingDocs, rfiDocs, cdrfiDocs, gridfsMetaDocs] = await Promise.all([
                DrawingExtraction.find({ originalFileName: { $in: fileNames } }).select('originalFileName uploadedBy').lean(),
                RfiExtraction.find({ originalFileName: { $in: fileNames } }).select('originalFileName uploadedBy').lean(),
                CdrfiExtraction.find({ originalFileName: { $in: fileNames } }).select('originalFileName uploadedBy').lean(),
                (mongoose.connection.readyState === 1 && mongoose.connection.db && cleanReqForMeta)
                    ? mongoose.connection.db.collection('uploads.files')
                        .find({
                            'metadata.path': new RegExp('^' + cleanReqForMeta.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i'),
                            $or: [
                                { 'metadata.originalName': { $in: fileNames } },
                                { filename: { $in: fileNames } }
                            ]
                        })
                        .project({ filename: 1, 'metadata.originalName': 1, 'metadata.uploadedBy': 1 })
                        .toArray()
                    : Promise.resolve([]),
            ]);

            const userMap = {};
            gridfsMetaDocs.forEach(gf => {
                const key = gf.metadata?.originalName || gf.filename;
                if (key && gf.metadata?.uploadedBy) userMap[key] = gf.metadata.uploadedBy;
            });
            drawingDocs.forEach(d => { if (d.uploadedBy) userMap[d.originalFileName] = d.uploadedBy; });
            rfiDocs.forEach(r => { if (r.uploadedBy) userMap[r.originalFileName] = r.uploadedBy; });
            cdrfiDocs.forEach(c => { if (c.uploadedBy) userMap[c.originalFileName] = c.uploadedBy; });

            entries.forEach(e => {
                if (e.type !== 'directory' && !e.uploadedBy && userMap[e.name]) {
                    e.uploadedBy = userMap[e.name];
                }
            });
        }

        // Filter out leftover test folders from testing sessions
        entries = entries.filter(e => 
            !e.name.startsWith('test_delete') && 
            !e.name.startsWith('test_folder') && 
            !e.name.startsWith('test_nested')
        );

        // Filter out paths that have been deleted so they never reappear in the UI
        try {
            const DeletedStoragePath = require('../models/DeletedStoragePath');
            const deletedDocs = await DeletedStoragePath.find({}).select('path').lean();
            if (deletedDocs && deletedDocs.length > 0) {
                const deletedSet = new Set(
                    deletedDocs.map(d => d.path.toLowerCase().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, ''))
                );
                const reqNorm = (requestedPath || '').toLowerCase().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');

                entries = entries.filter(e => {
                    const itemNorm = reqNorm ? `${reqNorm}/${e.name.toLowerCase()}` : e.name.toLowerCase();
                    if (deletedSet.has(itemNorm)) return false;
                    for (const del of deletedSet) {
                        if (itemNorm.startsWith(del + '/')) return false;
                    }
                    return true;
                });
            }
        } catch (filterErr) {
            console.warn('[FileGateway] Error filtering deleted paths in browse:', filterErr.message);
        }

        res.json({
            path: requestedPath || '/',
            entries,
            count: entries.length,
        });
    } catch (err) {
        console.error('[FileGateway] Browse error:', err.message);
        res.status(getErrorStatus(err)).json({ error: err.message });
    }
};

/**
 * GET /api/files/info?path=<relativePath>
 * ────────────────────────────────────────
 * Get metadata about a single file.
 */
exports.info = async (req, res) => {
    try {
        if (!req.query.path) {
            return res.status(400).json({ error: 'path query parameter is required.' });
        }

        try {
            const fileInfo = await storageGateway.getFileInfo(req.query.path);
            return res.json(fileInfo);
        } catch (sgErr) {
            const fileName = path.basename(req.query.path);
            const query = {
                $or: [
                    { storageGatewayPath: req.query.path },
                    { originalFileName: fileName }
                ]
            };
            const [rfiDoc, drawingDoc, cdrfiDoc] = await Promise.all([
                RfiExtraction.findOne(query).lean(),
                DrawingExtraction.findOne(query).lean(),
                CdrfiExtraction.findOne(query).lean()
            ]);
            const doc = rfiDoc || drawingDoc || cdrfiDoc;
            if (doc) {
                return res.json({
                    name: doc.originalFileName || fileName,
                    size: doc.fileSize || 0,
                    modified: doc.createdAt || new Date(),
                    type: 'file',
                    uploadedBy: doc.uploadedBy
                });
            }
            throw sgErr;
        }
    } catch (err) {
        console.error('[FileGateway] Info error:', err.message);
        res.status(getErrorStatus(err)).json({ error: err.message });
    }
};

/**
 * GET /api/files/download?path=<relativePath>
 * ─────────────────────────────────────────────
 * Proxy-stream a file from the storage agent to the client.
 */
exports.download = async (req, res) => {
    try {
        if (!req.query.path) {
            return res.status(400).json({ error: 'path query parameter is required.' });
        }

        try {
            const { stream, contentType, contentLength, contentDisposition } =
                await storageGateway.getFileStream(req.query.path);

            // Forward headers from the agent
            if (contentType) res.setHeader('Content-Type', contentType);
            if (contentLength) res.setHeader('Content-Length', contentLength);
            if (contentDisposition) res.setHeader('Content-Disposition', contentDisposition);

            stream.on('error', (err) => {
                console.error('[FileGateway] Stream error:', err.message);
                if (!res.headersSent) {
                    res.status(502).json({ error: 'Failed to stream file from storage.' });
                }
            });

            return stream.pipe(res);
        } catch (sgErr) {
            console.warn('[FileGateway] Storage Agent download failed, checking DB fallback:', sgErr.message);

            const fileName = path.basename(req.query.path);
            const query = {
                $or: [
                    { storageGatewayPath: req.query.path },
                    { originalFileName: fileName }
                ]
            };

            const [rfiDoc, drawingDoc, cdrfiDoc] = await Promise.all([
                RfiExtraction.findOne(query).lean(),
                DrawingExtraction.findOne(query).lean(),
                CdrfiExtraction.findOne(query).lean()
            ]);

            const doc = rfiDoc || drawingDoc || cdrfiDoc;
            if (doc) {
                // 1. GridFS fallback
                if (doc.gridFsFileId) {
                    try {
                        const { getBucket } = require('../utils/gridfs');
                        const bucket = getBucket();
                        const mongoose = require('mongoose');
                        if (bucket) {
                            res.setHeader('Content-Type', 'application/pdf');
                            res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(doc.originalFileName || fileName)}"`);
                            const downloadStream = bucket.openDownloadStream(new mongoose.Types.ObjectId(doc.gridFsFileId));
                            return downloadStream.pipe(res);
                        }
                    } catch (gfsErr) {
                        console.warn('[FileGateway] GridFS stream fallback failed:', gfsErr.message);
                    }
                }

                // 2. Local disk fallback
                if (doc.fileUrl) {
                    const baseUploadName = path.basename(doc.fileUrl.replace(/\\/g, '/'));
                    const candidates = [
                        path.join(__dirname, '../../uploads/steel-dms-uploads', baseUploadName),
                        path.join(__dirname, '../../uploads', baseUploadName),
                        path.isAbsolute(doc.fileUrl) ? doc.fileUrl : path.join(__dirname, '../../', doc.fileUrl)
                    ];

                    for (const candidate of candidates) {
                        if (fs.existsSync(candidate)) {
                            res.setHeader('Content-Type', 'application/pdf');
                            res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(doc.originalFileName || fileName)}"`);
                            return fs.createReadStream(candidate).pipe(res);
                        }
                    }
                }
            }

            // 3. Direct GridFS fallback by metadata.path + filename (covers non-drawing files like binders, gather sheets, Excel, etc.)
            try {
                if (mongoose.connection.readyState === 1 && mongoose.connection.db) {
                    const cleanDirPath = path.posix.dirname(req.query.path.replace(/\\/g, '/')).replace(/^\/+/, '').replace(/\/+$/, '');
                    const gfsDoc = await mongoose.connection.db.collection('uploads.files').findOne({
                        $and: [
                            { $or: [{ filename: fileName }, { 'metadata.originalName': fileName }] },
                            ...(cleanDirPath && cleanDirPath !== '.' ? [{ 'metadata.path': new RegExp('^' + cleanDirPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i') }] : [])
                        ]
                    });
                    if (gfsDoc) {
                        const { getBucket } = require('../utils/gridfs');
                        const bucket = getBucket();
                        if (bucket) {
                            if (gfsDoc.contentType) res.setHeader('Content-Type', gfsDoc.contentType);
                            res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(gfsDoc.metadata?.originalName || fileName)}"`);
                            return bucket.openDownloadStream(gfsDoc._id).pipe(res);
                        }
                    }
                }
            } catch (directGfsErr) {
                console.warn('[FileGateway] Direct GridFS fallback failed:', directGfsErr.message);
            }

            throw sgErr;
        }
    } catch (err) {
        console.error('[FileGateway] Download error:', err.message);
        res.status(getErrorStatus(err)).json({ error: err.message });
    }
};

/**
 * POST /api/files/upload
 * ───────────────────────
 * Upload file(s) to the storage drive via the agent.
 *
 * Body (multipart/form-data):
 *   - files: the file(s) to upload
 *   - targetPath: relative directory path to save into
 */
// Helper function to check if a file is a Transmittal or Drawing Log file
function isLogFile(filename) {
    if (!filename) return false;
    const lower = filename.toLowerCase();
    return lower.includes('transmittal') || lower.includes('drawing_log') || lower.includes('drawing log') || lower.includes('master_log') || lower.includes('master log');
}

// Helper function to sanitize targetDir so non-log files are never placed inside /Logs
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

exports.upload = async (req, res) => {
    try {
        const targetDir = req.body.targetPath || '';

        if (!req.files || req.files.length === 0) {
            return res.status(400).json({ error: 'No files uploaded.' });
        }

        const results = [];

        for (const file of req.files) {
            try {
                const finalTargetDir = sanitizeUploadTargetDir(targetDir, file.originalname);
                const result = await storageGateway.uploadFile(
                    finalTargetDir,
                    file.originalname,
                    file.buffer
                );
                await clearDeletedPathMarkers(finalTargetDir, file.originalname);
                results.push({
                    name: file.originalname,
                    size: file.size,
                    status: 'saved',
                });
            } catch (fileErr) {
                console.error(`[FileGateway] Upload error for ${file.originalname}:`, fileErr.message);
                results.push({
                    name: file.originalname,
                    status: 'failed',
                    error: fileErr.message,
                });
            }
        }

        const successCount = results.filter(r => r.status === 'saved').length;
        const failCount = results.filter(r => r.status === 'failed').length;

        if (successCount > 0) {
            await logActivity(getActorFromReq(req), 'Project Storage', `Uploaded ${successCount} file(s) to "${req.query.path || req.body?.path || 'root'}"`);
        }

        res.status(failCount === results.length ? getErrorStatus(new Error(results[0]?.error || 'Upload failed')) : 201).json({
            message: `${successCount} file(s) saved, ${failCount} failed.`,
            results,
        });
    } catch (err) {
        console.error('[FileGateway] Upload error:', err.message);
        res.status(getErrorStatus(err)).json({ error: err.message });
    }
};

/**
 * DELETE /api/files/remove?path=<relativePath>
 * ──────────────────────────────────────────────
 * Delete a file or folder from the storage drive. Admin-only.
 * Also cleans up any matching DrawingExtraction records in the DB.
 */
exports.remove = async (req, res) => {
    try {
        if (!req.query.path) {
            return res.status(400).json({ error: 'path query parameter is required.' });
        }

        const deletedPath = req.query.path;

        // Delete from remote storage server (try/catch to avoid blocking DB cleanup on storage errors)
        let storageError = null;
        try {
            await storageGateway.deleteFile(deletedPath);
        } catch (sErr) {
            console.warn(`[FileGateway] Storage server delete warning for "${deletedPath}":`, sErr.message);
            storageError = sErr;
        }

        // Clean up matching DrawingExtraction records from the database
        // This covers single-file deletes, subfolder deletes, and root project folder deletes
        try {
            const DrawingExtraction = require('../models/DrawingExtraction');
            const DrawingLog = require('../models/DrawingLog');
            const Transmittal = require('../models/Transmittal');
            const RfiExtraction = require('../models/RfiExtraction');
            const CdrfiExtraction = require('../models/CdrfiExtraction');
            const Project = require('../models/Project');

            const cleanPath = deletedPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
            const altPath = cleanPath.includes('_') ? cleanPath.replace(/_/g, ' ') : cleanPath.replace(/ /g, '_');
            const pathParts = cleanPath.split('/').filter(Boolean);

            const searchConditions = [
                { storageGatewayPath: cleanPath },
                { storageGatewayPath: { $regex: `^${cleanPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(/|$)`, $options: 'i' } }
            ];
            if (altPath !== cleanPath) {
                searchConditions.push(
                    { storageGatewayPath: altPath },
                    { storageGatewayPath: { $regex: `^${altPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(/|$)`, $options: 'i' } }
                );
            }

            // If deleting a specific file (e.g. filename.pdf)
            const fileName = pathParts[pathParts.length - 1];
            if (fileName && fileName.includes('.')) {
                searchConditions.push({ originalFileName: new RegExp(`^${fileName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') });
            }

            let proj = null;
            let folderPathInProject = cleanPath;
            let isProjectRoot = false;

            // If deleting under or the entire project folder: Projects/<ProjectName>
            if (pathParts.length >= 2 && pathParts[0].toLowerCase() === 'projects') {
                const projName = pathParts[1].replace(/_/g, ' ');
                proj = await Project.findOne({
                    $or: [
                        { name: new RegExp(`^${projName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
                        { name: new RegExp(`^${pathParts[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }
                    ]
                }).lean();

                isProjectRoot = pathParts.length === 2;
                folderPathInProject = isProjectRoot ? `Project Root Folder (${cleanPath})` : pathParts.slice(2).join('/');

                if (proj && isProjectRoot) {
                    searchConditions.push({ projectId: proj._id });
                }
            } else if (pathParts.length >= 1) {
                const projName = pathParts[0].replace(/_/g, ' ');
                proj = await Project.findOne({
                    $or: [
                        { name: new RegExp(`^${projName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
                        { name: new RegExp(`^${pathParts[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }
                    ]
                }).lean();
                if (proj) {
                    isProjectRoot = pathParts.length === 1;
                    folderPathInProject = isProjectRoot ? `Project Root Folder (${cleanPath})` : pathParts.slice(1).join('/');
                    if (isProjectRoot) {
                        searchConditions.push({ projectId: proj._id });
                    }
                }
            }

            // 1. Identify affected drawings before deletion for DrawingLog cleanup
            const matchingExts = await DrawingExtraction.find({ $or: searchConditions })
                .select('extractedFields.drawingNumber originalFileName')
                .lean();
            const deletedDrawingNumbers = matchingExts.map(e => e.extractedFields?.drawingNumber).filter(Boolean);
            const deletedFileNames = matchingExts.map(e => e.originalFileName).filter(Boolean);
            if (fileName && fileName.includes('.')) {
                deletedFileNames.push(fileName);
            }

            // 2. Delete matching extractions across all types
            const deleteResult = await DrawingExtraction.deleteMany({ $or: searchConditions });
            await RfiExtraction.deleteMany({ $or: searchConditions }).catch(() => {});
            await CdrfiExtraction.deleteMany({ $or: searchConditions }).catch(() => {});

            // 3. Clean up DrawingLog, Transmittals, and Project counters
            if (proj) {
                if (isProjectRoot) {
                    // Full project folder deleted -> wipe DrawingLog and Transmittals
                    await DrawingLog.deleteMany({ projectId: proj._id }).catch(() => {});
                    await Transmittal.deleteMany({ projectId: proj._id }).catch(() => {});
                    await Project.findByIdAndUpdate(proj._id, { drawingCount: 0, approximateDrawingsCount: 0, transmittalCount: 0 });
                    console.log(`[FileGateway] Full project root deleted for "${proj.name}". Wiped DrawingLog and Transmittals.`);
                } else {
                    // Subfolder or files deleted -> remove affected drawings from DrawingLog
                    const pullOr = [];
                    if (deletedDrawingNumbers.length > 0) {
                        pullOr.push({ drawingNumber: { $in: deletedDrawingNumbers } });
                    }
                    if (deletedFileNames.length > 0) {
                        pullOr.push({ originalFileName: { $in: deletedFileNames } });
                    }
                    if (pullOr.length > 0) {
                        await DrawingLog.updateMany(
                            { projectId: proj._id },
                            { $pull: { drawings: { $or: pullOr } } }
                        ).catch(e => console.warn('[FileGateway] Error updating DrawingLog:', e.message));
                    }

                    // If a specific transmittal Excel file in Logs/ was deleted (e.g. TR-001_Transmittal.xlsx)
                    const trMatch = fileName && fileName.match(/TR-?(\d+)/i);
                    if (trMatch) {
                        const trNum = parseInt(trMatch[1], 10);
                        await Transmittal.deleteMany({ projectId: proj._id, transmittalNumber: trNum }).catch(() => {});
                        console.log(`[FileGateway] Removed Transmittal #${trNum} matching deleted Excel log.`);
                    }

                    // Recalculate remaining project drawing count
                    const remainingCount = await DrawingExtraction.countDocuments({ projectId: proj._id, status: 'completed' });
                    await Project.findByIdAndUpdate(proj._id, { drawingCount: remainingCount, approximateDrawingsCount: remainingCount });
                    console.log(`[FileGateway] Updated Project "${proj.name}" drawing count to ${remainingCount}.`);
                }
            }

            // Send automated email alert strictly to that particular team (PM, APM, Team Lead)
            if (proj) {
                try {
                    const User = require('../models/User');
                    const { sendFolderDeletionAlert } = require('../services/emailService');
                    let userDoc = null;
                    if (req.principal?.id && req.principal.id !== 'viewer') {
                        userDoc = await User.findById(req.principal.id).select('displayName email role username').lean();
                    }
                    const deletedBy = {
                        username: req.principal?.username || 'Unknown',
                        displayName: userDoc?.displayName || req.principal?.username || 'User',
                        email: req.principal?.email || userDoc?.email || '',
                        role: req.principal?.role || 'user'
                    };

                    sendFolderDeletionAlert({
                        project: proj,
                        deletedItemPath: folderPathInProject,
                        deletedBy,
                        isProjectDeletion: isProjectRoot
                    }).catch(mailErr => {
                        console.error('[FileGateway] Email notification error:', mailErr.message);
                    });
                } catch (emailErr) {
                    console.error('[FileGateway] Error preparing email alert:', emailErr.message);
                }
            }
        } catch (dbErr) {
            console.error('[FileGateway] DB cleanup warning:', dbErr.message);
        }

        // Record in DeletedStoragePath so it is permanently filtered out of project storage
        try {
            const DeletedStoragePath = require('../models/DeletedStoragePath');
            const cleanPath = deletedPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
            const altPath = cleanPath.includes('_') ? cleanPath.replace(/_/g, ' ') : cleanPath.replace(/ /g, '_');
            await DeletedStoragePath.updateOne(
                { path: cleanPath },
                { $set: { path: cleanPath, deletedAt: new Date(), deletedBy: req.principal?.username || 'user' } },
                { upsert: true }
            );
            if (altPath !== cleanPath) {
                await DeletedStoragePath.updateOne(
                    { path: altPath },
                    { $set: { path: altPath, deletedAt: new Date(), deletedBy: req.principal?.username || 'user' } },
                    { upsert: true }
                );
            }
        } catch (delPathErr) {
            console.warn('[FileGateway] Error saving DeletedStoragePath:', delPathErr.message);
        }

        await logActivity(getActorFromReq(req), 'Project Storage', `Deleted "${deletedPath}"`);

        res.json({
            message: 'File deleted successfully.',
            path: deletedPath,
        });
    } catch (err) {
        console.error('[FileGateway] Delete error:', err.message);
        res.status(getErrorStatus(err)).json({ error: err.message });
    }
};

/**
 * GET /api/files/search?q=<query>&path=<relativePath>
 * ─────────────────────────────────────────────────────
 * Search for files by name on the storage drive.
 */
exports.search = async (req, res) => {
    try {
        const query = (req.query.q || '').trim();
        const searchRoot = req.query.path || '';

        if (!query || query.length < 2) {
            return res.status(400).json({ error: 'Search query must be at least 2 characters.' });
        }

        const result = await storageGateway.searchFiles(query, searchRoot);
        res.json(result);
    } catch (err) {
        console.error('[FileGateway] Search error:', err.message);
        res.status(getErrorStatus(err)).json({ error: err.message });
    }
};
