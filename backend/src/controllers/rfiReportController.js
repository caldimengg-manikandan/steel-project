const mongoose = require('mongoose');
const RfiReport = require('../models/RfiReport');
const RfiExtraction = require('../models/RfiExtraction');
const CdrfiExtraction = require('../models/CdrfiExtraction');
const Project = require('../models/Project');
const SystemSettings = require('../models/SystemSettings');
const exceljs = require('exceljs');
const path = require('path');
const fs = require('fs');
const { logActivity, getActorFromReq, getProjectLabel } = require('../utils/logger');

function extractSkFromFilename(filename) {
    if (!filename) return '';
    const m = filename.match(/SK[\s#\-_]*(\d+)/i);
    return m ? `SK#${parseInt(m[1], 10)}` : '';
}

function formatIsoDate(val) {
    if (!val) return '';
    if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}/.test(val)) {
        return val.split('T')[0];
    }
    const d = new Date(val);
    return isNaN(d.getTime()) ? String(val) : d.toISOString().split('T')[0];
}

function formatExcelDate(val) {
    if (!val) return '';
    const s = String(val).trim();
    if (!s) return '';
    const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (isoMatch) return `${isoMatch[2]}-${isoMatch[3]}-${isoMatch[1]}`;
    const slashMatch = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (slashMatch) return `${slashMatch[1].padStart(2, '0')}-${slashMatch[2].padStart(2, '0')}-${slashMatch[3]}`;
    const d = new Date(s);
    if (isNaN(d.getTime())) return s;
    return `${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}-${d.getUTCFullYear()}`;
}

function mapRfiExtractionsToRows(rfiExtractions) {
    const rfis = [];
    const seenRfiFiles = new Set();
    rfiExtractions.forEach(ext => {
        const fKey = (ext.originalFileName || String(ext._id)).toLowerCase().trim();
        if (seenRfiFiles.has(fKey)) return;
        seenRfiFiles.add(fKey);

        const fallbackSk = extractSkFromFilename(ext.originalFileName);
        const seqStr = Array.isArray(ext.sequences) ? ext.sequences.join(', ') : '';

        if (ext.rfis && Array.isArray(ext.rfis)) {
            ext.rfis.forEach(rfi => {
                const rfiObj = typeof rfi.toObject === 'function' ? rfi.toObject() : rfi;
                const caldimSk = (rfiObj.skNumber && rfiObj.skNumber.trim()) || fallbackSk || rfiObj.rfiNumber || '';
                rfis.push({
                    ...rfiObj,
                    extractionId: String(ext._id),
                    itemId: String(rfiObj._id || ''),
                    caldimSk,
                    rfiNumber: caldimSk,
                    clientRfiNumber: rfiObj.clientRfiNumber || '',
                    status: (rfiObj.status || 'OPEN').toUpperCase(),
                    priority: rfiObj.priority || '',
                    sentDate: formatIsoDate(rfiObj.sentOn || ext.sentOn || ext.createdAt),
                    seqArea: rfiObj.seqArea || seqStr,
                    description: rfiObj.description || '',
                    response: rfiObj.response || '',
                    receivedDate: formatIsoDate(rfiObj.closedOn),
                    remarks: rfiObj.remarks || '',
                    originalFileName: ext.originalFileName,
                });
            });
        }
    });
    return rfis;
}

function mapCdrfiExtractionsToRows(cdrfiExtractions) {
    const cdrfis = [];
    cdrfiExtractions.forEach(ext => {
        const fallbackSk = extractSkFromFilename(ext.originalFileName);
        const seqStr = Array.isArray(ext.sequences) ? ext.sequences.join(', ') : '';
        if (ext.rfis && Array.isArray(ext.rfis)) {
            ext.rfis.forEach(item => {
                const obj = typeof item.toObject === 'function' ? item.toObject() : item;
                cdrfis.push({
                    extractionId: String(ext._id),
                    itemId: String(obj._id || ''),
                    caldimCdrfiNo: (obj.skNumber && obj.skNumber.trim()) || fallbackSk || obj.rfiNumber || '',
                    clientCdrfiNo: obj.clientRfiNumber || '',
                    status: (obj.status || 'OPEN').toUpperCase(),
                    priority: obj.priority || '',
                    sentDate: formatIsoDate(obj.sentOn || ext.createdAt),
                    seqArea: obj.seqArea || seqStr,
                    cdrfiType: '',
                    description: obj.description || '',
                    response: obj.response || '',
                    receivedDate: formatIsoDate(obj.closedOn),
                    remarks: obj.remarks || '',
                });
            });
        }
    });
    return cdrfis;
}

exports.getRfiReports = async (req, res) => {
    try {
        const { projectId } = req.params;
        const reports = await RfiReport.find({ projectId }).sort({ reportDate: -1 });
        res.json({ success: true, reports });
    } catch (error) {
        console.error('Error fetching RFI reports:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch RFI reports' });
    }
};

exports.getReportDraft = async (req, res) => {
    try {
        const { projectId, reportId } = req.params;
        let report = null;
        if (reportId !== 'dummy') {
            report = await RfiReport.findById(reportId);
            if (!report) {
                return res.status(404).json({ success: false, error: 'Report not found' });
            }
        }
        
        const projectIdsToQuery = [projectId];
        try {
            const Project = require('../models/Project');
            let projName = null;
            if (mongoose.Types.ObjectId.isValid(projectId)) {
                const p = await Project.findById(projectId).select('name projectName').lean();
                if (p) projName = p.name || p.projectName;
            }
            if (!projName) {
                const { getExternalProjects } = require('../services/externalProjectService');
                const extRes = await getExternalProjects();
                const extFound = (extRes.projects || []).find(ep => String(ep.id) === String(projectId));
                if (extFound) projName = extFound.name;
            }
            if (projName) {
                const cleanName = projName.trim();
                const matchedInternal = await Project.find({
                    $or: [
                        { name: new RegExp(`^${cleanName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
                        { projectName: new RegExp(`^${cleanName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }
                    ]
                }).select('_id').lean();
                matchedInternal.forEach(m => {
                    if (!projectIdsToQuery.some(id => String(id) === String(m._id))) {
                        projectIdsToQuery.push(m._id);
                    }
                });
                const { getExternalProjects } = require('../services/externalProjectService');
                const extRes = await getExternalProjects();
                const extFound = (extRes.projects || []).find(ep => (ep.name || '').toLowerCase().trim() === cleanName.toLowerCase());
                if (extFound && extFound.id && !projectIdsToQuery.some(id => String(id) === String(extFound.id))) {
                    projectIdsToQuery.push(extFound.id);
                }
            }
        } catch (err) {
            console.warn('[RfiReportController] Link resolution warning:', err.message);
        }

        // Fetch auto-fetch data concurrently
        const [rfisResult, cdrfisResult] = await Promise.allSettled([
            RfiExtraction.find({ projectId: { $in: projectIdsToQuery } }),
            CdrfiExtraction.find({ projectId: { $in: projectIdsToQuery } })
        ]);

        const rfiExtractions = rfisResult.status === 'fulfilled' ? rfisResult.value : [];
        const cdrfiExtractions = cdrfisResult.status === 'fulfilled' ? cdrfisResult.value : [];
        
        const cdrfis = mapCdrfiExtractionsToRows(cdrfiExtractions);
        const rfis = mapRfiExtractionsToRows(rfiExtractions);

        res.json({
            success: true,
            report,
            autoFetch: {
                rfis,
                cdrfis
            }
        });
    } catch (error) {
        console.error('Error fetching RFI report draft:', error);
        res.status(500).json({ success: false, error: 'Failed to fetch RFI report draft', details: error.message, stack: error.stack });
    }
};

async function syncReportEditsBackToExtractions(projectId, req, rfiData, cdrfiData) {
    const parseOptDate = (val) => {
        if (!val) return null;
        const d = new Date(val);
        return isNaN(d.getTime()) ? null : d;
    };

    const actorName = getActorFromReq(req) || 'System';
    let fallbackAdminId = req?.user?._id || req?.principal?.id || null;
    if (!fallbackAdminId && mongoose.Types.ObjectId.isValid(projectId)) {
        const proj = await Project.findById(projectId).select('createdByAdminId createdByUserId').lean();
        fallbackAdminId = proj?.createdByAdminId || proj?.createdByUserId || projectId;
    }

    if (Array.isArray(rfiData)) {
        const byExt = new Map();
        const newRows = [];
        for (const row of rfiData) {
            if (!row) continue;
            if (row.extractionId && row.itemId && !row.isCustomRow) {
                if (!byExt.has(row.extractionId)) byExt.set(row.extractionId, []);
                byExt.get(row.extractionId).push(row);
            } else if (row.caldimSk || row.rfiNumber || row.description || row.response || row.clientRfiNumber || row.remarks) {
                newRows.push(row);
            }
        }
        for (const [extId, rows] of byExt.entries()) {
            try {
                const ext = await RfiExtraction.findById(extId);
                if (!ext || !Array.isArray(ext.rfis)) continue;
                let changed = false;
                for (const row of rows) {
                    const item = ext.rfis.id(row.itemId);
                    if (!item) continue;
                    if (row.caldimSk !== undefined) item.skNumber = row.caldimSk;
                    if (row.description !== undefined) item.description = row.description;
                    if (row.response !== undefined) item.response = row.response;
                    const hasResp = !!(
                        (item.response && String(item.response).trim() !== '') ||
                        item.responseAttachmentUrl ||
                        item.responseAttachmentName ||
                        item.responseAttachmentGridFsId ||
                        item.responseAttachmentStorageGatewayPath
                    );
                    if (hasResp) {
                        item.status = 'CLOSED';
                        row.status = 'CLOSED';
                    } else if (row.status !== undefined) {
                        item.status = String(row.status || 'OPEN').toUpperCase();
                    }
                    if (row.clientRfiNumber !== undefined) item.clientRfiNumber = row.clientRfiNumber;
                    if (row.priority !== undefined) item.priority = row.priority;
                    if (row.seqArea !== undefined) item.seqArea = row.seqArea;
                    if (row.remarks !== undefined) item.remarks = row.remarks;
                    if (row.sentDate !== undefined) {
                        const parsed = parseOptDate(row.sentDate);
                        if (parsed) item.sentOn = parsed;
                    }
                    if (row.receivedDate !== undefined) {
                        item.closedOn = parseOptDate(row.receivedDate);
                    }
                    changed = true;
                }
                if (changed) await ext.save();
            } catch (e) {
                console.warn('[RfiReportSync] Failed to sync RFI extraction:', e.message);
            }
        }
        if (newRows.length > 0 && mongoose.Types.ObjectId.isValid(projectId)) {
            for (const row of newRows) {
                try {
                    const sk = (row.caldimSk || row.rfiNumber || 'Manual RFI').trim();
                    const sentOn = parseOptDate(row.sentDate) || new Date();
                    const closedOn = parseOptDate(row.receivedDate);
                    const created = await RfiExtraction.create({
                        projectId,
                        createdByAdminId: fallbackAdminId,
                        uploadedBy: actorName,
                        originalFileName: `${sk} (Manual Entry)`,
                        status: 'completed',
                        sentOn,
                        sequences: row.seqArea ? String(row.seqArea).split(',').map(s => s.trim()).filter(Boolean) : [],
                        rfis: [{
                            rfiNumber: sk,
                            skNumber: sk,
                            refDrawing: `${sk} (Manual Entry)`,
                            clientRfiNumber: row.clientRfiNumber || '',
                            status: (row.response && String(row.response).trim() !== '') ? 'CLOSED' : String(row.status || 'OPEN').toUpperCase(),
                            priority: row.priority || '',
                            seqArea: row.seqArea || '',
                            sentOn,
                            closedOn,
                            description: row.description || '',
                            response: row.response || '',
                            remarks: row.remarks || '',
                        }],
                    });
                    row.extractionId = String(created._id);
                    row.itemId = String(created.rfis[0]._id);
                    row.isCustomRow = false;
                } catch (e) {
                    console.warn('[RfiReportSync] Failed to create manual RFI extraction:', e.message);
                }
            }
        }
    }

    if (Array.isArray(cdrfiData)) {
        const byExt = new Map();
        const newCdrfiRows = [];
        for (const row of cdrfiData) {
            if (!row) continue;
            if (row.extractionId && row.itemId && !row.isCustomRow) {
                if (!byExt.has(row.extractionId)) byExt.set(row.extractionId, []);
                byExt.get(row.extractionId).push(row);
            } else if (row.caldimCdrfiNo || row.description || row.response || row.clientCdrfiNo || row.remarks) {
                newCdrfiRows.push(row);
            }
        }
        for (const [extId, rows] of byExt.entries()) {
            try {
                const ext = await CdrfiExtraction.findById(extId);
                if (!ext || !Array.isArray(ext.rfis)) continue;
                let changed = false;
                for (const row of rows) {
                    const item = ext.rfis.id(row.itemId);
                    if (!item) continue;
                    if (row.caldimCdrfiNo !== undefined) item.skNumber = row.caldimCdrfiNo;
                    if (row.description !== undefined) item.description = row.description;
                    if (row.response !== undefined) item.response = row.response;
                    const hasResp = !!(
                        (item.response && String(item.response).trim() !== '') ||
                        item.responseAttachmentUrl ||
                        item.responseAttachmentName ||
                        item.responseAttachmentGridFsId ||
                        item.responseAttachmentStorageGatewayPath
                    );
                    if (hasResp) {
                        item.status = 'CLOSED';
                        row.status = 'CLOSED';
                    } else if (row.status !== undefined) {
                        item.status = String(row.status || 'OPEN').toUpperCase();
                    }
                    if (row.clientCdrfiNo !== undefined) item.clientRfiNumber = row.clientCdrfiNo;
                    if (row.priority !== undefined) item.priority = row.priority;
                    if (row.seqArea !== undefined) item.seqArea = row.seqArea;
                    if (row.remarks !== undefined) item.remarks = row.remarks;
                    if (row.sentDate !== undefined) {
                        const parsed = parseOptDate(row.sentDate);
                        if (parsed) item.sentOn = parsed;
                    }
                    if (row.receivedDate !== undefined) {
                        item.closedOn = parseOptDate(row.receivedDate);
                    }
                    changed = true;
                }
                if (changed) await ext.save();
            } catch (e) {
                console.warn('[RfiReportSync] Failed to sync CDRFI extraction:', e.message);
            }
        }
        if (newCdrfiRows.length > 0 && mongoose.Types.ObjectId.isValid(projectId)) {
            for (const row of newCdrfiRows) {
                try {
                    const sk = (row.caldimCdrfiNo || 'Manual CDRFI').trim();
                    const sentOn = parseOptDate(row.sentDate) || new Date();
                    const closedOn = parseOptDate(row.receivedDate);
                    const created = await CdrfiExtraction.create({
                        projectId,
                        createdByAdminId: fallbackAdminId,
                        uploadedBy: actorName,
                        originalFileName: `${sk} (Manual Entry)`,
                        status: 'completed',
                        sentOn,
                        sequences: row.seqArea ? String(row.seqArea).split(',').map(s => s.trim()).filter(Boolean) : [],
                        rfis: [{
                            rfiNumber: sk,
                            skNumber: sk,
                            refDrawing: `${sk} (Manual Entry)`,
                            clientRfiNumber: row.clientCdrfiNo || '',
                            status: (row.response && String(row.response).trim() !== '') ? 'CLOSED' : String(row.status || 'OPEN').toUpperCase(),
                            priority: row.priority || '',
                            seqArea: row.seqArea || '',
                            sentOn,
                            closedOn,
                            description: row.description || '',
                            response: row.response || '',
                            remarks: row.remarks || '',
                        }],
                    });
                    row.extractionId = String(created._id);
                    row.itemId = String(created.rfis[0]._id);
                    row.isCustomRow = false;
                } catch (e) {
                    console.warn('[RfiReportSync] Failed to create manual CDRFI extraction:', e.message);
                }
            }
        }
    }
}

exports.saveReportDraft = async (req, res) => {
    try {
        const { projectId } = req.params;
        const { 
            reportId, 
            reportDate, 
            cdrfiData,
            rfiData,
            status 
        } = req.body;

        await syncReportEditsBackToExtractions(projectId, req, rfiData, cdrfiData);

        let report;
        
        if (reportId) {
            report = await RfiReport.findByIdAndUpdate(
                reportId,
                { reportDate, cdrfiData, rfiData, status },
                { new: true }
            );
        } else {
            // Check if one exists for the date
            report = await RfiReport.findOneAndUpdate(
                { projectId, reportDate },
                { cdrfiData, rfiData, status: status || 'Draft' },
                { new: true, upsert: true }
            );
        }

        await logActivity(getActorFromReq(req), 'RFI Report', `Saved RFI report draft${await getProjectLabel(req.params.projectId)}`);

        res.json({ success: true, report });
    } catch (error) {
        console.error('Error saving RFI report draft:', error);
        res.status(500).json({ success: false, error: 'Failed to save RFI report draft' });
    }
};

exports.submitReport = async (req, res) => {
    try {
        const { projectId, reportId } = req.params;
        let report;
        
        if (req.body && Object.keys(req.body).length > 0) {
            await syncReportEditsBackToExtractions(projectId, req, req.body.rfiData, req.body.cdrfiData);
            const { reportDate, cdrfiData, rfiData } = req.body;
            report = await RfiReport.findByIdAndUpdate(
                reportId,
                { reportDate, cdrfiData, rfiData, status: 'Submitted' },
                { new: true }
            );
        } else {
            report = await RfiReport.findByIdAndUpdate(
                reportId,
                { status: 'Submitted' },
                { new: true }
            );
        }
        
        await logActivity(getActorFromReq(req), 'RFI Report', `Submitted RFI report${await getProjectLabel(req.params.projectId)}`);

        res.json({ success: true, report });
    } catch (error) {
        console.error('Error submitting RFI report:', error);
        res.status(500).json({ success: false, error: 'Failed to submit RFI report' });
    }
};

exports.deleteReport = async (req, res) => {
    try {
        const { reportId } = req.params;
        const deletedReport = await RfiReport.findByIdAndDelete(reportId);
        await logActivity(getActorFromReq(req), 'RFI Report', `Deleted RFI report (ID: ${reportId})${await getProjectLabel(deletedReport?.projectId || req.params.projectId)}`);
        res.json({ success: true });
    } catch (error) {
        console.error('Error deleting RFI report:', error);
        res.status(500).json({ success: false, error: 'Failed to delete RFI report' });
    }
};

exports.downloadExcel = async (req, res) => {
    try {
        const { projectId, reportId } = req.params;
        const project = await Project.findById(projectId);
        if (!project) return res.status(404).json({ success: false, error: 'Project not found' });
        
        let report = null;
        let rfis = [];
        let cdrfis = [];
        
        if (reportId === 'latest') {
            report = await RfiReport.findOne({ projectId }).sort({ reportDate: -1 });
            if (report) {
                rfis = report.rfiData || [];
                cdrfis = report.cdrfiData || [];
            }
        } else if (reportId !== 'dummy') {
            report = await RfiReport.findById(reportId);
            if (report) {
                rfis = report.rfiData || [];
                cdrfis = report.cdrfiData || [];
            }
        }
        
        if (!report) {
            // Fallback to auto-fetched data if report isn't saved yet
            const [rfisResult, cdrfisResult] = await Promise.allSettled([
                RfiExtraction.find({ projectId }),
                CdrfiExtraction.find({ projectId })
            ]);

            const rfiExtractions = rfisResult.status === 'fulfilled' ? rfisResult.value : [];
            const cdrfiExtractions = cdrfisResult.status === 'fulfilled' ? cdrfisResult.value : [];

            cdrfis = mapCdrfiExtractionsToRows(cdrfiExtractions);
            rfis = mapRfiExtractionsToRows(rfiExtractions);
        }

        const workbook = new exceljs.Workbook();
        const logoPath = path.join(__dirname, '../../../frontend/src/assets/excel_im/excel_img.png');
        const logoBuffer = fs.existsSync(logoPath) ? fs.readFileSync(logoPath) : null;

        const thinBorder = {
            top: { style: 'thin', color: { argb: 'FF000000' } },
            left: { style: 'thin', color: { argb: 'FF000000' } },
            bottom: { style: 'thin', color: { argb: 'FF000000' } },
            right: { style: 'thin', color: { argb: 'FF000000' } },
        };

        const buildTemplateSheet = (sheetName, headers, rowsData, colWidths) => {
            const sheet = workbook.addWorksheet(sheetName);
            const totalCols = headers.length;

            // Row 1: White logo banner matching attached template
            const logoRow = sheet.getRow(1);
            logoRow.height = 55;
            for (let c = 1; c <= totalCols; c++) {
                logoRow.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
            }
            sheet.mergeCells(1, 1, 1, totalCols);

            if (logoBuffer) {
                const imgId = workbook.addImage({ buffer: logoBuffer, extension: 'png' });
                sheet.addImage(imgId, {
                    tl: { col: 3.1, row: 0.1 },
                    ext: { width: 320, height: 48 },
                });
            }

            // Row 2: Dark navy header row
            const headerRow = sheet.getRow(2);
            headerRow.height = 24;
            headers.forEach((h, idx) => {
                const cell = headerRow.getCell(idx + 1);
                cell.value = h;
                cell.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } };
                cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
                cell.border = thinBorder;
                sheet.getColumn(idx + 1).width = colWidths[idx];
            });

            // Row 3+: Data rows
            rowsData.forEach(vals => {
                const row = sheet.addRow(vals);
                row.eachCell({ includeEmpty: true }, (cell, colNum) => {
                    cell.font = { size: 10 };
                    cell.alignment = {
                        vertical: 'middle',
                        horizontal: (colNum === 7 || colNum === 8 || colNum === 10) ? 'left' : 'center',
                        wrapText: true,
                    };
                    cell.border = thinBorder;

                    // Column 3 = STATUS
                    if (colNum === 3) {
                        const statusVal = String(cell.value || '').trim().toUpperCase();
                        if (statusVal === 'OPEN') {
                            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDC2626' } };
                            cell.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
                        } else if (statusVal === 'CLOSED' || statusVal === 'CLOSE') {
                            cell.value = 'CLOSED';
                            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF16A34A' } };
                            cell.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
                        }
                    }

                    // Column 8 = RESPONSE
                    if (colNum === 8 && String(cell.value || '').trim().toUpperCase() === 'CONFIRMED') {
                        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } };
                        cell.font = { bold: true, size: 10, color: { argb: 'FFFF0000' } };
                        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
                    }
                });
            });

            sheet.views = [{ state: 'frozen', ySplit: 2, activeCell: 'A3' }];
            return sheet;
        };

        const { orderBySkGroups } = require('../utils/rfiGrouping');
        const { orderedItems: groupedRfis, spans: rfiSpans } = orderBySkGroups(rfis, rfi => rfi.caldimSk || rfi.skNumber || rfi.rfiNumber || rfi.id || '');
        const { orderedItems: groupedCdrfis, spans: cdrfiSpans } = orderBySkGroups(cdrfis, cdrfi => cdrfi.caldimCdrfiNo || cdrfi.skNumber || cdrfi.id || '');

        const rfiSheet = buildTemplateSheet(
            'RFI LOG',
            ['CALDIM SK', 'CLIENT RFI', 'STATUS', 'PRIORITY', 'SENT DATE', 'SEQ/AREA', 'DESCRIPTION', 'RESPONSE', 'RECEIVED DATE', 'REMARKS'],
            groupedRfis.map(rfi => [
                rfi.caldimSk || rfi.skNumber || rfi.rfiNumber || rfi.id || '',
                rfi.clientRfiNumber || '',
                (rfi.status || 'OPEN').toUpperCase(),
                rfi.priority || '',
                formatExcelDate(rfi.sentDate || rfi.sentOn),
                rfi.seqArea || '',
                rfi.description || '',
                rfi.response || '',
                formatExcelDate(rfi.receivedDate || rfi.closedOn),
                rfi.remarks || '',
            ]),
            [14, 16, 12, 12, 14, 18, 48, 36, 15, 28]
        );
        for (const span of rfiSpans) {
            if (span.count > 1) {
                rfiSheet.mergeCells(span.startIdx + 3, 1, span.startIdx + span.count + 2, 1);
            }
        }

        const cdrfiSheet = buildTemplateSheet(
            'CDRFI LOG',
            ['CALDIM CDRFI', 'CLIENT CDRFI', 'STATUS', 'PRIORITY', 'SENT DATE', 'SEQ/AREA', 'DESCRIPTION', 'RESPONSE', 'RECEIVED DATE', 'REMARKS'],
            groupedCdrfis.map(cdrfi => [
                cdrfi.caldimCdrfiNo || cdrfi.skNumber || cdrfi.id || '',
                cdrfi.clientCdrfiNo || cdrfi.clientRfiNumber || '',
                (cdrfi.status || 'OPEN').toUpperCase(),
                cdrfi.priority || '',
                formatExcelDate(cdrfi.sentDate || cdrfi.sentOn),
                cdrfi.seqArea || '',
                cdrfi.description || '',
                cdrfi.response || '',
                formatExcelDate(cdrfi.receivedDate || cdrfi.closedOn),
                cdrfi.remarks || '',
            ]),
            [16, 16, 12, 12, 14, 18, 48, 36, 15, 28]
        );
        for (const span of cdrfiSpans) {
            if (span.count > 1) {
                cdrfiSheet.mergeCells(span.startIdx + 3, 1, span.startIdx + span.count + 2, 1);
            }
        }

        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename="RFI_Log_${project.name}.xlsx"`);

        await workbook.xlsx.write(res);
        res.end();
    } catch (error) {
        console.error('Error exporting RFI log:', error);
        res.status(500).json({ success: false, error: 'Failed to generate Excel file' });
    }
};
