/**
 * Backfills approvalDate and fabricationDate on all existing projects'
 * scopeOfWork, additionalScopeOfWork, and sequences from their existing
 * DrawingExtraction records (using the latest upload date per sequence & purpose).
 *
 * Usage: node scripts/backfillSequenceUploadDates.js
 */
require('dotenv').config();
const mongoose = require('mongoose');
const Project = require('../src/models/Project');
const DrawingExtraction = require('../src/models/DrawingExtraction');

function norm(str) {
    return String(str || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function resolvePurpose(ext) {
    if (ext.uploadPurpose === 'Approval' || ext.uploadPurpose === 'Fabrication') {
        return ext.uploadPurpose;
    }
    const rev = String(ext.extractedFields?.revision || '').trim();
    if (/^(rev\s*)?[a-z]/i.test(rev)) return 'Approval';
    if (/^(rev\s*)?[0-9]/i.test(rev)) return 'Fabrication';
    const remarks = String(ext.extractedFields?.remarks || ext.extractedFields?.description || '');
    if (/approved|approval/i.test(remarks)) return 'Approval';
    return 'Fabrication';
}

function resolveSequences(ext) {
    if (Array.isArray(ext.sequences) && ext.sequences.length > 0) {
        return ext.sequences.map(s => String(s || '').trim()).filter(Boolean);
    }
    const pathStr = String(ext.storageGatewayPath || ext.fileUrl || '');
    const found = [];
    const matches = pathStr.match(/(?:sow|seq)[\s#_-]*\d+/gi);
    if (matches) {
        matches.forEach(m => found.push(m.trim()));
    }
    return found;
}

async function run() {
    if (!process.env.MONGO_URI) {
        throw new Error('MONGO_URI is not configured in .env');
    }

    await mongoose.connect(process.env.MONGO_URI);
    console.log('[BackfillDates] Connected to MongoDB');

    const projects = await Project.find({});
    console.log(`[BackfillDates] Scanning ${projects.length} project(s)...`);

    let updatedProjects = 0;

    for (const project of projects) {
        const extractions = await DrawingExtraction.find({ projectId: project._id })
            .select('uploadPurpose sequences storageGatewayPath fileUrl extractedFields createdAt updatedAt')
            .sort({ createdAt: 1 })
            .lean();

        if (extractions.length === 0) continue;

        // Track latest date per normalized sequence/SOW key and purpose
        const latestAppByNorm = new Map();
        const latestFabByNorm = new Map();

        for (const ext of extractions) {
            const purpose = resolvePurpose(ext);
            const seqs = resolveSequences(ext);
            const dt = ext.createdAt || ext.updatedAt;
            if (!dt || seqs.length === 0) continue;

            const ts = new Date(dt).getTime();
            const targetMap = purpose === 'Approval' ? latestAppByNorm : latestFabByNorm;

            for (const s of seqs) {
                const key = norm(s);
                if (!key) continue;
                const prev = targetMap.get(key);
                if (!prev || ts > prev.getTime()) {
                    targetMap.set(key, new Date(ts));
                }
            }
        }

        const findLatestDate = (map, candidate, parentName = '') => {
            const keys = [norm(candidate)];
            if (parentName) keys.push(norm(`${candidate} (${parentName})`));
            let best = null;
            for (const k of keys) {
                if (!k) continue;
                const d = map.get(k);
                if (d && (!best || d.getTime() > best.getTime())) {
                    best = d;
                }
            }
            return best;
        };

        let modified = false;

        const applyToSowArray = (arr) => {
            if (!Array.isArray(arr)) return;
            for (const sow of arr) {
                const sowName = String(sow.name || '').trim();
                if (Array.isArray(sow.sequences) && sow.sequences.length > 0) {
                    for (const seq of sow.sequences) {
                        const appD = findLatestDate(latestAppByNorm, seq.name, sowName) || findLatestDate(latestAppByNorm, sowName);
                        const fabD = findLatestDate(latestFabByNorm, seq.name, sowName) || findLatestDate(latestFabByNorm, sowName);
                        if (appD) { seq.approvalDate = appD; modified = true; }
                        if (fabD) { seq.fabricationDate = fabD; modified = true; }
                    }
                }
                const sowAppD = findLatestDate(latestAppByNorm, sowName);
                const sowFabD = findLatestDate(latestFabByNorm, sowName);
                if (sowAppD) { sow.approvalDate = sowAppD; modified = true; }
                if (sowFabD) { sow.fabricationDate = sowFabD; modified = true; }
            }
        };

        applyToSowArray(project.scopeOfWork);
        applyToSowArray(project.additionalScopeOfWork);

        if (Array.isArray(project.sequences)) {
            for (const seq of project.sequences) {
                const appD = findLatestDate(latestAppByNorm, seq.name);
                const fabD = findLatestDate(latestFabByNorm, seq.name);
                if (appD) { seq.approvalDate = appD; modified = true; }
                if (fabD) { seq.fabricationDate = fabD; modified = true; }
            }
        }

        if (modified) {
            project.markModified('scopeOfWork');
            project.markModified('additionalScopeOfWork');
            project.markModified('sequences');
            await project.save({ validateModifiedOnly: true });
            updatedProjects++;
            console.log(`[BackfillDates] Updated dates for project: ${project.name}`);
        }
    }

    console.log(`[BackfillDates] Done. Updated ${updatedProjects} project(s).`);
    await mongoose.disconnect();
}

run().catch((err) => {
    console.error('[BackfillDates] Error:', err);
    process.exit(1);
});
