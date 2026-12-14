/**
 * Checks and optionally clears auto-populated `approvalDate` values that were
 * defaulted to the project's creationDate / createdAt during project creation.
 *
 * Preserves:
 *  - Any approvalDate that differs from the project's creation date (manual edits)
 *  - Any approvalDate backed by an Approval drawing upload in drawing_extractions
 *
 * Usage:
 *   node scripts/clearCreationAppDates.js          # Dry-run (lists affected projects)
 *   node scripts/clearCreationAppDates.js --apply  # Clears matching creation-date approvalDates
 */
require('dotenv').config();
const mongoose = require('mongoose');
const Project = require('../src/models/Project');
const DrawingExtraction = require('../src/models/DrawingExtraction');

function toYmdVariants(d) {
    if (!d) return [];
    const dt = new Date(d);
    if (isNaN(dt.getTime())) return [];
    const utc = dt.toISOString().slice(0, 10);
    const local = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    return utc === local ? [utc] : [utc, local];
}

function normKey(s) {
    return String(s || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

async function run() {
    const apply = process.argv.includes('--apply');
    await mongoose.connect(process.env.MONGO_URI);
    console.log(`[ClearCreationAppDates] Connected (${apply ? 'APPLY MODE' : 'DRY RUN'})`);

    const projects = await Project.find({});
    let affectedProjects = 0;
    let totalCleared = 0;

    for (const proj of projects) {
        const creationYmds = new Set([
            ...toYmdVariants(proj.creationDate),
            ...toYmdVariants(proj.createdAt),
        ]);
        if (creationYmds.size === 0) continue;

        // Collect real Approval drawing upload dates per sequence/SOW
        const approvalExts = await DrawingExtraction.find({
            $or: [{ projectId: proj._id }, { projectId: proj._id.toString() }],
            uploadPurpose: { $ne: 'Fabrication' },
        }).select('sequences createdAt').lean();

        const uploadDateBySeq = new Map();
        for (const ext of approvalExts) {
            const ymds = toYmdVariants(ext.createdAt);
            const seqs = Array.isArray(ext.sequences) ? ext.sequences : [];
            for (const s of seqs) {
                const k = normKey(s);
                if (!k) continue;
                if (!uploadDateBySeq.has(k)) uploadDateBySeq.set(k, new Set());
                ymds.forEach(y => uploadDateBySeq.get(k).add(y));
            }
        }

        const hits = [];

        const shouldClear = (item, ...labels) => {
            if (!item || !item.approvalDate) return false;
            const appYmds = toYmdVariants(item.approvalDate);
            const matchesCreation = appYmds.some(y => creationYmds.has(y));
            if (!matchesCreation) return false;

            for (const label of labels) {
                const k = normKey(label);
                const realUploadDates = uploadDateBySeq.get(k);
                if (realUploadDates && appYmds.some(y => realUploadDates.has(y))) {
                    return false; // Backed by an actual Approval drawing upload
                }
            }
            return true;
        };

        for (const seq of proj.sequences || []) {
            if (shouldClear(seq, seq.name)) {
                hits.push(`seq:${seq.name} (${toYmdVariants(seq.approvalDate)[0]})`);
                if (apply) seq.approvalDate = null;
            }
        }

        for (const sow of proj.scopeOfWork || []) {
            if (shouldClear(sow, sow.name)) {
                hits.push(`sow:${sow.name} (${toYmdVariants(sow.approvalDate)[0]})`);
                if (apply) sow.approvalDate = null;
            }
            for (const seq of sow.sequences || []) {
                if (shouldClear(seq, seq.name, sow.name)) {
                    hits.push(`sow-seq:${sow.name}/${seq.name} (${toYmdVariants(seq.approvalDate)[0]})`);
                    if (apply) seq.approvalDate = null;
                }
            }
        }

        for (const sow of proj.additionalScopeOfWork || []) {
            if (shouldClear(sow, sow.name)) {
                hits.push(`addSow:${sow.name} (${toYmdVariants(sow.approvalDate)[0]})`);
                if (apply) sow.approvalDate = null;
            }
            for (const seq of sow.sequences || []) {
                if (shouldClear(seq, seq.name, sow.name)) {
                    hits.push(`addSow-seq:${sow.name}/${seq.name} (${toYmdVariants(seq.approvalDate)[0]})`);
                    if (apply) seq.approvalDate = null;
                }
            }
        }

        if (hits.length > 0) {
            affectedProjects++;
            totalCleared += hits.length;
            console.log(`\nProject: ${proj.name} | creationDate: ${[...creationYmds].join(', ')}`);
            console.log(`  Matching creation-date approvalDates (${hits.length}): ${hits.join(', ')}`);
            if (apply) {
                await proj.save({ validateModifiedOnly: true });
                console.log('  -> Cleared.');
            }
        }
    }

    console.log(`\n[ClearCreationAppDates] Summary: ${affectedProjects} project(s), ${totalCleared} approvalDate field(s) ${apply ? 'cleared' : 'would be cleared'}.`);
    await mongoose.disconnect();
    process.exit(0);
}

run().catch(err => {
    console.error('[ClearCreationAppDates] Error:', err);
    process.exit(1);
});
