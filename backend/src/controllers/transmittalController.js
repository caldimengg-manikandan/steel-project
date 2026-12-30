/**
 * ============================================================
 * Transmittal Controller
 * ============================================================
 * Handles:
 *
 *  POST   /api/transmittals/:projectId/generate
 *    — Detect changes, generate new transmittal, update Drawing Log
 *
 *  GET    /api/transmittals/:projectId
 *    — List all transmittals for a project
 *
 *  GET    /api/transmittals/:projectId/:transmittalId
 *    — Get a single transmittal by ID
 *
 *  GET    /api/transmittals/:projectId/drawing-log
 *    — Get the Drawing Log for a project
 *
 *  GET    /api/transmittals/:projectId/drawing-log/excel
 *    — Download Drawing Log as Excel
 *
 *  GET    /api/transmittals/:projectId/:transmittalId/excel
 *    — Download a specific Transmittal as Excel
 *
 * Security: all routes enforce admin-scope via middleware.
 */
const mongoose = require('mongoose');
const {
    generateTransmittal,
    getTransmittals,
    getDrawingLog,
    detectChanges,
} = require('../services/transmittalService');
const DrawingExtraction = require('../models/DrawingExtraction');
const Transmittal = require('../models/Transmittal');
const DrawingLog = require('../models/DrawingLog');
const Project = require('../models/Project');
const SystemSettings = require('../models/SystemSettings');
const { generateTransmittalExcel, generateDrawingLogExcel } = require('../services/transmittalExcelService');

/**
 * POST /api/transmittals/:projectId/generate
 *
 * Body (optional):
 *   { extractionIds: string[] }  — if provided, only these extractions are
 *                                  considered for THIS transmittal.
 *                                  Useful for selective transmittal generation.
 *
 * Behaviour:
 *   - If no extractionIds provided → uses ALL completed extractions for the project
 *   - Runs change detection against the existing Drawing Log
 *   - Creates a new Transmittal record
 *   - Incrementally updates the Drawing Log
 *   - Returns the new transmittal + summary
 */
exports.generateTransmittal = async (req, res) => {
    const { projectId } = req.params;
    const adminId = req.principal.adminId;
    const { extractionIds, targetTransmittalNumber: bodyTargetNum } = req.body;

    // ── Determine which transmittal numbers to process ──────
    try {
        let targetNumbers = [];

    if (bodyTargetNum != null) {
        targetNumbers = [parseInt(bodyTargetNum, 10)];
    } else if (extractionIds && extractionIds.length > 0) {
        // Specific extractions provided → get their unique target numbers
        const exts = await DrawingExtraction.find({ _id: { $in: extractionIds }, projectId }).select('targetTransmittalNumber').lean();
        const nums = [...new Set(exts.map(e => e.targetTransmittalNumber).filter(n => n != null))];
        targetNumbers = nums.length > 0 ? nums : [null]; // null = auto-increment
    } else {
        // No filter: find ALL pending transmittal number groups for this project
        const pending = await DrawingExtraction.aggregate([
            { $match: { projectId: new mongoose.Types.ObjectId(projectId), status: 'completed', targetTransmittalNumber: { $ne: null } } },
            { $group: { _id: '$targetTransmittalNumber' } },
            { $sort: { _id: 1 } }
        ]);
        targetNumbers = pending.map(p => p._id);
        // If no pending extractions with target numbers, fall back to auto-increment
        if (targetNumbers.length === 0) targetNumbers = [null];
    }

    const results = [];
    let lastResult = null;

    for (const targetNum of targetNumbers) {
        const result = await generateTransmittal(
            projectId,
            adminId,
            extractionIds && extractionIds.length > 0 ? extractionIds : null,
            targetNum
        );
        lastResult = result;
        if (result.transmittal) {
            results.push(result);
        }
    }

    if (results.length === 0) {
        return res.status(200).json({
            message: lastResult?.summary?.message || 'No new or revised drawings detected. Transmittal not generated.',
            transmittal: null,
            summary: lastResult?.summary,
        });
    }

    // ── Save Transmittals and Drawing Log to Storage Gateway ──
    try {
        const storageGateway = require('../utils/storageGateway');
        if (storageGateway.isEnabled()) {
            const project = await Project.findById(projectId).lean();
            const settings = await SystemSettings.findOne().lean();
            if (project && project.name) {
                const safeProjectName = project.name.replace(/[^a-zA-Z0-9 _-]/g, '_');
                const targetDir = `Projects/${safeProjectName}/Logs`;

                for (const result of results) {
                    const { transmittal, drawingLog } = result;
                    const projectDetails = {
                        projectName: project.name,
                        clientName: project.clientName,
                        transmittalNo: transmittal.transmittalNumber,
                    };

                    // 1. Generate & Upload Transmittal Excel
                    const trExcel = await generateTransmittalExcel(transmittal, projectDetails, settings?.logoPath);
                    console.log(`[TransmittalService] Uploading Transmittal Excel to Storage Gateway: ${targetDir}/${trExcel.filename}`);
                    await storageGateway.uploadFile(targetDir, trExcel.filename, trExcel.buffer);

                    // 2. Generate & Upload Drawing Log Excel
                    const logExcel = await generateDrawingLogExcel(drawingLog, projectDetails, settings?.logoPath);
                    console.log(`[TransmittalService] Uploading Drawing Log Excel to Storage Gateway: ${targetDir}/${logExcel.filename}`);
                    await storageGateway.uploadFile(targetDir, logExcel.filename, logExcel.buffer);
                }
            }
        }
    } catch (gwErr) {
        console.error('[TransmittalService] Failed to upload transmittal/drawing log to Storage Gateway:', gwErr.message);
    }

        const transmittalNums = results.map(r => `TR-${String(r.summary.transmittalNumber).padStart(3, '0')}`).join(', ');
        const { logActivity, getActorFromReq, getProjectLabel } = require('../utils/logger');
        await logActivity(getActorFromReq(req), 'Transmittals', `Generated transmittal ${transmittalNums}${await getProjectLabel(projectId)}`);

        res.status(201).json({
            message: `${transmittalNums} generated successfully.`,
            transmittal: results[results.length - 1].transmittal,
            drawingLog: results[results.length - 1].drawingLog,
            summary: results[results.length - 1].summary,
            allResults: results.map(r => r.summary),
        });
    } catch (err) {
        console.error('[Generate Transmittal Error]:', err);
        res.status(500).json({ error: err.message || 'An error occurred while generating the transmittal.' });
    }
};


/**
 * GET /api/transmittals/:projectId
 * List all transmittals for a project (newest first).
 * Now includes "In-Flight" transmittals that are processing but not yet finalized.
 */
exports.listTransmittals = async (req, res) => {
    const { projectId } = req.params;
    const adminId = req.principal.adminId;

    if (typeof projectId === 'string' && projectId.startsWith('ext-')) {
        return res.json({ transmittals: [] });
    }

    let transmittals = await getTransmittals(projectId);

    // ── Include In-Flight & Target Transmittals ────────────────────
    // Find all targeted transmittal numbers in extractions (including completed extractions)
    try {
        const pendingTargets = await DrawingExtraction.aggregate([
            { $match: { projectId: new mongoose.Types.ObjectId(projectId), targetTransmittalNumber: { $ne: null } } },
            { $group: { 
                _id: '$targetTransmittalNumber', 
                count: { $sum: 1 }, 
                completedCount: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } },
                inProgressCount: { $sum: { $cond: [{ $in: ['$status', ['queued', 'processing']] }, 1, 0] } },
                sequences: { $push: '$sequences' } 
            } }
        ]);

        const existingNumbers = new Set(transmittals.map(t => t.transmittalNumber));

        for (const target of pendingTargets) {
            const currentCount = target._id;
            if (!existingNumbers.has(currentCount)) {
                const pendingSeqs = new Set();
                target.sequences.forEach(seqArray => {
                    if (seqArray && Array.isArray(seqArray)) {
                        seqArray.forEach(s => pendingSeqs.add(s));
                    }
                });

                // Add virtual placeholder with real drawing counts
                transmittals.unshift({
                    _id: `pending-${currentCount}`,
                    transmittalNumber: currentCount,
                    newCount: target.completedCount || 0,
                    totalCount: target.count,
                    inProgressCount: target.inProgressCount || 0,
                    revisedCount: 0,
                    createdAt: new Date(),
                    isPending: true,
                    isReadyToGenerate: target.inProgressCount === 0 && target.count > 0,
                    sequences: Array.from(pendingSeqs),
                });
            }
        }
    } catch (e) { console.error('[ListTransmittals] Failed to load pending targets:', e); }

    // Sort by transmittalNumber descending
    transmittals.sort((a, b) => b.transmittalNumber - a.transmittalNumber);

    res.json({ count: transmittals.length, transmittals });
};

/**
 * GET /api/transmittals/:projectId/:transmittalId
 * Get a single transmittal.
 */
exports.getTransmittal = async (req, res) => {
    const { projectId, transmittalId } = req.params;
    const adminId = req.principal.adminId;

    const transmittal = await Transmittal.findOne({
        _id: transmittalId,
        projectId,
    }).lean();

    if (!transmittal) {
        return res.status(404).json({ error: 'Transmittal not found.' });
    }

    res.json({ transmittal });
};

/**
 * GET /api/transmittals/:projectId/drawing-log
 * Get the Drawing Log for a project.
 */
exports.getDrawingLog = async (req, res) => {
    const { projectId } = req.params;
    const adminId = req.principal.adminId;

    const log = await getDrawingLog(projectId);

    if (!log) {
        return res.status(404).json({
            error: 'Drawing Log not found. Please generate a transmittal first.',
        });
    }

    res.json({ drawingLog: log });
};

/**
 * GET /api/transmittals/:projectId/drawing-log/excel
 * Download the Drawing Log as an Excel file.
 */
exports.downloadDrawingLogExcel = async (req, res) => {
    const { projectId } = req.params;
    const adminId = req.principal.adminId;
    const { upToTransmittalNumber } = req.query;

    const limitToNumber = upToTransmittalNumber ? parseInt(upToTransmittalNumber, 10) : null;
    const log = await getDrawingLog(projectId, limitToNumber);

    const project = await Project.findById(projectId).lean();
    const settings = await SystemSettings.findOne().lean();
    
    const projectDetails = {
        projectName: project ? project.name : 'Project',
        clientName: project ? project.clientName : 'CLIENT',
    };

    if (!log || !log.drawings || log.drawings.length === 0) {
        const safeProjectName = project?.name ? project.name.replace(/[^a-zA-Z0-9 _-]/g, '_') : 'Project';
        const underscoreName = project?.name ? project.name.replace(/[^a-zA-Z0-9_-]/g, '_') : 'Project';
        const candidatePaths = [
            path.join(__dirname, '../../uploads/storage/Projects', safeProjectName, 'Logs', `${safeProjectName}_Drawing_Log.xlsx`),
            path.join(__dirname, '../../uploads/storage/Projects', underscoreName, 'Logs', `${underscoreName}_Drawing_Log.xlsx`),
            path.join(__dirname, '../../uploads/temp', `${underscoreName}_Drawing_Log.xlsx`),
            path.join(__dirname, '../../uploads/temp', `${safeProjectName}_Drawing_Log.xlsx`),
        ];

        for (const cPath of candidatePaths) {
            if (fs.existsSync(cPath)) {
                const buffer = fs.readFileSync(cPath);
                const filename = `${safeProjectName}_Drawing_Log.xlsx`;
                res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
                res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
                return res.send(buffer);
            }
        }

        if (project) {
            const emptyLog = { projectId, lastTransmittalNo: 1, drawings: [] };
            const { buffer, filename } = await generateDrawingLogExcel(emptyLog, projectDetails, settings?.logoPath);
            res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
            res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            return res.send(buffer);
        }

        return res.status(404).json({ error: 'Drawing Log is empty or not found.' });
    }

    const { buffer, filename } = await generateDrawingLogExcel(log, projectDetails, settings?.logoPath);

    // Ensure a copy is saved to the server disk
    try {
        const storageGateway = require('../utils/storageGateway');
        if (storageGateway.isEnabled() && project && project.name) {
            const safeProjectName = project.name.replace(/[^a-zA-Z0-9 _-]/g, '_');
            const targetDir = `Projects/${safeProjectName}/Logs`;
            await storageGateway.uploadFile(targetDir, filename, buffer);
        }
    } catch (err) {
        console.error('[DownloadDrawingLog] Failed to save copy to server:', err.message);
    }

    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(buffer);
};

/**
 * GET /api/transmittals/:projectId/:transmittalId/excel
 * Download a specific Transmittal as an Excel file.
 */
exports.downloadTransmittalExcel = async (req, res) => {
    const { projectId, transmittalId } = req.params;
    const adminId = req.principal.adminId;

    const transmittal = await Transmittal.findOne({
        _id: transmittalId,
        projectId,
    }).lean();

    if (!transmittal) {
        return res.status(404).json({ error: 'Transmittal not found.' });
    }

    const project = await Project.findById(projectId).lean();
    const settings = await SystemSettings.findOne().lean();

    // Find the first drawing extraction for this transmittal to get the extracted projectNo
    let projectNo = 'N/A';
    if (transmittal.drawings && transmittal.drawings.length > 0) {
        const extractionIds = transmittal.drawings.map(d => d.extractionId).filter(Boolean);
        const firstExt = await DrawingExtraction.findOne({ _id: { $in: extractionIds } }).lean();
        if (firstExt && firstExt.extractedFields && firstExt.extractedFields.projectName) {
            projectNo = firstExt.extractedFields.projectName;
        }
    }

    const projectDetails = {
        projectName: project ? project.name : 'Project',
        clientName: project ? project.clientName : 'CLIENT',
        transmittalNo: transmittal.transmittalNumber,
        projectNo,
    };

    const { buffer, filename } = await generateTransmittalExcel(transmittal, projectDetails, settings?.logoPath);

    // Ensure a copy is saved to the server disk
    try {
        const storageGateway = require('../utils/storageGateway');
        if (storageGateway.isEnabled() && project && project.name) {
            const safeProjectName = project.name.replace(/[^a-zA-Z0-9 _-]/g, '_');
            const targetDir = `Projects/${safeProjectName}/Logs`;
            await storageGateway.uploadFile(targetDir, filename, buffer);
        }
    } catch (err) {
        console.error('[DownloadTransmittal] Failed to save copy to server:', err.message);
    }

    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(buffer);
};

/**
 * GET /api/transmittals/:projectId/preview-changes
 */
exports.previewChanges = async (req, res) => {
    const { projectId } = req.params;
    const adminId = req.principal.adminId;
    const { extractionIds, targetTransmittalNumber } = req.body;

    const { getDrawingLog, detectChanges } = require('../services/transmittalService');

    const filter = { projectId, status: 'completed' };
    if (extractionIds?.length > 0) filter._id = { $in: extractionIds };
    
    const targetNum = targetTransmittalNumber != null ? parseInt(targetTransmittalNumber, 10) : null;
    if (targetNum != null && !isNaN(targetNum)) {
        filter.targetTransmittalNumber = targetNum;
    }

    let extractions = await DrawingExtraction.find(filter).lean();
    const log = await getDrawingLog(projectId);
    let { newDrawings, revisedDrawings, unchangedDrawings } = detectChanges(extractions, log);

    res.json({
        newCount: newDrawings.length,
        revisedCount: revisedDrawings.length,
        unchangedCount: unchangedDrawings.length,
        newDrawings: newDrawings.map(e => ({
            drawingNumber: e.extractedFields?.drawingNumber || '',
            revision: e.extractedFields?.revision || '',
            title: e.extractedFields?.drawingTitle || e.originalFileName,
        })),
        revisedDrawings: revisedDrawings.map(e => ({
            drawingNumber: e.extractedFields?.drawingNumber || '',
            revision: e.extractedFields?.revision || '',
            previousRevision: e._previousRevision || '',
            title: e.extractedFields?.drawingTitle || e.originalFileName,
        })),
    });
};

/**
 * DELETE /api/transmittals/:projectId/:transmittalId
 * Delete a transmittal record.
 */
exports.deleteTransmittal = async (req, res) => {
    const { projectId, transmittalId } = req.params;
    const adminId = req.principal.adminId;

    const doc = await Transmittal.findOneAndDelete({
        _id: transmittalId,
        projectId,
    });

    if (!doc) {
        return res.status(404).json({ error: 'Transmittal not found.' });
    }

    // Delete the transmittal Excel file and regenerate/update the Drawing Log Excel on the storage server
    try {
        const storageGateway = require('../utils/storageGateway');
        if (storageGateway.isEnabled()) {
            const project = await Project.findById(projectId).lean();
            if (project && project.name) {
                const safeProjectName = project.name.replace(/[^a-zA-Z0-9 _-]/g, '_');
                const transmittalFile = `Projects/${safeProjectName}/Logs/${safeProjectName}_TR-${String(doc.transmittalNumber).padStart(3, '0')}_Transmittal.xlsx`;
                
                try {
                    await storageGateway.deleteFile(transmittalFile);
                    console.log(`[DeleteTransmittal] Deleted transmittal Excel: ${transmittalFile}`);
                } catch (err) {
                    if (!err.message.includes('not found') && !err.message.includes('404')) {
                        console.warn(`[DeleteTransmittal] Failed to delete transmittal Excel:`, err.message);
                    }
                }

                // Regenerate the cumulative Drawing Log Excel
                try {
                    const log = await getDrawingLog(projectId);
                    const settings = await SystemSettings.findOne().lean();
                    if (log) {
                        const projectDetails = {
                            projectName: project.name,
                            clientName: project.clientName,
                        };
                        const logExcel = await generateDrawingLogExcel(log, projectDetails, settings?.logoPath);
                        const targetDir = `Projects/${safeProjectName}/Logs`;
                        await storageGateway.uploadFile(targetDir, logExcel.filename, logExcel.buffer);
                        console.log(`[DeleteTransmittal] Regenerated Drawing Log Excel: ${targetDir}/${logExcel.filename}`);
                    }
                } catch (logErr) {
                    console.error(`[DeleteTransmittal] Failed to regenerate Drawing Log Excel:`, logErr.message);
                }
            }
        }
    } catch (err) {
        console.error('[DeleteTransmittal] Error during Excel cleanup:', err.message);
    }

    const { logActivity, getActorFromReq, getProjectLabel } = require('../utils/logger');
    await logActivity(getActorFromReq(req), 'Transmittals', `Deleted transmittal TR-${String(doc.transmittalNumber).padStart(3, '0')}${await getProjectLabel(projectId)}`);

    res.json({ message: `Transmittal TR-${String(doc.transmittalNumber).padStart(3, '0')} deleted.` });
};

/**
 * PUT /api/transmittals/:projectId/:transmittalId/void
 * Void a transmittal. It remains in the database but is marked as voided.
 */
exports.voidTransmittal = async (req, res) => {
    const { projectId, transmittalId } = req.params;
    
    const transmittal = await Transmittal.findOne({ _id: transmittalId, projectId });
    if (!transmittal) {
        return res.status(404).json({ error: 'Transmittal not found.' });
    }
    
    if (transmittal.isVoided) {
        return res.status(400).json({ error: 'Transmittal is already voided.' });
    }
    
    transmittal.isVoided = true;
    await transmittal.save();

    const { logActivity, getActorFromReq, getProjectLabel } = require('../utils/logger');
    await logActivity(getActorFromReq(req), 'Transmittals', `Voided transmittal TR-${String(transmittal.transmittalNumber).padStart(3, '0')}${await getProjectLabel(projectId)}`);
    
    res.json({ message: 'Transmittal voided successfully.', transmittal });
};
